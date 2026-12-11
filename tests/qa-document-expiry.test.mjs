/**
 * LTS Documenti Personali – Smart Scadenze V1.0 — browser-side rules, push
 * worker text, encrypted offline summary and UI/offline contracts. Synthetic
 * data only. Backend (Edge functions, migration, dispatcher) tests live in the
 * private LTS repository together with the backend sources.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as X from '../shared/document-expiry.mjs';
import {saveExpirySummary,readExpirySummary,clearExpirySummary} from '../shared/expiry-summary-cache.mjs';

const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const A='aaaaaaaa-0000-4000-8000-00000000000a',B='bbbbbbbb-0000-4000-8000-00000000000b';
const FILE_A1='a1000000-0000-4000-8000-000000000001',FILE_A2='a2000000-0000-4000-8000-000000000002',FILE_B1='b1000000-0000-4000-8000-000000000001';
const NOON=Date.parse('2026-12-01T11:00:00Z'); // 12:00 in Rome
const SESSION={[A]:'5e55000a-0000-4000-8000-00000000000a',[B]:'5e55000b-0000-4000-8000-00000000000b'};

/* ------------------------------------------------------------ dates */
test('calendar dates are strict and remaining days are DST-safe',()=>{
 assert.equal(X.parseIsoDate('2028-02-29'),'2028-02-29');
 for(const bad of ['2027-02-29','2026-13-01','2026-1-01','2026-04-31','',null,20261201,'1949-12-31','2101-01-01'])
  assert.equal(X.parseIsoDate(bad),null,String(bad));
 assert.equal(X.daysUntil('2026-03-30','2026-03-28'),2,'spring DST change in Italy');
 assert.equal(X.daysUntil('2026-10-26','2026-10-24'),2,'autumn DST change in Italy');
 assert.equal(X.daysUntil('2027-01-01','2026-12-31'),1);
 assert.equal(X.daysUntil('2028-03-01','2028-02-28'),2,'leap day counted');
 assert.equal(X.daysUntil('2026-11-30','2026-12-01'),-1);
 assert.equal(X.daysUntil('bad','2026-12-01'),null);
});
test('today is the Italian calendar day, not the UTC day',()=>{
 assert.equal(X.todayIn('Europe/Rome',Date.parse('2026-12-31T23:30:00Z')),'2027-01-01');
 assert.equal(X.todayIn('Europe/Rome',Date.parse('2026-06-30T22:30:00Z')),'2026-07-01');
 assert.equal(X.todayIn('UTC',Date.parse('2026-12-31T23:30:00Z')),'2026-12-31');
 assert.equal(X.hourIn('Europe/Rome',Date.parse('2026-12-01T07:10:00Z')),8);
 assert.equal(X.hourIn('Not/AZone'),null);
 assert.equal(X.validTimeZone('Europe/Rome'),true);
 assert.equal(X.validTimeZone('../etc'),false);
});
test('validity colours: green > 90, orange 31–90, red <= 30 or expired, none without expiry',()=>{
 const level=d=>X.validityStatus(d).level;
 assert.deepEqual([91,90,31,30,1,0,-1,-400].map(level),['green','orange','orange','red','red','red','red','red']);
 assert.equal(level(null),'none');
 assert.equal(X.validityStatus(0).label,'Scade oggi');
 assert.equal(X.validityStatus(-1).label,'Scaduto da 1 giorno');
 assert.equal(X.validityStatus(1).label,'Scade tra 1 giorno');
});
test('default reminders: 90, 60, 30, 15, 7, 1 days and on expiry, one step per day',()=>{
 const steps=new Map();
 for(let d=120;d>=-5;d--){const s=X.currentThreshold(d);steps.set(d,s);}
 assert.equal(steps.get(120),null);assert.equal(steps.get(91),null);
 assert.equal(steps.get(90),90);assert.equal(steps.get(61),90);assert.equal(steps.get(60),60);
 assert.equal(steps.get(31),60);assert.equal(steps.get(30),30);assert.equal(steps.get(15),15);
 assert.equal(steps.get(8),15);assert.equal(steps.get(7),7);assert.equal(steps.get(2),7);
 assert.equal(steps.get(1),1);assert.equal(steps.get(0),0);assert.equal(steps.get(-5),0);
 // Distinct steps over a full countdown = exactly the seven required notices.
 assert.deepEqual([...new Set([...steps.values()].filter(v=>v!==null))],[90,60,30,15,7,1,0]);
});
test('custom reminders: validated, sorted, 0 always kept, at most 10',()=>{
 assert.deepEqual(X.normalizeReminderDays([7,120,30]),[120,30,7,0]);
 assert.deepEqual(X.normalizeReminderDays(undefined),[90,60,30,15,7,1,0]);
 assert.deepEqual(X.normalizeReminderDays([5,5,0]),[5,0]);
 for(const bad of [[-1],[366],[1.5],['7'],[1,2,3,4,5,6,7,8,9,10,11],'90'])
  assert.throws(()=>X.normalizeReminderDays(bad),e=>e.status===400,JSON.stringify(bad));
 assert.throws(()=>X.normalizeReminderDays([1,2,3,4,5,6,7,8,9,10]),e=>e.status===400,'10 + implicit 0 = 11');
 assert.equal(X.currentThreshold(100,[120,0]),120);
 assert.equal(X.currentThreshold(10,[120,0]),120,'still inside the 120 step');
 assert.equal(X.currentThreshold(-3,[120]),0,'expiry notice even when 0 was omitted');
});
test('effective expiry is the earliest of licence and category expiries',()=>{
 const r={expires_on:'2034-05-01',categories:[{code:'B',expires_on:null},{code:'C',expires_on:'2028-02-10'},{code:'CE',expires_on:'2028-02-09'}]};
 assert.equal(X.effectiveExpiry(r),'2028-02-09');
 assert.equal(X.effectiveExpiry({expires_on:null,categories:[]}),null);
 const s=X.summarize([{kind:'patente',effective_expires_on:'2026-12-10'},{kind:'cqc',effective_expires_on:'2027-02-01'},
  {kind:'adr',effective_expires_on:'2030-01-01'},{kind:'personalizzato',effective_expires_on:null},
  {kind:'tachigrafo',effective_expires_on:'2026-11-01'}],'2026-12-01');
 assert.deepEqual(s.counts,{red:2,orange:1,green:1,none:1,expired:1,total:5});
 assert.equal(s.level,'red');assert.deepEqual(s.next,{kind:'tachigrafo',days:-30,expires_on:'2026-11-01'});
});

