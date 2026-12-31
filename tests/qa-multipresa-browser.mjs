/** Synthetic network recovery with real browser UI and device viewports.
 * The profiles inject request delay and failures at HTTP level. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,sep,extname} from 'node:path';
import {createRequire} from 'node:module';
import {emptyState} from '../shared/domain.mjs';

const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const {chromium,webkit,devices}=createRequire(import.meta.url)(process.env.LTS_BROWSER_PLAYWRIGHT?process.env.LTS_BROWSER_PLAYWRIGHT+'/node_modules/playwright':'playwright');
const engine=process.env.LTS_BROWSER_ENGINE==='webkit'?webkit:chromium;
const prefix='/LTS-Registro-Viaggi/',ID='11111111-1111-4111-8111-111111111111';
const mime={'.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.html':'text/html; charset=utf-8',
 '.css':'text/css; charset=utf-8','.json':'application/json','.webmanifest':'application/manifest+json'};
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1');
 if(url.pathname===prefix+'qa-blank.html'){res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><title>qa</title>');return;}
 const file=resolve(root,decodeURIComponent(url.pathname.slice(prefix.length))||'index.html');
 if(!url.pathname.startsWith(prefix)||!file.startsWith(root+sep)){res.writeHead(404).end();return;}
 try{res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':'no-store'}).end(await readFile(file));}
 catch{res.writeHead(404).end();}
});
// Dual-stack when the host has IPv6; otherwise the IPv6 profile runs over IPv4 and says so.
let ipv6=true;
await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'::',ok);}).catch(async()=>{
 ipv6=false;console.log('NOTE IPv6 loopback non disponibile in questo ambiente: profilo Wi-Fi eseguito su IPv4');
 server.removeAllListeners('error');await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
});
const port=server.address().port;
const origin='http://127.0.0.1:'+port;
const ipv6Origin=ipv6?'http://[::1]:'+port:origin;
const cors={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-expose-headers':'Retry-After','access-control-allow-methods':'POST,OPTIONS'};
const tok=c=>c.repeat(60);
const ok=body=>({status:200,headers:{...cors,'content-type':'application/json'},body:JSON.stringify(body)});

const cors2=cors;
const serverState={state:{...emptyState(),profile:{firstName:'QA',lastName:'LTS'}},revision:1,writes:0};
let offlineWrite=false;
async function open(browser){
 const context=await browser.newContext({...devices[process.env.LTS_QA_DEVICE||(engine===webkit?'iPhone 13':'Pixel 7')],serviceWorkers:'block'});
 const page=await context.newPage();
 await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 await context.routeWebSocket('**/*',socket=>socket.close());
 await context.route('https://otrqynkscpbeyuvdlgpg.supabase.co/**',async route=>{
  const request=route.request();
  if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
  const body=JSON.parse(request.postData()||'{}');
  if(body.action==='refresh')return route.fulfill(ok({user_id:ID,role:'driver',access_token:tok('b'),refresh_token:tok('s'),expires_in:3600}));
  if(body.action==='session')return route.fulfill(ok({active:true,user_id:ID,role:'driver'}));
  if(request.url().includes('lts-company-tariffs')&&body.action==='list')return route.fulfill(ok({
    tariffs:[['A','NAPOLI',1500],['B','CASERTA',2000],['C','AVELLINO',2500],['D','SALERNO',3000]].map(([suffix,city,cents])=>({id:'demo-'+suffix,client:'CLIENTE DEMO '+suffix,city,cents})),
    extraRates:['facchinaggioBilico','facchinaggioReefer','reefer','adr','pernotto','sabatoPorto','sabatoTrasferta','preOrario'].map(serviceKey=>({serviceKey,cents:0,revision:1}))}));
  if(request.url().includes('lts-account-state')){
   if(body.action==='write'){if(offlineWrite)return route.abort('failed');serverState.state=body.state;serverState.revision++;serverState.writes++;}
   return route.fulfill(ok({user:{id:'account:'+ID,linked:true},state:serverState.state,multipickupSchema:2,revision:serverState.revision,updatedAt:new Date().toISOString(),linked:true}));
  }
  return route.fulfill({status:500,headers:{...cors,'content-type':'application/json'},body:'{"error":"stop"}'});
 });
 await page.goto(origin+prefix+'qa-blank.html');
 await page.evaluate(async id=>{const v=await import('/LTS-Registro-Viaggi/driver-session-vault.mjs');
  await v.writeDriverToken({user_id:id,role:'driver',refresh_token:'seed'.repeat(10),rotated_at:Date.now()});},ID);
 await page.goto(origin+prefix+'index.html#insert');
 await page.locator('.app-frame').waitFor({timeout:30000});
 return {context,page};
}
const fill=async(page,v)=>{for(const [k,x] of Object.entries(v)){const f=page.locator(`input[name="${k}"]`);await f.focus();await f.fill(x);}};
const val=(page,k)=>page.locator(`input[name="${k}"]`).inputValue();
const save=async page=>{ // the mock has no company tariffs: the app asks to confirm a partial total
 await page.locator('button[data-save]').click();
 const confirm=page.getByRole('button',{name:'Conferma e salva'});
 try{await confirm.waitFor({timeout:2500});await confirm.click();}catch{}
};
const norm=c=>String(c).replace(/[^A-Z0-9]/gi,'').toUpperCase();
const trips=()=>serverState.state.trips;
const has=c=>trips().some(t=>norm(t.container)===c);
const browser=await engine.launch(engine===webkit?{headless:true}:{headless:true,executablePath:process.env.LTS_CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--no-zygote','--single-process']});
try{
 const {context,page}=await open(browser);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));

 // Recovery of a date-only scratchpad from a prior day must not show a ghost.
 const originalDate=await page.locator('input[name=date]').inputValue();
 const past='2026-01-02';
 await page.evaluate(async date=>{
  const store=await import('/LTS-Registro-Viaggi/client-store.mjs');
  await store.saveTripEditorDraft({version:1,draft:{date,container:'',client:'',city:'',services:[]}});
 },past);
 await page.reload();await page.locator('.app-frame').waitFor({timeout:30000});
 assert.equal(await val(page,'date'),originalDate);
 assert.equal(await page.locator('.trip-recovery-notice').count(),0);
 assert.equal(await page.evaluate(async()=>{const store=await import('/LTS-Registro-Viaggi/client-store.mjs');return await store.readTripEditorDraft();}),null);
 // A real unsaved trip must survive reload, but the explicit cancel must win
 // over a background visibility change during the IndexedDB delete transaction.
 await fill(page,{container:'GHOST123456',client:'CLIENTE DEMO A',city:'NAPOLI'});
 await page.waitForFunction(async()=>{const store=await import('/LTS-Registro-Viaggi/client-store.mjs');return Boolean((await store.readTripEditorDraft())?.draft?.container);});
 await page.reload();await page.getByRole('button',{name:'Annulla bozza'}).waitFor({timeout:30000});
 assert.equal(await val(page,'client'),'CLIENTE DEMO A');
 await page.evaluate(()=>{
  const original=IDBObjectStore.prototype.delete;
  IDBObjectStore.prototype.delete=function(key){
   const request=original.call(this,key);
   if(typeof key==='string'&&key.startsWith('trip-editor-v1:')){
    IDBObjectStore.prototype.delete=original;
    // The visibility-handler previously queued a replacement after the delete.
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
   }
   return request;
  };
 });
 await page.getByRole('button',{name:'Annulla bozza'}).click();
 await page.getByRole('button',{name:'Elimina bozza'}).click();
 await page.waitForFunction(()=>!document.querySelector('input[name=container]')?.value);
 assert.equal(await page.evaluate(async()=>{const store=await import('/LTS-Registro-Viaggi/client-store.mjs');return await store.readTripEditorDraft();}),null);
 await page.reload();await page.locator('.app-frame').waitFor({timeout:30000});
 assert.equal(await page.locator('.trip-recovery-notice').count(),0);
 assert.equal(await val(page,'container'),'');
 assert.equal(serverState.writes,0,'draft cancellation never writes remote trips');
 if(process.env.LTS_QA_SCREENSHOTS)await page.screenshot({path:resolve(process.env.LTS_QA_SCREENSHOTS,'draft-clean-'+(engine===webkit?'webkit':'android')+'.png')});
 console.log('Draft recovery PASS: old date, actual draft reload, cancel during visibility event, persistent deletion, no remote write.');
 await fill(page,{client:'CLIENTE DEMO A',city:'NAPOLI',container:'TEST1234567'});
 await page.getByRole('button',{name:'Aggiungi una seconda presa'}).click();
 await fill(page,{secondClient:'CLIENTE DEMO B',secondCity:'CASERTA'});
 await page.getByRole('button',{name:'Aggiungi presa 3'}).click();
 await fill(page,{extraClient3:'CLIENTE DEMO C',extraCity3:'AVELLINO'});
 await page.getByRole('button',{name:'Aggiungi presa 4'}).click();
 await fill(page,{extraClient4:'CLIENTE DEMO D',extraCity4:'SALERNO'});
 assert.equal(await val(page,'extraCity3'),'AVELLINO');
 await page.locator('#pickup-fare-mode').selectOption('two');
 assert.match(await page.locator('.trip-estimate-breakdown').textContent(),/Presa 4/);
 await page.waitForFunction(()=>document.querySelector('.preview-total').textContent.includes('90,00'));
 await page.locator('#pickup-fare-mode').selectOption('one');
 assert.match(await page.locator('.preview-total').textContent(),/15,00/);
 await page.locator('#pickup-fare-mode').selectOption('two');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'no horizontal overflow');
 if(process.env.LTS_SCREENSHOT){await page.getByRole('button',{name:'Aggiungi presa 5'}).scrollIntoViewIfNeeded();await page.screenshot({path:process.env.LTS_SCREENSHOT,fullPage:true});}
 await save(page);
 await page.waitForFunction(()=>!document.querySelector('input[name="container"]')?.value);
 assert.equal(trips().length,1);assert.equal(serverState.state.schemaVersion,2);assert.equal(trips()[0].extraPickups.length,2);
 assert.equal(trips()[0].extraPickups[1].city,'SALERNO');assert.equal(trips()[0].extraPickups[1].fareCents,3000);
 await page.getByRole('button',{name:/Registro viaggi/}).first().click();
 assert.match(await page.locator('.trip-card').first().textContent(),/CLIENTE DEMO D/);
 await page.getByRole('button',{name:/^Modifica viaggio TEST123456\.?7/}).click();
 await page.locator('button[data-save]',{hasText:'Salva modifiche'}).waitFor();
 assert.equal(await val(page,'extraCity4'),'SALERNO');
 await page.waitForFunction(async()=>{const store=await import('/LTS-Registro-Viaggi/client-store.mjs');const snapshot=await store.readTripEditorDraft();return snapshot?.draft?.extraPickups?.length===2;});
 await page.reload();await page.locator('button[data-save]',{hasText:'Salva modifiche'}).waitFor({timeout:30000});
 assert.equal(await val(page,'extraCity4'),'SALERNO');
 await page.getByRole('button',{name:'Rimuovi presa 3'}).click();
 await page.getByRole('button',{name:'Rimuovi presa',exact:true}).click();
 assert.equal(await val(page,'extraCity3'),'SALERNO');
 offlineWrite=true;await save(page);
 await page.locator('.trip-card').first().waitFor({timeout:30000});
 assert.equal(trips()[0].extraPickups.length,2,'offline does not change remote');
 assert.match(await page.locator('.trip-card').first().textContent(),/CLIENTE DEMO D/);
 assert.doesNotMatch(await page.locator('.trip-card').first().textContent(),/CLIENTE DEMO C/);
 offlineWrite=false;await page.evaluate(()=>window.dispatchEvent(new Event('online')));
 for(let i=0;i<60&&trips()[0].extraPickups.length!==1;i++)await page.waitForTimeout(500);
 assert.equal(trips()[0].extraPickups.length,1);assert.equal(trips()[0].extraPickups[0].city,'SALERNO');
 assert.equal(trips().length,1);
 assert.deepEqual(errors,[]);
 console.log('Multipresa browser PASS: add, 4 pickups, single record, edit/reload, remove middle offline, sync replay, correct index, no overflow.');
 await context.close();
}finally{await browser.close();await new Promise(ok=>server.close(ok));}
