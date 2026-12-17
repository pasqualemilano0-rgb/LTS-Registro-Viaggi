/* VAPID dual-key (client). V1 resta predefinita: senza offerta del server nessuna di queste funzioni cambia il comportamento.
 * Migrazione solo su gesto utente; la riga del dispositivo è sostituita dal server in modo atomico (replacesEndpoint). */
import {applicationServerKey} from '../push-client.mjs';

export const KEY_IDS=['v1','v2'];

export function sameKey(subscription,key){
 const current=subscription?.options?.applicationServerKey;
 if(!current)return true; // browser che non la espone: decide il server
 const bytes=new Uint8Array(current);
 return bytes.length===key.length&&bytes.every((b,i)=>b===key[i]);
}

/** Offerta del server valida o null (mai eccezioni verso la UI). */
export function validOffer(status){
 const o=status?.migration;
 if(!o||!KEY_IDS.includes(o.keyId))return null;
 try{return {keyId:o.keyId,publicKey:o.publicKey,key:applicationServerKey(o.publicKey)};}catch{return null;}
}

/** Una chiave diversa dalla V1 è lecita solo se il server riconosce la riga come V2 attiva; altrimenti conflitto (come prima). */
export function classifySubscription({subscription,v1Key,status}){
 if(!subscription)return {conflict:false,keyId:'v1'};
 const known=status?.enabled===true&&status.keyId==='v2';
 if(sameKey(subscription,v1Key))return {conflict:false,keyId:known?'v2':'v1'};
 return known?{conflict:false,keyId:'v2'}:{conflict:true,keyId:null};
}

/** Each returned resume is invoked only by a new click. Subscription creation
 * never follows an awaited unsubscribe or network call in the same gesture.
 * Recovery uses V1, including a failed downgrade with V2 enrollment disabled. */
export async function migrateSubscription({registration,subscription,api,offer,previous,timeZone,isCurrent=()=>true}){
 const fallback=previous.keyId==='v1'?previous:offer.keyId==='v1'?offer:null;
 let current=subscription,serverEndpoint=subscription.endpoint;
 let busy=false;
 const result=(extra={})=>({ok:false,recovered:false,subscription:current,...extra});
 const pending=(run,message)=>result({pending:true,message,resume:()=>{
  if(!isCurrent())return Promise.resolve(result({cancelled:true}));
  if(busy)return Promise.resolve(result({pending:true,message}));
  busy=true;
  return run().finally(()=>{busy=false;});
 }});
 const prepare=async(target,recovery=false)=>{
  if(!isCurrent())return result({cancelled:true});
  try{
   if(current){
    const removed=await current.unsubscribe();
    if(removed===false)throw Error('unsubscribe non confermato');
    current=null;
   }
  }catch{return pending(()=>prepare(target,recovery),'Riprova la preparazione delle notifiche.');}
  return pending(()=>subscribe(target,recovery),'Premi Continua per attivare le notifiche.');
 };
 const save=async(target,recovery)=>{
  if(!isCurrent())return result({cancelled:true});
  try{
   const saved=await api.pushSubscribe(current.toJSON(),timeZone,{keyId:target.keyId,replacesEndpoint:serverEndpoint});
   if(!isCurrent())return result({cancelled:true});
   if(saved?.enabled!==true)throw Error('non confermato');
   serverEndpoint=current.endpoint;
  }catch(error){
   if(!isCurrent())return result({cancelled:true});
   // A definite rejection cannot authorize V2. A lost response may have committed:
   // retain and retry the exact endpoint instead of creating a duplicate device.
   if(error?.status===403&&target.keyId==='v2'&&fallback)
    return pending(()=>prepare(fallback,true),'Premi Continua per ripristinare le notifiche precedenti.');
   return pending(()=>save(target,recovery),'Registrazione non confermata. Premi Continua per riprovare.');
  }
  if(recovery)return result({recovered:true,keyId:target.keyId});
  try{
   const proof=await api.pushTest(current.toJSON());
   if(proof?.sent!==true)throw Error('prova non confermata');
   return result({ok:true,keyId:target.keyId});
  }catch{
   // A confirmed V1 downgrade is already the safe recovery. Never re-enroll V2.
   if(target.keyId==='v1')return result({recovered:true,keyId:'v1',proofPending:true});
   return pending(()=>prepare(fallback,true),'Prova non confermata. Premi Continua per ripristinare le notifiche precedenti.');
  }
 };
 const subscribe=async(target,recovery)=>{
  try{
   // First asynchronous browser operation of the fresh user gesture.
   current=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:target.key});
  }catch{return pending(()=>prepare(fallback,true),'Attivazione non completata. Premi Continua per ripristinare le notifiche precedenti.');}
  return save(target,recovery);
 };
 if(!fallback)return result();
 return prepare(offer);
}
