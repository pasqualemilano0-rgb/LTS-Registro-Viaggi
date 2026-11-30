#!/usr/bin/env node
/**
 * LTS Cloudflare Code Mode — read-only guard (Claude Code PreToolUse hook).
 *
 * The Cloudflare API MCP server (https://mcp.cloudflare.com/mcp) exposes
 * `search`, `docs` and `execute`. `execute` runs model-written JavaScript with
 * an authenticated request function, so OAuth scopes are the first barrier and
 * this hook is the second: it inspects the code before it leaves the client.
 *
 * Policy (fail-closed):
 *  - GET requests are allowed (still subject to the normal permission prompt).
 *  - POST is tolerated only for the read-only GraphQL Analytics endpoint
 *    (path "/graphql") and only without a GraphQL `mutation`.
 *  - Any other method, a non-literal method, a request body on non-GraphQL
 *    calls, or code that cannot be parsed is denied.
 *  - An explicit, time-boxed owner authorization (LTS_CLOUDFLARE_WRITE_WINDOW
 *    set to an ISO timestamp at most 2 hours in the future) downgrades a write
 *    from "deny" to "ask": a human must still approve each call.
 *
 * No network access, no credentials, no logging of the inspected code.
 * Safe to import in Node tests.
 */
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export const WRITE_WINDOW_ENV='LTS_CLOUDFLARE_WRITE_WINDOW';
export const MAX_WRITE_WINDOW_MS=2*60*60*1000;
const MAX_CODE_LENGTH=200000;
const WRITE_METHODS=/^(POST|PUT|PATCH|DELETE)$/;
const KNOWN_METHODS=/^(GET|HEAD|OPTIONS|POST|PUT|PATCH|DELETE)$/;

function stripComments(code){
  // Remove // and /* */ comments outside string literals (simple state machine).
  let out='',i=0,quote=null;
  while(i<code.length){
    const c=code[i],n=code[i+1];
    if(quote){
      out+=c;
      if(c==='\\'){out+=n??'';i+=2;continue;}
      if(c===quote)quote=null;
      i++;continue;
    }
    if(c==='"'||c==="'"||c==='`'){quote=c;out+=c;i++;continue;}
    if(c==='/'&&n==='/'){while(i<code.length&&code[i]!=='\n')i++;continue;}
    if(c==='/'&&n==='*'){i+=2;while(i<code.length&&!(code[i]==='*'&&code[i+1]==='/'))i++;i+=2;continue;}
    out+=c;i++;
  }
  return out;
}

/** Analyse Code Mode JavaScript. Returns {writes:[], unknown:[], graphqlOnly:boolean}. */
export function analyseCode(code){
  if(typeof code!=='string'||!code.trim()) return {error:'EMPTY_OR_INVALID_CODE'};
  if(code.length>MAX_CODE_LENGTH) return {error:'CODE_TOO_LARGE'};
  const src=stripComments(code);
  const writes=[],unknown=[];
  // method: 'X' / "method": "X" / method = 'X'
  for(const m of src.matchAll(/["']?\bmethod["']?\s*[:=]\s*([^,}\n;)]+)/gi)){
    const raw=m[1].trim();
    const literal=/^(['"`])([A-Za-z]+)\1$/.exec(raw);
    if(!literal){unknown.push(raw.slice(0,40));continue;}
    const method=literal[2].toUpperCase();
    if(!KNOWN_METHODS.test(method)){unknown.push(method);continue;}
    if(WRITE_METHODS.test(method)) writes.push(method);
  }
  // Helper-style calls such as client.post(...), api.delete(...), fetch(..., {method}) already covered.
  for(const m of src.matchAll(/\.\s*(post|put|patch|delete)\s*\(/gi)){
    writes.push(m[1].toUpperCase()+'()');
  }
  const paths=[...src.matchAll(/["']?\bpath["']?\s*[:=]\s*(['"`])([^'"`]*)\1/gi)].map(m=>m[2]);
  const graphqlOnly=paths.length>0&&paths.every(p=>/^\/?graphql\/?$/i.test(p));
  const mutation=/\bmutation\b/i.test(src);
  const body=/["']?\bbody["']?\s*:/i.test(src);
  return {writes,unknown,graphqlOnly,mutation,body};
}

function writeWindowOpen(env=process.env,now=Date.now()){
  const value=env?.[WRITE_WINDOW_ENV];
  if(!value) return false;
  const until=Date.parse(value);
  return Number.isFinite(until)&&until>now&&until-now<=MAX_WRITE_WINDOW_MS;
}

/** Decide on one PreToolUse payload. Returns {decision:'allow'|'ask'|'deny', reason}. */
export function decide(payload,{env=process.env,now=Date.now()}={}){
  const tool=String(payload?.tool_name||'');
  if(!/cloudflare/i.test(tool)||!/__execute$/.test(tool))
    return {decision:'pass',reason:'Not a Cloudflare Code Mode execute call.'};
  const code=payload?.tool_input?.code;
  const result=analyseCode(code);
  if(result.error) return {decision:'deny',reason:'LTS read-only guard: '+result.error+'.'};
  const graphqlRead=result.graphqlOnly&&!result.mutation&&result.writes.every(w=>w==='POST');
  const nonGetBody=result.body&&!graphqlRead;
  if(result.unknown.length)
    return {decision:'deny',reason:'LTS read-only guard: HTTP method must be a string literal (found a non-literal or unknown method).'};
  if((result.writes.length&&!graphqlRead)||nonGetBody){
    if(writeWindowOpen(env,now))
      return {decision:'ask',reason:'LTS: write operation inside an owner-authorized window. Confirm only if it matches the approved change ticket, pre-deploy checklist and rollback plan.'};
    return {decision:'deny',reason:'LTS read-only guard: Cloudflare write operations are blocked by policy (docs/security/cloudflare-governance.md). Use GET or the read-only GraphQL Analytics API.'};
  }
  return {decision:'allow-readonly',reason:'Read-only Cloudflare API call.'};
}

/** Map a decision to the Claude Code PreToolUse hook JSON contract. */
export function hookOutput(result){
  if(result.decision==='pass'||result.decision==='allow-readonly') return null; // normal permission flow continues
  return {hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:result.decision,permissionDecisionReason:result.reason}};
}

if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
  let payload;
  try{payload=JSON.parse(readFileSync(0,'utf8')||'{}');}
  catch{
    process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:'LTS read-only guard: invalid hook payload.'}}));
    process.exit(0);
  }
  const out=hookOutput(decide(payload));
  if(out) process.stdout.write(JSON.stringify(out));
  process.exit(0);
}
