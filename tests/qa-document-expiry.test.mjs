/**
 * LTS Documenti Personali – Smart Scadenze V1.0 — functional, date, security,
 * sync, notification and dedup tests. Synthetic data only: no network, no
 * Supabase project, no real document. Real SQL: scripts/qa-document-expiry-postgres-isolated.sh
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import crypto from 'node:crypto';
import * as X from '../shared/document-expiry.mjs';
import {saveExpirySummary,readExpirySummary,clearExpirySummary} from '../shared/expiry-summary-cache.mjs';
import * as WP from '../supabase/functions/lts-driver-documents/web-push.mjs';
import {handleExpiryAction,EXPIRY_ACTIONS} from '../supabase/functions/lts-driver-documents/expiry-handler.mjs';
import {runExpiryDispatch,validDispatchSecret} from '../supabase/functions/lts-document-expiry-dispatch/dispatch-core.mjs';
import {fakeDb} from './fixtures/expiry-fake-db.mjs';

const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const A='aaaaaaaa-0000-4000-8000-00000000000a',B='bbbbbbbb-0000-4000-8000-00000000000b';
const FILE_A1='a1000000-0000-4000-8000-000000000001',FILE_A2='a2000000-0000-4000-8000-000000000002',FILE_B1='b1000000-0000-4000-8000-000000000001';
const NOON=Date.parse('2026-12-01T11:00:00Z'); // 12:00 in Rome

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

/* ----------------------------------------------------- identical copies */
test('server copies of shared modules are byte-identical',()=>{
 const rules=read('shared/document-expiry.mjs');
 assert.equal(read('supabase/functions/lts-driver-documents/document-expiry.mjs'),rules);
 assert.equal(read('supabase/functions/lts-document-expiry-dispatch/document-expiry.mjs'),rules);
 assert.equal(read('supabase/functions/lts-document-expiry-dispatch/web-push.mjs'),read('supabase/functions/lts-driver-documents/web-push.mjs'));
 assert.equal(read('supabase/functions/lts-document-expiry-dispatch/release-flags.mjs'),read('supabase/functions/lts-driver-documents/release-flags.mjs'));
});

