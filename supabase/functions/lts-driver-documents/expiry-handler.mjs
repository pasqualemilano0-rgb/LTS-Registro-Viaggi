/**
 * LTS Documenti Personali – Smart Scadenze V1.0: owner-only actions of the
 * existing lts-driver-documents function (records, renewal, notification
 * centre, dashboard summary, device push registration).
 * Called ONLY after index.ts has verified JWT + live session + driver role:
 * every query is filtered by actor.userId; another driver's id behaves exactly
 * like a missing one (404, no IDOR oracle). Nothing is hard-deleted except a
 * device's own push credentials when the driver turns notifications off.
 */
import {validateRecordInput,validateRenewal,todayIn,EXPIRY_TIME_ZONE,validTimeZone,MAX_RECORDS} from './document-expiry.mjs';
import {validSubscription,endpointHash,loadVapid,sendPush} from './web-push.mjs';

export const EXPIRY_ACTIONS=new Set(['records','record_create','record_update','record_renew','record_trash',
 'record_restore','notifications','notifications_read','summary','push_config','push_subscribe',
 'push_unsubscribe','push_status','push_test']);
const RECORD_COLUMNS='id,kind,label,document_number,categories,issued_on,expires_on,effective_expires_on,notes,'+
 'front_document_id,back_document_id,reminder_days,renewal_count,version,created_at,updated_at,deleted_at';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_DEVICES=10, MAX_NOTIFICATIONS=100;
const fail=(status,message)=>{throw {status,message};};
const validId=v=>{if(typeof v!=='string'||!UUID.test(v))fail(400);return v.toLowerCase();};
const validVersion=v=>{if(!Number.isSafeInteger(v)||v<1)fail(400);return v;};

function dbError(error){
 const message=String(error?.message||'');
 if(message==='LTS_RECORD_LIMIT')fail(409,'Hai raggiunto il limite di '+MAX_RECORDS+' documenti con scadenza attivi.');
 if(message==='LTS_RECORD_ATTACHMENT_NOT_OWNED')fail(400,'Allegato non disponibile: scegli un file attivo del tuo archivio.');
 if(message==='LTS_RECORD_INVALID_CATEGORY')fail(400,'Categoria non valida per questo documento.');
 if(message==='LTS_RECORD_RENEWAL_NOT_LATER')fail(400,'La nuova scadenza deve essere successiva a quella attuale.');
 if(error?.code==='23514')fail(400,'Dati del documento non validi.');
 fail(503);
}
async function generate(db,actor,today){
 const {error}=await db.rpc('lts_driver_expiry_generate',{p_today:today,p_owner:actor.userId});
 if(error)fail(503);
}
async function ownedRecord(db,actor,id){
 const {data,error}=await db.from('lts_driver_document_records').select(RECORD_COLUMNS)
  .eq('id',validId(id)).eq('owner_id',actor.userId).maybeSingle();
 if(error)fail(503);
 if(!data)fail(404,'Documento non disponibile.');
 return data;
}
/** Friendly pre-check; the database trigger enforces the same rule atomically. */
async function checkAttachments(db,actor,record){
 const ids=[record.front_document_id,record.back_document_id].filter(Boolean);
 if(!ids.length)return;
 const {data,error}=await db.from('lts_driver_personal_documents').select('id')
  .eq('owner_id',actor.userId).is('deleted_at',null).in('id',ids);
 if(error)fail(503);
 if((data||[]).length!==ids.length)fail(400,'Allegato non disponibile: scegli un file attivo del tuo archivio.');
}
function rowFor(record){
 const {kind,label,document_number,categories,issued_on,expires_on,notes,front_document_id,back_document_id,reminder_days}=record;
 return {kind,label,document_number,categories,issued_on,expires_on,notes,front_document_id,back_document_id,reminder_days};
}
/** Compare-and-swap on version: a stale device never overwrites a newer change. */
async function change(db,actor,id,version,patch){
 const {data,error}=await db.from('lts_driver_document_records')
  .update({...patch,version:version+1,updated_at:new Date().toISOString()})
  .eq('id',id).eq('owner_id',actor.userId).eq('version',version).select(RECORD_COLUMNS).maybeSingle();
 if(error)dbError(error);
 if(data)return data;
 await ownedRecord(db,actor,id);
 fail(409,'Documento modificato su un altro dispositivo. Aggiorna l’elenco.');
}

