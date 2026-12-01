/**
 * Smart Scadenze V1.0 — minimal offline summary for the dashboard card.
 * Stores ONLY {document kind, effective expiry date} per active record plus the
 * unread-notice count, bound to the account id. Never numbers, notes, custom
 * labels, categories, attachments or file names. Remaining days are recomputed
 * on the device from the date, so the card stays correct offline.
 * Cleared on logout/account switch; any malformed or foreign entry is discarded.
 */
const KEY='lts-doc-expiry-summary-v1';
const KINDS=new Set(['patente','cqc','tachigrafo','adr','personalizzato']);
const DATE=/^\d{4}-\d{2}-\d{2}$/;
const MAX_AGE_MS=45*86400000;
function store(storage){try{return storage??globalThis.localStorage??null;}catch{return null;}}
export function saveExpirySummary(owner,{items,unread},storage,now=Date.now()){
 const target=store(storage);
 if(!target||typeof owner!=='string'||!owner||!Array.isArray(items))return false;
 const safe=items.slice(0,50).filter(i=>KINDS.has(i?.kind)&&(i.effective_expires_on===null||DATE.test(i.effective_expires_on||'')))
  .map(i=>({kind:i.kind,effective_expires_on:i.effective_expires_on??null}));
 try{target.setItem(KEY,JSON.stringify({v:1,owner,savedAt:now,unread:Number.isSafeInteger(unread)&&unread>=0?Math.min(unread,999):0,items:safe}));return true;}
 catch{return false;}
}
export function readExpirySummary(owner,storage,now=Date.now()){
 const target=store(storage);
 if(!target||typeof owner!=='string'||!owner)return null;
 let value;
 try{value=JSON.parse(target.getItem(KEY)||'null');}catch{value=null;}
 if(!value)return null;
 const valid=value.v===1&&value.owner===owner&&Number.isFinite(value.savedAt)&&now-value.savedAt<MAX_AGE_MS&&
  Array.isArray(value.items)&&value.items.length<=50&&value.items.every(i=>KINDS.has(i?.kind)&&
  (i.effective_expires_on===null||DATE.test(i.effective_expires_on||'')))&&Number.isSafeInteger(value.unread);
 if(!valid){clearExpirySummary(target);return null;}
 return {items:value.items,unread:value.unread,savedAt:value.savedAt};
}
export function clearExpirySummary(storage){
 const target=store(storage);
 try{target?.removeItem(KEY);}catch{}
}