/* ------------------------------------------------------------ web push */
async function vapidPair(){
 const pair=await crypto.webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const jwk=await crypto.webcrypto.subtle.exportKey('jwk',pair.privateKey);
 const raw=new Uint8Array(await crypto.webcrypto.subtle.exportKey('raw',pair.publicKey));
 return {privateJwk:JSON.stringify(jwk),publicKey:WP.b64url(raw),subject:'mailto:privacy@example.invalid',verify:pair.publicKey};
}
function browserKeys(){
 const ua=crypto.createECDH('prime256v1');ua.generateKeys();
 const auth=crypto.randomBytes(16);
 return {ua,auth,p256dh:WP.b64url(ua.getPublicKey()),authB64:WP.b64url(auth)};
}
function decrypt(body,keys){
 body=Buffer.from(body);
 const salt=body.subarray(0,16),rs=body.readUInt32BE(16),idlen=body[20],as=body.subarray(21,21+idlen),ct=body.subarray(21+idlen);
 assert.equal(rs,4096);assert.equal(idlen,65);
 const shared=keys.ua.computeSecret(as);
 const ikm=Buffer.from(crypto.hkdfSync('sha256',shared,keys.auth,Buffer.concat([Buffer.from('WebPush: info\0'),keys.ua.getPublicKey(),as]),32));
 const cek=Buffer.from(crypto.hkdfSync('sha256',ikm,salt,Buffer.from('Content-Encoding: aes128gcm\0'),16));
 const nonce=Buffer.from(crypto.hkdfSync('sha256',ikm,salt,Buffer.from('Content-Encoding: nonce\0'),12));
 const d=crypto.createDecipheriv('aes-128-gcm',cek,nonce);d.setAuthTag(ct.subarray(-16));
 const plain=Buffer.concat([d.update(ct.subarray(0,-16)),d.final()]);
 assert.equal(plain.at(-1),2,'RFC 8188 last-record delimiter');
 return plain.subarray(0,-1).toString('utf8');
}
test('RFC 8291 payload decrypts independently with the browser keys only',async()=>{
 const k=browserKeys();
 const body=await WP.encryptPayload({p256dh:k.p256dh,auth:k.authB64},'{"kind":"doc_expiry","date":"2026-12-01"}');
 assert.equal(decrypt(body,k),'{"kind":"doc_expiry","date":"2026-12-01"}');
 const other=browserKeys();
 assert.throws(()=>decrypt(body,{...other}),'another device cannot read it');
 await assert.rejects(WP.encryptPayload({p256dh:k.p256dh,auth:k.authB64},'x'.repeat(600)),RangeError);
});
test('RFC 8292 VAPID token is ES256-signed for the push service origin only',async()=>{
 const v=await vapidPair();const vapid=await WP.loadVapid(v);
 assert.ok(vapid);
 const header=await WP.vapidAuthorization(vapid,'https://fcm.googleapis.com/fcm/send/abc',Date.parse('2026-12-01T00:00:00Z'));
 const [,jwt,k]=header.match(/^vapid t=([^,]+), k=(.+)$/);
 assert.equal(k,v.publicKey);
 const [h,p,sig]=jwt.split('.');
 const claims=JSON.parse(Buffer.from(p,'base64url'));
 assert.deepEqual(claims,{aud:'https://fcm.googleapis.com',exp:Date.parse('2026-12-01T12:00:00Z')/1000,sub:'mailto:privacy@example.invalid'});
 assert.equal(await crypto.webcrypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},v.verify,Buffer.from(sig,'base64url'),Buffer.from(h+'.'+p)),true);
 assert.equal(await WP.loadVapid({...v,publicKey:(await vapidPair()).publicKey}),null,'mismatched key pair disables push');
 assert.equal(await WP.loadVapid({...v,privateJwk:'{'}),null);
 assert.equal(await WP.loadVapid({...v,subject:'http://insecure.example'}),null);
});
test('only HTTPS endpoints of known push services are accepted (no SSRF)',()=>{
 const k=browserKeys(),keys={p256dh:k.p256dh,auth:k.authB64};
 for(const ok of ['https://fcm.googleapis.com/fcm/send/x','https://web.push.apple.com/QX','https://updates.push.services.mozilla.com/wpush/v2/x','https://wns2-db5p.notify.windows.com/w/?token=x'])
  assert.ok(WP.validSubscription({endpoint:ok,keys}),ok);
 for(const bad of ['http://fcm.googleapis.com/x','https://evil.example/x','https://fcm.googleapis.com.evil.example/x','https://127.0.0.1/x',
  'https://user:pw@fcm.googleapis.com/x','https://fcm.googleapis.com:8443/x','https://localhost/x','javascript:alert(1)'])
  assert.equal(WP.validSubscription({endpoint:bad,keys}),null,bad);
 assert.equal(WP.validSubscription({endpoint:'https://fcm.googleapis.com/x',keys:{p256dh:k.p256dh,auth:'short'}}),null);
 assert.equal(WP.validSubscription({endpoint:'https://fcm.googleapis.com/x',keys:{p256dh:'A'.repeat(87),auth:k.authB64}}),null);
});
test('sendPush maps provider responses and never follows redirects',async()=>{
 const v=await WP.loadVapid(await vapidPair()),k=browserKeys();
 const subscription={endpoint:'https://fcm.googleapis.com/fcm/send/x',p256dh:k.p256dh,auth:k.authB64};
 const seen=[];
 const outcome=async status=>WP.sendPush({subscription,payload:'{}',vapid:v,topic:'abc',fetchImpl:async(url,init)=>{
  seen.push(init);return new Response(null,{status});}});
 assert.deepEqual(await outcome(201),{status:201,outcome:'sent'});
 assert.equal((await outcome(410)).outcome,'gone');assert.equal((await outcome(404)).outcome,'gone');
 assert.equal((await outcome(429)).outcome,'retry');assert.equal((await outcome(503)).outcome,'retry');
 assert.equal((await outcome(400)).outcome,'failed');
 assert.equal((await WP.sendPush({subscription,payload:'{}',vapid:v,fetchImpl:async()=>{throw TypeError('offline');}})).outcome,'retry');
 assert.equal(seen[0].redirect,'manual');assert.equal(seen[0].headers['Content-Encoding'],'aes128gcm');
 assert.equal(seen[0].headers.Topic,'abc');assert.match(seen[0].headers.Authorization,/^vapid t=/);
 assert.equal((await WP.sendPush({subscription:{...subscription,endpoint:'https://evil.example/x'},payload:'{}',vapid:v,fetchImpl:()=>assert.fail('fetched')})).outcome,'gone');
});