/* -------------------------------------------------------- validation */
const licence=(extra={})=>({kind:'patente',document_number:' u1234567x ',issued_on:'2020-05-01',expires_on:'2030-05-01',
 categories:[{code:'CE',expires_on:'2027-05-01'},'B',{code:'C',expires_on:'2027-05-01'}],...extra});
test('records: multiple licence categories with own expiry, normalised number, safe text',()=>{
 const v=X.validateRecordInput(licence({notes:'Rinnovo\r\nvisita\u0007',label:'  Patente italiana '}),'2026-12-01');
 assert.equal(v.document_number,'U1234567X');
 assert.deepEqual(v.categories.map(c=>c.code),['B','C','CE'],'canonical order');
 assert.equal(v.categories.find(c=>c.code==='C').expires_on,'2027-05-01');
 assert.equal(v.notes,'Rinnovo\nvisita');assert.equal(v.label,'Patente italiana');
 assert.deepEqual(v.reminder_days,[90,60,30,15,7,1,0]);
 const cqc=X.validateRecordInput({kind:'cqc',expires_on:'2029-01-01',categories:['merci',{code:'persone',expires_on:'2020-01-01'}]},'2026-12-01');
 assert.deepEqual(cqc.categories,[{code:'merci',expires_on:null},{code:'persone',expires_on:null}],'category expiry only on licences');
 const adr=X.validateRecordInput({kind:'adr',expires_on:'2029-01-01',categories:['cisterne','base']},'2026-12-01');
 assert.deepEqual(adr.categories.map(c=>c.code),['base','cisterne']);
 const card=X.validateRecordInput({kind:'tachigrafo',expires_on:'2031-01-01',document_number:'I100000123456'},'2026-12-01');
 assert.deepEqual(card.categories,[]);
 const custom=X.validateRecordInput({kind:'personalizzato',label:'Porto d’armi',expires_on:''},'2026-12-01');
 assert.equal(custom.expires_on,null,'custom documents may have no expiry');
});
test('records: invalid input is rejected with a 400 and a clear message',()=>{
 const today='2026-12-01';
 const cases=[
  {kind:'passaporto',expires_on:'2030-01-01'},
  licence({expires_on:''}),
  licence({categories:[]}),
  licence({categories:['B','B']}),
  licence({categories:['merci']}),
  {kind:'cqc',expires_on:'2030-01-01',categories:['CE']},
  {kind:'personalizzato',expires_on:'2030-01-01'},
  licence({issued_on:'2031-01-01'}),
  licence({issued_on:'2027-01-01'}),
  licence({document_number:'<script>'}),
  licence({notes:'x'.repeat(1001)}),
  licence({front_document_id:FILE_A1,back_document_id:FILE_A1}),
  licence({back_document_id:FILE_A2}),
  licence({front_document_id:'not-a-uuid'}),
  licence({expires_on:'2026-02-30'}),
  licence({categories:[{code:'C',expires_on:'2019-01-01'}]}),
  null,[],'x'];
 for(const c of cases)assert.throws(()=>X.validateRecordInput(c,today),e=>e.status===400&&typeof e.message==='string',JSON.stringify(c));
});
test('renewal must move the effective expiry forward',()=>{
 const old={expires_on:'2030-05-01',categories:[{code:'C',expires_on:'2027-05-01'}]};
 assert.throws(()=>X.validateRenewal(old,{expires_on:'2030-05-01',categories:[{code:'C',expires_on:'2027-05-01'}]}),e=>e.status===400);
 assert.throws(()=>X.validateRenewal(old,{expires_on:'2031-05-01',categories:[{code:'C',expires_on:'2026-05-01'}]}),e=>e.status===400);
 assert.deepEqual(X.validateRenewal(old,{expires_on:'2030-05-01',categories:[{code:'C',expires_on:'2032-05-01'}]}),
  {previous_expires_on:'2027-05-01',new_expires_on:'2030-05-01'});
});
test('push payload never carries personal data',()=>{
 assert.equal(X.expiryPushPayload('2026-12-01'),'{"kind":"doc_expiry","date":"2026-12-01"}');
 assert.throws(()=>X.expiryPushPayload('U1234567X'));
});


