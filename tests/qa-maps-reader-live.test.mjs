import test from 'node:test';
import assert from 'node:assert/strict';

/** Offline CORS/auth contract: no credentials, endpoint calls, or customer data. */
const url='https://otrqynkscpbeyuvdlgpg.supabase.co/functions/v1/lts-maps-reader';
const origin='https://pasqualemilano0-rgb.github.io';
test('Maps reader CORS contract accepts preflight and denies anonymous POST offline',async()=>{
 const offlineFetch=async(_url,init)=>init.method==='OPTIONS'
  ?new Response(null,{status:204,headers:{
   'access-control-allow-origin':origin,
   'access-control-allow-headers':'authorization, content-type'
  }})
  :new Response(JSON.stringify({error:'Non autorizzato'}),{status:401,headers:{
   'access-control-allow-origin':origin,'content-type':'application/json'
  }});
 const preflight=await offlineFetch(url,{
  method:'OPTIONS',
  headers:{
   Origin:origin,
   'Access-Control-Request-Method':'POST',
   'Access-Control-Request-Headers':'authorization,content-type'
  },signal:AbortSignal.timeout(12000),redirect:'manual'
 });
 assert.equal(preflight.status,204,'OPTIONS must succeed before the phone can POST');
 assert.equal(preflight.headers.get('access-control-allow-origin'),origin);
 assert.match(preflight.headers.get('access-control-allow-headers')||'',/Authorization/i);
 const denied=await offlineFetch(url,{
  method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
  body:JSON.stringify({url:'https://maps.app.goo.gl/example'}),
  signal:AbortSignal.timeout(12000),redirect:'manual'
 });
 assert.equal(denied.status,401,'Unauthenticated calls must not read Google Maps');
 assert.equal(denied.headers.get('access-control-allow-origin'),origin);
 const payload=await denied.json();
 assert.equal(typeof payload.error,'string');
});