/* ------------------------------------------------------- owner handler */
function seeded(){
 const db=fakeDb({now:()=>NOON});
 db.tables.lts_driver_personal_documents.push(
  {id:FILE_A1,owner_id:A,title:'Patente – fronte',mime_type:'image/jpeg',file_size:2000,deleted_at:null},
  {id:FILE_A2,owner_id:A,title:'Patente – retro',mime_type:'image/jpeg',file_size:2000,deleted_at:null},
  {id:FILE_B1,owner_id:B,title:'Altro',mime_type:'application/pdf',file_size:2000,deleted_at:null});
 db.tables.lts_account_access.push({user_id:A,role:'driver',enabled:true,removed_at:null},{user_id:B,role:'driver',enabled:true,removed_at:null});
 const as=(user,env=()=>null,extra={})=>input=>handleExpiryAction({db,actor:{userId:user},input,env,now:NOON,...extra});
 return {db,a:as(A),b:as(B),as};
}
test('owner-only CRUD with attachments, CAS sync and no IDOR across drivers',async()=>{
 const {db,a,b}=seeded();
 const {record}=await a({action:'record_create',record:licence({front_document_id:FILE_A1,back_document_id:FILE_A2})});
 assert.equal(record.effective_expires_on,'2027-05-01');assert.equal(record.version,1);
 assert.equal(db.tables.lts_driver_document_records[0].owner_id,A);
 const listed=await a({action:'records'});
 assert.equal(listed.records.length,1);assert.equal(listed.attachments[FILE_A1].title,'Patente – fronte');
 assert.equal(listed.today,'2026-12-01');
 // B sees nothing and cannot touch A's record: indistinguishable from missing.
 assert.equal((await b({action:'records'})).records.length,0);
 for(const action of ['record_update','record_renew']) await assert.rejects(b({action,id:record.id,version:1,record:licence()}),e=>e.status===404);
 for(const action of ['record_trash','record_restore']) await assert.rejects(b({action,id:record.id,version:1}),e=>e.status===404);
 // B cannot attach A's file to its own record.
 await assert.rejects(b({action:'record_create',record:licence({front_document_id:FILE_A1})}),e=>e.status===400&&/Allegato/.test(e.message));
 // Device 1 edits; device 2 with the stale version gets 409 and must refresh.
 const edited=await a({action:'record_update',id:record.id,version:1,record:licence({notes:'aggiornato'})});
 assert.equal(edited.record.version,2);
 await assert.rejects(a({action:'record_update',id:record.id,version:1,record:licence({notes:'vecchio'})}),e=>e.status===409&&/altro dispositivo/.test(e.message));
 await assert.rejects(a({action:'record_update',id:record.id,version:2,record:{kind:'cqc',expires_on:'2030-01-01',categories:['merci']}}),e=>e.status===400);
 // Trash keeps data (soft), restore brings it back.
 await a({action:'record_trash',id:record.id,version:2});
 assert.equal((await a({action:'records'})).records.length,0);
 assert.equal((await a({action:'records',trash:true})).records.length,1);
 await assert.rejects(a({action:'record_update',id:record.id,version:3,record:licence()}),e=>e.status===409);
 await a({action:'record_restore',id:record.id,version:3});
 assert.equal(db.tables.lts_driver_document_records.length,1,'never hard-deleted');
 assert.ok(!db.calls.some(c=>c.op==='delete'&&c.table!=='lts_driver_push_subscriptions'));
});
test('renewal updates the expiry, restarts the cycle and refuses earlier dates',async()=>{
 const {db,a}=seeded();
 const {record}=await a({action:'record_create',record:{kind:'cqc',expires_on:'2026-12-20',categories:['merci']}});
 let center=await a({action:'notifications'});
 assert.equal(center.notifications.length,1);assert.equal(center.notifications[0].threshold,30);assert.equal(center.unread,1);
 await assert.rejects(a({action:'record_renew',id:record.id,version:1,record:{kind:'cqc',expires_on:'2026-12-20',categories:['merci']}}),e=>e.status===400);
 const renewed=await a({action:'record_renew',id:record.id,version:1,record:{kind:'cqc',issued_on:'2026-12-01',expires_on:'2031-12-20',categories:['merci']}});
 assert.equal(renewed.record.renewal_count,1);assert.equal(renewed.record.effective_expires_on,'2031-12-20');
 center=await a({action:'notifications'});
 assert.equal(center.unread,0,'previous cycle archived');
 assert.equal(db.tables.lts_driver_expiry_notifications.length,1,'no notice for a far expiry');
});
test('notification centre: dedup, owner isolation, read state, trashed records hidden',async()=>{
 const {db,a,b}=seeded();
 const {record}=await a({action:'record_create',record:{kind:'tachigrafo',expires_on:'2026-12-08'}});
 for(let i=0;i<5;i++)await a({action:'notifications'});
 await a({action:'summary'});await a({action:'records'});
 assert.equal(db.tables.lts_driver_expiry_notifications.length,1,'one notice per step whatever the number of refreshes');
 assert.equal(db.tables.lts_driver_expiry_notifications[0].threshold,7);
 const id=db.tables.lts_driver_expiry_notifications[0].id;
 assert.deepEqual((await b({action:'notifications'})).notifications,[]);
 await b({action:'notifications_read',ids:[id]});
 assert.equal(db.tables.lts_driver_expiry_notifications[0].read_at,null,'B cannot mark A notices');
 await assert.rejects(a({action:'notifications_read',ids:['x']}),e=>e.status===400);
 await assert.rejects(a({action:'notifications_read'}),e=>e.status===400);
 await a({action:'notifications_read',ids:[id]});
 assert.ok(db.tables.lts_driver_expiry_notifications[0].read_at);
 const summary=await a({action:'summary'});
 assert.deepEqual(summary.items,[{kind:'tachigrafo',effective_expires_on:'2026-12-08'}]);
 assert.equal(summary.unread,0);
 assert.deepEqual(Object.keys(summary.items[0]).sort(),['effective_expires_on','kind'],'summary has no number, note or label');
 await a({action:'record_trash',id:record.id,version:1});
 assert.equal((await a({action:'notifications'})).notifications.length,0);
});
test('record quota: 50 active documents per driver',async()=>{
 const {a}=seeded();
 for(let i=0;i<50;i++)await a({action:'record_create',record:{kind:'tachigrafo',expires_on:'2030-01-01'}});
 await assert.rejects(a({action:'record_create',record:{kind:'tachigrafo',expires_on:'2030-01-01'}}),e=>e.status===409);
});
test('push registration: validated, owner-bound, shared device follows latest account, ≤10 devices',async()=>{
 const v=await vapidPair();
 const env=name=>({LTS_PUSH_PRIVATE_JWK:v.privateJwk,LTS_PUSH_PUBLIC_KEY:v.publicKey,LTS_PUSH_SUBJECT:v.subject})[name]||null;
 const {db,as}=seeded();
 const a=as(A,env),b=as(B,env),none=as(A);
 assert.deepEqual(await none({action:'push_config'}),{available:false,publicKey:null});
 await assert.rejects(none({action:'push_subscribe',subscription:{}}),e=>e.status===503);
 assert.deepEqual(await a({action:'push_config'}),{available:true,publicKey:v.publicKey});
 const k=browserKeys();
 const sub={endpoint:'https://fcm.googleapis.com/fcm/send/device-1',keys:{p256dh:k.p256dh,auth:k.authB64}};
 await assert.rejects(a({action:'push_subscribe',subscription:{...sub,endpoint:'https://evil.example/x'}}),e=>e.status===400);
 assert.deepEqual(await a({action:'push_subscribe',subscription:sub,timeZone:'Europe/Rome'}),{ok:true,enabled:true});
 await a({action:'push_subscribe',subscription:sub,timeZone:'../../bad'});
 assert.equal(db.tables.lts_driver_push_subscriptions.length,1,'same browser endpoint never duplicated');
 assert.equal(db.tables.lts_driver_push_subscriptions[0].time_zone,'Europe/Rome');
 assert.equal((await b({action:'push_status',subscription:sub})).enabled,false);
 await b({action:'push_subscribe',subscription:sub});
 assert.equal(db.tables.lts_driver_push_subscriptions[0].owner_id,B,'shared phone now alerts only driver B');
 assert.equal((await a({action:'push_status',subscription:sub})).enabled,false);
 await a({action:'push_unsubscribe',subscription:sub});
 assert.equal(db.tables.lts_driver_push_subscriptions.length,1,'A cannot remove B’s registration');
 await b({action:'push_unsubscribe',subscription:sub});
 assert.equal(db.tables.lts_driver_push_subscriptions.length,0);
 for(let i=0;i<10;i++)await a({action:'push_subscribe',subscription:{...sub,endpoint:sub.endpoint+'-'+i}});
 await assert.rejects(a({action:'push_subscribe',subscription:{...sub,endpoint:sub.endpoint+'-x'}}),e=>e.status===409);
 await a({action:'push_subscribe',subscription:{...sub,endpoint:sub.endpoint+'-3'}});
});
test('push test sends the fixed test payload to the caller’s own device only, rate-limited',async()=>{
 const v=await vapidPair();
 const env=name=>({LTS_PUSH_PRIVATE_JWK:v.privateJwk,LTS_PUSH_PUBLIC_KEY:v.publicKey,LTS_PUSH_SUBJECT:v.subject})[name]||null;
 const {as}=seeded();
 const k=browserKeys(),sub={endpoint:'https://web.push.apple.com/device',keys:{p256dh:k.p256dh,auth:k.authB64}};
 const bodies=[],limits=[];
 const fetchImpl=async(url,init)=>{bodies.push(init.body);return new Response(null,{status:201});};
 const a=as(A,env,{fetchImpl,rateLimit:async(scope,max)=>limits.push([scope,max])});
 const b=as(B,env,{fetchImpl,rateLimit:async()=>{}});
 await a({action:'push_subscribe',subscription:sub});
 await assert.rejects(b({action:'push_test',subscription:sub}),e=>e.status===404);
 assert.deepEqual(await a({action:'push_test',subscription:sub}),{ok:true,sent:true});
 assert.equal(decrypt(bodies[0],k),'{"kind":"test","date":"2026-12-01"}');
 assert.deepEqual(limits.at(-1),['personal-push-test',5]);
 const gone=as(A,env,{fetchImpl:async()=>new Response(null,{status:410})});
 await assert.rejects(gone({action:'push_test',subscription:sub}),e=>e.status===404);
});
test('every Smart Scadenze action is routed and unknown actions are refused',async()=>{
 const {a}=seeded();
 assert.deepEqual([...EXPIRY_ACTIONS].sort(),['notifications','notifications_read','push_config','push_status','push_subscribe','push_test',
  'push_unsubscribe','record_create','record_renew','record_restore','record_trash','record_update','records','summary']);
 await assert.rejects(a({action:'drop_everything'}),e=>e.status===400);
});

