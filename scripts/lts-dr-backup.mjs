#!/usr/bin/env node
/**
 * LTS Backup & Disaster Recovery V1.0 — encrypted, verifiable backups of the
 * whole LTS Registro Viaggi service and isolated restore drills.
 *
 * Components of a full backup (each one a separate AES-256-GCM file):
 *   db/schema-app.sql       pg_dump --schema-only of public + supabase_migrations
 *                           (tables, RLS policies, grants, functions, migration history)
 *   db/schema-managed.sql   pg_dump --schema-only of auth + storage (reference for
 *                           isolated restores into a plain PostgreSQL)
 *   db/data.sql             pg_dump --data-only of public, auth, storage, supabase_migrations
 *                           (trips, customers, tariffs, notes, accounts, drivers, documents
 *                           metadata). Live session/refresh tokens are deliberately excluded.
 *   db/inventory.json       per-table row count, MD5 of the ordered rows, RLS flag, policies
 *   storage/objects.jsonl   every Storage object, checked against size and ETag (MD5)
 *   storage/index.json      bucket/name/size/SHA-256 of every object
 *   supabase/edge-functions.jsonl  deployed Edge Function bodies and settings
 *   supabase/secret-names.json     names only of the Edge Function secrets (never values)
 *   cloudflare/config.json  Cloudflare export sanitized with cloudflare-export-sanitize.mjs
 *   repos/<name>.bundle     git bundle --all of each application repository
 *
 * Security model
 * - Credentials come only from environment variables and are never written.
 * - The master key lives in a key file (32 random bytes, base64) kept OUTSIDE the
 *   backup root and outside any git repository; a passphrase (scrypt) is accepted
 *   as an alternative. Per-component keys are derived with HKDF and bound to the
 *   backup id and component name (AAD), so files cannot be swapped or replayed.
 * - manifest.json lists SHA-256 of every ciphertext and plaintext and is
 *   authenticated with HMAC-SHA256. It is written last: no manifest, no backup.
 * - Backups are written to "<root>/.partial-<id>" and renamed only after a full
 *   decrypt-and-verify pass of the written files.
 * - Read-only towards every source. Restores refuse the backup source and, unless
 *   an explicit ticket is given, any non-local database. Nothing is ever deleted:
 *   retention only proposes, and with a ticket moves expired copies aside.
 *
 * Commands (details: docs/security/backup-disaster-recovery.md)
 *   keygen     --out FILE
 *   backup     --root DIR --kind daily|pre-release|manual [--reason TEXT] [--profile full|custom]
 *              [--cloudflare-export FILE] [--repo DIR]... [--label TEXT]
 *   verify     --backup DIR
 *   restore    --backup DIR --out DIR
 *   restore-db --backup DIR --target-url URL [--with-managed-schema] [--precreate-roles]
 *              [--allow-remote-target --ticket ID]
 *   restore-storage --backup DIR --target-url https://<ref>.supabase.co --ticket ID [--replace-missing]
 *   drill      --backup DIR --target-url URL   (verify + isolated restore + consistency checks)
 *   retention  --root DIR [--apply --ticket ID]
 *   status     --root DIR [--max-backup-age-hours 26] [--max-drill-age-days 35]
 *
 * Environment: LTS_DR_KEY_FILE or LTS_BACKUP_PASSPHRASE; LTS_DR_DB_URL;
 * LTS_DR_SUPABASE_URL + LTS_DR_SERVICE_KEY (Storage); LTS_DR_PROJECT_REF +
 * LTS_DR_ACCESS_TOKEN (Edge Functions, Management API).
 * Exit codes: 0 PASS, 1 error/FAIL, 2 verification FAIL, 3 status not healthy.
 */