async function listRecords(db,actor,input,today){
 await generate(db,actor,today);
 let query=db.from('lts_driver_document_records').select(RECORD_COLUMNS).eq('owner_id',actor.userId);
 query=input.trash===true?query.not('deleted_at','is',null):query.is('deleted_at',null);
 const {data,error}=await query.order('effective_expires_on',{ascending:true,nullsFirst:false}).limit(MAX_RECORDS);
 if(error)fail(503);
 const records=data||[];
 const ids=[...new Set(records.flatMap(r=>[r.front_document_id,r.back_document_id]).filter(Boolean))];
 const attachments={};
 if(ids.length){
  const {data:files,error:fileErr}=await db.from('lts_driver_personal_documents')
   .select('id,title,mime_type,file_size,deleted_at').eq('owner_id',actor.userId).in('id',ids);
  if(fileErr)fail(503);
  for(const f of files||[])attachments[f.id]={id:f.id,title:f.title,mime_type:f.mime_type,file_size:f.file_size,trashed:Boolean(f.deleted_at)};
 }
 return {records,attachments,today};
}
async function createRecord(db,actor,input,today){
 const record=validateRecordInput(input.record,today);
 await checkAttachments(db,actor,record);
 const {data,error}=await db.from('lts_driver_document_records')
  .insert({id:crypto.randomUUID(),owner_id:actor.userId,...rowFor(record)}).select(RECORD_COLUMNS).single();
 if(error||!data)dbError(error);
 await generate(db,actor,today);
 return {record:data};
}
async function updateRecord(db,actor,input,today,{renew=false}={}){
 const id=validId(input.id),version=validVersion(input.version);
 const current=await ownedRecord(db,actor,id);
 if(current.deleted_at)fail(409,'Ripristina il documento dal cestino per modificarlo.');
 const record=validateRecordInput(input.record,today);
 if(record.kind!==current.kind)fail(400,'Il tipo di documento non può essere cambiato.');
 const patch=rowFor(record);
 if(renew){validateRenewal(current,record);patch.renewal_count=current.renewal_count+1;}
 if(record.front_document_id!==current.front_document_id||record.back_document_id!==current.back_document_id)
  await checkAttachments(db,actor,record);
 const data=await change(db,actor,id,version,patch);
 await generate(db,actor,today);
 return {record:data};
}
async function listNotifications(db,actor,today){
 await generate(db,actor,today);
 const {data,error}=await db.from('lts_driver_expiry_notifications')
  .select('id,record_id,expires_on,threshold,created_at,read_at').eq('owner_id',actor.userId)
  .order('created_at',{ascending:false}).limit(MAX_NOTIFICATIONS);
 if(error)fail(503);
 const ids=[...new Set((data||[]).map(n=>n.record_id))];
 const records=new Map();
 if(ids.length){
  const {data:rows,error:recErr}=await db.from('lts_driver_document_records')
   .select('id,kind,label,deleted_at').eq('owner_id',actor.userId).in('id',ids);
  if(recErr)fail(503);
  for(const r of rows||[])if(!r.deleted_at)records.set(r.id,r);
 }
 const notifications=(data||[]).filter(n=>records.has(n.record_id)).map(n=>({...n,
  kind:records.get(n.record_id).kind,label:records.get(n.record_id).label}));
 return {notifications,unread:notifications.filter(n=>!n.read_at).length,today};
}
async function markRead(db,actor,input){
 let query=db.from('lts_driver_expiry_notifications').update({read_at:new Date().toISOString()})
  .eq('owner_id',actor.userId).is('read_at',null);
 if(input.all!==true){
  if(!Array.isArray(input.ids)||!input.ids.length||input.ids.length>MAX_NOTIFICATIONS)fail(400);
  query=query.in('id',[...new Set(input.ids.map(validId))]);
 }
 const {error}=await query;
 if(error)fail(503);
 return {ok:true};
}
async function summary(db,actor,today){
 await generate(db,actor,today);
 const {data,error}=await db.from('lts_driver_document_records').select('kind,effective_expires_on')
  .eq('owner_id',actor.userId).is('deleted_at',null).limit(MAX_RECORDS);
 if(error)fail(503);
 const {count,error:countErr}=await db.from('lts_driver_expiry_notifications')
  .select('id',{count:'exact',head:true}).eq('owner_id',actor.userId).is('read_at',null);
 if(countErr)fail(503);
 return {items:(data||[]).map(r=>({kind:r.kind,effective_expires_on:r.effective_expires_on})),unread:count??0,today};
}