/* ------------------------------------------------------------- dispatch */
async function dispatchFixture(){
 const v=await vapidPair();const vapid=await WP.loadVapid(v);
 const {db,a,b}=seeded();
 db.tables.lts_account_access.push({user_id:'cccccccc-0000-4000-8000-00000000000c',role:'driver',enabled:false,removed_at:null});
 await a({action:'record_create',record:{kind:'cqc',expires_on:'2026-12-25',categories:['merci']}});
 const k1=browserKeys(),k2=browserKeys();
 db.tables.lts_driver_push_subscriptions.push(
  {id:'d1000000-0000-4000-8000-000000000001',owner_id:A,endpoint:'https://fcm.googleapis.com/fcm/send/a1',p256dh:k1.p256dh,auth:k1.authB64,time_zone:'Europe/Rome',updated_at:'2026-12-01'},
  {id:'d2000000-0000-4000-8000-000000000002',owner_id:A,endpoint:'https://web.push.apple.com/a2',p256dh:k2.p256dh,auth:k2.authB64,time_zone:'Europe/Rome',updated_at:'2026-11-30'});
 return {db,vapid,keys:[k1,k2],a,b};
}
test('dispatch: one generic digest per device per day, decryptable only by the device',async()=>{
 const {db,vapid,keys}=await dispatchFixture();
 const sent=[];
 const fetchImpl=async(url,init)=>{sent.push({url,init});return new Response(null,{status:201});};
 const first=await runExpiryDispatch({db,vapid,now:NOON,fetchImpl});
 assert.equal(first.sent,2);assert.equal(first.pendingOwners,1);
 const byUrl=new Map(sent.map(s=>[s.url,s.init]));
 assert.equal(decrypt(byUrl.get('https://fcm.googleapis.com/fcm/send/a1').body,keys[0]),'{"kind":"doc_expiry","date":"2026-12-01"}');
 assert.equal(decrypt(byUrl.get('https://web.push.apple.com/a2').body,keys[1]),'{"kind":"doc_expiry","date":"2026-12-01"}');
 assert.match(byUrl.get('https://fcm.googleapis.com/fcm/send/a1').headers.Topic,/^[A-Za-z0-9_-]{32}$/);
 assert.ok(db.tables.lts_driver_expiry_notifications.every(n=>n.pushed_at),'notices marked as pushed');
 // Second run the same day, and a concurrent run: nothing more is sent.
 const again=await runExpiryDispatch({db,vapid,now:NOON+3600000,fetchImpl});
 assert.equal(again.sent,0);assert.equal(sent.length,2);
});
test('dispatch: quiet hours, retries capped, expired registrations removed',async()=>{
 const {db,vapid}=await dispatchFixture();
 let calls=0;
 const night=await runExpiryDispatch({db,vapid,now:Date.parse('2026-12-01T22:30:00Z'),fetchImpl:async()=>{calls++;return new Response(null,{status:201});}});
 assert.equal(night.quiet,2);assert.equal(calls,0,'no push at 23:30 in Italy');
 const flaky=async url=>new Response(null,{status:url.includes('apple')?410:503});
 const r1=await runExpiryDispatch({db,vapid,now:NOON,fetchImpl:flaky});
 assert.equal(r1.retry,1);assert.equal(r1.gone,1);
 assert.equal(db.tables.lts_driver_push_subscriptions.length,1,'410 registration dropped');
 assert.ok(db.tables.lts_driver_expiry_notifications.every(n=>!n.pushed_at),'not marked pushed while undelivered');
 await runExpiryDispatch({db,vapid,now:NOON+1000,fetchImpl:flaky});
 await runExpiryDispatch({db,vapid,now:NOON+2000,fetchImpl:flaky});
 const r4=await runExpiryDispatch({db,vapid,now:NOON+3000,fetchImpl:async()=>new Response(null,{status:201})});
 assert.equal(r4.sent,0,'at most 3 attempts per device per day');
 const nextDay=await runExpiryDispatch({db,vapid,now:NOON+86400000,fetchImpl:async()=>new Response(null,{status:201})});
 assert.equal(nextDay.sent,1);
});
test('dispatch: renewed, trashed or disabled-account documents never trigger a push',async()=>{
 const {db,vapid,a}=await dispatchFixture();
 const rec=db.tables.lts_driver_document_records[0];
 await a({action:'record_renew',id:rec.id,version:1,record:{kind:'cqc',expires_on:'2031-12-25',categories:['merci']}});
 let calls=0;const fetchImpl=async()=>{calls++;return new Response(null,{status:201});};
 assert.equal((await runExpiryDispatch({db,vapid,now:NOON,fetchImpl})).sent,0);
 db.tables.lts_account_access.find(x=>x.user_id===A).enabled=false;
 db.tables.lts_driver_document_records[0].effective_expires_on='2026-12-10';
 db.tables.lts_driver_document_records[0].expires_on='2026-12-10';
 const r=await runExpiryDispatch({db,vapid,now:NOON,fetchImpl});
 assert.equal(r.generated,1);assert.equal(r.pendingOwners,0);assert.equal(calls,0);
 assert.equal((await runExpiryDispatch({db,vapid:null,now:NOON,fetchImpl})).push,false,'no VAPID keys: centre only');
});
test('dispatch secret: constant-time compare, minimum length, fail-closed',async()=>{
 const secret='s'.repeat(40);
 assert.equal(await validDispatchSecret(secret,secret),true);
 assert.equal(await validDispatchSecret(secret+'x',secret),false);
 assert.equal(await validDispatchSecret(null,secret),false);
 assert.equal(await validDispatchSecret('short','short'),false,'short secrets are never accepted');
 assert.equal(await validDispatchSecret('',''),false);
 const index=read('supabase/functions/lts-document-expiry-dispatch/index.ts');
 assert.ok(index.indexOf("req.headers.get('origin')")<index.indexOf('validDispatchSecret('),'browser requests refused first');
 assert.match(index,/LTS_DRIVER_DOCS_ENABLED!=='yes'/);
 assert.doesNotMatch(index,/Access-Control-Allow-Origin/);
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
 assert.equal(w.shown[0].t,'LTS · Scadenze documenti');
 assert.equal(w.shown[0].o.body,'Hai documenti personali con scadenze da controllare. Apri LTS per i dettagli.');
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

/* ------------------------------------------------------- offline cache */
function memoryStorage(){const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),m};}
test('offline summary: account-bound, minimal fields only, expires and self-heals',()=>{
 const s=memoryStorage();
 assert.equal(saveExpirySummary('account:A',{items:[{kind:'patente',effective_expires_on:'2027-01-01',document_number:'U1234567X',notes:'x',label:'Mia'},
  {kind:'evil',effective_expires_on:'2027-01-01'}],unread:3},s,NOON),true);
 const raw=s.getItem('lts-doc-expiry-summary-v1');
 assert.doesNotMatch(raw,/U1234567X|notes|label|Mia/);
 assert.deepEqual(readExpirySummary('account:A',s,NOON),{items:[{kind:'patente',effective_expires_on:'2027-01-01'}],unread:3,savedAt:NOON});
 assert.equal(readExpirySummary('account:B',s,NOON),null,'another account never sees it');
 assert.equal(s.getItem('lts-doc-expiry-summary-v1'),null,'foreign entry removed');
 saveExpirySummary('account:A',{items:[],unread:0},s,NOON);
 assert.equal(readExpirySummary('account:A',s,NOON+46*86400000),null,'stale summary discarded');
 s.setItem('lts-doc-expiry-summary-v1','{broken');
 assert.equal(readExpirySummary('account:A',s,NOON),null);
 clearExpirySummary(s);
 const throwing={getItem(){throw Error('denied');},setItem(){throw Error('denied');},removeItem(){throw Error('denied');}};
 assert.equal(saveExpirySummary('account:A',{items:[],unread:0},throwing),false);
 assert.equal(readExpirySummary('account:A',throwing),null);
});

