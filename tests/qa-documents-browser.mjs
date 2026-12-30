/**
 * LTS DOCUMENTI V1.0 — driver "I MIEI DOCUMENTI" in real Chromium, Android profile.
 * Synthetic account and payroll API only: account-access/runtime-config are
 * replaced by stubs and the Supabase origin is intercepted. No network, no real
 * credentials, no PDF of a real person. This is NOT an authenticated live test.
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
const {chromium,devices}=require(runner?runner+'/node_modules/playwright':'playwright');
const API='https://otrqynkscpbeyuvdlgpg.supabase.co/functions/v1/lts-payroll';
const DRIVER='00000000-0000-4000-8000-00000000000a';
const mime={'.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8',
 '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml'};
// Synthetic replacements for the account module and runtime configuration.
const stubs={
 'account-access.mjs':`
const s=()=>window.__qaAccount;
export const isVerified=()=>s().verified;
export const hasSession=()=>s().verified;
export const getRole=()=>s().role;
export const getAccountId=()=>'account:'+s().id;
export async function restoreDriverSession(){}
export async function verifySession(){if(!s().verified)throw Error('Sessione scaduta. Accedi nuovamente.');return {role:s().role};}
export async function getVerifiedAccessToken(){if(!s().verified)throw Error('Sessione scaduta.');return 'synthetic.'+'x'.repeat(60);}
`,
 'runtime-config.mjs':`export default {environment:'production',accountAuth:{
 payrollEndpoint:'${API}',loginEndpoint:'https://otrqynkscpbeyuvdlgpg.supabase.co/functions/v1/lts-phone-auth'}};`
};
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1');
 if(!url.pathname.startsWith(prefix)){res.writeHead(404).end();return;}
 const relative=decodeURIComponent(url.pathname.slice(prefix.length));
 if(stubs[relative]){res.writeHead(200,{'Content-Type':mime['.mjs'],'Cache-Control':'no-store'}).end(stubs[relative]);return;}
 const file=resolve(root,relative.endsWith('/')||!relative?relative+'index.html':relative);
 if(!file.startsWith(root+sep)){res.writeHead(403).end();return;}
 try{const body=await readFile(file);res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':'no-cache'}).end(body);}
 catch{res.writeHead(404).end();}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const origin='http://127.0.0.1:'+server.address().port;
const pdf=Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n','latin1');

function mockApi(){
 const docs=[
  {id:'d0000000-0000-4000-8000-000000000001',driver_id:DRIVER,category:'cedolino',document_year:2026,document_month:11,label:'Cedolino novembre',original_filename:'cedolino-qa.pdf',state:'published',first_accessed_at:null,acknowledged_at:null},
  {id:'d0000000-0000-4000-8000-000000000002',driver_id:DRIVER,category:'cedolino',document_year:2025,document_month:12,label:'Cedolino dicembre',original_filename:'cedolino-qa-2025.pdf',state:'published',first_accessed_at:null,acknowledged_at:null},
  {id:'d0000000-0000-4000-8000-000000000003',driver_id:DRIVER,category:'cu',document_year:2026,document_month:null,label:'Certificazione Unica',original_filename:'cu-qa.pdf',state:'published',first_accessed_at:null,acknowledged_at:null}
 ];
 return {docs,calls:[],pilotListOnly:false};
}
async function routeApi(context,api){
 await context.route(API,async route=>{
  const request=route.request();
  const auth=request.headers()['authorization']||'';
  if(request.method()!=='POST'||!/^Bearer [A-Za-z0-9._-]{50,}$/.test(auth))
   return route.fulfill({status:401,contentType:'application/json',body:'{"error":"Effettua nuovamente l’accesso."}'});
  const input=JSON.parse(request.postData()||'{}');
  api.calls.push(input);
  const reply=(status,body)=>route.fulfill({status,contentType:'application/json',
   headers:{'Access-Control-Allow-Origin':origin,'Cache-Control':'private, no-store'},body:JSON.stringify(body)});
  if(input.action==='list'){
   const rows=api.docs.filter(d=>d.category===input.category&&(input.year===undefined||d.document_year===input.year));
   return reply(200,{documents:rows});
  }
  if(api.pilotListOnly)return reply(503,{error:'Apertura PDF non ancora attiva per gli autisti.'});
  const doc=api.docs.find(d=>d.id===input.id);
  if(input.action==='acknowledge'){
   if(!doc||doc.category!=='cedolino')return reply(409,{error:'Cedolino non disponibile.'});
   doc.acknowledged_at||='2026-11-30T09:00:00Z';return reply(200,{id:doc.id,acknowledgedAt:doc.acknowledged_at});
  }
  if(input.action==='download'){
   if(doc.category==='cedolino'&&!doc.acknowledged_at)return reply(409,{error:'Conferma prima la messa a disposizione del cedolino per aprire il PDF.'});
   doc.first_accessed_at||='2026-11-30T09:01:00Z';
   return route.fulfill({status:200,body:pdf,headers:{'Content-Type':'application/pdf',
    'Access-Control-Allow-Origin':origin,'Cache-Control':'private, no-store','Content-Security-Policy':'sandbox'}});
  }
  return reply(400,{error:'Richiesta non valida.'});
 });
}
async function openPage(browser,{role='driver',verified=true}={}){
 const context=await browser.newContext({...devices[process.env.LTS_DOCUMENTS_DEVICE||'Pixel 7'],serviceWorkers:'block'});
 const api=mockApi();
 await routeApi(context,api);
 await context.addInitScript(([id,r,v])=>{window.__qaAccount={id,role:r,verified:v};},[DRIVER,role,verified]);
 const page=await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+prefix+'documenti/?from=profile',{waitUntil:'load'});
 return {context,page,api,errors};
}
const rows=page=>page.locator('#documents .document-row strong').allTextContents();
let browser,passed=0;
const step=async(name,fn)=>{await fn();passed++;console.log('ok - '+name);};
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.LTS_CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox']});
 const {context,page,api,errors}=await openPage(browser);
 await step('Android profile renders the driver archive with cedolini first',async()=>{
  await page.waitForSelector('#content:not([hidden]) .document-row');
  assert.deepEqual(await rows(page),['Cedolino novembre','Cedolino dicembre']);
  assert.equal(await page.locator('#cedolino-info').isVisible(),true);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'no horizontal overflow on Android');
  assert.equal(api.calls[0].action,'list');assert.equal(api.calls[0].category,'cedolino');
 });
 await step('year filter sends the year and renders only matching rows',async()=>{
  await page.selectOption('#year','2025');
  await page.waitForFunction(()=>document.querySelectorAll('#documents .document-row').length===1);
  assert.deepEqual(await rows(page),['Cedolino dicembre']);
  assert.equal(api.calls.at(-1).year,2025);
  await page.selectOption('#year','');
  await page.waitForFunction(()=>document.querySelectorAll('#documents .document-row').length===2);
 });
 await step('CU and Altri documenti categories, including the empty state',async()=>{
  await page.click('[data-category="cu"]');
  await page.waitForFunction(()=>document.querySelector('#documents strong')?.textContent==='Certificazione Unica');
  assert.equal(await page.locator('#cedolino-info').isVisible(),false);
  assert.equal(await page.textContent('#category-title'),'CU');
  await page.click('[data-category="altri"]');
  await page.waitForSelector('.empty-documents');
  assert.match(await page.textContent('.empty-documents'),/Nessun documento pubblicato/);
  await page.click('[data-category="cedolino"]');
  await page.waitForFunction(()=>document.querySelectorAll('#documents .document-row').length===2);
 });
 await step('declining the cedolino confirmation sends no acknowledge or download',async()=>{
  const before=api.calls.length;
  page.once('dialog',d=>d.dismiss());
  await page.locator('.document-row').first().getByRole('button',{name:'Apri PDF'}).click();
  await page.waitForTimeout(300);
  assert.equal(api.calls.slice(before).some(c=>c.action!=='list'),false);
 });
 await step('confirm → acknowledge → download → sandboxed in-memory PDF preview',async()=>{
  const before=api.calls.length;
  page.once('dialog',d=>{assert.match(d.message(),/NON attesta lettura, pagamento/);d.accept();});
  await page.locator('.document-row').first().getByRole('button',{name:'Apri PDF'}).click();
  await page.waitForSelector('dialog.document-preview[open]');
  const actions=api.calls.slice(before).map(c=>c.action);
  assert.deepEqual(actions.slice(0,2),['acknowledge','download'],'receipt strictly before PDF bytes');
  assert.equal(await page.getAttribute('dialog.document-preview iframe','sandbox'),'allow-downloads');
  assert.match(await page.getAttribute('dialog.document-preview iframe','src'),/^blob:/);
  await page.getByRole('button',{name:'Chiudi'}).click();
  await page.waitForFunction(()=>!document.querySelector('dialog.document-preview'),null,{timeout:5000}); // removed, blob revoked
  await page.waitForFunction(()=>/Messa a disposizione confermata/.test(document.querySelector('#documents')?.textContent||''));
 });
 await step('Android background: content cleared; foreground re-verifies and reloads',async()=>{
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});
  assert.equal(await page.locator('#documents .document-row').count(),0,'no document data while backgrounded');
  assert.equal(await page.locator('#content').isHidden(),true);
  const before=api.calls.length;
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});document.dispatchEvent(new Event('visibilitychange'));});
  await page.waitForSelector('#content:not([hidden]) .document-row');
  assert.ok(api.calls.slice(before).some(c=>c.action==='list'));
 });
 await step('expired session on return locks the page without stale rows',async()=>{
  await page.evaluate(()=>{window.__qaAccount.verified=false;Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});document.dispatchEvent(new Event('visibilitychange'));});
  await page.waitForSelector('#locked:not([hidden])');
  assert.equal(await page.locator('#documents .document-row').count(),0);
  assert.match(await page.textContent('#notice'),/Sessione scaduta/);
 });
 await step('return to Registro Viaggi uses the same app, never another account area',async()=>{
  for(const href of await page.locator('a[data-back-to-register]').evaluateAll(a=>a.map(x=>x.getAttribute('href'))))
   assert.equal(href,'../');
 });
 await step('no PDF, API response or documents page in Cache Storage',async()=>{
  const cached=await page.evaluate(async()=>{const out=[];for(const k of await caches.keys())for(const r of await (await caches.open(k)).keys())out.push(r.url);return out;});
  assert.equal(cached.some(u=>/documenti|supabase|\.pdf/.test(u)),false);
  // The only tolerated message proves the preview iframe is sandboxed WITHOUT
  // allow-same-origin (it cannot reach the app origin, storage or workers).
  const sandboxSignal=/context is sandboxed and lacks the 'allow-same-origin' flag/;
  assert.deepEqual(errors.filter(e=>!sandboxSignal.test(e)),[],'no application errors');
 });
 await context.close();
 await step('pilot list-only server answer is shown and no preview opens',async()=>{
  const x=await openPage(browser);x.api.pilotListOnly=true;
  await x.page.waitForSelector('#content:not([hidden]) .document-row');
  x.page.once('dialog',d=>d.accept());
  await x.page.locator('.document-row').first().getByRole('button',{name:'Apri PDF'}).click();
  await x.page.waitForFunction(()=>/non ancora attiva/.test(document.querySelector('#notice')?.textContent||''));
  assert.equal(await x.page.locator('dialog.document-preview').count(),0);
  await x.context.close();
 });
 await step('an administrator session cannot open the driver archive',async()=>{
  const x=await openPage(browser,{role:'admin'});
  await x.page.waitForSelector('#locked:not([hidden])');
  assert.match(await x.page.textContent('#notice'),/account autista/);
  assert.equal(x.api.calls.length,0,'no payroll request for a non-driver session');
  await x.context.close();
 });
 console.log(`LTS documenti browser (Chromium, ${process.env.LTS_DOCUMENTS_DEVICE||'Pixel 7'}): ${passed}/11 passed`);
 assert.equal(passed,11);
}finally{
 await browser?.close();
 server.close();
}