/* ------------------------------------------------------- service worker */
function pushWorker(){
 const listeners={},shown=[],opened=[],focused=[];
 const clients=[];
 const self={registration:{scope:'https://example.test/LTS-Registro-Viaggi/',showNotification:async(t,o)=>shown.push({t,o})},
  clients:{matchAll:async()=>clients,openWindow:async u=>opened.push(u)},addEventListener:(t,f)=>{listeners[t]=f;}};
 new Function('self','URL',read('push-worker.js'))(self,URL);
 const fire=async(type,event)=>{let p;listeners[type]({...event,waitUntil:x=>{p=x;}});await p;};
 return {fire,shown,opened,focused,clients};
}
test('push worker shows fixed generic text and opens Documenti personali → Scadenze',async()=>{
 const w=pushWorker();
 await w.fire('push',{data:{json:()=>({kind:'doc_expiry',date:'2026-12-01'})}});
 assert.equal(w.shown[0].t,'LTS Registro Viaggi');
 assert.equal(w.shown[0].o.body,'Un tuo documento personale è in scadenza. Apri LTS per verificare.');
 assert.equal(w.shown[0].o.tag,'lts-doc_expiry-2026-12-01','same-day duplicates collapse on the device');
 // Injected personal data is never displayed: unknown keys fall back to a fixed notice.
 await w.fire('push',{data:{json:()=>({kind:'doc_expiry',date:'2026-12-01',body:'Patente U1234567X'})}});
 assert.doesNotMatch(JSON.stringify(w.shown[1]),/U1234567X|Patente/);
 await w.fire('notificationclick',{notification:{close(){},data:{kind:'doc_expiry',date:'2026-12-01'}}});
 assert.deepEqual(w.opened,['https://example.test/LTS-Registro-Viaggi/viaggi/documenti/#scadenze']);
 const focused=[];
 w.clients.push({url:'https://example.test/LTS-Registro-Viaggi/viaggi/documenti/',focus:async()=>focused.push(1)});
 await w.fire('notificationclick',{notification:{close(){},data:{kind:'doc_expiry',date:'2026-12-01'}}});
 assert.equal(focused.length,1);assert.equal(w.opened.length,1,'an open documents page is focused, not duplicated');
 // Trip reminders keep their original behaviour.
 await w.fire('push',{data:{json:()=>({kind:'trip_18',date:'2026-12-01'})}});
 assert.equal(w.shown.at(-1).t,'LTS Registro Viaggi');
});