/* ------------------------------------------------- contracts and regression */
test('UI extends «Documenti personali» without duplicating it, on both driver entry points',()=>{
 for(const page of ['documenti/index.html','viaggi/documenti/index.html']){
  const html=read(page);
  assert.equal((html.match(/id="personal"/g)||[]).length,1,page);
  for(const id of ['expiry-view','expiry-list','expiry-summary','expiry-add','notifications-view','notifications-list','notifications-read-all',
   'push-enable','push-test','push-disable','archive-view','personal-upload','personal-list','personal-filter','personal-trash-toggle','expiry-unread'])
   assert.match(html,new RegExp('id="'+id+'"'),page+' '+id);
  for(const view of ['scadenze','notifiche','archivio'])assert.match(html,new RegExp('data-personal-view="'+view+'"'));
  assert.match(html,/frame-ancestors 'none'/);
  assert.match(html,/connect-src https:\/\/otrqynkscpbeyuvdlgpg\.supabase\.co;/,'no new network origin');
 }
 const ui=read('documenti/personal-expiry.mjs');
 assert.doesNotMatch(ui,/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
 assert.doesNotMatch(ui,/\.unsubscribe\(\)/,'disabling never removes the shared browser registration');
 assert.match(ui,/requestPermission\(\)/);
 assert.ok(ui.indexOf("Notification.permission==='granted'?'granted':await Notification.requestPermission()")<ui.indexOf('pushManager.subscribe'),'permission requested from the click first');
 assert.match(read('documenti/personal-documents.mjs'),/import \{initExpiry,reloadExpiry,hideExpiry\} from '\.\/personal-expiry\.mjs'/);
});
test('Edge function: expiry actions run only after JWT, live session and driver role',()=>{
 const index=read('supabase/functions/lts-driver-documents/index.ts');
 const authorize=index.indexOf('const actor=await authorized(req,api);'),route=index.indexOf('EXPIRY_ACTIONS.has(input.action)');
 assert.ok(authorize>0&&route>authorize);
 assert.ok(index.indexOf("flags.LTS_DRIVER_DOCS_ENABLED!=='yes'")<authorize,'release switch still first');
 const handler=read('supabase/functions/lts-driver-documents/expiry-handler.mjs');
 for(const q of handler.matchAll(/db\.from\('(lts_driver_[a-z_]+)'\)[\s\S]*?(?=;\n)/g)){
  if(q[1]==='lts_driver_push_subscriptions'&&/\.eq\('id',row\.id\)/.test(q[0]))assert.match(q[0],/owner_id/);
  else assert.match(q[0],/owner_id/,'every query is owner-bound: '+q[0].slice(0,80));
 }
 assert.doesNotMatch(handler,/service_role|sb_secret_|SUPABASE_SERVICE_ROLE_KEY/);
});
test('migration: RLS on, no policies, no client grants, notices written only by the rule',()=>{
 const sql=read('supabase/migrations/20261201100000_driver_document_expiry.sql');
 for(const t of ['lts_driver_document_records','lts_driver_document_record_events','lts_driver_expiry_notifications','lts_driver_push_subscriptions','lts_driver_push_receipts']){
  assert.match(sql,new RegExp('alter table public\\.'+t+' enable row level security'));
  assert.match(sql,new RegExp('revoke all on public\\.'+t+' from public, anon, authenticated, service_role'));
 }
 assert.doesNotMatch(sql,/create policy/i);
 assert.doesNotMatch(sql,/grant [^;]* to (anon|authenticated)/i);
 assert.doesNotMatch(sql,/grant[^;]*insert[^;]*lts_driver_expiry_notifications/i);
 assert.match(sql,/constraint lts_driver_expiry_notifications_once unique \(record_id, expires_on, threshold\)/);
 assert.doesNotMatch(sql,/storage\.buckets|drop table|delete from/i,'no new bucket, nothing destructive');
 const down=read('supabase/rollback/20261201100000_driver_document_expiry.down.sql');
 assert.ok(down.indexOf('Rollback refused')<down.indexOf('drop table'),'rollback guard precedes drops');
 const cron=read('supabase/activation/document-expiry-cron.sql');
 assert.match(cron,/vault\.decrypted_secrets/);assert.doesNotMatch(cron,/supabase\.co|sb_secret_|Bearer /);
 assert.match(read('scripts/qa-document-expiry-postgres-isolated.sh'),/test "\$\{PGHOST:-\}" = 127\.0\.0\.1/);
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
