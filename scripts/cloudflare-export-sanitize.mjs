#!/usr/bin/env node
/**
 * LTS Cloudflare configuration export sanitizer.
 *
 * Input: raw JSON produced by read-only Cloudflare Code Mode calls (see
 * docs/security/cloudflare-rollback.md, "Esportazione sicura").
 * Output: deterministic JSON with every secret-like value redacted, plus a
 * SHA-256 digest, suitable for the PRIVATE repository only.
 *
 * Usage: node scripts/cloudflare-export-sanitize.mjs raw.json > sanitized.json
 * No network access; never prints the raw input.
 */
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

export const REDACTED='[REDACTED]';
const SECRET_KEY=/(secret|token|password|passwd|private|credential|authorization|api[_-]?key|cookie|session|signature|webhook_url|client_secret|\bkey$)/i;
const SAFE_KEYS=new Set(['key_count','keys','namespace_id','id','tag','name','title','type','binding','bindingName']);

/** Secret-like value patterns. Built from fragments so this file is not itself a scanner match. */
export const SECRET_VALUE_PATTERNS=Object.freeze([
  ['supabase-secret-key',new RegExp('\\bsb'+'_secret_[A-Za-z0-9_-]{8,}')],
  ['jwt',/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/],
  ['github-token',new RegExp('\\b(gh[pousr]_[A-Za-z0-9]{30,}|github_'+'pat_[A-Za-z0-9_]{20,})')],
  ['private-key',new RegExp('-----BEGIN [A-Z ]*PRIVATE'+' KEY-----')],
  ['bearer-header',/\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/i],
  ['cloudflare-global-key-header',/\bX-Auth-Key\b/i],
  ['email',/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/],
]);

/** Returns the names of the secret patterns found in a string (never the match itself). */
export function findSecretPatterns(text){
  const s=String(text??'');
  return SECRET_VALUE_PATTERNS.filter(([,re])=>re.test(s)).map(([name])=>name);
}

function isSecretKey(key){
  if(SAFE_KEYS.has(key)) return false;
  return SECRET_KEY.test(key);
}

/** Inside a secret-named field keep only structure, booleans, numbers and binding names/types. */
function redactLeaves(value,key=''){
  if(Array.isArray(value)) return value.map(item=>redactLeaves(item,key));
  if(value&&typeof value==='object'){
    const out={};
    for(const k of Object.keys(value).sort()) out[k]=redactLeaves(value[k],k);
    return out;
  }
  if(typeof value==='string'){
    if((key==='name'||key==='type'||key==='binding')&&!findSecretPatterns(value).length) return value;
    return REDACTED;
  }
  return value;
}

/** Recursively sanitize a parsed export. Pure function; input is not modified. */
export function sanitize(value,parentKey=''){
  if(Array.isArray(value)) return value.map(item=>sanitize(item,parentKey));
  if(value&&typeof value==='object'){
    const out={};
    const secretBinding=/^secret(_text|_key)?$/i.test(String(value.type||''));
    for(const key of Object.keys(value).sort()){
      const v=value[key];
      if(secretBinding&&key!=='name'&&key!=='type'){out[key]=REDACTED;continue;}
      if(isSecretKey(key)){out[key]=redactLeaves(v);continue;}
      out[key]=sanitize(v,key);
    }
    return out;
  }
  if(typeof value==='string'&&findSecretPatterns(value).length) return REDACTED;
  return value;
}

export function digest(obj){
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

export function sanitizeExport(raw,{now=new Date()}={}){
  const data=sanitize(raw);
  const leftovers=findSecretPatterns(JSON.stringify(data));
  if(leftovers.length) throw new Error('SANITIZE_INCOMPLETE:'+leftovers.join(','));
  return {format:'lts-cloudflare-export/v1',sanitizedAt:now.toISOString(),sha256:digest(data),data};
}

if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
  const file=process.argv[2];
  if(!file){console.error('Usage: node scripts/cloudflare-export-sanitize.mjs <raw-export.json>');process.exit(2);}
  let raw;
  try{raw=JSON.parse(readFileSync(file,'utf8'));}
  catch{console.error('EXPORT_NOT_VALID_JSON');process.exit(2);}
  try{process.stdout.write(JSON.stringify(sanitizeExport(raw),null,2)+'\n');}
  catch(error){console.error(String(error.message||'SANITIZE_FAILED').split('\n')[0]);process.exit(1);}
}
