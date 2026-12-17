import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {classifySubscription,migrateSubscription,validOffer,sameKey} from '../documenti/push-key-migration.mjs';
import {detectPushEnvironment} from '../push-client.mjs';

const b64=bytes=>Buffer.from(bytes).toString('base64url');
const raw=n=>Uint8Array.from({length:65},(_,i)=>i===0?4:(i*n)%251);
const V1=raw(3),V2=raw(7);
const sub=(id,key)=>({endpoint:'https://push.example/'+id,options:{applicationServerKey:key.buffer.slice(0)},toJSON(){return {endpoint:this.endpoint,keys:{p256dh:'p',auth:'a'}}},async unsubscribe(){this.gone=true;return true;}});
const offer={keyId:'v2',publicKey:b64(V2),key:V2},previous={keyId:'v1',key:V1};

function harness({failSubscribeFor,testSent=true,subscribeResult={enabled:true},failApiFor}={}){
 const log=[];let n=0;
 const registration={pushManager:{async subscribe({applicationServerKey:k}){
  const kind=b64(k)===b64(V2)?'v2':'v1';log.push('subscribe:'+kind);
  if(failSubscribeFor===kind)throw Error('boom');
  return sub('n'+(++n),k);}}};
 const api={async pushSubscribe(s,tz,o){log.push('api:'+(o.keyId)+':'+o.replacesEndpoint.split('/').pop());
  if(failApiFor===o.keyId)throw Object.assign(Error('forbidden'),{status:403});return subscribeResult;},
  async pushTest(){log.push('test');return {sent:testSent};}};
 return {log,registration,api};
}

async function migrateWithGestures(options){let r=await migrateSubscription(options);for(let n=0;r.resume&&n<6;n++)r=await r.resume();return r;}

test('sameKey / validOffer / classifySubscription keep V1 default and accept server-confirmed V2',()=>{
 assert.equal(sameKey(sub('a',V1),V1),true);assert.equal(sameKey(sub('a',V2),V1),false);
 assert.equal(sameKey({endpoint:'x'},V1),true);
 assert.equal(validOffer(undefined),null);assert.equal(validOffer({migration:{keyId:'v9',publicKey:b64(V2)}}),null);
 assert.equal(validOffer({migration:{keyId:'v2',publicKey:'corta'}}),null);
 assert.equal(validOffer({migration:{keyId:'v2',publicKey:b64(V2)}}).keyId,'v2');
 assert.deepEqual(classifySubscription({subscription:null,v1Key:V1}),{conflict:false,keyId:'v1'});
 assert.deepEqual(classifySubscription({subscription:sub('a',V1),v1Key:V1,status:{enabled:true}}),{conflict:false,keyId:'v1'});
 assert.deepEqual(classifySubscription({subscription:sub('a',V2),v1Key:V1,status:{enabled:true}}),{conflict:true,keyId:null});
 assert.deepEqual(classifySubscription({subscription:sub('a',V2),v1Key:V1,status:{enabled:false,keyId:'v2'}}),{conflict:true,keyId:null});
 assert.deepEqual(classifySubscription({subscription:sub('a',V2),v1Key:V1,status:{enabled:true,keyId:'v2'}}),{conflict:false,keyId:'v2'});
});

test('migration success: one unsubscribe+subscribe, replacesEndpoint = old endpoint, delivery proven, no rollback',async()=>{
 const h=harness(),old=sub('old',V1);
 const r=await migrateWithGestures({registration:h.registration,subscription:old,api:h.api,offer,previous,timeZone:'Europe/Rome'});
 assert.equal(r.ok,true);assert.equal(r.keyId,'v2');assert.equal(old.gone,true);
 assert.deepEqual(h.log,['subscribe:v2','api:v2:old','test']);
});

test('delivery not confirmed → rollback to V1 replacing the V2 endpoint, subscription kept',async()=>{
 const h=harness({testSent:false}),old=sub('old',V1);
 const r=await migrateWithGestures({registration:h.registration,subscription:old,api:h.api,offer,previous,timeZone:'UTC'});
 assert.deepEqual([r.ok,r.recovered,r.keyId],[false,true,'v1']);
 assert.deepEqual(h.log,['subscribe:v2','api:v2:old','test','subscribe:v1','api:v1:n1']);
 assert.ok(r.subscription);
});

test('browser refuses V2 subscribe → V1 restored with the original server endpoint',async()=>{
 const h=harness({failSubscribeFor:'v2'}),old=sub('old',V1);
 const r=await migrateWithGestures({registration:h.registration,subscription:old,api:h.api,offer,previous,timeZone:'UTC'});
 assert.deepEqual([r.ok,r.recovered,r.keyId],[false,true,'v1']);
 assert.deepEqual(h.log,['subscribe:v2','subscribe:v1','api:v1:old']);
});

test('server rejects V2 (enabled≠true) → rollback; rollback failure reported, never thrown',async()=>{
 let h=harness({failApiFor:'v2'});
 let r=await migrateWithGestures({registration:h.registration,subscription:sub('old',V1),api:h.api,offer,previous,timeZone:'UTC'});
 assert.deepEqual([r.ok,r.recovered],[false,true]);
 h=harness({subscribeResult:{enabled:false}});
 r=await migrateWithGestures({registration:h.registration,subscription:sub('old',V1),api:h.api,offer,previous,timeZone:'UTC'});
 assert.deepEqual([r.ok,r.recovered,r.keyId],[false,false,undefined]);
});

test('personal-api body is unchanged by default and carries keyId/replacesEndpoint only on request',()=>{
 const src=readFileSync(new URL('../documenti/personal-api.mjs',import.meta.url),'utf8');
 assert.match(src,/pushSubscribe=\(subscription,timeZone,options=\{\}\)=>request\(\{action:'push_subscribe',subscription,timeZone,\.\.\.\(options\.keyId\?\{keyId:options\.keyId\}:\{\}\),\.\.\.\(options\.replacesEndpoint\?\{replacesEndpoint:options\.replacesEndpoint\}:\{\}\)\}\)/);
});

test('UI wiring: upgrade button hidden by default in both HTML copies, inside #push-actions; V1 flow untouched',()=>{
 for(const f of ['../documenti/index.html','../viaggi/documenti/index.html']){
  const html=readFileSync(new URL(f,import.meta.url),'utf8');
  assert.match(html,/<button type="button" id="push-upgrade" class="outline" hidden>/);
  assert.ok(html.indexOf('id="push-upgrade"')>html.indexOf('id="push-actions"'));
 }
 const js=readFileSync(new URL('../documenti/personal-expiry.mjs',import.meta.url),'utf8');
 assert.match(js,/keyId:'v1',offer:null/);
 assert.match(js,/\$\('push-upgrade'\)\.addEventListener\('click'/);
});

test('push environment: LTSAndroid hidden, iPhone needs install, iPhone standalone and Android Chrome supported',()=>{
 const base={isSecureContext:true,Notification:{},PushManager:{}};
 const env=(ua,extra={})=>({...base,...extra,navigator:{userAgent:ua,serviceWorker:{},...(extra.nav||{})}});
 assert.equal(detectPushEnvironment(env('Mozilla/5.0 (Linux; Android 14) LTSAndroid/12')).supported,false);
 const iph='Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15';
 assert.equal(detectPushEnvironment(env(iph)).installRequired,true);
 assert.equal(detectPushEnvironment(env(iph,{nav:{standalone:true}})).supported,true);
 assert.equal(detectPushEnvironment(env('Mozilla/5.0 (Linux; Android 14) Chrome/126 Mobile')).supported,true);
});
