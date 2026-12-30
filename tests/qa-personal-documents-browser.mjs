/**
 * «I miei documenti» → Documenti personali in real Chromium (Android Pixel 7).
 * Synthetic account + synthetic stateful API (versions, trash, owner binding):
 * two browser contexts act as two devices of the same driver, a third context
 * with empty storage acts as a reinstalled PWA. No network, no real data.
 * This is NOT an authenticated live test against Supabase.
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
const SUPA='https://otrqynkscpbeyuvdlgpg.supabase.co';
const PAYROLL=SUPA+'/functions/v1/lts-payroll',PERSONAL=SUPA+'/functions/v1/lts-driver-documents';
const DRIVER='00000000-0000-4000-8000-00000000000a';
const mime={'.mjs':'text/javascript; charset=utf-8','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml'};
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
 try{const body=await readFile(file);res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':'no-cache'}).end(body);}
 catch{res.writeHead(404).end();}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const origin='http://127.0.0.1:'+server.address().port;
const pdf=Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n'+' '.repeat(40),'latin1');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');

// One shared server-side store = the source of truth for every device.
const store={docs:[],calls:[],payrollStatus:403,fail:null,seq:0};
const ts=()=>new Date(Date.UTC(2026,10,30,9,0,store.seq++)).toISOString();
async function route(context){
 await context.route(PAYROLL,r=>r.fulfill({status:store.payrollStatus,contentType:'application/json',
  headers:{'Access-Control-Allow-Origin':origin},body:JSON.stringify(store.payrollStatus===200?{documents:[]}:{error:'Documenti non ancora abilitati per questo account.'})}));
 await context.route(PERSONAL,async r=>{
  const req=r.request(),type=req.headers()['content-type']||'';
  const reply=(status,body)=>r.fulfill({status,contentType:'application/json',headers:{'Access-Control-Allow-Origin':origin,'Cache-Control':'no-store'},body:JSON.stringify(body)});
  if(!/^Bearer .{50,}/.test(req.headers()['authorization']||''))return reply(401,{error:'Effettua nuovamente l’accesso.'});
  if(store.fail){const f=store.fail;store.fail=null;return reply(f.status,{error:f.error});}
  if(type.startsWith('multipart/form-data')){
   const body=req.postDataBuffer()||Buffer.alloc(0),text=body.toString('latin1');
   store.calls.push('upload');
   const field=n=>(new RegExp('name="'+n+'"\\r\\n\\r\\n([^\\r]*)').exec(text)||[])[1]||'';
   const fileName=(/filename="([^"]+)"/.exec(text)||[])[1]||'';
   if(!/%PDF-|PNG/.test(text))return reply(400,{error:'File non valido: carica un PDF, JPG o PNG integro fino a 8 MB.'});
   const kind=/\.png$/i.test(fileName)?'image/png':'application/pdf';
   const doc={id:'d0000000-0000-4000-8000-'+String(store.docs.length+1).padStart(12,'0'),title:field('title'),folder:field('folder')||'altro',
    original_filename:fileName,mime_type:kind,file_size:kind==='image/png'?png.length:pdf.length,version:1,created_at:ts(),updated_at:ts(),deleted_at:null};
   store.docs.push(doc);return reply(201,{document:doc});
  }
  const input=JSON.parse(req.postData()||'{}');store.calls.push(input.action);
  // Smart Scadenze views (covered by qa-document-expiry-browser.mjs): empty state.
  if(input.action==='records')return reply(200,{records:[],attachments:{},today:'2026-11-30'});
  if(input.action==='notifications')return reply(200,{notifications:[],unread:0,today:'2026-11-30'});
  if(input.action==='summary')return reply(200,{items:[],unread:0,today:'2026-11-30'});
  const doc=store.docs.find(d=>d.id===input.id);
  if(input.action==='list')return reply(200,{documents:store.docs.filter(d=>input.trash?d.deleted_at:!d.deleted_at)
   .filter(d=>!input.folder||d.folder===input.folder).slice().reverse()});
  if(!doc)return reply(404,{error:'Documento non disponibile.'});
  if(input.action==='download')return r.fulfill({status:200,body:doc.mime_type==='image/png'?png:pdf,
   headers:{'Content-Type':doc.mime_type,'Access-Control-Allow-Origin':origin,'Cache-Control':'no-store'}});
  if(input.version!==doc.version)return reply(409,{error:'Documento modificato su un altro dispositivo. Aggiorna l’elenco.'});
  if(input.action==='rename')Object.assign(doc,{title:input.title,folder:input.folder});
  if(input.action==='trash')doc.deleted_at=ts();
  if(input.action==='restore')doc.deleted_at=null;
  Object.assign(doc,{version:doc.version+1,updated_at:ts()});
  return reply(200,{document:doc});
 });
}
async function device(browser,{role='driver'}={}){
 const context=await browser.newContext({...devices[process.env.LTS_DOCUMENTS_DEVICE||'Pixel 7'],serviceWorkers:'block'});
 await route(context);
 await context.addInitScript(([id,r])=>{window.__qaAccount={id,role:r,verified:true};},[DRIVER,role]);
 const page=await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+prefix+'documenti/?from=profile',{waitUntil:'load'});
 // The file archive is now the third view of «Documenti personali».
 if(role==='driver'){await page.waitForSelector('[data-personal-view="archivio"]:visible');await page.click('[data-personal-view="archivio"]');}
 return {context,page,errors};
}
const titles=page=>page.locator('#personal-list .personal-row strong').allTextContents();
async function upload(page,name,bytes,title,folder){
 await page.setInputFiles('#personal-file',{name,mimeType:name.endsWith('.png')?'image/png':'application/pdf',buffer:bytes});
 if(title!==undefined)await page.fill('#personal-title-input',title);
 if(folder)await page.selectOption('#personal-folder',folder);
 await page.click('#personal-submit');
}
let browser,passed=0;
const step=async(name,fn)=>{await fn();passed++;console.log('ok - '+name);};
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.LTS_CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox']});
 const a=await device(browser);
 await step('payroll pilot denial (403) opens the personal archive instead of an error',async()=>{
  await a.page.waitForSelector('#personal:not([hidden])');
  assert.equal(await a.page.locator('#payroll-panel').isHidden(),true);
  assert.equal(await a.page.locator('[data-personal-tab]').getAttribute('aria-pressed'),'true');
  await a.page.waitForSelector('#personal-list .empty-personal');
  assert.ok(await a.page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'no horizontal overflow');
 });
 await step('Notifiche: solo Scadenze e Archivio file; pannello da ingranaggio, Escape, indietro, focus e nessun overflow',async()=>{
  const pg=a.page;
  assert.deepEqual(await pg.locator('[data-personal-view]').evaluateAll(n=>n.map(b=>b.dataset.personalView)),['scadenze','archivio']);
  const g=pg.locator('#notif-settings'),r=pg.locator('#refresh');
  assert.equal(await g.isVisible(),true);
  const [gb,rb]=[await g.boundingBox(),await r.boundingBox()];
  assert.ok(gb.x+gb.width<=rb.x+1,'ingranaggio a sinistra di Aggiorna');
  assert.ok(gb.width>=44&&gb.height>=44,'area touch >=44px');
  assert.equal(await pg.locator('#notif-panel').isHidden(),true);
  await g.click();
  await pg.waitForSelector('#notif-panel:not([hidden])');
  for(const id of ['push-state','push-enable','push-test','push-disable','notifications-read-all','notifications-list'])assert.equal(await pg.locator('#'+id).count(),1,id);
  assert.equal(await pg.evaluate(()=>document.activeElement.id),'notif-close');
  assert.equal(await g.getAttribute('aria-expanded'),'true');
  const box=await pg.locator('.notif-sheet').boundingBox();
  assert.ok(box.x>=0&&box.x+box.width<=pg.viewportSize().width+1,'pannello senza overflow');
  assert.ok(await pg.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'no horizontal overflow');
  for(const w of [320,375,390,430,768]){
   await pg.setViewportSize({width:w,height:780});
   const m=await pg.evaluate(()=>({o:document.documentElement.scrollWidth-innerWidth,s:document.querySelector('.notif-sheet').getBoundingClientRect(),b:[...document.querySelectorAll('#notif-settings,#refresh')].map(n=>n.getBoundingClientRect().right)}));
   assert.ok(m.o<=1,'overflow a '+w+'px');assert.ok(m.s.right<=w+1&&m.s.left>=-1,'sheet a '+w+'px');assert.ok(Math.max(...m.b)<=w,'pulsanti nel viewport a '+w+'px');
  }
  await pg.setViewportSize({width:412,height:915});
  await pg.keyboard.press('Escape');
  await pg.waitForSelector('#notif-panel',{state:'hidden'});
  assert.equal(await pg.evaluate(()=>document.activeElement.id),'notif-settings','focus restituito');
  await g.click();await pg.waitForSelector('#notif-panel:not([hidden])');
  await pg.goBack();
  await pg.waitForSelector('#notif-panel',{state:'hidden'});
  assert.equal(await pg.locator('#push-enable').isDisabled(),true,'nessuna attivazione/permesso automatico');
  assert.ok(pg.url().includes('/documenti/'),'indietro chiude solo il pannello');
 });
 await step('deep link #notifiche apre il pannello; il pannello si chiude al lock account',async()=>{
  const ctx=await browser.newContext({...devices[process.env.LTS_DOCUMENTS_DEVICE||'Pixel 7'],serviceWorkers:'block'});await route(ctx);
  await ctx.addInitScript(([id])=>{window.__qaAccount={id,role:'driver',verified:true};},[DRIVER]);
  const pg=await ctx.newPage();
  await pg.goto(origin+prefix+'documenti/?from=profile#notifiche',{waitUntil:'load'});
  await pg.waitForSelector('#notif-panel:not([hidden])');
  await pg.evaluate(()=>window.dispatchEvent(new Event('lts-account-locked')));
  await pg.waitForSelector('#notif-panel',{state:'hidden'});
  assert.equal(await pg.locator('#notifications-list').evaluate(n=>n.children.length),0,'elenco ripulito');
  await ctx.close();
 });
 await step('upload PDF with auto-filled name, progress state and success message',async()=>{
  await a.page.setInputFiles('#personal-file',{name:'Patente C fronte.pdf',mimeType:'application/pdf',buffer:pdf});
  assert.equal(await a.page.inputValue('#personal-title-input'),'Patente C fronte');
  await a.page.selectOption('#personal-folder','patente');
  await a.page.click('#personal-submit');
  await a.page.waitForFunction(()=>/caricato/.test(document.querySelector('#personal-status')?.textContent||''));
  assert.deepEqual(await titles(a.page),['Patente C fronte']);
  assert.equal(await a.page.locator('#personal-progress').isHidden(),true);
  assert.equal(await a.page.inputValue('#personal-title-input'),'','form reset after success');
 });
 await step('upload PNG image into another folder; folder filter narrows the list',async()=>{
  await upload(a.page,'tessera.png',png,'Carta tachigrafica','tachigrafo');
  await a.page.waitForFunction(()=>document.querySelectorAll('#personal-list .personal-row').length===2);
  await a.page.selectOption('#personal-filter','tachigrafo');
  await a.page.waitForFunction(()=>document.querySelectorAll('#personal-list .personal-row').length===1);
  assert.deepEqual(await titles(a.page),['Carta tachigrafica']);
  await a.page.selectOption('#personal-filter','');
  await a.page.waitForFunction(()=>document.querySelectorAll('#personal-list .personal-row').length===2);
 });
 await step('invalid file shows the server error and keeps the form for retry',async()=>{
  await upload(a.page,'finto.pdf',Buffer.from('<html>not a pdf</html>'.repeat(5)),'Finto');
  await a.page.waitForFunction(()=>/non valido/.test(document.querySelector('#personal-status')?.textContent||''));
  assert.equal(await a.page.inputValue('#personal-title-input'),'Finto');
  assert.equal(store.docs.length,2);
  await a.page.fill('#personal-title-input','');
 });
 await step('network failure during upload reports the problem without losing data',async()=>{
  store.fail={status:503,error:'Servizio documenti temporaneamente non disponibile.'};
  await upload(a.page,'cqc.pdf',Buffer.concat([pdf,Buffer.from(' ')]),'CQC');
  await a.page.waitForFunction(()=>/temporaneamente/.test(document.querySelector('#personal-status')?.textContent||''));
  assert.equal(await a.page.locator('#personal-submit').isEnabled(),true);
  assert.equal(store.docs.length,2);
 });
 await step('preview: image in <img>, PDF in sandboxed iframe, blob released on close',async()=>{
  const row=a.page.locator('.personal-row',{hasText:'Carta tachigrafica'});
  await row.getByRole('button',{name:'Apri'}).click();
  await a.page.waitForSelector('dialog.document-preview[open] img.document-image-preview');
  assert.match(await a.page.getAttribute('dialog.document-preview img','src'),/^blob:/);
  await a.page.getByRole('button',{name:'Chiudi'}).click();
  await a.page.waitForFunction(()=>!document.querySelector('dialog.document-preview'));
  await a.page.locator('.personal-row',{hasText:'Patente C fronte'}).getByRole('button',{name:'Apri'}).click();
  await a.page.waitForSelector('dialog.document-preview[open] iframe');
  assert.equal(await a.page.getAttribute('dialog.document-preview iframe','sandbox'),'allow-downloads');
  assert.ok(await a.page.locator('dialog.document-preview a[download]').count());
  await a.page.getByRole('button',{name:'Chiudi'}).click();
  await a.page.waitForFunction(()=>!document.querySelector('dialog.document-preview'));
 });
 const b=await device(browser);
 await step('second device sees the same archive (server is the source of truth)',async()=>{
  await b.page.waitForFunction(()=>document.querySelectorAll('#personal-list .personal-row').length===2);
  assert.deepEqual((await titles(b.page)).sort(),['Carta tachigrafica','Patente C fronte']);
 });
 await step('rename/move on device B; stale device A gets a conflict, never overwrites',async()=>{
  await b.page.locator('.personal-row',{hasText:'Patente C fronte'}).getByRole('button',{name:'Rinomina'}).click();
  await b.page.fill('dialog.personal-edit input','Patente C (fronte)');
  await b.page.selectOption('dialog.personal-edit select','patente');
  await b.page.click('dialog.personal-edit button[type="submit"]');
  await b.page.waitForFunction(()=>[...document.querySelectorAll('#personal-list strong')].some(s=>s.textContent==='Patente C (fronte)'));
  await a.page.locator('.personal-row',{hasText:'Patente C fronte'}).getByRole('button',{name:'Rinomina'}).click();
  await a.page.fill('dialog.personal-edit input','Nome vecchio');
  await a.page.click('dialog.personal-edit button[type="submit"]');
  await a.page.waitForFunction(()=>/altro dispositivo/.test(document.querySelector('#personal-status')?.textContent||''));
  await a.page.waitForFunction(()=>[...document.querySelectorAll('#personal-list strong')].some(s=>s.textContent==='Patente C (fronte)'));
  assert.equal(store.docs[0].title,'Patente C (fronte)');
 });
 await step('delete asks confirmation; cancel keeps it, confirm moves it to the trash',async()=>{
  const row=()=>a.page.locator('.personal-row',{hasText:'Carta tachigrafica'});
  a.page.once('dialog',d=>{assert.match(d.message(),/cestino/);d.dismiss();});
  await row().getByRole('button',{name:'Elimina'}).click();
  await a.page.waitForTimeout(200);
  assert.equal(store.docs[1].deleted_at,null);
  a.page.once('dialog',d=>d.accept());
  await row().getByRole('button',{name:'Elimina'}).click();
  await a.page.waitForFunction(()=>document.querySelectorAll('#personal-list .personal-row').length===1);
  assert.ok(store.docs[1].deleted_at);
 });
 await step('trash view restores the document on any device',async()=>{
  await b.page.click('#personal-trash-toggle');
  await b.page.waitForFunction(()=>[...document.querySelectorAll('#personal-list strong')].some(s=>s.textContent==='Carta tachigrafica'));
  await b.page.locator('.personal-row',{hasText:'Carta tachigrafica'}).getByRole('button',{name:'Ripristina'}).click();
  await b.page.waitForFunction(()=>/ripristinato/.test(document.querySelector('#personal-status')?.textContent||''));
  assert.equal(store.docs[1].deleted_at,null);
  await b.page.click('#personal-trash-toggle');
 });
 await step('Android background clears the list; foreground refetches current data',async()=>{
  const hide=v=>a.page.evaluate(h=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>h});document.dispatchEvent(new Event('visibilitychange'));},v);
  await hide(true);
  assert.equal(await a.page.locator('#personal-list .personal-row').count(),0);
  await hide(false);
  await a.page.waitForFunction(()=>document.querySelectorAll('#personal-list .personal-row').length===2);
 });
 await step('logout + reinstall: a fresh device with empty storage gets everything back',async()=>{
  await a.context.close();await b.context.close();
  const c=await device(browser);
  assert.equal(await c.page.evaluate(()=>localStorage.length+sessionStorage.length),0,'nothing in clear-text web storage');
  await c.page.waitForFunction(()=>document.querySelectorAll('#personal-list .personal-row').length===2);
  const cached=await c.page.evaluate(async()=>{const out=[];for(const k of await caches.keys())for(const r of await (await caches.open(k)).keys())out.push(r.url);return out;});
  assert.equal(cached.length,0,'no document or API response cached');
  await c.context.close();
 });
 await step('administrator session: no personal archive request is ever made',async()=>{
  const before=store.calls.length;
  const m=await device(browser,{role:'admin'});
  await m.page.waitForSelector('#locked:not([hidden])');
  assert.equal(store.calls.length,before);
  await m.context.close();
 });
 const sandbox=/context is sandboxed and lacks the 'allow-same-origin' flag/;
 assert.deepEqual(a.errors.concat(b.errors).filter(e=>!sandbox.test(e)),[],'no application errors');
 console.log(`LTS documenti personali browser (Chromium, ${process.env.LTS_DOCUMENTS_DEVICE||'Pixel 7'}): ${passed}/15 passed`);
 assert.equal(passed,15);
}finally{await browser?.close();server.close();}
