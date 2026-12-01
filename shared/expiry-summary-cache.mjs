/**
 * Smart Scadenze V1.0 — minimal offline summary for the dashboard card,
 * ENCRYPTED at rest (same model as driver-session-vault.mjs).
 * Stores ONLY {document kind, effective expiry date} per active record plus the
 * unread-notice count. Never numbers, notes, custom labels, categories,
 * attachments or file names. Remaining days are recomputed on the device.
 * AES-GCM 256 with a non-extractable, origin-scoped key kept in IndexedDB; the
 * account id is the additional authenticated data, so another account's entry
 * cannot be decrypted as its own. Entries expire after 45 days and are wiped on
 * logout/account switch. Encryption deters at-rest reading (backups, other
 * apps, forensic copies), NOT script running inside the LTS origin.
 */
const DB_NAME='lts-doc-expiry-v1',STORE='vault',LEGACY_KEY='lts-doc-expiry-summary-v1';
const KINDS=new Set(['patente','cqc','tachigrafo','adr','personalizzato']);
const DATE=/^\d{4}-\d{2}-\d{2}$/;
const MAX_AGE_MS=45*86400000;
const enc=new TextEncoder(),dec=new TextDecoder();
const validItem=i=>KINDS.has(i?.kind)&&(i.effective_expires_on===null||DATE.test(i.effective_expires_on||''));

/** IndexedDB key/value backend; tests inject an in-memory one with the same shape. */
function indexedDbBackend(){
 const open=()=>new Promise((resolve,reject)=>{
  const req=globalThis.indexedDB.open(DB_NAME,1);
  req.onupgradeneeded=()=>req.result.createObjectStore(STORE);
  req.onsuccess=()=>resolve(req.result);
  req.onerror=req.onblocked=()=>reject(Error('Memoria protetta non disponibile.'));
 });
 const run=async(mode,fn)=>{
  const db=await open();
  try{
   return await new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,mode),store=tx.objectStore(STORE);let out;
    const req=fn(store);if(req)req.onsuccess=()=>{out=req.result;};
    tx.oncomplete=()=>resolve(out);tx.onerror=tx.onabort=()=>reject(Error('Memoria protetta non disponibile.'));
   });
  }finally{db.close();}
 };
 return {get:k=>run('readonly',s=>s.get(k)),put:(k,v)=>run('readwrite',s=>{s.put(v,k);}),del:k=>run('readwrite',s=>{s.delete(k);})};
}
function backend(custom){
 if(custom)return custom;
 if(!globalThis.indexedDB||!globalThis.crypto?.subtle)return null;
 return indexedDbBackend();
}
function dropLegacy(){try{globalThis.localStorage?.removeItem(LEGACY_KEY);}catch{}}

export async function saveExpirySummary(owner,{items,unread},store,now=Date.now()){
 dropLegacy();
 const b=backend(store);
 if(!b||typeof owner!=='string'||!owner||!Array.isArray(items))return false;
 const safe=items.slice(0,50).filter(validItem).map(i=>({kind:i.kind,effective_expires_on:i.effective_expires_on??null}));
 try{
  let key=await b.get('key');
  if(!key){key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);await b.put('key',key);}
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const plain=enc.encode(JSON.stringify({v:2,savedAt:now,unread:Number.isSafeInteger(unread)&&unread>=0?Math.min(unread,999):0,items:safe}));
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(owner)},key,plain);
  await b.put('summary',{iv:Array.from(iv),cipher:Array.from(new Uint8Array(cipher))});
  return true;
 }catch{return false;}
}
export async function readExpirySummary(owner,store,now=Date.now()){
 dropLegacy();
 const b=backend(store);
 if(!b||typeof owner!=='string'||!owner)return null;
 try{
  const [key,entry]=[await b.get('key'),await b.get('summary')];
  if(!key||!entry)return null;
  if(!Array.isArray(entry.iv)||!Array.isArray(entry.cipher))throw Error('invalid');
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(entry.iv),additionalData:enc.encode(owner)},
   key,new Uint8Array(entry.cipher));
  const value=JSON.parse(dec.decode(plain));
  if(value?.v!==2||!Number.isFinite(value.savedAt)||now-value.savedAt>=MAX_AGE_MS||!Array.isArray(value.items)||
     value.items.length>50||!value.items.every(validItem)||!Number.isSafeInteger(value.unread))throw Error('invalid');
  return {items:value.items,unread:value.unread,savedAt:value.savedAt};
 }catch{
  // Foreign account (AAD mismatch), tampered, stale or malformed: wipe it.
  await clearExpirySummary(store);
  return null;
 }
}
export async function clearExpirySummary(store){
 dropLegacy();
 const b=backend(store);
 try{await b?.del('summary');}catch{}
}
