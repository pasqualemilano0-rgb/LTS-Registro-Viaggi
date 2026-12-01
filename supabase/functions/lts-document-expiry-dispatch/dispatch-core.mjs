/**
 * LTS Smart Scadenze V1.0 — scheduled reminder dispatch (pure, testable).
 * 1. Creates today's notices for every driver (database rule, idempotent).
 * 2. Sends at most ONE generic push per device and local day ("digest") to
 *    enabled drivers that have unseen, still-valid notices.
 * The payload is fixed: {"kind":"doc_expiry","date":"YYYY-MM-DD"}. It never
 * contains document type, number, name, dates of the document or links.
 * Duplicate prevention: unique notice per (record, expiry, step) in SQL;
 * per-device/day receipt with claim + lease + 3 attempts; stable push Topic
 * and notification tag; notices marked pushed once a device accepted them.
 * A provider ACK lost in transit can still cause one repeat: exactly-once
 * delivery across independent systems is not possible, only bounded.
 */
import {todayIn,hourIn,EXPIRY_TIME_ZONE,expiryPushPayload} from './document-expiry.mjs';
import {sendPush,b64url} from './web-push.mjs';

export const QUIET_START=21, QUIET_END=8, PENDING_DAYS=7;
const MAX_NOTICES=1000, MAX_DEVICES=1000, DEVICES_PER_OWNER=10;

export async function validDispatchSecret(given,expected){
 if(typeof given!=='string'||typeof expected!=='string'||expected.length<32||given.length>512)return false;
 const digest=async value=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
 const [a,b]=await Promise.all([digest(given),digest(expected)]);
 let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];
 return diff===0;
}
async function topicFor(subscriptionId,localDate){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('lts-doc-expiry-v1:'+subscriptionId+':'+localDate));
 return b64url(bytes).slice(0,32);
}
function must({data,error}){if(error)throw Error('LTS dispatch database error');return data;}

export async function runExpiryDispatch({db,vapid,now=Date.now(),fetchImpl=fetch,budgetMs=20000}){
 const started=Date.now();
 const today=todayIn(EXPIRY_TIME_ZONE,now);
 const totals={generated:0,pendingOwners:0,devices:0,sent:0,retry:0,failed:0,gone:0,quiet:0,skipped:0};
 totals.generated=Number(must(await db.rpc('lts_driver_expiry_generate',{p_today:today,p_owner:null})))||0;
 if(!vapid)return {...totals,push:false};

 const notices=must(await db.from('lts_driver_expiry_notifications').select('id,owner_id,record_id,expires_on')
  .is('pushed_at',null).is('read_at',null).gte('created_at',new Date(now-PENDING_DAYS*86400000).toISOString())
  .order('created_at',{ascending:true}).limit(MAX_NOTICES))||[];
 if(!notices.length)return {...totals,push:true};
 // A notice is pushed only while its document is active with the same expiry
 // (renewed or trashed documents never trigger a stale reminder).
 const records=new Map((must(await db.from('lts_driver_document_records')
  .select('id,owner_id,effective_expires_on,deleted_at').in('id',[...new Set(notices.map(n=>n.record_id))]))||[])
  .map(r=>[r.id,r]));
 const byOwner=new Map();
 for(const n of notices){
  const r=records.get(n.record_id);
  if(!r||r.deleted_at||r.owner_id!==n.owner_id||r.effective_expires_on!==n.expires_on)continue;
  if(!byOwner.has(n.owner_id))byOwner.set(n.owner_id,[]);
  byOwner.get(n.owner_id).push(n.id);
 }
 // Only enabled, non-removed driver accounts receive anything.
 const owners=[...byOwner.keys()];
 const access=owners.length?must(await db.from('lts_account_access').select('user_id,role,enabled,removed_at')
  .in('user_id',owners))||[]:[];
 const allowed=new Set(access.filter(a=>a.role==='driver'&&a.enabled===true&&!a.removed_at).map(a=>a.user_id));
 const eligible=owners.filter(o=>allowed.has(o));
 totals.pendingOwners=eligible.length;
 if(!eligible.length)return {...totals,push:true};
 const subs=must(await db.from('lts_driver_push_subscriptions').select('id,owner_id,endpoint,p256dh,auth,time_zone')
  .in('owner_id',eligible).order('updated_at',{ascending:false}).limit(MAX_DEVICES))||[];

 for(const owner of eligible){
  const devices=subs.filter(s=>s.owner_id===owner).slice(0,DEVICES_PER_OWNER);
  let delivered=false;
  for(const sub of devices){
   totals.devices++;
   if(Date.now()-started>budgetMs){totals.skipped++;continue;}
   const hour=hourIn(sub.time_zone,now)??hourIn(EXPIRY_TIME_ZONE,now);
   if(hour>=QUIET_START||hour<QUIET_END){totals.quiet++;continue;}
   const localDate=todayIn(hourIn(sub.time_zone,now)===null?EXPIRY_TIME_ZONE:sub.time_zone,now);
   const claim=crypto.randomUUID();
   const {data:claimed,error:claimErr}=await db.rpc('lts_driver_push_claim',
    {p_subscription:sub.id,p_local_date:localDate,p_claim:claim});
   if(claimErr||claimed!==true){totals.skipped++;continue;}
   const result=await sendPush({subscription:sub,payload:expiryPushPayload(localDate),vapid,
    topic:await topicFor(sub.id,localDate),fetchImpl,now});
   await db.rpc('lts_driver_push_finish',{p_subscription:sub.id,p_local_date:localDate,p_claim:claim,p_state:result.outcome});
   totals[result.outcome==='gone'?'gone':result.outcome]++;
   if(result.outcome==='sent'){
    delivered=true;
    await db.from('lts_driver_push_subscriptions').update({last_sent_at:new Date(now).toISOString()}).eq('id',sub.id);
   }else if(result.outcome==='gone'){
    // Expired browser registration: drop the credential, keep the notices.
    await db.from('lts_driver_push_subscriptions').delete().eq('id',sub.id).eq('owner_id',owner);
   }
  }
  if(delivered){
   must(await db.from('lts_driver_expiry_notifications').update({pushed_at:new Date(now).toISOString()})
    .eq('owner_id',owner).in('id',byOwner.get(owner)));
  }
 }
 return {...totals,push:true};
}