function vapidFrom(env){
 return loadVapid({privateJwk:env('LTS_PUSH_PRIVATE_JWK'),publicKey:env('LTS_PUSH_PUBLIC_KEY'),subject:env('LTS_PUSH_SUBJECT')});
}
async function subscriptionFrom(input){
 const sub=validSubscription(input.subscription);
 if(!sub)fail(400,'Registrazione notifiche non valida per questo browser.');
 return {...sub,endpoint_hash:await endpointHash(sub.endpoint)};
}
async function subscribe(db,actor,input,env){
 if(!await vapidFrom(env))fail(503,'Notifiche push non ancora attive.');
 const sub=await subscriptionFrom(input);
 const timeZone=validTimeZone(input.timeZone)?input.timeZone:EXPIRY_TIME_ZONE;
 const {count,error:countErr}=await db.from('lts_driver_push_subscriptions').select('id',{count:'exact',head:true})
  .eq('owner_id',actor.userId).neq('endpoint_hash',sub.endpoint_hash);
 if(countErr)fail(503);
 if((count??0)>=MAX_DEVICES)fail(409,'Hai già attivato le notifiche su '+MAX_DEVICES+' dispositivi. Disattivale su uno di essi.');
 // One row per browser endpoint: a shared device follows the account that
 // enabled notifications last, so it never receives another driver's alerts.
 const {error}=await db.from('lts_driver_push_subscriptions').upsert({owner_id:actor.userId,
  endpoint_hash:sub.endpoint_hash,endpoint:sub.endpoint,p256dh:sub.p256dh,auth:sub.auth,time_zone:timeZone,
  updated_at:new Date().toISOString()},{onConflict:'endpoint_hash'});
 if(error)fail(503);
 return {ok:true,enabled:true};
}
async function unsubscribe(db,actor,input){
 const sub=await subscriptionFrom(input);
 const {error}=await db.from('lts_driver_push_subscriptions').delete()
  .eq('owner_id',actor.userId).eq('endpoint_hash',sub.endpoint_hash);
 if(error)fail(503);
 return {ok:true,enabled:false};
}
async function ownSubscription(db,actor,input){
 const sub=await subscriptionFrom(input);
 const {data,error}=await db.from('lts_driver_push_subscriptions').select('id,endpoint,p256dh,auth,time_zone')
  .eq('owner_id',actor.userId).eq('endpoint_hash',sub.endpoint_hash).maybeSingle();
 if(error)fail(503);
 return data;
}
async function pushTest(db,actor,input,env,today,fetchImpl,rateLimit){
 const vapid=await vapidFrom(env);
 if(!vapid)fail(503,'Notifiche push non ancora attive.');
 await rateLimit('personal-push-test',5);
 const row=await ownSubscription(db,actor,input);
 if(!row)fail(404,'Notifiche non attive su questo dispositivo.');
 const result=await sendPush({subscription:row,payload:JSON.stringify({kind:'test',date:today}),vapid,fetchImpl});
 if(result.outcome==='gone'){
  await db.from('lts_driver_push_subscriptions').delete().eq('id',row.id).eq('owner_id',actor.userId);
  fail(404,'Registrazione scaduta: attiva di nuovo le notifiche.');
 }
 return {ok:true,sent:result.outcome==='sent'};
}

export async function handleExpiryAction({db,actor,input,env=()=>null,now=Date.now(),fetchImpl=fetch,rateLimit=async()=>{}}){
 const today=todayIn(EXPIRY_TIME_ZONE,now);
 switch(input.action){
  case 'records':return listRecords(db,actor,input,today);
  case 'record_create':await rateLimit('personal-records',60);return createRecord(db,actor,input,today);
  case 'record_update':await rateLimit('personal-records',60);return updateRecord(db,actor,input,today);
  case 'record_renew':await rateLimit('personal-records',60);return updateRecord(db,actor,input,today,{renew:true});
  case 'record_trash':{
   await rateLimit('personal-records',60);
   const id=validId(input.id);
   return {record:await change(db,actor,id,validVersion(input.version),{deleted_at:new Date().toISOString()})};
  }
  case 'record_restore':{
   await rateLimit('personal-records',60);
   const id=validId(input.id);
   const record=await change(db,actor,id,validVersion(input.version),{deleted_at:null});
   await generate(db,actor,today);
   return {record};
  }
  case 'notifications':return listNotifications(db,actor,today);
  case 'notifications_read':return markRead(db,actor,input);
  case 'summary':return summary(db,actor,today);
  case 'push_config':{
   const vapid=await vapidFrom(env);
   return {available:Boolean(vapid),publicKey:vapid?vapid.publicKey:null};
  }
  case 'push_subscribe':await rateLimit('personal-push',30);return subscribe(db,actor,input,env);
  case 'push_unsubscribe':await rateLimit('personal-push',30);return unsubscribe(db,actor,input);
  case 'push_status':return {enabled:Boolean(await ownSubscription(db,actor,input))};
  case 'push_test':return pushTest(db,actor,input,env,today,fetchImpl,rateLimit);
  default:fail(400);
 }
}
