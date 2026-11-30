import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {canonicalJson,exportDevicePublicJwk,generateDeviceKeyPair,hashRequestData,
 publicKeyThumbprint,sha256Hex,signDeviceProof,verifyDeviceProof} from '../security-protocol.mjs';
import {createSecurityHandler} from '../supabase/functions/lts-security-center/security-handler.mjs';
import {verifyReleaseFiles,verifyReleaseSignature} from '../release-integrity.mjs';

const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
const SA='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',SB='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MFA='33333333-3333-4333-8333-333333333333';
const ORIGIN='https://pasqualemilano0-rgb.github.io',RELEASE='anti-clone-v1-candidate';
const b64=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const token=(user,session,aal='aal2')=>b64({alg:'none'})+'.'+b64({sub:user,session_id:session,aal})+'.'+'x'.repeat(64);
const TA=token(A,SA),TB=token(B,SB,'aal1');

test('device proof uses a non-exportable P-256 key and binds every signed field',async()=>{
 const pair=await generateDeviceKeyPair(),jwk=await exportDevicePublicJwk(pair.publicKey);
 assert.equal(pair.privateKey.extractable,false);
 await assert.rejects(crypto.subtle.exportKey('jwk',pair.privateKey));
 assert.match(await publicKeyThumbprint(jwk),/^[0-9a-f]{64}$/);
 const data={z:1,a:{two:true,one:'x'}},bodyHash=await hashRequestData('heartbeat',data);
 assert.equal(bodyHash,await hashRequestData('heartbeat',{a:{one:'x',two:true},z:1}));
 const fields={installationId:'44444444-4444-4444-8444-444444444444',sessionId:SA,
  purpose:'heartbeat',timestamp:Math.floor(Date.now()/1000),nonce:'n'.repeat(43),bodyHash,releaseId:RELEASE};
 const signature=await signDeviceProof(pair.privateKey,fields);
 assert.equal(await verifyDeviceProof(jwk,fields,signature),true);
 assert.equal(await verifyDeviceProof(jwk,{...fields,bodyHash:'0'.repeat(64)},signature),false);
 assert.equal(await verifyDeviceProof(jwk,{...fields,sessionId:SB},signature),false);
});