import {createCipheriv,createDecipheriv,createHash,createHmac,hkdfSync,randomBytes,scryptSync,timingSafeEqual} from 'node:crypto';
import {appendFileSync,closeSync,createReadStream,createWriteStream,existsSync,mkdirSync,openSync,readdirSync,readFileSync,readSync,renameSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {basename,dirname,join,resolve,sep} from 'node:path';
import {Readable,Transform,Writable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {pathToFileURL} from 'node:url';
import {insideGitRepository} from './payroll-backup.mjs';
import {sanitizeExport,findSecretPatterns} from './cloudflare-export-sanitize.mjs';

export const FORMAT='lts-dr/1';
export const TOOL_VERSION='1.0.0';
export const MAGIC=Buffer.from('LTSDR1\n');
export const REGISTER='lts-dr-register.jsonl';
const KDF={N:1<<15,r:8,p:1,maxmem:64*1024*1024};
/** Schemas owned by the Supabase platform. Every other non-system schema is application schema. */
export const PLATFORM_SCHEMAS=['auth','storage','realtime','_realtime','vault','extensions','graphql','graphql_public','pgsodium','pgsodium_masks',
  'net','cron','supabase_functions','_analytics','_supavisor','pgbouncer','pgtle','topology','tiger','tiger_data','information_schema'];
const MANAGED_SCHEMAS=['auth','storage'];
const REFERENCE_SCHEMAS=['auth','storage','realtime'];
export const DEFAULT_APP_SCHEMAS=['public','supabase_migrations'];
export const DATA_SCHEMAS=[...DEFAULT_APP_SCHEMAS,...MANAGED_SCHEMAS];
/** Live credentials: restoring them would resurrect sessions. Users sign in again after a restore. */
export const EXCLUDED_DATA=['auth.sessions','auth.refresh_tokens','auth.one_time_tokens','auth.flow_state','auth.mfa_challenges','auth.mfa_amr_claims'];
export const FULL_CATEGORIES=['db','storage','edge','cloudflare','repos'];
const ROLES=['anon','authenticated','service_role','authenticator','supabase_admin','supabase_auth_admin','supabase_storage_admin','dashboard_user'];
const ID=/^\d{8}T\d{6}Z-(daily|pre-release|manual)$/;

// ---------- small helpers ----------
export const sha256=buf=>createHash('sha256').update(buf).digest('hex');
const sha256Text=s=>sha256(Buffer.from(String(s)));
export function canonical(value){
  if(Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if(value&&typeof value==='object') return '{'+Object.keys(value).sort().filter(k=>value[k]!==undefined).map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
/** Error text safe for logs and the register: no URLs with credentials, tokens, e-mails or long hex. */
export function safeMessage(error){
  let s=String(error?.message??error??'error').split('\n').slice(0,3).join(' ');
  s=s.replace(/[a-z][a-z0-9+.-]*:\/\/[^\s'"]+/gi,'<url>').replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,'<email>')
    .replace(/\beyJ[A-Za-z0-9_.-]{10,}/g,'<jwt>').replace(/\bsb_[a-z]+_[A-Za-z0-9_-]{8,}/g,'<key>').replace(/\b[a-z]{20}\b/g,'<ref>');
  if(findSecretPatterns(s).length) s='redacted error';
  return s.slice(0,300);
}
function fail(code,message){const e=new Error(message);e.code=code;return e;}
const dbFingerprint=pg=>sha256Text([String(pg.PGHOST).toLowerCase(),pg.PGPORT,pg.PGDATABASE].join('|'));
function isLoopback(host){return ['127.0.0.1','localhost','::1','[::1]',''].includes(String(host).toLowerCase());}

// ---------- keys ----------
export function generateKeyFile(out){
  const path=resolve(out);
  if(insideGitRepository(path)) throw fail('KEY_IN_GIT','Refusing to create a key file inside a git repository.');
  mkdirSync(dirname(path),{recursive:true,mode:0o700});
  writeFileSync(path,randomBytes(32).toString('base64')+'\n',{mode:0o600,flag:'wx'});
  return {key_file:basename(path)};
}
/** Returns {type:'key',key} or {type:'passphrase',passphrase}; enforces key separation. */
export function loadSecret({env=process.env,root}={}){
  if(env.LTS_DR_KEY_FILE){
    const path=resolve(env.LTS_DR_KEY_FILE);
    if(root&&(path+sep).startsWith(resolve(root)+sep)) throw fail('KEY_WITH_BACKUPS','The key file must be kept separate from the backup root.');
    if(insideGitRepository(path)) throw fail('KEY_IN_GIT','The key file must not be inside a git repository.');
    if(process.platform!=='win32'&&(statSync(path).mode&0o077)) throw fail('KEY_PERMISSIONS','The key file must be readable only by its owner (chmod 600).');
    const key=Buffer.from(readFileSync(path,'utf8').trim(),'base64');
    if(key.length!==32) throw fail('KEY_INVALID','The key file must contain 32 random bytes in base64.');
    return {type:'key',key};
  }
  const passphrase=env.LTS_BACKUP_PASSPHRASE;
  if(typeof passphrase==='string'&&passphrase.length>=16) return {type:'passphrase',passphrase};
  throw fail('KEY_MISSING','Set LTS_DR_KEY_FILE (recommended) or LTS_BACKUP_PASSPHRASE (min 16 characters).');
}
export function newKdf(secret){
  return secret.type==='key'?{alg:'raw'}:{alg:'scrypt',N:KDF.N,r:KDF.r,p:KDF.p,salt:randomBytes(16).toString('base64')};
}
export function rootKey(secret,kdf){
  if(kdf?.alg==='raw'){if(secret.type!=='key')throw fail('KEY_TYPE','This backup was made with a key file: set LTS_DR_KEY_FILE.');return secret.key;}
  if(kdf?.alg==='scrypt'){if(secret.type!=='passphrase')throw fail('KEY_TYPE','This backup was made with a passphrase: set LTS_BACKUP_PASSPHRASE.');
    return scryptSync(secret.passphrase,Buffer.from(kdf.salt,'base64'),32,{N:kdf.N,r:kdf.r,p:kdf.p,maxmem:KDF.maxmem});}
  throw fail('FORMAT','Unsupported key derivation.');
}
const subkey=(root,backupId,purpose)=>Buffer.from(hkdfSync('sha256',root,Buffer.from(backupId),Buffer.from('lts-dr/1/'+purpose),32));
export const keyId=(root,backupId)=>createHmac('sha256',subkey(root,backupId,'key-id')).update('lts-dr key id').digest('hex').slice(0,16);
export function manifestMac(root,manifest){
  const {mac,...rest}=manifest;
  return createHmac('sha256',subkey(root,manifest.backup_id,'manifest')).update(canonical(rest)).digest('hex');
}

// ---------- authenticated encryption, streaming ----------
function chunks(input){
  if(input instanceof Readable) return input;
  if(Buffer.isBuffer(input)||typeof input==='string') return Readable.from([Buffer.from(input)]);
  return Readable.from(input);
}
/** Encrypts a stream/buffer/async iterable into outPath. Returns sizes and hashes. */
export async function encryptComponent(input,outPath,{root,backupId,component}){
  const iv=randomBytes(12);
  const head=Buffer.concat([MAGIC,Buffer.from(JSON.stringify({v:1,alg:'aes-256-gcm',backup_id:backupId,component,iv:iv.toString('base64')})+'\n')]);
  const cipher=createCipheriv('aes-256-gcm',subkey(root,backupId,'component:'+component),iv);
  cipher.setAAD(head);
  const plainHash=createHash('sha256'),cipherHash=createHash('sha256').update(head);
  let plainBytes=0,cipherBytes=head.length;
  const out=createWriteStream(outPath,{mode:0o600,flags:'wx'});
  out.write(head);
  const seal=new Transform({
    transform(chunk,_e,cb){chunk=Buffer.from(chunk);plainHash.update(chunk);plainBytes+=chunk.length;const c=cipher.update(chunk);cipherHash.update(c);cipherBytes+=c.length;cb(null,c);},
    flush(cb){try{const f=cipher.final(),t=cipher.getAuthTag();cipherHash.update(f).update(t);cipherBytes+=f.length+t.length;this.push(f);this.push(t);cb();}catch(e){cb(e);}},
  });
  await pipeline(chunks(input),seal,out);
  return {plain_bytes:plainBytes,plain_sha256:plainHash.digest('hex'),cipher_bytes:cipherBytes,cipher_sha256:cipherHash.digest('hex')};
}
function readHead(path){
  const fd=openSync(path,'r');
  try{
    const size=statSync(path).size,buf=Buffer.alloc(Math.min(4096,size));
    readSync(fd,buf,0,buf.length,0);
    if(!buf.subarray(0,MAGIC.length).equals(MAGIC)) throw fail('CORRUPT','Not an LTS DR component file.');
    const end=buf.indexOf(10,MAGIC.length);
    if(end<0) throw fail('CORRUPT','Corrupted component header.');
    const header=JSON.parse(buf.subarray(MAGIC.length,end).toString());
    if(size<end+1+16) throw fail('CORRUPT','Truncated component file.');
    const tag=Buffer.alloc(16);readSync(fd,tag,0,16,size-16);
    return {header,headLength:end+1,size,tag,head:buf.subarray(0,end+1)};
  }finally{closeSync(fd);}
}
/** Decrypts a component into a Writable (or discards it); throws unless the GCM tag verifies. */
export async function decryptComponent(path,sink,{root,backupId,component}){
  const {header,headLength,size,tag,head}=readHead(path);
  if(header.v!==1||header.alg!=='aes-256-gcm') throw fail('FORMAT','Unsupported component format.');
  if(header.backup_id!==backupId||header.component!==component) throw fail('MISMATCH','Component '+component+' does not belong to this backup.');
  const decipher=createDecipheriv('aes-256-gcm',subkey(root,backupId,'component:'+component),Buffer.from(header.iv,'base64'));
  decipher.setAAD(head);decipher.setAuthTag(tag);
  const plainHash=createHash('sha256');let plainBytes=0;
  const open=new Transform({
    transform(chunk,_e,cb){const p=decipher.update(chunk);plainHash.update(p);plainBytes+=p.length;cb(null,p);},
    flush(cb){try{const p=decipher.final();plainHash.update(p);plainBytes+=p.length;this.push(p);cb();}catch{cb(fail('AUTH','Authentication failed for '+component+' (wrong key or tampered file).'));}},
  });
  const target=sink??new Writable({write(_c,_e,cb){cb();}});
  if(size-16===headLength){await pipeline(Readable.from([]),open,target);}
  else await pipeline(createReadStream(path,{start:headLength,end:size-17}),open,target);
  return {plain_bytes:plainBytes,plain_sha256:plainHash.digest('hex')};
}
/** Decrypts to a file atomically: the plaintext appears only after authentication. */
export async function decryptToFile(path,outFile,opts){
  const tmp=outFile+'.part';
  try{const r=await decryptComponent(path,createWriteStream(tmp,{mode:0o600,flags:'wx'}),opts);renameSync(tmp,outFile);return r;}
  catch(e){rmSync(tmp,{force:true});throw e;}
}
export async function decryptToBuffer(path,opts){
  const parts=[];
  const r=await decryptComponent(path,new Writable({write(c,_e,cb){parts.push(Buffer.from(c));cb();}}),opts);
  return {...r,buffer:Buffer.concat(parts)};
}

// ---------- sources ----------
export function pgEnv(url,env=process.env){
  const u=new URL(url);
  if(!/^postgres(ql)?:$/.test(u.protocol)) throw fail('CONFIG','Database URL must start with postgresql://');
  const host=decodeURIComponent(u.hostname.replace(/^\[|\]$/g,''))||u.searchParams.get('host')||'';
  const out={...env,PGHOST:host,PGPORT:u.port||'5432',PGUSER:decodeURIComponent(u.username||'postgres'),
    PGDATABASE:decodeURIComponent(u.pathname.replace(/^\//,'')||'postgres'),PGCONNECT_TIMEOUT:'15',PGOPTIONS:'-c timezone=UTC -c statement_timeout=0',
    PGAPPNAME:'lts-dr-backup'};
  if(u.password) out.PGPASSWORD=decodeURIComponent(u.password); else delete out.PGPASSWORD;
  out.PGSSLMODE=u.searchParams.get('sslmode')||(isLoopback(host)||host.startsWith('/')?'prefer':'require');
  delete out.DATABASE_URL;
  return {env:out,host};
}
/** Spawns a command; resolves stdout as a stream; rejects with a sanitized stderr when it exits non-zero. */
function run(cmd,args,{env,stdin}={}){
  const child=spawn(cmd,args,{env,stdio:[stdin?'pipe':'ignore','pipe','pipe']});
  let err='';child.stderr.on('data',d=>{err=(err+d).slice(-2000);});
  const done=new Promise((res,rej)=>{
    child.on('error',e=>rej(fail('TOOL',cmd+' not available: '+safeMessage(e))));
    child.on('close',code=>code===0?res():rej(fail('TOOL',cmd+' failed (exit '+code+'): '+safeMessage(err))));
  });
  if(stdin){child.stdin.end(stdin);}
  return {stdout:child.stdout,done};
}
async function capture(cmd,args,opts){
  const {stdout,done}=run(cmd,args,opts);const parts=[];
  for await(const c of stdout) parts.push(c);
  await done;return Buffer.concat(parts).toString();
}
async function psqlJson(env,sql){
  const out=await capture('psql',['-X','-A','-t','-q','-v','ON_ERROR_STOP=1','-c',sql],{env});
  return JSON.parse(out.trim()||'null');
}
export const INVENTORY_SQL=schemas=>`select coalesce(json_agg(r order by r.schema, r.table),'[]') from (
 select n.nspname as schema, c.relname as table, c.relrowsecurity as rls,
  (select count(*) from pg_policy p where p.polrelid=c.oid)::int as policies,
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint as rows,
  (xpath('/row/h/text()', query_to_xml(format('select md5(coalesce(string_agg(x::text, %L order by x::text), %L)) as h from %I.%I x', '|', '', n.nspname, c.relname), false, true, '')))[1]::text as md5
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where c.relkind in ('r','p') and n.nspname in (${schemas.map(s=>`'${s.replace(/'/g,"''")}'`).join(',')})) r`;
const APP_SCHEMAS_SQL=`select coalesce(json_agg(nspname order by nspname),'[]') from pg_namespace where nspname !~ '^pg_' and nspname not in (${PLATFORM_SCHEMAS.map(s=>`'${s}'`).join(',')})`;
const EXISTING_SCHEMAS_SQL=list=>`select coalesce(json_agg(nspname order by nspname),'[]') from pg_namespace where nspname in (${list.map(s=>`'${s}'`).join(',')})`;
const EXTENSIONS_SQL=`select coalesce(json_agg(extname order by extname),'[]') from pg_extension where extname<>'plpgsql'`;
/** Application policies attached to platform tables (e.g. realtime.messages), which a per-schema dump would miss. */
const MANAGED_POLICIES_SQL=`select coalesce(string_agg(format('drop policy if exists %I on %I.%I;'||chr(10)||'create policy %I on %I.%I as %s for %s to %s%s%s;',
  policyname,schemaname,tablename,policyname,schemaname,tablename,permissive,cmd,array_to_string(roles,', '),
  coalesce(' using ('||qual||')',''),coalesce(' with check ('||with_check||')','')),chr(10) order by schemaname,tablename,policyname),'')
  from pg_policies where schemaname in (${REFERENCE_SCHEMAS.map(s=>`'${s}'`).join(',')})`;
const STORAGE_INDEX_SQL=`select coalesce(json_agg(json_build_object('bucket',bucket_id,'name',name,'size',(metadata->>'size')::bigint,'etag',metadata->>'eTag','mimetype',metadata->>'mimetype') order by bucket_id,name),'[]') from storage.objects`;
async function serverMajor(env){return Math.floor(Number((await capture('psql',['-X','-A','-t','-c','show server_version_num'],{env})).trim())/10000);}
async function clientMajor(){return Number(/(\d+)/.exec(await capture('pg_dump',['--version']))?.[1]);}
function dumpArgs(kind,{app,reference,managed}){
  const n=s=>s.flatMap(x=>['-n',x]);
  if(kind==='schema-app') return ['--schema-only','--no-owner',...n(app)];
  if(kind==='schema-managed') return ['--schema-only','--no-owner','--no-privileges',...n(reference)];
  return ['--data-only','--no-owner','--no-privileges',...n([...app,...managed]),...EXCLUDED_DATA.map(t=>'--exclude-table-data='+t)];
}
function supabaseBase(url){
  const u=new URL(url);
  if(!(u.protocol==='https:'&&u.hostname.endsWith('.supabase.co'))&&!(u.protocol==='http:'&&isLoopback(u.hostname)))
    throw fail('CONFIG','Supabase URL must be https://<ref>.supabase.co');
  return u;
}
function mgmtBase(env){
  const u=new URL(env.LTS_DR_MGMT_API||'https://api.supabase.com');
  if(!(u.protocol==='https:'&&u.hostname==='api.supabase.com')&&!(u.protocol==='http:'&&isLoopback(u.hostname))) throw fail('CONFIG','Management API must be https://api.supabase.com');
  return u;
}
/** GET with timeout and bounded retries (network errors, 429, 5xx). Never retries 4xx. */
export async function getWithRetry(url,headers,{attempts=4,timeoutMs=60000,delayMs=500,fetchImpl=fetch}={}){
  let last;
  for(let i=1;i<=attempts;i++){
    try{
      const r=await fetchImpl(url,{headers,redirect:'error',signal:AbortSignal.timeout(timeoutMs)});
      if(r.ok) return Buffer.from(await r.arrayBuffer());
      last=fail('HTTP','Read failed (HTTP '+r.status+')');
      if(r.status<500&&r.status!==429){last.permanent=true;throw last;}
    }catch(e){if(e.permanent)throw e;last=e.code?e:fail('NETWORK','Network error: '+safeMessage(e));}
    if(i<attempts) await new Promise(res=>setTimeout(res,delayMs*2**(i-1)));
  }
  throw last;
}
const objectPath=(bucket,name)=>'/storage/v1/object/'+encodeURIComponent(bucket)+'/'+name.split('/').map(encodeURIComponent).join('/');
async function* storageObjects(index,base,key,stats,opts){
  const headers={apikey:key,...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{})};
  for(const o of index){
    const bytes=await getWithRetry(new URL(objectPath(o.bucket,o.name),base),headers,opts);
    if(o.size!=null&&bytes.length!==Number(o.size)) throw fail('INTEGRITY','Storage object size differs from metadata ('+o.bucket+').');
    const etag=String(o.etag||'').replace(/"/g,'');
    if(/^[0-9a-f]{32}$/i.test(etag)&&createHash('md5').update(bytes).digest('hex')!==etag.toLowerCase()) throw fail('INTEGRITY','Storage object MD5 differs from ETag ('+o.bucket+').');
    o.sha256=sha256(bytes);stats.bytes+=bytes.length;stats.objects++;
    yield Buffer.from(JSON.stringify({bucket:o.bucket,name:o.name,size:bytes.length,sha256:o.sha256,mimetype:o.mimetype??null,data:bytes.toString('base64')})+'\n');
  }
}
async function* edgeFunctions(list,base,ref,token,stats,opts){
  const headers={Authorization:'Bearer '+token};
  for(const f of list){
    const body=await getWithRetry(new URL('/v1/projects/'+encodeURIComponent(ref)+'/functions/'+encodeURIComponent(f.slug)+'/body',base),headers,opts);
    stats.functions++;
    yield Buffer.from(JSON.stringify({slug:f.slug,version:f.version,status:f.status,verify_jwt:f.verify_jwt,import_map:f.import_map??null,
      entrypoint_path:f.entrypoint_path??null,ezbr_sha256:f.ezbr_sha256??null,body_sha256:sha256(body),body:body.toString('base64')})+'\n');
  }
}

// ---------- backup ----------
export function newBackupId(kind,now=new Date()){
  if(!['daily','pre-release','manual'].includes(kind)) throw fail('CONFIG','--kind must be daily, pre-release or manual.');
  return now.toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z')+'-'+kind;
}
export function assertBackupRoot(root){
  const path=resolve(root);
  if(insideGitRepository(join(path,'x'))) throw fail('ROOT_IN_GIT','Refusing to keep backups inside a git repository.');
  return path;
}
/** Builds the list of planned components from configuration; throws if a full backup lacks a source. */
export function plan({env=process.env,profile='full',cloudflareExport,repos=[]}){
  const p={db:!!env.LTS_DR_DB_URL,storage:!!(env.LTS_DR_DB_URL&&env.LTS_DR_SUPABASE_URL&&env.LTS_DR_SERVICE_KEY),
    edge:!!(env.LTS_DR_PROJECT_REF&&env.LTS_DR_ACCESS_TOKEN),cloudflare:!!cloudflareExport,repos:repos.length>0};
  const missing=FULL_CATEGORIES.filter(c=>!p[c]);
  if(profile==='full'&&missing.length) throw fail('INCOMPLETE','Full backup requires every source; missing: '+missing.join(', ')+'.');
  if(!Object.values(p).some(Boolean)) throw fail('INCOMPLETE','Nothing to back up.');
  return p;
}
export async function backup({root,kind,reason,label,profile='full',cloudflareExport,repos=[],env=process.env,now=new Date(),fetchOptions}={}){
  const rootDir=assertBackupRoot(root);
  if(kind==='pre-release'&&!reason) throw fail('CONFIG','A pre-release backup requires --reason (release or ticket).');
  const secret=loadSecret({env,root:rootDir});
  const categories=plan({env,profile,cloudflareExport,repos});
  const backupId=newBackupId(kind,now),kdf=newKdf(secret),key=rootKey(secret,kdf);
  mkdirSync(rootDir,{recursive:true,mode:0o700});
  const finalDir=join(rootDir,backupId),work=join(rootDir,'.partial-'+backupId);
  if(existsSync(finalDir)||existsSync(work)) throw fail('EXISTS','A backup with this id already exists.');
  mkdirSync(join(work,'components'),{recursive:true,mode:0o700});
  const components=[];
  const add=async(name,input,meta={})=>{
    const file='components/'+name.replace(/\//g,'__')+'.enc';
    const r=await encryptComponent(input,join(work,file),{root:key,backupId,component:name});
    components.push({name,file,...r,meta});
  };
  const source={label:label||null};
  try{
    if(categories.db){
      const {env:pg,host}=pgEnv(env.LTS_DR_DB_URL,env);
      source.db_host_sha256=sha256Text(host.toLowerCase());
      source.db_sha256=dbFingerprint(pg);
      const [server,client]=[await serverMajor(pg),await clientMajor()];
      if(!(client>=server)) throw fail('TOOL','pg_dump '+client+' cannot dump PostgreSQL '+server+': install the matching client.');
      source.postgres_major=server;
      const schemas={app:await psqlJson(pg,APP_SCHEMAS_SQL),reference:await psqlJson(pg,EXISTING_SCHEMAS_SQL(REFERENCE_SCHEMAS)),
        managed:await psqlJson(pg,EXISTING_SCHEMAS_SQL(MANAGED_SCHEMAS))};
      source.app_schemas=schemas.app;source.managed_schemas=schemas.managed;source.reference_schemas=schemas.reference;
      source.extensions=await psqlJson(pg,EXTENSIONS_SQL);
      for(const k of ['schema-app','schema-managed','data']){
        const {stdout,done}=run('pg_dump',dumpArgs(k,schemas),{env:pg});
        const tail={text:''};
        const watch=new Transform({transform(c,_e,cb){tail.text=(tail.text+c.toString('latin1')).slice(-200);cb(null,c);}});
        await Promise.all([add('db/'+k+'.sql',stdout.pipe(watch)),done]);
        if(!tail.text.includes('PostgreSQL database dump complete')) throw fail('INTEGRITY','pg_dump output for '+k+' is incomplete.');
      }
      const policies=await capture('psql',['-X','-A','-t','-q','-v','ON_ERROR_STOP=1','-c',MANAGED_POLICIES_SQL],{env:pg});
      await add('db/managed-policies.sql',policies.trim()+'\n',{policies:(policies.match(/create policy/g)||[]).length});
      const inventory=await psqlJson(pg,INVENTORY_SQL([...schemas.app,...schemas.managed]));
      await add('db/inventory.json',JSON.stringify({excluded_data:EXCLUDED_DATA,tables:inventory}),{tables:inventory.length,
        rows:inventory.reduce((s,t)=>s+Number(t.rows),0)});
      if(categories.storage){
        const base=supabaseBase(env.LTS_DR_SUPABASE_URL);
        const index=await psqlJson(pg,STORAGE_INDEX_SQL),stats={objects:0,bytes:0};
        await add('storage/objects.jsonl',storageObjects(index,base,env.LTS_DR_SERVICE_KEY,stats,fetchOptions));
        const buckets=[...new Set(index.map(o=>o.bucket))];
        await add('storage/index.json',JSON.stringify(index),{objects:stats.objects,bytes:stats.bytes,buckets:buckets.length});
        components.find(c=>c.name==='storage/objects.jsonl').meta={objects:stats.objects,bytes:stats.bytes};
      }
    }
    if(categories.edge){
      const base=mgmtBase(env),ref=env.LTS_DR_PROJECT_REF,headers={Authorization:'Bearer '+env.LTS_DR_ACCESS_TOKEN};
      source.project_ref_sha256=sha256Text(ref);
      const list=JSON.parse((await getWithRetry(new URL('/v1/projects/'+encodeURIComponent(ref)+'/functions',base),headers,fetchOptions)).toString());
      const stats={functions:0};
      await add('supabase/edge-functions.jsonl',edgeFunctions(list,base,ref,env.LTS_DR_ACCESS_TOKEN,stats,fetchOptions));
      components.at(-1).meta={functions:stats.functions};
      const secrets=JSON.parse((await getWithRetry(new URL('/v1/projects/'+encodeURIComponent(ref)+'/secrets',base),headers,fetchOptions)).toString());
      const names=(Array.isArray(secrets)?secrets:[]).map(s=>String(s?.name??'')).filter(Boolean).sort();
      await add('supabase/secret-names.json',JSON.stringify(names),{secrets:names.length});
    }
    if(categories.cloudflare){
      const exported=JSON.parse(readFileSync(cloudflareExport,'utf8'));
      const clean=exported?.format==='lts-cloudflare-export/v1'?exported:sanitizeExport(exported,{now});
      if(findSecretPatterns(JSON.stringify(clean.data)).length) throw fail('SANITIZE','Cloudflare export still contains secret-like values.');
      await add('cloudflare/config.json',JSON.stringify(clean),{export_sha256:clean.sha256});
    }
    for(const repo of repos){
      const dir=resolve(repo),name=basename(dir).replace(/[^A-Za-z0-9._-]/g,'_');
      const head=(await capture('git',['-C',dir,'rev-parse','HEAD'])).trim();
      const shallow=(await capture('git',['-C',dir,'rev-parse','--is-shallow-repository'])).trim()==='true';
      const dirty=(await capture('git',['-C',dir,'status','--porcelain'])).trim().length>0;
      const {stdout,done}=run('git',['-C',dir,'bundle','create','-','--all']);
      await Promise.all([add('repos/'+name+'.bundle',stdout),done]);
      components.at(-1).meta={head,shallow,uncommitted_changes:dirty};
    }
    const manifest={format:FORMAT,tool_version:TOOL_VERSION,backup_id:backupId,kind,reason:reason||null,created_at:now.toISOString(),
      kdf,key_id:keyId(key,backupId),profile,categories:FULL_CATEGORIES.filter(c=>categories[c]),source,excluded_data:EXCLUDED_DATA,components};
    manifest.mac=manifestMac(key,manifest);
    writeFileSync(join(work,'manifest.json'),JSON.stringify(manifest,null,1)+'\n',{mode:0o600,flag:'wx'});
    const check=await verify(work,{env,secret});
    if(!check.ok) throw fail('VERIFY','Written backup failed verification: '+check.problems.join('; '));
    renameSync(work,finalDir);
    const summary={backup_id:backupId,components:components.length,bytes:components.reduce((s,c)=>s+c.cipher_bytes,0),
      manifest_sha256:sha256(readFileSync(join(finalDir,'manifest.json')))};
    return {ok:true,...summary};
  }catch(e){
    // Only the incomplete working copy of THIS run is removed; completed backups are never touched.
    rmSync(work,{recursive:true,force:true});
    throw e;
  }
}

// ---------- verify ----------
export function readManifest(dir){
  const path=join(dir,'manifest.json');
  if(!existsSync(path)) throw fail('INCOMPLETE','manifest.json missing: backup incomplete or interrupted.');
  const m=JSON.parse(readFileSync(path,'utf8'));
  if(m.format!==FORMAT) throw fail('FORMAT','Unsupported backup format.');
  return m;
}
export function openManifest(dir,{env=process.env,secret}={}){
  const manifest=readManifest(dir);
  const key=rootKey(secret??loadSecret({env,root:dirname(resolve(dir))}),manifest.kdf);
  if(manifest.key_id!==keyId(key,manifest.backup_id)) throw fail('WRONG_KEY','This key does not belong to the backup.');
  const mac=Buffer.from(String(manifest.mac||''),'hex'),expected=Buffer.from(manifestMac(key,manifest),'hex');
  if(mac.length!==expected.length||!timingSafeEqual(mac,expected)) throw fail('TAMPERED','Manifest authentication failed.');
  return {manifest,key};
}
async function fileSha256(path){const h=createHash('sha256');for await(const c of createReadStream(path))h.update(c);return h.digest('hex');}
/** Full verification: manifest MAC, completeness, ciphertext hashes, GCM tags, plaintext hashes, content checks. */
export async function verify(dir,{env=process.env,secret}={}){
  const problems=[];
  const {manifest,key}=openManifest(dir,{env,secret});
  const names=new Set(manifest.components.map(c=>c.name));
  const required=[];
  if(manifest.categories.includes('db')) required.push('db/schema-app.sql','db/schema-managed.sql','db/managed-policies.sql','db/data.sql','db/inventory.json');
  if(manifest.categories.includes('storage')) required.push('storage/objects.jsonl','storage/index.json');
  if(manifest.categories.includes('edge')) required.push('supabase/edge-functions.jsonl','supabase/secret-names.json');
  if(manifest.categories.includes('cloudflare')) required.push('cloudflare/config.json');
  if(manifest.profile==='full') for(const c of FULL_CATEGORIES) if(!manifest.categories.includes(c)) problems.push('category missing: '+c);
  if(manifest.categories.includes('repos')&&![...names].some(n=>n.startsWith('repos/'))) problems.push('no repository bundle');
  for(const r of required) if(!names.has(r)) problems.push('component missing: '+r);
  let index=null;
  for(const c of manifest.components){
    const path=join(dir,c.file);
    if(!resolve(path).startsWith(resolve(dir)+sep)||!existsSync(path)){problems.push(c.name+': file missing');continue;}
    if(statSync(path).size!==c.cipher_bytes){problems.push(c.name+': size mismatch');continue;}
    if(await fileSha256(path)!==c.cipher_sha256){problems.push(c.name+': SHA-256 mismatch');continue;}
    try{
      const opts={root:key,backupId:manifest.backup_id,component:c.name};
      if(c.name==='storage/index.json'){
        const r=await decryptToBuffer(path,opts);index=JSON.parse(r.buffer.toString());
        if(r.plain_sha256!==c.plain_sha256) problems.push(c.name+': plaintext SHA-256 mismatch');
      }else{
        const r=await decryptComponent(path,null,opts);
        if(r.plain_sha256!==c.plain_sha256||r.plain_bytes!==c.plain_bytes) problems.push(c.name+': plaintext SHA-256 mismatch');
      }
    }catch(e){problems.push(c.name+': '+safeMessage(e));}
  }
  if(index&&names.has('storage/objects.jsonl')&&!problems.some(p=>p.startsWith('storage/'))){
    const c=manifest.components.find(x=>x.name==='storage/objects.jsonl');
    const seen=new Map();
    const sink=lineSink(line=>{const o=JSON.parse(line);const b=Buffer.from(o.data,'base64');
      if(sha256(b)!==o.sha256||b.length!==o.size) problems.push('storage object hash mismatch');seen.set(o.bucket+'/'+o.name,o.sha256);});
    await decryptComponent(join(dir,c.file),sink,{root:key,backupId:manifest.backup_id,component:c.name});
    for(const o of index) if(seen.get(o.bucket+'/'+o.name)!==o.sha256) problems.push('storage object missing or different: '+o.bucket);
    if(seen.size!==index.length) problems.push('storage object count mismatch');
  }
  return {ok:problems.length===0,backup_id:manifest.backup_id,kind:manifest.kind,components:manifest.components.length,problems};
}
function lineSink(onLine){
  let rest='';
  return new Writable({
    write(c,_e,cb){try{rest+=c.toString();let i;while((i=rest.indexOf('\n'))>=0){const l=rest.slice(0,i);rest=rest.slice(i+1);if(l)onLine(l);}cb();}catch(e){cb(e);}},
    final(cb){try{if(rest)onLine(rest);cb();}catch(e){cb(e);}},
  });
}

// ---------- restore ----------
function assertOutsideGit(dir){
  const target=resolve(dir);
  if(insideGitRepository(join(target,'x'))) throw fail('OUT_IN_GIT','Refusing to restore inside a git repository.');
  return target;
}
/** Decrypts every component into an isolated folder (0700). Storage objects become files. */
export async function restoreFiles(dir,out,{env=process.env,secret}={}){
  const check=await verify(dir,{env,secret});
  if(!check.ok) throw fail('VERIFY','Backup verification failed: '+check.problems.join('; '));
  const {manifest,key}=openManifest(dir,{env,secret});
  const target=assertOutsideGit(out);
  if(existsSync(target)&&readdirSync(target).length) throw fail('NOT_EMPTY','Restore folder must be new or empty.');
  mkdirSync(target,{recursive:true,mode:0o700});
  let objects=0;
  for(const c of manifest.components){
    const opts={root:key,backupId:manifest.backup_id,component:c.name};
    if(c.name==='storage/objects.jsonl'){
      await decryptComponent(join(dir,c.file),lineSink(line=>{
        const o=JSON.parse(line),file=resolve(target,'storage',o.bucket,o.name);
        if(!file.startsWith(join(target,'storage')+sep)) throw fail('UNSAFE','Unsafe object path in backup.');
        mkdirSync(dirname(file),{recursive:true,mode:0o700});
        const b=Buffer.from(o.data,'base64');
        if(sha256(b)!==o.sha256) throw fail('INTEGRITY','Storage object hash mismatch.');
        writeFileSync(file,b,{mode:0o600,flag:'wx'});objects++;
      }),opts);
      continue;
    }
    const file=resolve(target,c.name);
    if(!file.startsWith(target+sep)) throw fail('UNSAFE','Unsafe component name.');
    mkdirSync(dirname(file),{recursive:true,mode:0o700});
    await decryptToFile(join(dir,c.file),file,opts);
  }
  for(const c of manifest.components.filter(x=>x.name.startsWith('repos/'))){
    const heads=await capture('git',['bundle','list-heads',resolve(target,c.name)]);
    if(c.meta?.head&&!heads.includes(c.meta.head)) throw fail('INTEGRITY','Repository bundle does not contain the recorded HEAD.');
  }
  return {ok:true,backup_id:manifest.backup_id,components:manifest.components.length,storage_objects:objects,out:target};
}
/** Refuses the backup source, production-like hosts and non-empty targets. */
export async function assertIsolatedTarget(targetUrl,manifest,{allowRemote=false,ticket}={}){
  const {env,host}=pgEnv(targetUrl);
  const h=host.toLowerCase(),local=isLoopback(h)||h.startsWith('/');
  // Same database, or (for any non-local host) the same server as the backup source: always refused.
  if(manifest.source?.db_sha256&&dbFingerprint(env)===manifest.source.db_sha256) throw fail('PRODUCTION','Refusing to restore over the backup source database.');
  if(!local&&manifest.source?.db_host_sha256&&sha256Text(h)===manifest.source.db_host_sha256) throw fail('PRODUCTION','Refusing to restore over the backup source database.');
  if(!local&&!(allowRemote&&ticket)) throw fail('REMOTE','Restore target is not local: use an isolated local database, or --allow-remote-target with --ticket for an authorized non-production project.');
  const tables=Number((await capture('psql',['-X','-A','-t','-c',"select count(*) from pg_tables where schemaname not in ('pg_catalog','information_schema')"],{env})).trim());
  if(tables>0&&!local) throw fail('NOT_EMPTY','Remote restore target must be empty.');
  const appTables=Number((await capture('psql',['-X','-A','-t','-c',"select count(*) from pg_tables where schemaname='public'"],{env})).trim());
  if(appTables>0) throw fail('NOT_EMPTY','Restore target already contains application tables: restore only into an empty database.');
  return env;
}
export async function restoreDb(dir,targetUrl,{env=process.env,secret,withManagedSchema=false,precreateRoles=false,allowRemote=false,ticket}={}){
  const {manifest,key}=openManifest(dir,{env,secret});
  const check=await verify(dir,{env,secret});
  if(!check.ok) throw fail('VERIFY','Backup verification failed: '+check.problems.join('; '));
  const pg=await assertIsolatedTarget(targetUrl,manifest,{allowRemote,ticket});
  const tmp=assertOutsideGit(join(dirname(resolve(dir)),'.restore-'+manifest.backup_id+'-'+randomBytes(4).toString('hex')));
  mkdirSync(tmp,{recursive:true,mode:0o700});
  try{
    const file=name=>{const c=manifest.components.find(x=>x.name===name);if(!c)throw fail('INCOMPLETE',name+' missing');return c;};
    const parts=['schema-app','managed-policies','data',...(withManagedSchema?['schema-managed']:[])];
    for(const p of parts){const c=file('db/'+p+'.sql');await decryptToFile(join(dir,c.file),join(tmp,p+'.sql'),{root:key,backupId:manifest.backup_id,component:c.name});}
    // Schemas may already exist on the target (public, supabase_migrations on any Supabase project).
    for(const p of ['schema-app','schema-managed']) if(existsSync(join(tmp,p+'.sql')))
      writeFileSync(join(tmp,p+'.sql'),readFileSync(join(tmp,p+'.sql'),'utf8').replace(/^CREATE SCHEMA ([^;\n]+);$/gm,'CREATE SCHEMA IF NOT EXISTS $1;')
        // Policies on platform tables may call application functions: they are re-created from managed-policies.sql after the app schema.
        .replace(p==='schema-managed'?/^CREATE POLICY [\s\S]*?;\n/gm:/$^/,''));
    const roles=precreateRoles?ROLES.map(r=>`do $$ begin if not exists (select 1 from pg_roles where rolname='${r}') then create role ${r} nologin; end if; end $$;`).join('\n')
      +'\n'+(manifest.source?.extensions??[]).map(x=>`do $$ begin create extension if not exists "${String(x).replace(/"/g,'')}"; exception when others then raise notice 'extension % not available', '${String(x).replace(/'/g,'')}'; end $$;`).join('\n'):'';
    const inc=f=>`\\i '${join(tmp,f).replace(/'/g,"''")}'`;
    const script=['\\set ON_ERROR_STOP 1','begin;',roles,
      withManagedSchema?inc('schema-managed.sql'):'',
      inc('schema-app.sql'),inc('managed-policies.sql'),
      'set session_replication_role = replica;',
      `\\i '${join(tmp,'data.sql').replace(/'/g,"''")}'`,
      'set session_replication_role = origin;','commit;'].join('\n')+'\n';
    await capture('psql',['-X','-q','-v','ON_ERROR_STOP=1','-f','-'],{env:pg,stdin:script});
    const inv=file('db/inventory.json');
    const expected=JSON.parse((await decryptToBuffer(join(dir,inv.file),{root:key,backupId:manifest.backup_id,component:inv.name})).buffer.toString());
    const app=manifest.source?.app_schemas??DEFAULT_APP_SCHEMAS,managed=manifest.source?.managed_schemas??MANAGED_SCHEMAS;
    const actual=await psqlJson(pg,INVENTORY_SQL(withManagedSchema?[...app,...managed]:app));
    return {...compareInventory(expected,actual,{managed:withManagedSchema}),backup_id:manifest.backup_id};
  }finally{rmSync(tmp,{recursive:true,force:true});}
}
/** Compares row counts, row MD5, RLS flag and policy count table by table. */
export function compareInventory(expected,actual,{managed=true}={}){
  const excluded=new Set(expected.excluded_data??EXCLUDED_DATA),problems=[];
  const byKey=new Map(actual.map(t=>[t.schema+'.'+t.table,t]));
  let tables=0,rows=0;
  for(const t of expected.tables){
    const k=t.schema+'.'+t.table;
    if(!managed&&MANAGED_SCHEMAS.includes(t.schema)) continue;
    const a=byKey.get(k);
    if(!a){problems.push(k+': table missing');continue;}
    tables++;
    if(excluded.has(k)){if(Number(a.rows)!==0)problems.push(k+': excluded table not empty');continue;}
    if(Number(a.rows)!==Number(t.rows)) problems.push(k+': rows '+a.rows+' != '+t.rows);
    else if(a.md5!==t.md5) problems.push(k+': content checksum differs');
    if(a.rls!==t.rls) problems.push(k+': RLS flag differs');
    if(Number(a.policies)!==Number(t.policies)) problems.push(k+': policies differ');
    rows+=Number(a.rows);
  }
  return {ok:problems.length===0,tables,rows,problems};
}
/** Uploads objects into an authorized non-production project; never overwrites different content. */
export async function restoreStorage(dir,targetUrl,{env=process.env,secret,ticket,replaceMissing=false,fetchImpl=fetch}={}){
  if(!ticket) throw fail('TICKET','restore-storage requires --ticket.');
  const {manifest,key}=openManifest(dir,{env,secret});
  const base=supabaseBase(targetUrl);
  const ref=base.hostname.split('.')[0];
  if(manifest.source?.project_ref_sha256&&sha256Text(ref)===manifest.source.project_ref_sha256) throw fail('PRODUCTION','Refusing to restore Storage over the backup source project.');
  const k=env.LTS_DR_TARGET_SERVICE_KEY;
  if(!k) throw fail('CONFIG','Set LTS_DR_TARGET_SERVICE_KEY for the target project.');
  const headers={apikey:k,...(k.startsWith('eyJ')?{Authorization:'Bearer '+k}:{})};
  const c=manifest.components.find(x=>x.name==='storage/objects.jsonl');
  if(!c) throw fail('INCOMPLETE','No Storage component in this backup.');
  const objects=[];
  await decryptComponent(join(dir,c.file),lineSink(l=>objects.push(JSON.parse(l))),{root:key,backupId:manifest.backup_id,component:c.name});
  const result={uploaded:0,present:0,replaced:0,conflicts:0};
  for(const o of objects){
    const body=Buffer.from(o.data,'base64'),url=new URL(objectPath(o.bucket,o.name),base);
    const send=upsert=>fetchImpl(url,{method:'POST',headers:{...headers,'content-type':o.mimetype||'application/octet-stream','x-upsert':upsert?'true':'false'},body,redirect:'error'});
    const r=await send(false);
    if(r.ok){result.uploaded++;continue;}
    if(![400,409].includes(r.status)) throw fail('HTTP','Upload failed (HTTP '+r.status+')');
    const existing=await fetchImpl(url,{headers,redirect:'error'});
    if(existing.ok){
      if(sha256(Buffer.from(await existing.arrayBuffer()))===o.sha256) result.present++; else result.conflicts++;
    }else if(replaceMissing){
      const again=await send(true);if(!again.ok)throw fail('HTTP','Upload failed (HTTP '+again.status+')');result.replaced++;
    }else result.conflicts++;
  }
  return {ok:result.conflicts===0,...result,objects:objects.length};
}
/** Monthly drill: verify, decrypt to an isolated folder, restore into an isolated DB, cross-check documents. */
export async function drill(dir,targetUrl,{env=process.env,secret,workDir}={}){
  const out=join(workDir?resolve(workDir):dirname(resolve(dir)),'.drill-'+readManifest(dir).backup_id+'-'+randomBytes(4).toString('hex'));
  try{
    const files=await restoreFiles(dir,out,{env,secret});
    const db=await restoreDb(dir,targetUrl,{env,secret,withManagedSchema:true,precreateRoles:true});
    const problems=[...db.problems];
    const {env:pg}=pgEnv(targetUrl);
    const docs=[];
    for(const [bucket,table] of [['lts-payroll-private','lts_payroll_documents'],['lts-driver-personal-private','lts_driver_personal_documents']]){
      const exists=(await capture('psql',['-X','-A','-t','-c',`select to_regclass('public.${table}') is not null`],{env:pg})).trim()==='t';
      if(exists) docs.push(...await psqlJson(pg,`select coalesce(json_agg(json_build_object('b','${bucket}','p',object_path,'h',sha256_hex,'s',file_size)),'[]') from public.${table}`));
    }
    for(const d of docs){
      const f=join(out,'storage',d.b,d.p);
      if(!existsSync(f)){problems.push('document file missing after restore');continue;}
      const b=readFileSync(f);
      if(sha256(b)!==d.h||b.length!==Number(d.s)) problems.push('document hash differs after restore');
    }
    const auth=await psqlJson(pg,`select json_build_object('users',(select count(*) from auth.users),'identities',(select count(*) from auth.identities),
      'with_password',(select count(*) from auth.users where encrypted_password is not null and encrypted_password<>''))`).catch(()=>null);
    if(!auth) problems.push('auth schema not restored');
    return {ok:problems.length===0,backup_id:files.backup_id,tables:db.tables,rows:db.rows,storage_objects:files.storage_objects,
      documents_checked:docs.length,auth_users:auth?.users??0,problems};
  }finally{rmSync(out,{recursive:true,force:true});}
}

// ---------- retention (proposal only; never deletes) ----------
const isoWeek=d=>{const t=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()));const day=t.getUTCDay()||7;t.setUTCDate(t.getUTCDate()+4-day);
  const y=new Date(Date.UTC(t.getUTCFullYear(),0,1));return t.getUTCFullYear()+'-W'+String(Math.ceil(((t-y)/864e5+1)/7)).padStart(2,'0');};
/** GFS: latest daily backup of each of the 7 most recent days, plus latest of each of the 4 most recent ISO weeks. */
export function retentionPlan(backups,{now=new Date(),daily=7,weekly=4,reviewDays=90}={}){
  const sorted=[...backups].sort((a,b)=>b.created_at.localeCompare(a.created_at));
  const scheduled=sorted.filter(b=>b.kind==='daily');
  const keep=new Map(),days=new Map(),weeks=new Map();
  for(const b of scheduled){const d=b.created_at.slice(0,10);if(!days.has(d)&&days.size<daily)days.set(d,b.backup_id);}
  for(const b of scheduled){const w=isoWeek(new Date(b.created_at));if(!weeks.has(w)&&weeks.size<weekly)weeks.set(w,b.backup_id);}
  for(const id of days.values()) keep.set(id,'daily');
  for(const id of weeks.values()) keep.set(id,keep.has(id)?'daily+weekly':'weekly');
  const expire=scheduled.filter(b=>!keep.has(b.backup_id)).map(b=>b.backup_id);
  const review=sorted.filter(b=>b.kind!=='daily'&&(now-new Date(b.created_at))/864e5>reviewDays).map(b=>b.backup_id);
  const others=sorted.filter(b=>b.kind!=='daily').map(b=>b.backup_id);
  return {keep:[...keep].map(([id,why])=>({backup_id:id,why})),expire,review,kept_manual:others};
}
export function listBackups(root){
  const dir=resolve(root);
  if(!existsSync(dir)) return [];
  return readdirSync(dir).filter(n=>ID.test(n)&&existsSync(join(dir,n,'manifest.json'))).map(n=>{
    const m=readManifest(join(dir,n));return {backup_id:m.backup_id,kind:m.kind,created_at:m.created_at};
  });
}
export function retention(root,{apply=false,ticket,now=new Date()}={}){
  const p=retentionPlan(listBackups(root),{now});
  if(!apply) return {applied:false,...p};
  if(!ticket) throw fail('TICKET','Applying retention requires --ticket from the owner.');
  const hold=join(resolve(root),'_scaduti');
  mkdirSync(hold,{recursive:true,mode:0o700});
  for(const id of p.expire) renameSync(join(resolve(root),id),join(hold,id));
  return {applied:true,moved_to:'_scaduti',ticket,...p};
}

// ---------- register and status ----------
export function register(root,entry){
  const dir=resolve(root);mkdirSync(dir,{recursive:true,mode:0o700});
  const line={ts:new Date().toISOString(),...entry};
  if(line.error) line.error=safeMessage(line.error);
  appendFileSync(join(dir,REGISTER),JSON.stringify(line)+'\n',{mode:0o600});
  return line;
}
export function status(root,{now=new Date(),maxBackupAgeHours=26,maxDrillAgeDays=35}={}){
  const file=join(resolve(root),REGISTER);
  const rows=existsSync(file)?readFileSync(file,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l);}catch{return null;}}).filter(Boolean):[];
  const last=(action,outcome)=>rows.filter(r=>r.action===action&&(!outcome||r.outcome===outcome)).at(-1);
  const lastBackup=last('backup','PASS'),lastDrill=last('drill','PASS'),lastAny=last('backup');
  const problems=[];
  if(!lastBackup) problems.push('no successful backup recorded');
  else if((now-new Date(lastBackup.ts))/36e5>maxBackupAgeHours) problems.push('last successful backup older than '+maxBackupAgeHours+'h');
  if(lastAny?.outcome==='FAIL') problems.push('last backup attempt failed');
  if(!lastDrill) problems.push('no successful restore drill recorded');
  else if((now-new Date(lastDrill.ts))/864e5>maxDrillAgeDays) problems.push('last restore drill older than '+maxDrillAgeDays+' days');
  return {ok:problems.length===0,last_backup:lastBackup?.ts??null,last_drill:lastDrill?.ts??null,failures:rows.filter(r=>r.outcome==='FAIL').length,problems};
}

// ---------- CLI ----------
export function parseArgs(argv){
  const [command,...rest]=argv,opts={repos:[]};
  for(let i=0;i<rest.length;i++){
    const a=rest[i];
    if(!a.startsWith('--')) throw fail('USAGE','Unexpected argument.');
    const k=a.slice(2);
    if(['apply','with-managed-schema','precreate-roles','allow-remote-target','replace-missing'].includes(k)){opts[k]=true;continue;}
    const v=rest[++i];
    if(v===undefined) throw fail('USAGE','Missing value for '+a);
    if(k==='repo') opts.repos.push(v); else opts[k]=v;
  }
  return {command,opts};
}
async function main(argv){
  const {command,opts:o}=parseArgs(argv);
  const need=(...names)=>{for(const n of names) if(!o[n]) throw fail('USAGE','Missing --'+n);};
  const started=Date.now();
  const regRoot=o.root??(o.backup?dirname(resolve(o.backup)):null);
  try{
    let r;
    if(command==='keygen'){need('out');r=generateKeyFile(o.out);}
    else if(command==='backup'){need('root','kind');r=await backup({root:o.root,kind:o.kind,reason:o.reason,label:o.label,profile:o.profile??'full',cloudflareExport:o['cloudflare-export'],repos:o.repos});}
    else if(command==='verify'){need('backup');r=await verify(o.backup);}
    else if(command==='restore'){need('backup','out');r=await restoreFiles(o.backup,o.out);}
    else if(command==='restore-db'){need('backup','target-url');r=await restoreDb(o.backup,o['target-url'],{withManagedSchema:!!o['with-managed-schema'],precreateRoles:!!o['precreate-roles'],allowRemote:!!o['allow-remote-target'],ticket:o.ticket});}
    else if(command==='restore-storage'){need('backup','target-url');r=await restoreStorage(o.backup,o['target-url'],{ticket:o.ticket,replaceMissing:!!o['replace-missing']});}
    else if(command==='drill'){need('backup','target-url');r=await drill(o.backup,o['target-url']);}
    else if(command==='retention'){need('root');r=retention(o.root,{apply:!!o.apply,ticket:o.ticket});}
    else if(command==='status'){need('root');r=status(o.root,{maxBackupAgeHours:Number(o['max-backup-age-hours']??26),maxDrillAgeDays:Number(o['max-drill-age-days']??35)});}
    else throw fail('USAGE','Commands: keygen, backup, verify, restore, restore-db, restore-storage, drill, retention, status (see the header of this file).');
    const outcome=r.ok===false?'FAIL':'PASS';
    if(regRoot&&!['status','keygen'].includes(command)&&existsSync(resolve(regRoot)))
      register(regRoot,{action:command,outcome,backup_id:r.backup_id??null,kind:o.kind??r.kind??null,duration_ms:Date.now()-started,
        components:r.components??null,bytes:r.bytes??null,problems:r.problems?.length??0});
    console.log(JSON.stringify({outcome,...r,problems:r.problems?.slice(0,20)}));
    return r.ok===false?(command==='status'?3:2):0;
  }catch(e){
    const msg=safeMessage(e);
    if(regRoot&&command!=='status'&&command!=='keygen'&&!insideGitRepository(join(resolve(regRoot),'x'))){try{register(regRoot,{action:command,outcome:'FAIL',kind:o.kind??null,duration_ms:Date.now()-started,error_code:e.code??'ERROR',error:msg});}catch{}}
    console.error('lts-dr: FAIL '+(e.code?'['+e.code+'] ':'')+msg);
    return 1;
  }
}
if(import.meta.url===pathToFileURL(process.argv[1]||'').href) process.exitCode=await main(process.argv.slice(2));
export {main};
