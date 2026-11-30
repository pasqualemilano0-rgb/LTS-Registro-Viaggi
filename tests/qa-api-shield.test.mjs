import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {handleCompanyTariffs,takeApiShieldLimit} from '../supabase/functions/lts-company-tariffs/tariff-handler.mjs';

globalThis.crypto??=webcrypto;
const A='123e4567-e89b-42d3-a456-426614174000', B='123e4567-e89b-42d3-a456-426614174001';
const SID='123e4567-e89b-42d3-a456-426614174002';
const FACTOR='123e4567-e89b-42d3-a456-426614174003';
const origin='https://pasqualemilano0-rgb.github.io';
const token=aal=>['test',Buffer.from(JSON.stringify({session_id:SID,aal})).toString('base64url'),'synthetic-signature'].join('.');
const rejectStatus=(promise,status)=>assert.rejects(promise,e=>e?.status===status);
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('quota uses existing RPC supported bounds, fixed window and account/action separation',async()=>{
 const calls=[],db={rpc:async(name,args)=>{calls.push({name,args});return {data:true,error:null};}};
 for(const [scope,id] of [['read',A],['read',A],['read',B],['write',A]])await takeApiShieldLimit(db,scope,id,webcrypto);
 assert.deepEqual(calls.map(x=>x.args.p_max_attempts),[100,100,100,40]);
 assert.ok(calls.every(x=>x.name==='lts_auth_take_attempt'&&x.args.p_window_seconds===60));
 assert.ok(calls.every(x=>/^[a-f0-9]{64}$/.test(x.args.p_subject_hash)));
 const hashes=calls.map(x=>x.args.p_subject_hash);
 assert.equal(hashes[0],hashes[1]);assert.equal(new Set(hashes).size,3);
 assert.ok(calls.every(x=>!JSON.stringify(x).includes(A)&&!JSON.stringify(x).includes(B)));
 await rejectStatus(takeApiShieldLimit(db,'unknown',A,webcrypto),503);
 await rejectStatus(takeApiShieldLimit(db,'read','not-an-account',webcrypto),503);
 assert.equal(calls.length,4);
});
test('parallel quota calls use the persistent RPC and reject excess or unavailable storage',async()=>{
 const counts=new Map();
 const db={rpc:async(_name,args)=>{
  const count=(counts.get(args.p_subject_hash)||0)+1;counts.set(args.p_subject_hash,count);
  return {data:count<=args.p_max_attempts,error:null};
 }};
 const results=await Promise.allSettled(Array.from({length:105},()=>takeApiShieldLimit(db,'read',A,webcrypto)));
 assert.equal(results.filter(x=>x.status==='fulfilled').length,100);
 assert.ok(results.filter(x=>x.status==='rejected').every(x=>x.reason.status===429));
 await takeApiShieldLimit(db,'read',B,webcrypto);
 await takeApiShieldLimit(db,'write',A,webcrypto);
 for(const rpc of [async()=>({data:null,error:{message:'do not disclose'}}),async()=>({data:'true'}),async()=>{throw Error('do not disclose')}])
  await rejectStatus(takeApiShieldLimit({rpc},'read',A,webcrypto),503);
});

function fixture({role='driver',session=true,allowed=true,rpcError=false,authenticated=true}={}){
 const calls=[],extras=['facchinaggioBilico','facchinaggioReefer','reefer','adr','pernotto','sabatoPorto','sabatoTrasferta','preOrario'];
 const admin={
  async rpc(name,args){
   calls.push(name);
   if(name==='lts_session_is_active')return {data:session,error:null};
   if(name==='lts_admin_verified_totp_factor')return {data:FACTOR,error:null};
   if(name==='lts_auth_take_attempt')return rpcError?{data:null,error:{message:'sensitive RPC detail'}}:{data:allowed,error:null};
   throw Error('unexpected RPC '+name);
  },
  from(table){
   calls.push(table);
   return {
    select(){return this},eq(){return this},order(){return this},
    async maybeSingle(){return {data:{user_id:A,role,enabled:true,removed_at:null},error:null}},
    async limit(){return {data:table==='lts_company_extra_rates'?extras.map(service_key=>({service_key,cents:null,revision:1})):[],error:null}}
   };
  }
 };
 const pair={admin,public:{auth:{getUser:async()=>authenticated?{data:{user:{id:A}},error:null}:{data:null,error:{message:'denied'}}}}};
 const call=(action='list',opts={})=>handleCompanyTariffs(new Request('https://unit.invalid/',{
  method:'POST',headers:{origin:opts.origin??origin,'content-type':'application/json',authorization:'Bearer '+token(opts.aal??'aal2')},body:JSON.stringify({action})
 }),{getClients:()=>pair});
 return {calls,call};
}
test('verified driver can read tariff catalog and limiter precedes catalog queries',async()=>{
 const f=fixture();const r=await f.call();
 assert.equal(r.status,200);assert.equal((await r.json()).extraRates.length,8);
 assert.ok(f.calls.indexOf('lts_session_is_active')<f.calls.indexOf('lts_auth_take_attempt'));
 assert.ok(f.calls.indexOf('lts_auth_take_attempt')<f.calls.indexOf('lts_company_tariffs'));
});
test('abuse receives 429, Retry-After, no-store and no catalog access',async()=>{
 const f=fixture({allowed:false});const r=await f.call();
 assert.equal(r.status,429);assert.equal(r.headers.get('retry-after'),'60');
 assert.match(r.headers.get('cache-control'),/no-store/);
 assert.equal(r.headers.get('access-control-allow-origin'),origin);
 assert.equal(f.calls.includes('lts_company_tariffs'),false);
});
test('rate store outage fails closed without disclosing details',async()=>{
 const f=fixture({rpcError:true});const r=await f.call();
 assert.equal(r.status,503);assert.doesNotMatch(await r.text(),/sensitive RPC detail/);
 assert.equal(f.calls.includes('lts_company_tariffs'),false);
});
test('invalid sessions, wrong origins, non-admin writes and missing admin MFA do not consume quota',async()=>{
 for(const [f,action,opts,status] of [
  [fixture({authenticated:false}),'list',{},401],
  [fixture({session:false}),'list',{},403],
  [fixture(),'list',{origin:'https://copy.invalid'},403],
  [fixture(),'save',{},403],
  [fixture({role:'admin'}),'save',{aal:'aal1'},428]
 ]){
  assert.equal((await f.call(action,opts)).status,status);
  assert.equal(f.calls.includes('lts_auth_take_attempt'),false);
 }
});
test('administrator writes share one quota and cannot proceed on denial',async()=>{
 for(const action of ['save','extra-save']){
  const f=fixture({role:'admin',allowed:false});
  assert.equal((await f.call(action)).status,429);
  assert.ok(f.calls.indexOf('lts_admin_verified_totp_factor')<f.calls.indexOf('lts_auth_take_attempt'));
  assert.equal(f.calls.includes('lts_company_tariffs'),false);
  assert.equal(f.calls.includes('lts_company_extra_rates'),false);
 }
});