function fixture(mode='shadow'){
 const rows={
  lts_release_flags:[
   {name:'LTS_SECURITY_DEVICE_BINDING_MODE',value:mode},
   {name:'LTS_SECURITY_PASSKEY_MODE',value:'off'},
   {name:'LTS_SECURITY_RELEASE_SIGNATURE_MODE',value:'off'}],
  lts_account_access:[{user_id:A,role:'admin',enabled:true,removed_at:null},{user_id:B,role:'driver',enabled:true,removed_at:null}],
  lts_security_installations:[],lts_security_nonces:[],lts_security_events:[],lts_security_authorized_releases:[]
 };
 const users=new Map([[TA,A],[TB,B]]),sessions=new Set([SA,SB]);
 class Query{
  constructor(name){this.name=name;this.filters=[];this.op='select';this.payload=null;}
  select(){this.returning=true;return this;}
  insert(value){this.op='insert';this.payload=Array.isArray(value)?value:[value];return this;}
  update(value){this.op='update';this.payload=value;return this;}
  delete(){this.op='delete';return this;}
  eq(key,value){this.filters.push(row=>row[key]===value);return this;}
  is(key,value){this.filters.push(row=>row[key]===value);return this;}
  in(key,values){this.filters.push(row=>values.includes(row[key]));return this;}
  limit(){return this;}
  maybeSingle(){return Promise.resolve(this.run(true));}
  single(){return Promise.resolve(this.run(true));}
  then(ok,bad){return Promise.resolve(this.run(false)).then(ok,bad);}
  run(one){
   const table=rows[this.name];if(!table)return {data:null,error:{message:'missing table'}};
   const matches=row=>this.filters.every(filter=>filter(row));
   // Model the database trigger contract in this synthetic handler fixture.
   // This is not a substitute for two real concurrent PostgreSQL transactions.
   if(this.name==='lts_security_installations'&&['insert','update'].includes(this.op)){
    const candidates=this.op==='insert'?this.payload:table.filter(matches).map(row=>({...row,...this.payload}));
    const bindingWrite=this.op==='insert'||['owner_id','session_id','public_key_jwk','public_key_thumbprint'].some(key=>Object.hasOwn(this.payload,key));
    if(bindingWrite){
     const bindingMode=rows.lts_release_flags.find(row=>row.name==='LTS_SECURITY_DEVICE_BINDING_MODE')?.value;
     if(!['shadow','enforce'].includes(bindingMode))return {data:null,error:{code:'23514'}};
     if(bindingMode==='enforce'&&candidates.some(candidate=>table.some(row=>row.owner_id===candidate.owner_id&&row.session_id===candidate.session_id&&!row.revoked_at&&row.id!==candidate.id)))return {data:null,error:{code:'23505'}};
    }
   }
   if(this.op==='insert'){
    const created=this.payload.map(value=>{const row={...value};
     if(this.name==='lts_security_installations')Object.assign(row,{id:row.id||crypto.randomUUID(),created_at:row.created_at||new Date().toISOString(),last_seen_at:row.last_seen_at||new Date().toISOString(),revoked_at:null});
     if(this.name==='lts_security_events')row.id=table.length+1;
     table.push(row);return row;});
    return {data:one?created[0]:created,error:null};
   }
   const selected=table.filter(matches);
   if(this.op==='update')for(const row of selected)Object.assign(row,this.payload);
   if(this.op==='delete')for(const row of selected)rows[this.name].splice(rows[this.name].indexOf(row),1);
   return {data:one?(selected[0]||null):selected,error:null};
  }
 }
 const db={
  from:name=>new Query(name),
  rpc:async(name,args={})=>{
   if(name==='lts_session_is_active')return {data:sessions.has(args.p_session_id)&&
     ((args.p_user_id===A&&args.p_session_id===SA)||(args.p_user_id===B&&args.p_session_id===SB)),error:null};
   if(name==='lts_admin_verified_totp_factor')return {data:args.p_user_id===A?MFA:null,error:null};
   if(name==='lts_auth_take_attempt')return {data:args.p_max_attempts>=1&&args.p_max_attempts<=100,error:null};
   if(name==='lts_security_consume_nonce'){
    const nonce=rows.lts_security_nonces.find(row=>row.nonce_hash===args.p_nonce_hash&&row.owner_id===args.p_owner_id&&
     row.session_id===args.p_session_id&&row.installation_id===args.p_installation_id&&row.purpose===args.p_purpose&&
     row.body_hash===args.p_body_hash&&!row.consumed_at&&new Date(row.expires_at)>new Date());
    if(!nonce)return {data:false,error:null};nonce.consumed_at=new Date().toISOString();return {data:true,error:null};
   }
   if(name==='lts_security_admin_snapshot')return {data:{generatedAt:new Date().toISOString(),installations:rows.lts_security_installations,
    sessions:[...sessions].map(id=>({id})),events:rows.lts_security_events,authorizedReleases:rows.lts_security_authorized_releases,
    policy:{deviceBindingMode:mode,passkeyMode:'off',releaseSignatureMode:'off'}},error:null};
   if(name==='lts_security_revoke_session'){
    const existed=sessions.delete(args.p_session_id);return {data:existed,error:null};
   }
   return {data:null,error:{message:'unexpected rpc '+name}};
  }
 };
 const auth={auth:{getUser:async jwt=>users.has(jwt)?{data:{user:{id:users.get(jwt)}},error:null}:{data:null,error:{message:'bad'}}}};
 const handler=createSecurityHandler({getClients:()=>({auth,db}),allowedOrigin:ORIGIN});
 async function call(jwt,payload){
  const response=await handler(new Request('https://edge.test/',{method:'POST',headers:{Origin:ORIGIN,
   Authorization:'Bearer '+jwt,'Content-Type':'application/json'},body:JSON.stringify(payload)}));
  return {status:response.status,data:await response.json()};
 }
 return {rows,call,sessions};
}
async function register(env,jwt,pair,label='Device'){
 const publicKeyJwk=await exportDevicePublicJwk(pair.publicKey);
 const response=await env.call(jwt,{action:'register',releaseId:RELEASE,publicKeyJwk,label,platform:'Synthetic'});
 assert.equal(response.status,201,JSON.stringify(response.data));return response.data.installation.id;
}
async function protectedCall(env,jwt,pair,sessionId,installationId,action,data={}){
 const bodyHash=await hashRequestData(action,data);
 const challenge=await env.call(jwt,{action:'challenge',installationId,purpose:action,bodyHash});
 assert.equal(challenge.status,200,JSON.stringify(challenge.data));
 const fields={installationId,sessionId,purpose:action,timestamp:challenge.data.serverTime,
  nonce:challenge.data.nonce,bodyHash,releaseId:RELEASE};
 const signature=await signDeviceProof(pair.privateKey,fields);
 const payload={action,data,proof:{...fields,signature}};
 return {payload,response:await env.call(jwt,payload)};
}

