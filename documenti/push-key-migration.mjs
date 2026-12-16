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

/**
 * Sostituisce la sottoscrizione con quella della chiave offerta; conferma con una prova di consegna.
 * Se qualcosa non è confermato, ripristina la chiave precedente. Non cancella mai nulla lato server di propria iniziativa:
 * il server rimpiazza la riga solo nello stesso passaggio atomico che inserisce la nuova.
 */
export async function migrateSubscription({registration,subscription,api,offer,previous,timeZone}){
 let current=subscription,serverEndpoint=subscription.endpoint;
 const replace=async(key,keyId)=>{
  try{await current?.unsubscribe();}catch{/* un solo abbonamento per registrazione */}
  current=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
  const result=await api.pushSubscribe(current.toJSON(),timeZone,{keyId,replacesEndpoint:serverEndpoint});
  if(result?.enabled!==true)throw Error('non confermato');
  serverEndpoint=current.endpoint;
 };
 try{
  await replace(offer.key,offer.keyId);
  const proof=await api.pushTest(current.toJSON());
  if(proof?.sent!==true)throw Error('prova non confermata');
  return {ok:true,keyId:offer.keyId,subscription:current};
 }catch{
  try{
   await replace(previous.key,previous.keyId);
   return {ok:false,recovered:true,keyId:previous.keyId,subscription:current};
  }catch{return {ok:false,recovered:false,keyId:null,subscription:current};}
 }
}