test('push test and unreadable payload always display a visible generic notification',async()=>{
 const w=pushWorker();
 await w.fire('push',{data:{json:()=>({kind:'test',date:'2026-12-02'})}});
 assert.equal(w.shown.length,1);
 assert.equal(w.shown[0].t,'Prova notifiche LTS');
 assert.equal(w.shown[0].o.body,'Le notifiche LTS sono attive su questo dispositivo.');
 await w.fire('push',{});
 await w.fire('push',{data:{json:()=>{throw new Error('unreadable');}}});
 assert.equal(w.shown.length,3,'each delivered push displays a notification');
 for(const notice of w.shown.slice(1)){
  assert.equal(notice.t,'LTS Registro Viaggi');
  assert.equal(notice.o.data.kind,'notice');
 }
});

/* ------------------------------------------------------- offline cache */
function memoryVault(){const m=new Map();return {get:async k=>m.get(k),put:async(k,v)=>{m.set(k,v);},del:async k=>{m.delete(k);},m};}
test('offline summary: encrypted at rest, account-bound, minimal, expiring, self-healing',async()=>{
 const v=memoryVault();
 assert.equal(await saveExpirySummary('account:A',{items:[{kind:'patente',effective_expires_on:'2027-01-01',document_number:'U1234567X',notes:'x',label:'Mia'},
  {kind:'evil',effective_expires_on:'2027-01-01'}],unread:3},v,NOON),true);
 const key=v.m.get('key'),entry=v.m.get('summary');
 assert.equal(key.extractable,false,'non-extractable AES key');assert.equal(key.algorithm.name,'AES-GCM');
 const raw=Buffer.from(entry.cipher).toString('latin1');
 assert.doesNotMatch(raw,/patente|2027|U1234567X|Mia|unread/,'no plaintext at rest');
 assert.deepEqual(Object.keys(entry).sort(),['cipher','iv']);
 assert.deepEqual(await readExpirySummary('account:A',v,NOON),{items:[{kind:'patente',effective_expires_on:'2027-01-01'}],unread:3,savedAt:NOON});
 assert.equal(await readExpirySummary('account:B',v,NOON),null,'another account cannot decrypt it (AAD)');
 assert.equal(v.m.has('summary'),false,'foreign read wipes the entry');
 await saveExpirySummary('account:A',{items:[],unread:0},v,NOON);
 assert.equal(await readExpirySummary('account:A',v,NOON+46*86400000),null,'stale summary discarded');
 await saveExpirySummary('account:A',{items:[],unread:0},v,NOON);
 const e=v.m.get('summary');e.cipher[0]^=1;
 assert.equal(await readExpirySummary('account:A',v,NOON),null,'tampering detected');
 await clearExpirySummary(v);assert.equal(v.m.has('summary'),false);
 const broken={get:async()=>{throw Error('denied');},put:async()=>{throw Error('denied');},del:async()=>{throw Error('denied');}};
 assert.equal(await saveExpirySummary('account:A',{items:[],unread:0},broken),false);
 assert.equal(await readExpirySummary('account:A',broken),null);
 assert.match(read('account-access.mjs'),/clearExpirySummary\(\)/,'wiped on every sign-out');
});