test('server consumes a signed nonce once, rejects replay/tampering and isolates accounts',async()=>{
 const env=fixture(),pairA=await generateDeviceKeyPair(),pairB=await generateDeviceKeyPair();
 const installA=await register(env,TA,pairA),installB=await register(env,TB,pairB);
 assert.equal((await env.call(TB,{action:'challenge',installationId:installA,purpose:'heartbeat',bodyHash:'0'.repeat(64)})).status,403);
 const first=await protectedCall(env,TA,pairA,SA,installA,'heartbeat',{});
 assert.equal(first.response.status,200);
 assert.equal((await env.call(TA,first.payload)).status,409,'same nonce must be rejected');
 const altered={...first.payload,data:{counter:2}};
 assert.equal((await env.call(TA,altered)).status,400,'unexpected or changed data cannot reach proof verification');
 const revoke=await protectedCall(env,TA,pairA,SA,installA,'revoke-installation',{installationId:installB});
 assert.equal(revoke.response.status,200);
 assert.ok(env.rows.lts_security_installations.find(row=>row.id===installB).revoked_at);
 assert.equal((await env.call(TB,{action:'challenge',installationId:installB,purpose:'heartbeat',bodyHash:'0'.repeat(64)})).status,403);
 assert.ok(env.rows.lts_security_events.some(row=>row.event_type==='replay_rejected'));
});

test('shadow is reversible, while enforce requires proof and an authorized signed release',async()=>{
 const shadow=fixture('shadow');
 assert.equal((await shadow.call(TA,{action:'snapshot',data:{}})).status,200,'shadow permits transition but records missing proof');
 assert.ok(shadow.rows.lts_security_events.some(row=>row.event_type==='device_proof_missing'));
 const enforce=fixture('enforce'),pair=await generateDeviceKeyPair(),id=await register(enforce,TA,pair);
 assert.equal((await enforce.call(TA,{action:'snapshot',data:{}})).status,428);
 const attempted=await protectedCall(enforce,TA,pair,SA,id,'snapshot',{});
 assert.equal(attempted.response.status,426,'unregistered release must fail closed');
});

test('release verifier detects signature and component tampering without embedding a private key',async()=>{
 const keys=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
 const publicJwk=await crypto.subtle.exportKey('jwk',keys.publicKey);
 const bytes=new TextEncoder().encode('official component');
 const manifest={releaseId:'release-1',issuedAt:1,files:{'app.mjs':await sha256Hex(bytes)}};
 const signature=Buffer.from(await crypto.subtle.sign({name:'Ed25519'},keys.privateKey,
  new TextEncoder().encode(canonicalJson(manifest)))).toString('base64url');
 assert.equal(await verifyReleaseSignature(manifest,signature,publicJwk),true);
 assert.equal(await verifyReleaseSignature({...manifest,releaseId:'clone'},signature,publicJwk),false);
 const ok=await verifyReleaseFiles(manifest,{baseUrl:'https://official.test/',fetchImpl:async()=>new Response(bytes)});
 assert.equal(ok.valid,true);
 const bad=await verifyReleaseFiles(manifest,{baseUrl:'https://official.test/',fetchImpl:async()=>new Response('tampered')});
 assert.equal(bad.valid,false);
});

