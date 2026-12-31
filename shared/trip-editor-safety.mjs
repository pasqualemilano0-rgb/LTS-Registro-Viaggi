/** Driver trip-editor protections. Pure rules; no browser storage or server access. */
import {normalizeContainer,normalizeText,SERVICES,MAX_PICKUPS} from './domain.mjs';

const allowedServices=new Set(SERVICES.map(service=>service.key));
const text=(value,max=500)=>typeof value==='string'?value.slice(0,max):'';
export const TRIP_DRAFT_VERSION=1;

// A selected date alone is a form preference, not recoverable trip content.
export function tripDraftHasContent(draft,editingId=null){
 if(editingId)return true;
 if(!draft||typeof draft!=='object')return false;
 return Boolean(text(draft.container).trim()||text(draft.client).trim()||
  text(draft.city).trim()||text(draft.secondClient).trim()||text(draft.secondCity).trim()||
  (Array.isArray(draft.extraPickups)&&draft.extraPickups.length)||text(draft.note,2000).trim()||text(draft.adminNote,2000).trim()||draft.second||
  (Array.isArray(draft.services)&&draft.services.length));
}

export function tripDraftHasWork(draft,editingId=null,currentDate=''){
 // Keep the existing in-session navigation warning for an explicitly selected date.
 return tripDraftHasContent(draft,editingId)||Boolean(draft?.date&&draft.date!==currentDate);
}

/** A warning rather than a hard block: a driver may legitimately repeat a route. */
export function possibleTripDuplicate(trips,draft,editingId=null){
 if(!Array.isArray(trips)||!draft||!draft.date||!draft.container||!draft.client||!draft.city)return null;
 const canonicalContainer=value=>normalizeContainer(value).replace(/[.\s]/gu,'');
 const container=canonicalContainer(draft.container);
 return trips.find(trip=>trip?.id!==editingId&&trip?.date===draft.date&&
  canonicalContainer(trip.container)===container&&
  normalizeText(trip.client)===normalizeText(draft.client)&&
  normalizeText(trip.city)===normalizeText(draft.city))||null;
}

export function restoreTripEditorSnapshot(snapshot,trips){
 if(!snapshot||snapshot.version!==TRIP_DRAFT_VERSION||!snapshot.draft||
  typeof snapshot.draft!=='object'||Array.isArray(snapshot.draft))return null;
 const source=snapshot.draft;
 if(!/^\d{4}-\d{2}-\d{2}$/u.test(source.date||''))return null;
 const draft={
  date:source.date,container:text(source.container),client:text(source.client),city:text(source.city),
  secondClient:text(source.secondClient),secondCity:text(source.secondCity),
  second:Boolean(source.second),note:text(source.note,2000),adminNote:text(source.adminNote,2000),
  services:Array.isArray(source.services)?[...new Set(source.services.filter(key=>allowedServices.has(key)))]:[],
  noteOpen:Boolean(source.noteOpen),servicesOpen:Boolean(source.servicesOpen)
 };
 if(source.extraPickups!==undefined){
  if(!Array.isArray(source.extraPickups)||source.extraPickups.length>MAX_PICKUPS-2||source.extraPickups.some(p=>!p||typeof p.id!=='string'||!p.id||p.id.length>128)||new Set(source.extraPickups.map(p=>p.id)).size!==source.extraPickups.length)return null;
  if(source.extraPickups.length){if(!draft.second)return null;draft.extraPickups=source.extraPickups.map(p=>({id:p.id,client:text(p.client),city:text(p.city)}));}
 }
 const editingId=typeof snapshot.editingId==='string'&&snapshot.editingId.length<129?snapshot.editingId:null;
 const existing=editingId&&Array.isArray(trips)?trips.find(trip=>trip.id===editingId):null;
 // Recover old scratchpads without silently changing an existing one-fare trip.
 draft.sumPickupFares=draft.second&&(typeof source.sumPickupFares==='boolean'
  ?source.sumPickupFares:existing?.sumPickupFares!==false);
 // An edit whose target was deleted remotely is never resurrected with the old ID.
 return {draft,editingId:existing?editingId:null,
  editFromRegister:Boolean(existing&&snapshot.editFromRegister===true),
  editingBaseline:existing&&typeof snapshot.editingBaseline==='string'?snapshot.editingBaseline:null,
  removedEdit:Boolean(editingId&&!existing)};
}
