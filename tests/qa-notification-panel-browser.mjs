/**
 * Impostazioni notifiche (ingranaggio + pannello) in Chromium/Android o WebKit/iPhone,
 * secondo LTS_BROWSER_ENGINE. Account e API sintetici, push simulato (nessun invio reale,
 * nessun dato reale, nessuna rete). Verifica apertura, chiusura, indietro, layout e azioni push.
 */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,sep,extname} from 'node:path';
import {createRequire} from 'node:module';

const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const prefix='/LTS-Registro-Viaggi/';
const require=createRequire(import.meta.url);
const runner=process.env.LTS_BROWSER_PLAYWRIGHT;
const pw=require(runner?runner+'/node_modules/playwright':'playwright');
const engine=process.env.LTS_BROWSER_ENGINE==='webkit'?'webkit':'chromium';
const profile=engine==='webkit'?'iPhone 13':'Pixel 7';
const SUPA='https://otrqynkscpbeyuvdlgpg.supabase.co';
const PAYROLL=SUPA+'/functions/v1/lts-payroll',PERSONAL=SUPA+'/functions/v1/lts-driver-documents';
const DRIVER='00000000-0000-4000-8000-00000000000a';
const mime={'.mjs':'text/javascript; charset=utf-8','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
const stubs={
 'account-access.mjs':`const s=()=>window.__qaAccount;
export const isVerified=()=>s().verified;export const hasSession=()=>s().verified;
export const getRole=()=>s().role;export const getAccountId=()=>'account:'+s().id;
export async function restoreDriverSession(){}
export async function verifySession(){if(!s().verified)throw Error('Sessione scaduta. Accedi nuovamente.');return {role:s().role};}
export async function getVerifiedAccessToken(){return 'synthetic.'+'x'.repeat(60);}`,
 'runtime-config.mjs':`export default {environment:'production',accountAuth:{loginEndpoint:'${SUPA}/functions/v1/lts-phone-auth',
 payrollEndpoint:'${PAYROLL}',personalDocumentsEndpoint:'${PERSONAL}'}};`
};
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1');
 if(!url.pathname.startsWith(prefix)){res.writeHead(404).end();return;}
 const rel=decodeURIComponent(url.pathname.slice(prefix.length));
 if(stubs[rel]){res.writeHead(200,{'Content-Type':mime['.mjs'],'Cache-Control':'no-store'}).end(stubs[rel]);return;}
 const file=resolve(root,rel.endsWith('/')||!rel?rel+'index.html':rel);
 if(!file.startsWith(root+sep)){res.writeHead(403).end();return;}
 try{res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':'no-cache'}).end(await readFile(file));}
 catch{res.writeHead(404).end();}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const origin='http://127.0.0.1:'+server.address().port;
const KEY=Buffer.concat([Buffer.from([4]),Buffer.alloc(64,7)]).toString('base64url');
const state={calls:[],enabled:false,unread:2};
const items=()=>[
 {id:'n1',kind:'patente',label:null,expires_on:'2026-12-20',threshold:15,created_at:'2026-12-01T08:00:00Z',read_at:state.unread?null:'2026-12-02T08:00:00Z'},
 {id:'n2',kind:'cqc',label:null,expires_on:'2026-12-10',threshold:7,created_at:'2026-12-02T08:00:00Z',read_at:state.unread?null:'2026-12-02T08:00:00Z'}];
async function route(context){
 await context.route(PAYROLL,r=>r.fulfill({status:403,contentType:'application/json',headers:{'Access-Control-Allow-Origin':origin},body:'{"error":"Documenti non ancora abilitati per questo account."}'}));
 await context.route(PERSONAL,r=>{
  const req=r.request(),input=JSON.parse(req.postData()||'{}');
  const reply=(status,body)=>r.fulfill({status,contentType:'application/json',headers:{'Access-Control-Allow-Origin':origin,'Cache-Control':'no-store'},body:JSON.stringify(body)});
  state.calls.push(input.action);
  switch(input.action){
   case 'records':return reply(200,{records:[],attachments:{},today:'2026-12-04'});
   case 'summary':return reply(200,{items:[],unread:state.unread,today:'2026-12-04'});
   case 'list':return reply(200,{documents:[]});
   case 'notifications':return reply(200,{notifications:items(),unread:state.unread,today:'2026-12-04'});
   case 'notifications_read':state.unread=0;return reply(200,{ok:true});
   case 'push_config':return reply(200,{available:true,publicKey:KEY});
   case 'push_status':return reply(200,{enabled:state.enabled});
   case 'push_subscribe':state.enabled=true;return reply(200,{enabled:true});
   case 'push_unsubscribe':state.enabled=false;return reply(200,{enabled:false});
   case 'push_test':return reply(200,{sent:true});
   default:return reply(404,{error:'Documento non disponibile.'});
  }
 });
}
// Push simulato: app "installata", Notification/PushManager/serviceWorker finti.
const pushStub=()=>{
 const sub={endpoint:'https://push.invalid/synthetic',options:{},toJSON(){return {endpoint:this.endpoint,keys:{p256dh:'p',auth:'a'}};}};
 let current=null;
 Object.defineProperty(navigator,'standalone',{value:true,configurable:true});
 const mm=window.matchMedia.bind(window);
 window.matchMedia=q=>/display-mode:\s*standalone/.test(q)?{matches:true,media:q,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}}:mm(q);
 window.PushManager=function(){};
 window.Notification=Object.assign(function(){},{permission:'default',requestPermission:async()=>{window.Notification.permission='granted';window.__qaAsked=(window.__qaAsked||0)+1;return 'granted';}});
 Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{ready:Promise.resolve({pushManager:{getSubscription:async()=>current,subscribe:async()=>{current=sub;return sub;}}}),getRegistration:async()=>undefined}});
};
let browser,passed=0;
const step=async(name,fn)=>{await fn();passed++;console.log('ok - '+name);};
const unreadBadge=pg=>pg.locator('#expiry-unread').evaluate(n=>({hidden:n.hidden,text:n.textContent}));
try{
 browser=await pw[engine].launch(engine==='chromium'?{headless:true,args:['--no-sandbox']}:{headless:true});
 const context=await browser.newContext({...pw.devices[profile],serviceWorkers:'block'});
 await route(context);
 await context.addInitScript(([id])=>{window.__qaAccount={id,role:'driver',verified:true};},[DRIVER]);
 await context.addInitScript(pushStub);
 const pg=await context.newPage();
 const errors=[];pg.on('pageerror',e=>errors.push(e.message));
 await pg.goto(origin+prefix+'documenti/?from=profile',{waitUntil:'load'});
 await pg.waitForSelector('#notif-settings:not([hidden])');
 const g=pg.locator('#notif-settings');
 const noOverflow=async w=>assert.ok(await pg.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'overflow '+w);
 await step('schede personali e ingranaggio accanto ad Aggiorna',async()=>{
  assert.deepEqual(await pg.locator('[data-personal-view]').evaluateAll(n=>n.map(b=>b.dataset.personalView)),['scadenze','archivio']);
  const [gb,rb]=[await g.boundingBox(),await pg.locator('#refresh').boundingBox()];
  assert.ok(gb.x+gb.width<=rb.x+1);assert.ok(gb.width>=44&&gb.height>=44);
  assert.equal(await pg.locator('#notif-panel').isHidden(),true);
 });
 await step('apertura: contatore non lette, elenco, push pronto, nessun permesso automatico',async()=>{
  await pg.waitForFunction(()=>document.querySelector('#expiry-unread')&&!document.querySelector('#expiry-unread').hidden);
  assert.deepEqual(await unreadBadge(pg),{hidden:false,text:'2'});
  assert.match(await g.getAttribute('aria-label'),/2 non lette/);
  await g.click();await pg.waitForSelector('#notif-panel:not([hidden])');
  await pg.waitForFunction(()=>document.querySelectorAll('#notifications-list .notice-row').length===2);
  await pg.waitForFunction(()=>!document.querySelector('#push-actions').hidden);
  assert.equal(await pg.evaluate(()=>window.__qaAsked||0),0,'nessuna richiesta automatica');
  assert.equal(await pg.evaluate(()=>document.activeElement.id),'notif-close');
 });
 await step('layout iPhone/Android: pannello e pulsanti dentro il viewport a 320–430px',async()=>{
  for(const w of [320,375,390,430]){
   await pg.setViewportSize({width:w,height:780});await noOverflow(w);
   const m=await pg.evaluate(()=>[...document.querySelectorAll('.notif-sheet,#push-enable,#push-test,#push-disable,#notifications-read-all,#notif-close')].map(n=>{const r=n.getBoundingClientRect();return [n.id||n.className,r.left,r.right,r.height];}));
   for(const [n,l,r,h] of m){assert.ok(l>=-1&&r<=w+1,n+' fuori viewport a '+w);if(n!=='notif-sheet')assert.ok(h>=40,n+' touch');}
  }
  await pg.setViewportSize(pw.devices[profile].viewport);
 });
 await step('azioni push simulate: attiva, prova, disattiva',async()=>{
  await pg.click('#push-enable');
  await pg.waitForFunction(()=>/attivi su questo dispositivo/.test(document.querySelector('#push-state').textContent));
  assert.equal(await pg.evaluate(()=>window.__qaAsked),1,'permesso richiesto solo dal click');
  assert.ok(state.calls.includes('push_subscribe'));
  await pg.click('#push-test');
  await pg.waitForFunction(()=>/Prova inviata/.test(document.querySelector('#push-state').textContent));
  await pg.click('#push-disable');
  await pg.waitForFunction(()=>/disattivati/.test(document.querySelector('#push-state').textContent));
  assert.ok(state.calls.includes('push_test')&&state.calls.includes('push_unsubscribe'));
 });
 await step('segna tutte come lette azzera il contatore',async()=>{
  await pg.click('#notifications-read-all');
  await pg.waitForFunction(()=>document.querySelector('#expiry-unread').hidden);
  assert.ok(state.calls.includes('notifications_read'));
  assert.match(await g.getAttribute('aria-label'),/^Impostazioni notifiche$/);
 });
 await step('chiusura: X, sfondo, Escape e indietro con ripristino del focus',async()=>{
  await pg.click('#notif-close');await pg.waitForSelector('#notif-panel',{state:'hidden'});
  assert.equal(await pg.evaluate(()=>document.activeElement.id),'notif-settings');
  await g.click();await pg.waitForSelector('#notif-panel:not([hidden])');
  await pg.mouse.click(5,5);await pg.waitForSelector('#notif-panel',{state:'hidden'});
  await g.click();await pg.waitForSelector('#notif-panel:not([hidden])');
  await pg.keyboard.press('Escape');await pg.waitForSelector('#notif-panel',{state:'hidden'});
  await g.click();await pg.waitForSelector('#notif-panel:not([hidden])');
  await pg.goBack();await pg.waitForSelector('#notif-panel',{state:'hidden'});
  assert.ok(pg.url().includes('/documenti/'));
  assert.equal(await pg.evaluate(()=>history.length>0&&!document.documentElement.classList.contains('notif-open')),true);
 });
 await step('deep link #notifiche e blocco account chiudono/ripuliscono',async()=>{
  await pg.goto('about:blank');await pg.goto(origin+prefix+'documenti/?from=profile#notifiche',{waitUntil:'load'});
  await pg.waitForSelector('#notif-panel:not([hidden])');
  await pg.evaluate(()=>window.dispatchEvent(new Event('lts-account-locked')));
  await pg.waitForSelector('#notif-panel',{state:'hidden'});
  assert.equal(await pg.locator('#notifications-list').evaluate(n=>n.children.length),0);
 });
 assert.deepEqual(errors,[],'nessun errore applicativo');
 console.log(`LTS impostazioni notifiche (${engine}, ${profile}): ${passed}/7 passed`);
 assert.equal(passed,7);
}finally{await browser?.close();server.close();}