test('migration is server-only, rollback is non-destructive and protocol copies stay identical',()=>{
 const migration=readFileSync(new URL('../supabase/migrations/20261130113708_lts_security_anti_clone_v1.sql',import.meta.url),'utf8');
 const rollback=readFileSync(new URL('../supabase/rollback/20261130113708_lts_security_anti_clone_v1.down.sql',import.meta.url),'utf8');
 const browser=readFileSync(new URL('../security-protocol.mjs',import.meta.url),'utf8');
 const edge=readFileSync(new URL('../supabase/functions/_shared/security-protocol.mjs',import.meta.url),'utf8');
 assert.equal(edge,browser);
 for(const table of ['installations','nonces','events','authorized_releases'])
  assert.match(migration,new RegExp('alter table public[.]lts_security_'+table+' enable row level security'));
 assert.match(migration,/revoke all on function public[.]lts_security_consume_nonce[\s\S]+from public, anon, authenticated/);
 assert.match(migration,/grant execute on function public[.]lts_security_admin_snapshot\(\) to service_role/);
 assert.match(migration,/LTS_SECURITY_DEVICE_BINDING_MODE','off'/);
 assert.doesNotMatch(rollback,/\b(?:drop|delete|truncate)\b/i);
 assert.match(rollback,/set value='off'/);
});

test('migration is a single well-formed copy: no duplicated statements or truncated constraints',()=>{
 const migration=readFileSync(new URL('../supabase/migrations/20261130113708_lts_security_anti_clone_v1.sql',import.meta.url),'utf8');
 // A JavaScript String.replace with "$'" once re-inserted the remainder of the file.
 const once=[/create table if not exists public[.]lts_security_installations\b/g,
  /create or replace function public[.]lts_security_consume_nonce\(/g,
  /create or replace function public[.]lts_security_revoke_session\(/g,
  /create or replace function public[.]lts_security_admin_snapshot\(\)/g,
  /create or replace function public[.]lts_security_guard_installation_binding\(\)/g,
  /insert into public[.]lts_release_flags/g,/'generatedAt'/g];
 for(const pattern of once)assert.equal((migration.match(pattern)||[]).length,1,String(pattern));
 // Every quoted regular expression is closed and anchored on both ends.
 for(const line of migration.split('\n').filter(l=>/ ~ '\^/.test(l)))
  assert.match(line,/~ '\^[^']*\$'/,line.trim());
 assert.match(migration,/signature_base64url is not null and public_key_id is not null\s+and signature_base64url ~ '\^\[A-Za-z0-9_-\]\{80,200\}\$' and public_key_id ~ '\^\[A-Za-z0-9._-\]\{1,80\}\$'/);
});

test('Security Center UI only renders backend snapshots and transition stays disabled by default',()=>{
 const config=readFileSync(new URL('../runtime-config.mjs',import.meta.url),'utf8');
 const app=readFileSync(new URL('../app.mjs',import.meta.url),'utf8');
 const worker=readFileSync(new URL('../sw.js',import.meta.url),'utf8');
 const ui=readFileSync(new URL('../amministratore/security-center.mjs',import.meta.url),'utf8');
 const html=readFileSync(new URL('../amministratore/index.html',import.meta.url),'utf8');
 assert.match(config,/"security": \{\s*"enabled": false,\s*"mode": "off"/);
 assert.match(app,/deviceSecurity[.]heartbeat\(\)[.]catch\(\(\)=>\{\}\)/);
 for(const file of ['security-client.mjs','security-device-vault.mjs','security-protocol.mjs'])assert.match(worker,new RegExp(file.replace('.','[.]')));
 assert.match(ui,/client[.]adminSnapshot\(\)/);
 assert.match(ui,/client[.]heartbeat\(\)/);
 assert.doesNotMatch(ui,/innerHTML|insertAdjacentHTML|mock|demo/i);
 for(const id of ['security-installations','security-sessions','security-events','security-releases'])assert.match(html,new RegExp('id="'+id+'"'));
});

test('enforce accepts only one concurrent binding and keeps other accounts independent (synthetic trigger contract)',async()=>{
 const env=fixture('enforce'),a=await generateDeviceKeyPair(),b=await generateDeviceKeyPair(),c=await generateDeviceKeyPair();
 const payload=async pair=>({action:'register',releaseId:RELEASE,publicKeyJwk:await exportDevicePublicJwk(pair.publicKey)});
 const [pa,pb,pc]=await Promise.all([payload(a),payload(b),payload(c)]);
 const results=await Promise.all([env.call(TA,pa),env.call(TA,pb)]);
 assert.deepEqual(results.map(x=>x.status).sort(),[201,409]);
 assert.equal(env.rows.lts_security_installations.filter(row=>row.owner_id===A).length,1);
 const accepted=results[0].status===201?pa:pb;
 assert.equal((await env.call(TA,accepted)).status,201,'same key may register again');
 assert.equal((await env.call(TB,pc)).status,201);
});

test('registration database guard is transaction-scoped, invoker-only and active releases require non-null signature metadata',()=>{
 const migration=readFileSync(new URL('../supabase/migrations/20261130113708_lts_security_anti_clone_v1.sql',import.meta.url),'utf8');
 assert.match(migration,/signature_base64url is not null and public_key_id is not null/);
 assert.match(migration,/function public[.]lts_security_guard_installation_binding\(\)[\s\S]*?security invoker[\s\S]*?pg_catalog[.]pg_advisory_xact_lock/);
 assert.match(migration,/i[.]id is distinct from new[.]id/);
 assert.match(migration,/revoke all on function public[.]lts_security_guard_installation_binding\(\) from public, anon, authenticated/);
 assert.match(migration,/before insert or update of owner_id, session_id, public_key_jwk, public_key_thumbprint/);
});
