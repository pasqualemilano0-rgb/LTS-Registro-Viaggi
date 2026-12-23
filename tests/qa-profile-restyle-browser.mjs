/** UI restyling of driver profile; synthetic session and archive only. */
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
 '.css':'text/css; charset=utf-8','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml'};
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
const serverState={state:{...emptyState(),profile:{firstName:'AUTISTA',lastName:'DEMO'}},revision:1,writes:0};
async function open(browser,device){
 const context=await browser.newContext({...devices[device],serviceWorkers:'block'});
 const page=await context.newPage();
 await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 await context.routeWebSocket('**/*',socket=>socket.close());
 await context.route('https://otrqynkscpbeyuvdlgpg.supabase.co/**',async route=>{
  const request=route.request();
  if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
  const body=JSON.parse(request.postData()||'{}');
  if(body.action==='refresh')return route.fulfill(ok({user_id:ID,role:'driver',access_token:tok('b'),refresh_token:tok('s'),expires_in:3600}));
  if(body.action==='session')return route.fulfill(ok({active:true,user_id:ID,role:'driver'}));
  if(request.url().includes('lts-payroll'))return route.fulfill(ok({documents:[]}));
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

let browser;
try{
 browser=await engine.launch(engine===webkit?{headless:true}:{headless:true,executablePath:process.env.LTS_CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox']});
 for(const device of ['Pixel 7','iPhone 13']){
  const {context,page}=await open(browser,device);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.locator('.profile-button').click();
  const dialog=page.locator('dialog.profile-restyle-dialog[open]');
  await dialog.waitFor();
  assert.equal(await dialog.locator('.profile-restyle-logo').count(),1);
  assert.match(await dialog.locator('.catalog-title').innerText(),/AUTISTA DEMO/i);
  assert.equal(await dialog.locator('[data-profile-action="Sincronizza adesso"]').count(),1);
  assert.equal(await dialog.locator('[data-profile-action="Esporta backup"]').count(),1);
  assert.equal(await dialog.locator('[data-profile-action="Importa backup"]').count(),1);
  assert.equal(await dialog.locator('[data-profile-action="Ricarica dati online"]').count(),1);
  assert.equal(await dialog.locator('[data-profile-action="Esci dall’account"]').count(),1);
  const docs=dialog.locator('[data-profile-action="I MIEI DOCUMENTI"]');
  await docs.waitFor();
  assert.equal(await docs.evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(0, 111, 137)');
  assert.equal(await docs.evaluate(e=>getComputedStyle(e).color),'rgb(255, 255, 255)');

  const metrics=await dialog.evaluate(e=>{const r=e.getBoundingClientRect();return {width:r.width,viewport:innerWidth,scroll:e.scrollWidth,client:e.clientWidth,header:getComputedStyle(e.querySelector('.dialog-header')).backgroundColor}});
  assert.ok(metrics.width>=metrics.viewport-1 && metrics.scroll<=metrics.client+1,JSON.stringify(metrics));
  assert.equal(metrics.header,'rgb(0, 111, 137)');
  await dialog.locator('summary').click();assert.equal(await dialog.locator('input[name="firstName"]').isVisible(),true);
  assert.equal(serverState.writes,0,'opening or editing UI without saving cannot write archive');
  await dialog.locator('summary').click();
  await dialog.locator('.dialog-close').click();assert.equal(await dialog.count(),0);
  assert.deepEqual(errors,[]);
  console.log('ok - '+device+' profile restyle, responsive layout and unchanged actions');
  await context.close();
 }
}finally{await browser?.close();await new Promise(ok=>server.close(ok));}
