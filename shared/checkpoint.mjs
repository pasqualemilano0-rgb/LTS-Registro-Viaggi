/** Smart Checkpoint: regole pure. La posizione vive solo dentro checkPosition(), che restituisce un esito e mai coordinate. */
export const TYPES=Object.freeze({arrivo:'Arrivo',inizio_servizio:'Inizio servizio',fine_servizio:'Fine servizio',partenza:'Partenza'});
export const RESULTS=Object.freeze({coerente:'Coerente con la sede',da_verificare:'Da verificare',manuale:'Manuale'});
export const FLOWS=Object.freeze({import:'IMPORT',export:'EXPORT'});
export const OPERATIONS=Object.freeze({diretto:'Diretto',sgancio:'Sgancio',aggancio:'Aggancio'});
// Valori provvisori: da determinare nel collaudo autorizzato.
export const MAX_ACCURACY_M=100,MAX_SPEED_MS=1.5,GPS_TIMEOUT_MS=10000;
const ORDER=Object.keys(TYPES);
export const newId=()=>crypto.randomUUID();
/** Tappa e tipi ancora registrabili dopo gli eventi attivi del viaggio. */
export function nextStep(events){
 const active=events.filter(e=>!e.cancelled),stop=Math.max(1,...active.map(e=>e.stop));
 const last=Math.max(-1,...active.filter(e=>e.stop===stop).map(e=>ORDER.indexOf(e.type)));
 return last===ORDER.length-1?{stop:stop+1,types:ORDER}:{stop,types:ORDER.slice(last+1)};
}
function distance(a,b){
 const r=Math.PI/180,h=Math.sin((b.lat-a.lat)*r/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((b.lng-a.lng)*r/2)**2;
 return 12742000*Math.asin(Math.min(1,Math.sqrt(h)));
}
export const hasPosition=site=>Number.isFinite(site?.lat)&&Number.isFinite(site?.lng);
/** Una sola lettura puntuale. Esiti: coerente · da_verificare · manuale (assente, negata, scaduta) · in_movimento. */
export function checkPosition(site,geolocation){
 if(!hasPosition(site)||!geolocation?.getCurrentPosition)return Promise.resolve('manuale');
 return new Promise(done=>{
  const timer=setTimeout(()=>done('manuale'),GPS_TIMEOUT_MS+2000),end=value=>{clearTimeout(timer);done(value);};
  try{geolocation.getCurrentPosition(({coords:c})=>end(c.speed>MAX_SPEED_MS?'in_movimento':
    c.accuracy<=MAX_ACCURACY_M&&distance(site,{lat:c.latitude,lng:c.longitude})<=site.radius_m?'coerente':'da_verificare'),
   ()=>end('manuale'),{enableHighAccuracy:true,timeout:GPS_TIMEOUT_MS,maximumAge:0});}catch{end('manuale');}
 });
}
