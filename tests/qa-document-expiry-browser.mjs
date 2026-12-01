/**
 * LTS Documenti Personali – Smart Scadenze V1.0 in real Chromium (Android Pixel 7).
 * The intercepted Edge endpoint runs the REAL owner-only handler
 * (supabase/functions/lts-driver-documents/expiry-handler.mjs) on an in-memory
 * database that reproduces the migration's guarantees. Two contexts act as two
 * devices of the same driver. Synthetic data only; no network, no Supabase.
 * Not covered here (needs a physical device and a push service): delivery of a
 * real push notification with the app closed.
 */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,sep,extname} from 'node:path';
import {createRequire} from 'node:module';
import {handleExpiryAction} from '../supabase/functions/lts-driver-documents/expiry-handler.mjs';
import {fakeDb} from './fixtures/expiry-fake-db.mjs';

const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const prefix='/LTS-Registro-Viaggi/';
const require=createRequire(import.meta.url);
const runner=process.env.LTS_BROWSER_PLAYWRIGHT;
const {chromium,devices}=require(runner?runner+'/node_modules/playwright':'playwright');
const SUPA='https://otrqynkscpbeyuvdlgpg.supabase.co';
const PAYROLL=SUPA+'/functions/v1/lts-payroll',PERSONAL=SUPA+'/functions/v1/lts-driver-documents';
const DRIVER='00000000-0000-4000-8000-00000000000a';
const NOW=Date.parse('2026-12-01T11:00:00Z');
const mime={'.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml'};
const stubs={
 'account-access.mjs':`const s=()=>window.__qaAccount;
export const isVerified=()=>s().verified;export const hasSession=()=>s().verified;
export const getRole=()=>s().role;export const getAccountId=()=>'account:'+s().id;
export async function restoreDriverSession(){}
export async function verifySession(){if(!s().verified)throw Error('Sessione scaduta.');return {role:s().role};}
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

const db=fakeDb({now:()=>NOW});
db.tables.lts_account_access.push({user_id:DRIVER,role:'driver',enabled:true,removed_at:null});
const calls=[];let fileSeq=0;
async function route(context){
 await context.route(PAYROLL,r=>r.fulfill({status:403,contentType:'application/json',
  headers:{'Access-Control-Allow-Origin':origin},body:JSON.stringify({error:'Documenti non ancora abilitati per questo account.'})}));
 await context.route(PERSONAL,async r=>{
  const req=r.request(),type=req.headers()['content-type']||'';
  const reply=(status,body)=>r.fulfill({status,contentType:'application/json',headers:{'Access-Control-Allow-Origin':origin,'Cache-Control':'no-store'},body:JSON.stringify(body)});
  if(!/^Bearer .{50,}/.test(req.headers()['authorization']||''))return reply(401,{error:'Effettua nuovamente l’accesso.'});
  if(type.startsWith('multipart/form-data')){
   const text=(req.postDataBuffer()||Buffer.alloc(0)).toString('latin1');
   const field=n=>(new RegExp('name="'+n+'"\\r\\n\\r\\n([^\\r]*)').exec(text)||[])[1]||'';
   const isPng=/PNG/.test(text);
   const doc={id:'f0000000-0000-4000-8000-'+String(++fileSeq).padStart(12,'0'),owner_id:DRIVER,title:Buffer.from(field('title'),'latin1').toString('utf8'),
    folder:field('folder'),mime_type:isPng?'image/png':'application/pdf',file_size:100,version:1,deleted_at:null,
    created_at:new Date(NOW).toISOString(),updated_at:new Date(NOW).toISOString(),original_filename:isPng?'f.png':'f.pdf'};
   db.tables.lts_driver_personal_documents.push(doc);calls.push('upload:'+doc.folder);
   return reply(201,{document:doc});
  }
  const input=JSON.parse(req.postData()||'{}');calls.push(input.action);
  if(input.action==='list')return reply(200,{documents:db.tables.lts_driver_personal_documents.filter(d=>d.owner_id===DRIVER&&!d.deleted_at)});
  if(input.action==='download'){
   const d=db.tables.lts_driver_personal_documents.find(x=>x.id===input.id&&x.owner_id===DRIVER);
   if(!d)return reply(404,{error:'Documento non disponibile.'});
   return r.fulfill({status:200,body:d.mime_type==='image/png'?png:pdf,headers:{'Content-Type':d.mime_type,'Access-Control-Allow-Origin':origin}});
  }
  try{return reply(200,await handleExpiryAction({db,actor:{userId:DRIVER},input,now:NOW}));}
  catch(e){return reply(e?.status||503,{error:e?.message||'Servizio documenti temporaneamente non disponibile.'});}
 });
}
async function device(browser,{hash='',userAgent}={}){
 const context=await browser.newContext({...devices['Pixel 7'],...(userAgent?{userAgent}:{}),serviceWorkers:'block'});
 await route(context);
 await context.addInitScript(id=>{window.__qaAccount={id,role:'driver',verified:true};},DRIVER);
 const page=await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+prefix+'documenti/?from=profile'+hash,{waitUntil:'load'});
 await page.waitForSelector('#personal:not([hidden])');
 return {context,page,errors};
}
const cardLevel=(page,text)=>page.locator('.expiry-card',{hasText:text}).getAttribute('class');
const noOverflow=page=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1);
async function addRecord(page,{kind,label,number,categories=[],issued,expires,front,back,reminder}){
 await page.click('#expiry-add');
 const d=page.locator('dialog.expiry-editor[open]');
 await d.waitFor();
 await d.locator('select').first().selectOption(kind);
 if(label)await d.getByLabel(/Nome del documento|Descrizione/).fill(label);
 if(number)await d.getByLabel('Numero documento').fill(number);
 for(const [code,date] of categories){
  await d.locator('#cat-'+code).check();
  if(date)await d.getByLabel('Scadenza categoria '+code,{exact:true}).fill(date);
 }
 if(issued)await d.getByLabel('Data di rilascio').fill(issued);
 if(expires)await d.getByLabel(/Data di scadenza/).fill(expires);
 if(front)await d.locator('fieldset.expiry-attachment').nth(0).locator('input[type=file]').setInputFiles(front);
 if(back)await d.locator('fieldset.expiry-attachment').nth(1).locator('input[type=file]').setInputFiles(back);
 if(reminder){await d.getByPlaceholder('es. 120').fill(String(reminder));await d.getByRole('button',{name:'Aggiungi'}).click();}
 await d.locator('button[type=submit]').click();
 await page.waitForFunction(()=>!document.querySelector('dialog.expiry-editor'));
}
let browser,passed=0;
const step=async(name,fn)=>{await fn();passed++;console.log('ok - '+name);};
// Optional evidence: LTS_SCREENSHOT_DIR=<dir> saves synthetic-data screenshots.
const shot=async(page,name)=>{if(process.env.LTS_SCREENSHOT_DIR)await page.screenshot({path:resolve(process.env.LTS_SCREENSHOT_DIR,name+'.png'),fullPage:true});};
try{
 browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 const a=await device(browser);
 await step('Scadenze is the default view of «Documenti personali»; archive stays one tap away',async()=>{
  await a.page.waitForSelector('#expiry-list .empty-personal');
  assert.equal(await a.page.locator('[data-personal-view="scadenze"]').getAttribute('aria-pressed'),'true');
  assert.equal(await a.page.locator('#archive-view').isHidden(),true);
  assert.ok(await noOverflow(a.page));
 });
 await step('licence with categories, per-category expiry, number, front photo and back PDF',async()=>{
  await addRecord(a.page,{kind:'patente',number:'u1234567x',categories:[['B',''],['C','2027-01-20'],['CE','2027-01-20']],
   issued:'2017-01-20',expires:'2032-01-20',reminder:120,
   front:{name:'fronte.png',mimeType:'image/png',buffer:png},back:{name:'retro.pdf',mimeType:'application/pdf',buffer:pdf}});
  const card=a.page.locator('.expiry-card',{hasText:'Patente di guida'});
  await card.waitFor();
  assert.match(await card.getAttribute('class'),/level-orange/,'C/CE expire in 50 days: orange');
  assert.match(await card.textContent(),/Scade tra 50 giorni/);
  assert.match(await card.textContent(),/U1234567X/);
  assert.match(await card.textContent(),/120 gg/);
  assert.equal(await card.locator('.expiry-category').count(),3);
  assert.deepEqual(calls.filter(c=>c.startsWith('upload')),['upload:patente','upload:patente']);
  const rec=db.tables.lts_driver_document_records[0];
  assert.ok(rec.front_document_id&&rec.back_document_id&&rec.front_document_id!==rec.back_document_id);
  await card.getByRole('button',{name:'Fronte'}).click();
  await a.page.waitForSelector('dialog.document-preview[open] img');
  await a.page.getByRole('button',{name:'Chiudi'}).click();
 });
 await step('CQC, carta tachigrafica, ADR and a custom document get green / orange / red indicators',async()=>{
  await addRecord(a.page,{kind:'tachigrafo',number:'I100000123',expires:'2026-12-11'});
  await addRecord(a.page,{kind:'cqc',categories:[['merci']],expires:'2028-06-30'});
  await addRecord(a.page,{kind:'adr',categories:[['base'],['cisterne']],expires:'2026-11-20'});
  await addRecord(a.page,{kind:'personalizzato',label:'Visita medica',expires:'2027-02-15'});
  await a.page.waitForFunction(()=>document.querySelectorAll('.expiry-card').length===5);
  assert.match(await cardLevel(a.page,'Carta tachigrafica'),/level-red/);
  assert.match(await cardLevel(a.page,'CQC'),/level-green/);
  assert.match(await cardLevel(a.page,'Certificato ADR'),/level-red/);
  assert.match(await a.page.locator('.expiry-card',{hasText:'Certificato ADR'}).textContent(),/Scaduto da 11 giorni/);
  assert.match(await cardLevel(a.page,'Visita medica'),/level-orange/);
  const labels=await a.page.locator('.expiry-card .validity-dot').evaluateAll(n=>n.map(x=>x.getAttribute('aria-label')));
  assert.ok(labels.every(l=>/^(Rosso|Arancione|Verde|Senza)/.test(l)),'colour is never the only cue');
  const summary=await a.page.locator('#expiry-summary').textContent();
  await shot(a.page,'smart-scadenze-elenco');
  assert.match(summary,/2 urgenti o scaduti/);assert.match(summary,/2 in scadenza/);assert.match(summary,/1 valido/);
 });
 await step('invalid input is explained in the editor and nothing is saved',async()=>{
  const before=db.tables.lts_driver_document_records.length;
  await a.page.click('#expiry-add');
  const d=a.page.locator('dialog.expiry-editor[open]');
  await d.locator('select').first().selectOption('patente');
  await d.getByLabel(/Data di scadenza/).fill('2030-01-01');
  await d.locator('button[type=submit]').click();
  await d.locator('.notice.error',{hasText:'categoria'}).waitFor();
  await d.getByRole('button',{name:'Annulla'}).click();
  assert.equal(db.tables.lts_driver_document_records.length,before);
 });
 await step('notification centre: one notice per document step, unread badge, mark read',async()=>{
  await a.page.click('[data-personal-view="notifiche"]');
  await a.page.waitForFunction(()=>document.querySelectorAll('#notifications-list .notice-row').length===4);
  assert.equal(await a.page.locator('#expiry-unread').textContent(),'4');
  const texts=await a.page.locator('#notifications-list strong').allTextContents();
  assert.ok(texts.some(t=>/«Certificato ADR» è scaduto il 20\/11\/2026/.test(t)),texts.join('|'));
  assert.ok(texts.some(t=>/«Patente di guida» scade tra 50 giorni/.test(t)));
  assert.equal(db.tables.lts_driver_expiry_notifications.length,4,'no duplicates after many refreshes');
  await shot(a.page,'smart-scadenze-notifiche');
  await a.page.locator('.notice-row',{hasText:'Visita medica'}).getByRole('button',{name:'Segna come letta'}).click();
  await a.page.waitForFunction(()=>document.querySelector('#expiry-unread').textContent==='3');
  await a.page.click('#notifications-read-all');
  await a.page.waitForFunction(()=>document.querySelector('#expiry-unread').hidden);
  assert.match(await a.page.locator('#push-state').textContent(),/non ancora attive|Home|Notifiche/);
 });
 await step('renewal moves the expiry forward, turns the card green and closes the old cycle',async()=>{
  await a.page.click('[data-personal-view="scadenze"]');
  const card=a.page.locator('.expiry-card',{hasText:'Carta tachigrafica'});
  await card.getByRole('button',{name:'Rinnova'}).click();
  const d=a.page.locator('dialog.expiry-editor[open]');
  assert.equal(await d.getByLabel('Data di rilascio').inputValue(),'2026-12-01');
  await d.getByLabel(/Data di scadenza/).fill('2026-12-05');
  await d.locator('button[type=submit]').click();
  await d.locator('.notice.error',{hasText:'successiva'}).waitFor();
  await d.getByLabel(/Data di scadenza/).fill('2031-12-01');
  await d.locator('button[type=submit]').click();
  await a.page.waitForFunction(()=>!document.querySelector('dialog.expiry-editor'));
  await a.page.waitForFunction(()=>/level-green/.test(document.querySelector('.expiry-card[data-id]')&&[...document.querySelectorAll('.expiry-card')].find(c=>/Carta tachigrafica/.test(c.textContent)).className));
  assert.match(await card.textContent(),/Rinnovi1/);
  const rec=db.tables.lts_driver_document_records.find(r=>r.kind==='tachigrafo');
  assert.equal(rec.renewal_count,1);assert.equal(rec.expires_on,'2031-12-01');
 });
 const b=await device(browser,{hash:'#notifiche'});
 await step('second device: deep link opens the centre; same data from the server',async()=>{
  await b.page.waitForFunction(()=>!document.getElementById('notifications-view').hidden);
  await b.page.click('[data-personal-view="scadenze"]');
  await b.page.waitForFunction(()=>document.querySelectorAll('.expiry-card').length===5);
 });
 await step('stale device cannot overwrite a newer edit (version compare-and-swap)',async()=>{
  await b.page.locator('.expiry-card',{hasText:'CQC'}).getByRole('button',{name:'Modifica'}).click();
  const d=b.page.locator('dialog.expiry-editor[open]');
  await d.getByLabel('Note').fill('da B');
  await d.locator('button[type=submit]').click();
  await b.page.waitForFunction(()=>!document.querySelector('dialog.expiry-editor'));
  await a.page.locator('.expiry-card',{hasText:'CQC'}).getByRole('button',{name:'Modifica'}).click();
  const e=a.page.locator('dialog.expiry-editor[open]');
  await e.getByLabel('Note').fill('da A, versione vecchia');
  await e.locator('button[type=submit]').click();
  await a.page.waitForFunction(()=>!document.querySelector('dialog.expiry-editor'));
  assert.equal(db.tables.lts_driver_document_records.find(r=>r.kind==='cqc').notes,'da B');
  await a.page.waitForFunction(()=>/da B/.test([...document.querySelectorAll('.expiry-card')].find(c=>/CQC/.test(c.textContent))?.textContent||''));
 });
 await step('trash and restore keep data and attachments; nothing is hard-deleted',async()=>{
  a.page.once('dialog',d=>d.accept());
  await a.page.locator('.expiry-card',{hasText:'Visita medica'}).getByRole('button',{name:'Elimina'}).click();
  await a.page.waitForFunction(()=>document.querySelectorAll('#expiry-list .expiry-card').length===4);
  await a.page.click('#expiry-trash-toggle');
  await a.page.locator('.expiry-card',{hasText:'Visita medica'}).getByRole('button',{name:'Ripristina'}).click();
  await a.page.click('#expiry-trash-toggle');
  await a.page.waitForFunction(()=>document.querySelectorAll('#expiry-list .expiry-card').length===5);
  assert.equal(db.tables.lts_driver_document_records.length,5);
 });
 await step('offline summary stored for the dashboard holds only kind and dates',async()=>{
  const raw=await a.page.evaluate(()=>localStorage.getItem('lts-doc-expiry-summary-v1'));
  const value=JSON.parse(raw);
  assert.equal(value.owner,'account:'+DRIVER);assert.equal(value.items.length,5);
  assert.doesNotMatch(raw,/U1234567X|I100000123|Visita medica|da B/);
 });
 await step('narrow Android screen (360 px): no horizontal overflow in list and editor',async()=>{
  await a.page.setViewportSize({width:360,height:740});
  assert.ok(await noOverflow(a.page));
  await a.page.click('#expiry-add');
  await a.page.waitForSelector('dialog.expiry-editor[open]');
  assert.ok(await a.page.evaluate(()=>{const d=document.querySelector('dialog.expiry-editor');return d.scrollWidth<=d.clientWidth+1&&d.getBoundingClientRect().right<=window.innerWidth+1;}));
  await shot(a.page,'smart-scadenze-editor-360');
  await a.page.getByRole('button',{name:'Annulla'}).click();
 });
 const android=await device(browser,{hash:'#notifiche',userAgent:devices['Pixel 7'].userAgent+' LTSAndroid/12'});
 await step('Android app (WebView): centre works, push explained without errors',async()=>{
  await android.page.waitForFunction(()=>document.querySelectorAll('#notifications-list .notice-row').length>0);
  await android.page.waitForFunction(()=>/app Android/.test(document.getElementById('push-state').textContent));
  assert.equal(await android.page.locator('#push-actions').isHidden(),true);
 });
 await step('background clears personal data from the page; foreground refetches',async()=>{
  const hide=v=>a.page.evaluate(h=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>h});document.dispatchEvent(new Event('visibilitychange'));},v);
  await hide(true);
  assert.equal(await a.page.locator('.expiry-card').count(),0);
  await hide(false);
  await a.page.waitForFunction(()=>document.querySelectorAll('.expiry-card').length===5);
 });
 assert.deepEqual([...a.errors,...b.errors,...android.errors].filter(e=>!/sandboxed and lacks/.test(e)),[],'no application errors');
 console.log(`LTS Smart Scadenze browser (Chromium, Android Pixel 7): ${passed}/13 passed`);
 assert.equal(passed,13);
}finally{await browser?.close();server.close();}
