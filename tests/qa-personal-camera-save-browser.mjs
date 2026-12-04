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
const store={docs:[],calls:[],records:[],payrollStatus:403,fail:null,seq:0};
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
   if(!/%PDF-|PNG|JFIF|Exif|\xff\xd8/.test(text))return reply(400,{error:'File non valido: carica un PDF, JPG o PNG integro fino a 8 MB.'});
   const kind=/\.png$/i.test(fileName)?'image/png':'application/pdf';
   const doc={id:'d0000000-0000-4000-8000-'+String(store.docs.length+1).padStart(12,'0'),title:field('title'),folder:field('folder')||'altro',
    original_filename:fileName,mime_type:kind,file_size:kind==='image/png'?png.length:pdf.length,version:1,created_at:ts(),updated_at:ts(),deleted_at:null};
   store.docs.push(doc);return reply(201,{document:store.quirk==='noid'?{}:doc});
  }
  const input=JSON.parse(req.postData()||'{}');store.calls.push(input.action);
  // Smart Scadenze views (covered by qa-document-expiry-browser.mjs): empty state.
  if(input.action==='records')return reply(200,{records:store.records,attachments:Object.fromEntries(store.docs.map(d=>[d.id,{id:d.id,title:d.title,mime_type:d.mime_type,file_size:d.file_size,trashed:false}])),today:'2026-11-30'});
  if(input.action==='record_create'){const rec={id:'e0000000-0000-4000-8000-00000000000'+(store.records.length+1),version:1,...input.record,created_at:ts(),updated_at:ts()};store.records.push(rec);return reply(201,{record:store.quirk==='nolink'?{...rec,front_document_id:null}:rec});}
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
 const context=await browser.newContext({...devices['Pixel 7'],serviceWorkers:'block'});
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
 browser=await chromium.launch({headless:true,args:['--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 const context=await browser.newContext({...devices['Pixel 7'],serviceWorkers:'block',permissions:['camera']});
 await route(context);
 await context.addInitScript(([id])=>{window.__qaAccount={id,role:'driver',verified:true};},[DRIVER]);
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+prefix+'documenti/?from=profile#scadenze',{waitUntil:'load'});
 await step('in-page camera photo is uploaded on Save and the record is created',async()=>{
  await page.waitForSelector('#expiry-add:visible');
  await page.click('#expiry-add');
  await page.waitForSelector('dialog.expiry-editor[open]');
  await page.selectOption('dialog.expiry-editor select >> nth=0','personalizzato');
  await page.fill('dialog.expiry-editor input[maxlength="80"]','Test camera');
  await page.click('dialog.expiry-editor button:has-text("Scatta foto") >> nth=0');
  await page.waitForSelector('dialog.expiry-editor .expiry-camera video');
  await page.waitForFunction(()=>document.querySelector('.expiry-camera video')?.videoWidth>0);
  await page.click('dialog.expiry-editor .expiry-camera button.primary');
  await page.waitForFunction(()=>/Allegato pronto/.test(document.querySelector('dialog.expiry-editor')?.textContent||''));
  const dates=page.locator('dialog.expiry-editor input[type=date]');
  await dates.last().fill('2030-01-01');
  await page.click('dialog.expiry-editor button[type=submit]');
  await page.waitForTimeout(2500);
  const err=await page.locator('dialog.expiry-editor .error, dialog.expiry-editor [role=alert]').allTextContents().catch(()=>[]);
  console.log('calls',JSON.stringify(store.calls),'errors',JSON.stringify(err),'dialogOpen',await page.locator('dialog.expiry-editor[open]').count());
  assert.ok(store.calls.includes('upload'),'upload request must be sent');
  assert.ok(store.calls.includes('record_create'),'record must be created');
  assert.ok(store.records[0].front_document_id,'record is linked to the uploaded photo');
 });

 await step('large native-camera JPEG (4000x3000, noisy, EXIF-less) is prepared and uploaded',async()=>{
  const before=store.calls.filter(c=>c==='upload').length;
  await page.click('#expiry-add');
  await page.waitForSelector('dialog.expiry-editor[open]');
  await page.selectOption('dialog.expiry-editor select >> nth=0','personalizzato');
  await page.fill('dialog.expiry-editor input[maxlength="80"]','Test galleria');
  const size=await page.evaluate(async()=>{
   const c=document.createElement('canvas');c.width=4000;c.height=3000;const g=c.getContext('2d');
   const img=g.createImageData(4000,3000);let x=1;for(let i=0;i<img.data.length;i++){x=(x*1103515245+12345)&0x7fffffff;img.data[i]=i%4===3?255:x>>16&255;}
   g.putImageData(img,0,0);
   const b=await new Promise(r=>c.toBlob(r,'image/jpeg',0.95));
   const dt=new DataTransfer();dt.items.add(new File([b],'IMG_20261204_101500.jpg',{type:'image/jpeg'}));
   const input=document.querySelector('dialog.expiry-editor input[type=file]');input.files=dt.files;input.dispatchEvent(new Event('change'));
   return b.size;
  });
  console.log('source bytes',size);
  await page.locator('dialog.expiry-editor input[type=date]').last().fill('2030-01-01');
  await page.click('dialog.expiry-editor button[type=submit]');
  await page.waitForTimeout(4000);
  const err=await page.locator('dialog.expiry-editor [role=alert]').allTextContents().catch(()=>[]);
  console.log('errors',JSON.stringify(err));
  assert.equal(store.calls.filter(c=>c==='upload').length,before+1,'upload sent');
 });

 await step('Android camera permission prompt backgrounds the PWA: editor survives and camera still works',async()=>{
  await page.click('#expiry-add');
  await page.waitForSelector('dialog.expiry-editor[open]');
  await page.evaluate(()=>{
   const real=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
   window.__release=null;
   navigator.mediaDevices.getUserMedia=c=>{navigator.mediaDevices.getUserMedia=real;return new Promise(res=>{window.__release=()=>res(real(c));});};
  });
  await page.click('dialog.expiry-editor button:has-text("Scatta foto") >> nth=0');
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});
  assert.equal(await page.locator('dialog.expiry-editor[open]').count(),1,'editor still open while backgrounded');
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});document.dispatchEvent(new Event('visibilitychange'));window.__release();});
  await page.waitForFunction(()=>document.querySelector('dialog.expiry-editor')&&!document.querySelector('dialog.expiry-editor').hidden);
  await page.waitForSelector('dialog.expiry-editor .expiry-camera video');
  assert.equal(await page.locator('dialog.expiry-editor[open]').count(),1);
  await page.evaluate(()=>document.querySelector('dialog.expiry-editor').close());
 });

 await step('Save with the camera still open (no shot taken) is blocked with a visible message',async()=>{
  const before=store.calls.filter(c=>c==='upload').length;
  await page.click('#expiry-add');
  await page.waitForSelector('dialog.expiry-editor[open]');
  await page.selectOption('dialog.expiry-editor select >> nth=0','personalizzato');
  await page.fill('dialog.expiry-editor input[maxlength="80"]','Senza scatto');
  await page.locator('dialog.expiry-editor input[type=date]').last().fill('2030-01-01');
  await page.click('dialog.expiry-editor button:has-text("Scatta foto") >> nth=0');
  await page.waitForSelector('dialog.expiry-editor .expiry-camera video');
  await page.click('dialog.expiry-editor button[type=submit]');
  await page.waitForFunction(()=>document.querySelector('.expiry-camera video')?.videoWidth>0);
  await page.waitForFunction(()=>/ancora aperta/.test(document.querySelector('dialog.expiry-editor [role=alert]')?.textContent||''));
  assert.equal(store.calls.filter(c=>c==='upload').length,before);
  await page.locator('dialog.expiry-editor .expiry-camera button.primary').scrollIntoViewIfNeeded();
  await page.click('dialog.expiry-editor .expiry-camera button.primary');
  await page.waitForSelector('dialog.expiry-editor img.expiry-photo-preview:not([hidden])');
  await page.click('dialog.expiry-editor button[type=submit]');
  await page.waitForFunction(()=>!document.querySelector('dialog.expiry-editor[open]'));
  assert.equal(store.calls.filter(c=>c==='upload').length,before+1);
 });

 const openEditor=async name=>{
  await page.click('#expiry-add');
  await page.waitForSelector('dialog.expiry-editor[open]');
  await page.selectOption('dialog.expiry-editor select >> nth=0','personalizzato');
  await page.fill('dialog.expiry-editor input[maxlength="80"]',name);
  await page.locator('dialog.expiry-editor input[type=date]').last().fill('2030-01-01');
 };
 const shoot=async()=>{
  await page.click('dialog.expiry-editor button:has-text("Scatta foto") >> nth=0');
  await page.waitForFunction(()=>document.querySelector('.expiry-camera video')?.videoWidth>0);
  const box=await page.locator('dialog.expiry-editor .expiry-camera button.primary').boundingBox();
  const vh=page.viewportSize().height;
  assert.ok(box&&box.y>=0&&box.y+box.height<=vh-100,'shutter visible without scrolling: '+JSON.stringify(box));
  await page.locator('dialog.expiry-editor .expiry-camera button.primary').scrollIntoViewIfNeeded();
  await page.click('dialog.expiry-editor .expiry-camera button.primary');
  await page.waitForSelector('dialog.expiry-editor img.expiry-photo-preview:not([hidden])');
 };
 const alertText=()=>page.locator('dialog.expiry-editor [role=alert]').textContent();
 await step('server reply without attachment id keeps the editor open with a clear error',async()=>{
  store.quirk='noid';const rec=store.records.length;
  await openEditor('Senza id');await shoot();
  await page.click('dialog.expiry-editor button[type=submit]');
  await page.waitForFunction(()=>/non confermato/.test(document.querySelector('dialog.expiry-editor [role=alert]')?.textContent||''));
  assert.equal(store.records.length,rec,'no record saved without a confirmed attachment');
  assert.equal(await page.locator('dialog.expiry-editor[open]').count(),1);
  store.quirk=null;
  await page.click('dialog.expiry-editor button[type=submit]');
  await page.waitForFunction(()=>!document.querySelector('dialog.expiry-editor[open]'));
 });
 await step('record reply with a missing link is reported, never shown as success',async()=>{
  store.quirk='nolink';
  await openEditor('Senza link');await shoot();
  await page.click('dialog.expiry-editor button[type=submit]');
  await page.waitForFunction(()=>/non risultano collegati/.test(document.querySelector('dialog.expiry-editor [role=alert]')?.textContent||''));
  assert.equal(await page.locator('dialog.expiry-editor[open]').count(),1);
  store.quirk=null;
  await page.evaluate(()=>document.querySelector('dialog.expiry-editor').close());
 });
 await step('front (camera) + back (file) are linked and both buttons appear on the card',async()=>{
  const uploads=store.calls.filter(c=>c==='upload').length;
  await openEditor('Fronte retro');await shoot();
  await page.setInputFiles('dialog.expiry-editor input[type=file] >> nth=1',{name:'retro.png',mimeType:'image/png',buffer:png});
  await page.click('dialog.expiry-editor button[type=submit]');
  await page.waitForFunction(()=>!document.querySelector('dialog.expiry-editor[open]'));
  assert.equal(store.calls.filter(c=>c==='upload').length-uploads,2);
  const rec=store.records.find(r=>r.label==='Fronte retro');
  assert.ok(rec.front_document_id&&rec.back_document_id&&rec.front_document_id!==rec.back_document_id);
  await page.waitForFunction(()=>[...document.querySelectorAll('#expiry-list button')].some(b=>/^Retro/.test(b.textContent)));
  const labels=await page.locator('#expiry-list button').allTextContents();
  assert.ok(labels.some(l=>/^Fronte/.test(l))&&labels.some(l=>/^Retro/.test(l)),labels.join('|'));
 });
 assert.deepEqual(errors,[]);
}finally{await browser?.close();server.close();}