/* ------------------------------------------------- contracts and regression */
test('UI extends «Documenti personali» without duplicating it, on both driver entry points',()=>{
 for(const page of ['documenti/index.html','viaggi/documenti/index.html']){
  const html=read(page);
  assert.equal((html.match(/id="personal"/g)||[]).length,1,page);
  for(const id of ['expiry-view','expiry-list','expiry-summary','expiry-add','notifications-view','notifications-list','notifications-read-all',
   'push-enable','push-test','push-disable','archive-view','personal-upload','personal-list','personal-filter','personal-trash-toggle','expiry-unread'])
   assert.match(html,new RegExp('id="'+id+'"'),page+' '+id);
  for(const view of ['scadenze','archivio'])assert.match(html,new RegExp('data-personal-view="'+view+'"'));
  assert.doesNotMatch(html,/data-personal-view="notifiche"/,page+' tab Notifiche rimossa');
  assert.equal((html.match(/data-personal-view=/g)||[]).length,2,page+' solo Scadenze e Archivio file');
  assert.match(html,/<div class="heading-actions">\s*<button[^>]*id="notif-settings"[^>]*aria-label="Impostazioni notifiche"[^>]*aria-controls="notif-panel"[^>]*hidden>[\s\S]*?id="expiry-unread"[\s\S]*?<button[^>]*id="refresh"/,page+' ingranaggio a sinistra di Aggiorna');
  assert.match(html,/id="notif-panel"[^>]*hidden[\s\S]*role="dialog" aria-modal="true" aria-labelledby="notif-title"[\s\S]*id="notifications-view"/,page+' pannello');
  const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(ids).size,ids.length,page+' nessun ID duplicato');
  assert.match(html,/frame-ancestors 'none'/);
  assert.match(html,/connect-src https:\/\/otrqynkscpbeyuvdlgpg\.supabase\.co;/,'no new network origin');
 }
 const ui=read('documenti/personal-expiry.mjs');
 assert.doesNotMatch(ui,/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
 assert.doesNotMatch(ui,/\.unsubscribe\(\)/,'disabling never removes the shared browser registration');
 assert.match(ui,/requestPermission\(\)/);
 assert.ok(ui.indexOf("Notification.permission==='granted'?'granted':await Notification.requestPermission()")<ui.indexOf('pushManager.subscribe'),'permission requested from the click first');
 assert.match(read('documenti/personal-documents.mjs'),/import \{initExpiry,reloadExpiry,hideExpiry\} from '\.\/personal-expiry\.mjs\?v=20261204-notif-gear-v1'/);
});
test('offline PWA: rules and summary cache precached, private document pages still online-only',()=>{
 const sw=read('sw.js');
 for(const m of ['shared/document-expiry.mjs','shared/expiry-summary-cache.mjs']){
  assert.match(sw,new RegExp('"/LTS-Registro-Viaggi/'+m.replace('.','\\.')+'"'));
  assert.match(sw,new RegExp("BASE \\+ '"+m.replace('.','\\.')+"'"));
 }
 assert.match(sw,/\['documenti','viaggi\/documenti'\]\.some/);
 const app=read('app.mjs');
 assert.match(app,/function documentExpiryCard\(\)/);
 assert.match(app,/readExpirySummary\(owner\)/);
 assert.match(app,/clearExpirySummary\(\)/,'cleared on account lock');
});
test('expiry reminders reuse the existing scheduler on every run, off by default, trip reminders untouched',()=>{
 const wf=read('.github/workflows/iphone-reminders.yml');
 const [trip,expiry]=wf.split("      # LTS Smart Scadenze:");
 assert.ok(expiry,'expiry step present');
 assert.match(trip,/cron: '2-57\/5 \* \* \* \*'/);
 assert.match(trip,/LTS_DISPATCH_URL: https:\/\/lts-registro-viaggi-iphone\.pasqualemilano0\.chatgpt\.site\/api\/push-dispatch/);
 assert.equal((wf.match(/cron:/g)||[]).length,1,'one schedule only');
 assert.match(expiry,/if: vars\.LTS_EXPIRY_DISPATCH_ENABLED == 'true'/);
 assert.match(expiry,/continue-on-error: true/);
 assert.doesNotMatch(expiry,/time\.gmtime\(\)\.tm_min >= 5/);
 assert.match(expiry,/LTS_EXPIRY_DISPATCH_URL: https:\/\/otrqynkscpbeyuvdlgpg\.supabase\.co\/functions\/v1\/lts-document-expiry-dispatch\n/);
 assert.match(expiry,/'audience': endpoint/);
 assert.doesNotMatch(wf,/secrets\.|x-lts-dispatch|LTS_EXPIRY_DISPATCH_SECRET/);
});
test('pannello notifiche: apertura da ingranaggio/#notifiche, Escape, indietro e chiusura al logout senza permessi automatici',()=>{
 const ui=read('documenti/personal-expiry.mjs');
 assert.match(ui,/if\(location\.hash==='#notifiche'\)wantPanel=true;/);
 assert.match(ui,/event\.key==='Escape'/);
 assert.match(ui,/addEventListener\('popstate'/);
 assert.match(ui,/\['lts-documents-unavailable','lts-account-locked'\]\)window\.addEventListener\(name,\(\)=>closePanel\(\)\)/);
 assert.equal((ui.match(/addEventListener\('popstate'/g)||[]).length,1,'un solo listener popstate');
 assert.equal((ui.match(/addEventListener\('keydown',trapFocus\)/g)||[]).length,1,'un solo listener tastiera');
 const open=ui.slice(ui.indexOf('function openPanel'),ui.indexOf('function closePanel'));
 assert.doesNotMatch(open,/requestPermission|pushEnable/,'nessuna richiesta di permesso automatica');
 assert.match(ui,/aria-label',count\?'Impostazioni notifiche, '/,'contatore non lette sull’ingranaggio');
});
