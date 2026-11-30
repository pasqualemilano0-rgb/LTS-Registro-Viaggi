/** Real Chromium/WebKit cross-origin framing regression; synthetic local pages only. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {extname,resolve,sep} from 'node:path';

const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const runner=process.env.LTS_BROWSER_PLAYWRIGHT;
const {chromium,webkit}=createRequire(import.meta.url)(runner?runner+'/node_modules/playwright':'playwright');
const engine=process.env.LTS_BROWSER_ENGINE==='webkit'?'webkit':'chromium';
const browserType=engine==='webkit'?webkit:chromium;
const mime={'.html':'text/html; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
 '.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml'};

const app=createServer(async(req,res)=>{
 const path=decodeURIComponent(new URL(req.url,'http://local').pathname).replace(/^\/+/, '');
 const file=resolve(root,path.endsWith('/')||!path?path+'index.html':path);
 if(file!==root&&!file.startsWith(root+sep)){res.writeHead(403).end();return;}
 try{const body=await readFile(file);res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':'no-store'}).end(body);}
 catch{res.writeHead(404).end();}
});
await new Promise(ok=>app.listen(0,'127.0.0.1',ok));
const appOrigin='http://127.0.0.1:'+app.address().port;
const parent=createServer((req,res)=>{
 const target=new URL(req.url,'http://local').searchParams.get('target')||'';
 res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}).end(
  '<!doctype html><title>hostile parent</title><iframe src="'+target.replaceAll('&','&amp;').replaceAll('"','&quot;')+'"></iframe>');
});
await new Promise(ok=>parent.listen(0,'127.0.0.1',ok));
const parentOrigin='http://127.0.0.1:'+parent.address().port;

let browser;
try{
 browser=await browserType.launch(engine==='chromium'?{headless:true,args:['--no-sandbox']}:{headless:true});
 const context=await browser.newContext({serviceWorkers:'block'});
 const forbidden=[];
 context.on('request',request=>{
  const url=request.url();
  if(/(?:driver-documents|personal-documents|admin-documents|recupera-password)\.mjs/.test(url)||
     url.includes('.supabase.co/'))forbidden.push(url);
 });
 const page=await context.newPage();
 for(const path of ['documenti/','viaggi/documenti/','amministratore/buste-paga/','recupera-password.html']){
  const target=appOrigin+'/'+path;
  await page.goto(parentOrigin+'/?target='+encodeURIComponent(target));
  const frame=page.frames().find(candidate=>candidate.url()===target);
  assert.ok(frame,'framed target loaded: '+path);
  await frame.waitForSelector('main[role="alert"]');
  assert.match(await frame.locator('body').innerText(),/Apri LTS direttamente/);
  assert.equal(await frame.locator('input, form, #content, #workspace').count(),0,path);
 }
 assert.deepEqual(forbidden,[],'application modules and private APIs must not run in a frame');
 const topLevel=[
  ['documenti/','driver-documents.mjs'],
  ['viaggi/documenti/','driver-documents.mjs'],
  ['amministratore/buste-paga/','admin-documents.mjs'],
  ['recupera-password.html','recupera-password.mjs']
 ];
 for(const [path,module] of topLevel){
  const requested=page.waitForRequest(request=>new URL(request.url()).pathname.endsWith('/'+module));
  await page.goto(appOrigin+'/'+path);
  await requested;
 }
 await context.close();
 // A copied top-level document/password page must stop before application imports.
 // All clone-host requests are fulfilled from local fixtures; no external site is contacted.
 const clone=await browser.newContext({serviceWorkers:'block'});
 const cloneOrigin='https://lts-clone.invalid';
 const cloneRequests=[];
 clone.on('request',request=>cloneRequests.push(request.url()));
 await clone.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.origin!==cloneOrigin){await route.abort();return;}
  const path=decodeURIComponent(u.pathname).replace(/^\/LTS-Registro-Viaggi\//,'').replace(/^\/+/,'');
  const file=resolve(root,path.endsWith('/')||!path?path+'index.html':path);
  if(!file.startsWith(root+sep)){await route.abort();return;}
  try{await route.fulfill({status:200,contentType:mime[extname(file)]||'application/octet-stream',body:await readFile(file)});}
  catch{await route.fulfill({status:404,body:''});}
 });
 const clonePage=await clone.newPage();
 for(const [path] of topLevel){
  await clonePage.goto(cloneOrigin+'/'+path);
  await clonePage.waitForSelector('main[role="alert"]');
  assert.match(await clonePage.locator('body').innerText(),/Indirizzo LTS non autorizzato/);
  assert.equal(await clonePage.locator('main a').getAttribute('href'),'https://pasqualemilano0-rgb.github.io/LTS-Registro-Viaggi/');
  assert.equal(await clonePage.locator('input,form,#content,#workspace').count(),0,path);
 }
 assert.deepEqual(cloneRequests.filter(url=>/(?:driver-documents|personal-documents|admin-documents|recupera-password)\.mjs/.test(url)||url.includes('.supabase.co/')),[]);
 // The shared origin loader must also stop the three account-bearing app shells
 // before app/admin code is imported on a copied domain.
 for(const path of ['', 'viaggi/', 'amministratore/']){
  const before=cloneRequests.length;
  await clonePage.goto(cloneOrigin+'/'+path);
  await clonePage.waitForSelector('main[role="alert"]');
  assert.match(await clonePage.locator('body').innerText(),/Indirizzo LTS non autorizzato/);
  const requested=cloneRequests.slice(before);
  assert.deepEqual(requested.filter(url=>/(?:\/app|\/admin|\/security-center|\/account-access)\.mjs(?:[?#]|$)/.test(url)),[],path||'/');
 }
 await clone.close();
 console.log(`PASS ${engine} frame/origin guard: 4 hostile frames and 7 cloned top-level pages blocked; 4 local top-level entries load normally`);
}finally{
 await browser?.close();
 await Promise.all([new Promise(ok=>app.close(ok)),new Promise(ok=>parent.close(ok))]);
}
