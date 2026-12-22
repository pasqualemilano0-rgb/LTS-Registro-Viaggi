import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import runtime from '../runtime-config.mjs';
import {checkPosition,nextStep,TYPES} from '../shared/checkpoint.mjs';
import {handleCheckpoint,validEvent} from '../supabase/functions/lts-checkpoint/checkpoint-handler.mjs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const UID='11111111-1111-4111-8111-111111111111',SID='22222222-2222-4222-8222-222222222222',ORIGIN='https://pasqualemilano0-rgb.github.io';
const jwt=aal=>['h',Buffer.from(JSON.stringify({session_id:SID,aal,pad:'x'.repeat(40)})).toString('base64url'),'s'].join('.');
const event={id:SID,trip_id:'t1',stop:1,site_id:UID,type:'arrivo',flow:'import',operation:'diretto',occurred_at:'2026-12-22T10:00:00.000Z',verification:'manuale',cancelled:false};

test('flag client OFF: modulo solo dinamico, sempre dietro il flag, GPS in un solo punto',()=>{
 assert.equal(runtime.checkpoint.enabled,false);
 const app=read('app.mjs');
 assert.doesNotMatch(app,/^import .*checkpoint/m);
 assert.equal(app.match(/checkpoint-client\.mjs/g).length,1);
 const uses=app.split('\n').filter(l=>/checkpoints\(\)/.test(l)&&!l.startsWith('const checkpoints'));
 assert.equal(uses.length,2);
 assert.match(uses.join('\n'),/if\(runtimeConfig\.checkpoint\?\.enabled===true\)void checkpoints\(\)/);
 assert.match(app,/if\(runtimeConfig\.checkpoint\?\.enabled===true\)card\.append\([^\n]*\n[^\n]*checkpoints\(\)/);
 const files=['','shared/','porti/','amministratore/','documenti/'].flatMap(d=>readdirSync(new URL('../'+d,import.meta.url)).filter(f=>/\.(m?js|html)$/.test(f)).map(f=>d+f));
 assert.deepEqual(files.filter(f=>/getCurrentPosition/.test(read(f))),['shared/checkpoint.mjs']);
 assert.deepEqual(files.filter(f=>/watchPosition/.test(read(f))),[]);
 assert.doesNotMatch(read('checkpoint-client.mjs'),/latitude|longitude|coords|accuracy|speed/);
});
test('migrazione: interruttore spento alla nascita e sessione/MFA identiche alle altre funzioni',()=>{
 assert.match(read('supabase/migrations/20261222120000_lts_smart_checkpoint_v1.sql'),/enabled boolean not null default false/);
 for(const f of ['lts-session.mjs','lts-admin-mfa.mjs'])assert.equal(read('supabase/functions/lts-checkpoint/'+f),read('supabase/functions/lts-company-tariffs/'+f));
});
test('posizione: una lettura puntuale, esito senza coordinate',async t=>{
 const site={lat:40,lng:14,radius_m:300},calls=[];
 const geo=(coords,error)=>({getCurrentPosition(ok,ko,options){calls.push(options);error?ko(error):ok({coords:{latitude:40.001,longitude:14,accuracy:20,speed:null,...coords}});}});
 assert.equal(await checkPosition(site,geo()),'coerente');
 assert.deepEqual(calls[0],{enableHighAccuracy:true,timeout:10000,maximumAge:0});
 assert.equal(await checkPosition(site,geo({latitude:40.01})),'da_verificare');
 assert.equal(await checkPosition(site,geo({accuracy:500})),'da_verificare');
 assert.equal(await checkPosition(site,geo({accuracy:undefined})),'da_verificare');
 assert.equal(await checkPosition(site,geo({speed:10})),'in_movimento');
 for(const code of [1,2,3])assert.equal(await checkPosition(site,geo({}, {code})),'manuale');
 calls.length=0;
 assert.equal(await checkPosition({lat:null,lng:null,radius_m:300},geo()),'manuale');
 assert.equal(calls.length,0,'sede senza posizione: nessuna richiesta GPS');
 assert.equal(await checkPosition(site,undefined),'manuale');
 t.mock.timers.enable({apis:['setTimeout']});
 const hung=checkPosition(site,{getCurrentPosition(){}});t.mock.timers.tick(12000);assert.equal(await hung,'manuale');
});
test('sequenza: facoltativi saltabili, ordine non invertibile, nuova tappa dopo la partenza',()=>{
 const e=(type,stop=1,cancelled=false)=>({type,stop,cancelled});
 assert.deepEqual(nextStep([]),{stop:1,types:Object.keys(TYPES)});
 assert.deepEqual(nextStep([e('arrivo')]).types,['inizio_servizio','fine_servizio','partenza']);
 assert.deepEqual(nextStep([e('arrivo'),e('partenza')]),{stop:2,types:Object.keys(TYPES)});
 assert.deepEqual(nextStep([e('arrivo'),e('partenza',1,true)]).types,['inizio_servizio','fine_servizio','partenza']);
});
function backend({on=true,flagError=false,role='driver',active=true,factor=null,limited=false}={}){
 const calls=[];
 const admin={from(table){const q={select:()=>q,eq:()=>q,order:()=>{calls.push(table);return Promise.resolve({data:[],error:null});},
   maybeSingle:async()=>table==='lts_account_access'?{data:{user_id:UID,role,enabled:true,removed_at:null}}:flagError?{data:null,error:{message:'PRIVATE'}}:{data:on===null?null:{enabled:on}}};return q;},
  rpc:async(name)=>{calls.push(name);return {error:null,data:{lts_session_is_active:active,lts_auth_take_attempt:!limited,lts_checkpoint_save:{status:'saved',event},lts_checkpoint_aggregates:[]}[name]??factor};}};
 const pair={admin,public:{auth:{getUser:async()=>({data:{user:{id:UID}},error:null})}}};
 const ask=async(body,{origin=ORIGIN,aal='aal1',auth=true}={})=>{
  const r=await handleCheckpoint(new Request('https://x.test/',{method:'POST',headers:{...(origin?{Origin:origin}:{}),...(auth?{Authorization:'Bearer '+jwt(aal)}:{})},body:JSON.stringify(body)}),{getClients:()=>pair});
  return {status:r.status,body:await r.json(),cors:r.headers.get('Access-Control-Allow-Origin')};
 };
 return {ask,calls};
}
test('flag server OFF, assente o illeggibile: stato spento e nessuna scrittura',async()=>{
 for(const o of [{on:false},{on:null},{flagError:true}]){
  const {ask,calls}=backend(o);
  assert.deepEqual((await ask({action:'status'})).body,{enabled:false});
  for(const body of [{action:'save',event,base:0},{action:'list',trip_id:'t1'},{action:'aggregates'}])assert.equal((await ask(body)).status,503);
  assert.deepEqual(calls.filter(c=>c.startsWith('lts_checkpoint')),[]);
 }
});
test('server ON: sessione, ruolo, origine e limite; coordinate e campi imprevisti rifiutati',async()=>{
 const {ask,calls}=backend();
 assert.equal((await ask({action:'save',event,base:0})).body.status,'saved');
 calls.length=0;
 for(const extra of [{lat:40},{latitude:40},{accuracy:5},{speed:1},{owner_id:UID},{device:'x'}]){
  assert.equal(validEvent({...event,...extra}),false);assert.equal((await ask({action:'save',event:{...event,...extra},base:0})).status,400);
 }
 assert.equal((await ask({action:'save',event,base:0,coords:[40,14]})).status,400);
 assert.equal((await ask({action:'status',x:1})).status,400);
 assert.equal(calls.includes('lts_checkpoint_save'),false);
 assert.equal((await ask({action:'status'},{auth:false})).status,401);
 const foreign=await ask({action:'status'},{origin:'https://clone.example'});assert.equal(foreign.status,403);assert.equal(foreign.cors,null);
 assert.equal((await backend({active:false}).ask({action:'save',event,base:0})).status,403);
 assert.equal((await backend({limited:true}).ask({action:'status'})).status,429);
 assert.equal((await backend({role:'admin'}).ask({action:'list',trip_id:'t1'})).status,403,'nessun accesso amministrativo agli eventi');
});
test('aggregati: solo amministratore con MFA verificata',async()=>{
 assert.equal((await backend().ask({action:'aggregates'})).status,403);
 assert.equal((await backend({role:'admin'}).ask({action:'aggregates'},{aal:'aal2'})).status,428);
 assert.equal((await backend({role:'admin',factor:SID}).ask({action:'aggregates'})).status,428);
 assert.deepEqual((await backend({role:'admin',factor:SID}).ask({action:'aggregates'},{aal:'aal2'})).body,{aggregates:[]});
});
