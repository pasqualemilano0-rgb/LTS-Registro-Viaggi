/**
 * Anonymous, read-only probe of the QA personal-archive Edge Function
 * (LTS-Booking-Auth-QA). No credentials, no tokens, no writes.
 * Proves: the deployed bundle boots (our own CORS/origin code answers),
 * hostile origins and unauthenticated calls are refused, nothing is cached.
 * It is NOT an authenticated end-to-end test.
 */
import assert from 'node:assert/strict';
const api='https://sywxretbfgwxwhvdcknq.supabase.co/functions/v1/lts-driver-documents';
const origins=['https://lts-test-pr205.pasqualemilano0.workers.dev','https://pasqualemilano0-rgb.github.io'];
async function call(method,headers,body){
 const r=await fetch(api,{method,headers,body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
 const text=await r.text();
 return {status:r.status,headers:r.headers,text};
}
const results=[];
// 1. Missing JWT: refused (gateway verify_jwt or function), never data.
const noJwt=await call('POST',{Origin:origins[0],'Content-Type':'application/json'},'{"action":"list"}');
assert.equal(noJwt.status,401,'missing JWT must be 401');
assert.doesNotMatch(noJwt.text,/"documents"/);
results.push('POST no JWT -> 401');
// 2. Forged JWT: refused.
const forged=await call('POST',{Origin:origins[0],'Content-Type':'application/json',
 Authorization:'Bearer '+'eyJ'+'x'.repeat(80)+'.e30.sig'},'{"action":"list"}');
assert.equal(forged.status,401,'forged JWT must be 401');
results.push('POST forged JWT -> 401');
// 3. Preflight: the function's own code answers for its configured origin only.
let booted=false;
for(const origin of origins){
 const pre=await call('OPTIONS',{Origin:origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,content-type'});
 results.push('OPTIONS '+origin+' -> '+pre.status);
 if(pre.status===204){
  assert.equal(pre.headers.get('access-control-allow-origin'),origin);
  assert.equal(pre.headers.get('access-control-allow-methods'),'POST, OPTIONS');
  assert.match(pre.headers.get('cache-control')||'',/no-store/);
  booted=true;
 }
}
const hostile=await call('OPTIONS',{Origin:'https://attacker.example','Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization'});
results.push('OPTIONS hostile origin -> '+hostile.status);
assert.notEqual(hostile.status,204,'hostile origin must never pass preflight');
assert.notEqual(hostile.headers.get('access-control-allow-origin'),'https://attacker.example');
for(const line of results)console.log(line);
console.log(booted?'BOOT: deployed lts-driver-documents bundle answered with its own CORS policy':
 'BOOT: not observable anonymously (gateway answered first) — authenticated test still required');