test('CI scanner is version/checksum pinned, redacts output, scans fetched history and candidate, does not suppress findings',()=>{
 const s=read('scripts/security-gitleaks.sh'),conf=read('.gitleaks.toml'),ci=read('.github/workflows/ci-continuity-candidate.yml');
 assert.match(s,/gitleaks\/releases\/download\/v8\.30\.1\//);
 assert.match(s,/551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb/);
 assert.match(s,/sha256sum --check --status/);
 assert.match(s,/--redact=100/);assert.match(s,/--ignore-gitleaks-allow/);
 assert.match(s,/--log-opts='--all HEAD'/);
 assert.match(s,/git archive HEAD/);assert.match(s,/exit "\$failed"/);
 assert.doesNotMatch(s,/--baseline-path|--exit-code 0|cat "\$work\/scan\.log"/);
 assert.match(conf,/useDefault = true/);
 assert.match(conf,/lts-supabase-secret-key/);
 assert.doesNotMatch(conf,/disabledRules/);
 assert.match(ci,/bash scripts\/security-gitleaks\.sh/);
});

test('Gitleaks allowlists are limited to the public publishable key and one synthetic fixture',()=>{
 const conf=read('.gitleaks.toml');
 const blocks=conf.split(/^\[\[allowlists\]\]\s*$/m).slice(1);
 assert.equal(blocks.length,2);
 // No global/legacy allowlist, no stopwords, no commit-wide suppression.
 assert.doesNotMatch(conf,/^\[allowlist\]|stopwords|commits\s*=|disabledRules/m);
 // Privileged Supabase secrets can never be allowlisted.
 for(const block of blocks){
  assert.match(block,/targetRules = \["generic-api-key"\]/);
  assert.match(block,/regexTarget = "match"/);
  assert.doesNotMatch(block,/sb_secret|service_role|lts-supabase-secret-key/);
 }
 const [publishable,fixture]=blocks;
 assert.match(publishable,/regexes = \['''sb_publishable_\[A-Za-z0-9_-\]\{20,\}'''\]/);
 assert.doesNotMatch(publishable,/paths\s*=/);
 // Path allowlist only in AND with the exact synthetic literal.
 assert.match(fixture,/condition = "AND"/);
 assert.match(fixture,/paths = \['''\(\^\|\/\)tests\/\(driver-session-vault\|qa-api-shield\)\\\.test\\\.mjs\$'''\]/);
 assert.match(fixture,/regexes = \['''secret12345678'''\]/);
 assert.match(read('tests/driver-session-vault.test.mjs'),/refresh_token:'secret12345678'/);
});

test('scheduled Publisher failure stays failed but does not propagate raw exceptions',async()=>{
 const {safeScheduledFailure,PublishRejected}=await import('../cloudflare/public-snapshot-publisher/index.mjs');
 const original=new Error('sensitive upstream exception');
 original.cause={detail:'sensitive exception payload'};
 const safe=safeScheduledFailure(original);
 assert.ok(safe instanceof PublishRejected);
 assert.equal(safe.message,'UNEXPECTED_FAILURE');
 assert.equal(safe.cause,undefined);
 assert.doesNotMatch(safe.stack,/sensitive upstream exception/);
 assert.equal(safeScheduledFailure(new PublishRejected('RECOVERY_POINT_MISSING_cnt')).message,'RECOVERY_POINT_MISSING_cnt');
 assert.match(read('cloudflare/public-snapshot-publisher/index.mjs'),/reportPublishError\(error\);throw safeScheduledFailure\(error\)/);
});
