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
  if(request.url().includes('lts-account-state')){
   if(body.action==='write'){serverState.state=body.state;serverState.revision++;serverState.writes++;}
   return route.fulfill(ok({user:{id:'account:'+ID,linked:true},state:serverState.state,revision:serverState.revision,updatedAt:new Date().toISOString(),linked:true}));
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
const fill=async(page,v)=>{for(const [k,x] of Object.entries(v))await page.locator(`input[name="${k}"]`).fill(x);};
const val=(page,k)=>page.locator(`input[name="${k}"]`).inputValue();
const save=async page=>{ // the mock has no company tariffs: the app asks to confirm a partial total
 await page.locator('button[data-save]').click();
 const confirm=page.getByRole('button',{name:'Conferma e salva'});
 try{await confirm.waitFor({timeout:2500});await confirm.click();}catch{}
};
const norm=c=>String(c).replace(/[^A-Z0-9]/gi,'').toUpperCase();
const trips=()=>serverState.state.trips;
const has=c=>trips().some(t=>norm(t.container)===c);
const browser=await engine.launch(engine===webkit?{headless:true}:{headless:true,executablePath:process.env.LTS_CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox']});
try{
 const {context,page}=await open(browser);
 // 1. insert: no "Ultimo salvato" card, original layout, form empty after save
 await fill(page,{client:'ACME QA',city:'GENOVA',container:'ABCD1234567'});
 await save(page);
 await page.waitForFunction(()=>!document.querySelector('input[name="container"]')?.value);
 assert.equal(trips().length,1);assert.equal(serverState.writes,1);
 assert.equal(await page.locator('.last-saved-trip').count(),0,'no last-saved card');
 assert.equal(await val(page,'container'),'','form is empty after save');
 // 2. repeat from the Registro: route copied, container cleared, no write until Save
 await page.getByRole('button',{name:/Registro viaggi/}).first().click();
 await page.locator('.trip-repeat-action').first().click();
 await page.locator('button[data-save]',{hasText:'Salva viaggio'}).waitFor();
 assert.equal(await val(page,'client'),'ACME QA');assert.equal(await val(page,'city'),'GENOVA');assert.equal(await val(page,'container'),'');
 assert.equal(serverState.writes,1,'repeat alone writes nothing');
 await fill(page,{container:'WXYZ7654321'});
 await save(page);
 await page.waitForFunction(()=>!document.querySelector('input[name="container"]')?.value);
 assert.equal(trips().length,2,'repeat creates a new trip');
 assert.deepEqual(trips().map(t=>norm(t.container)).sort(),['ABCD1234567','WXYZ7654321']);
 assert.equal(new Set(trips().map(t=>t.id)).size,2);
 assert.equal(await page.locator('.last-saved-trip').count(),0);
 // 4. edit started from the Registro returns to the Registro
 await page.getByRole('button',{name:/Registro viaggi/}).first().click();
 await page.getByRole('button',{name:/^Modifica viaggio ABCD123456\.?7/}).click();
 await page.locator('button[data-save]',{hasText:'Salva modifiche'}).waitFor();
 await fill(page,{container:'ABCD0000000'});
 await save(page);
 await page.getByRole('button',{name:/^Modifica viaggio ABCD000000\.?0/}).waitFor({timeout:10000});
 assert.equal(await page.locator('button[data-save]').count(),0,'back on the Registro, not the form');
 assert.equal(trips().length,2);
 assert.ok(has('ABCD0000000'));
 // Reload an existing edit: the scratchpad must preserve the return target.
 await page.getByRole('button',{name:/^Modifica viaggio ABCD000000[.]?0/}).click();
 await page.locator('button[data-save]',{hasText:'Salva modifiche'}).waitFor();
 await fill(page,{container:'ABCD1111111'});
 await page.waitForFunction(async()=>{const store=await import('/LTS-Registro-Viaggi/client-store.mjs');const snapshot=await store.readTripEditorDraft();return snapshot?.draft?.container?.replace(/[^A-Z0-9]/gi,'')==='ABCD1111111'&&snapshot.editFromRegister===true;});
 await page.reload();
 await page.locator('button[data-save]',{hasText:'Salva modifiche'}).waitFor({timeout:30000});
 assert.equal(norm(await val(page,'container')),'ABCD1111111');
 await save(page);
 await page.getByRole('button',{name:/^Modifica viaggio ABCD111111[.]?1/}).waitFor({timeout:10000});
 assert.equal(await page.locator('button[data-save]').count(),0,'recovered edit returns to Registro');
 assert.ok(has('ABCD1111111'));assert.equal(trips().length,2);
 // 3. repeat from the Registro again: route copied, original untouched
 await page.locator('.trip-repeat-action').first().click();
 await page.locator('button[data-save]',{hasText:'Salva viaggio'}).waitFor();
 assert.equal(await val(page,'container'),'');
 assert.ok(['ACME QA'].includes(await val(page,'client')));
 assert.equal(trips().length,2,'no write until Save');
 console.log('ok - insert without card, repeat from Registro, edit-from-Registro including reload returns to Registro (writes '+serverState.writes+')');
 await context.close();
}finally{await browser.close();server.close();}
