/** Smart Checkpoint V1.1: caricato da app.mjs solo se runtime.checkpoint.enabled === true.
 * Archivio dedicato per account, senza posizione e fuori da registro, backup ed esportazioni. */
import runtime from '/LTS-Registro-Viaggi/runtime-config.mjs';
import * as account from '/LTS-Registro-Viaggi/account-access.mjs';
import {TYPES,RESULTS,FLOWS,OPERATIONS,newId,nextStep,hasPosition,checkPosition} from '/LTS-Registro-Viaggi/shared/checkpoint.mjs';
const FIELDS=['id','trip_id','stop','site_id','type','flow','operation','occurred_at','verification','cancelled'];
const REGISTRY={non_verificato:'non verificato dal Registro',incoerente:'non coerente con il viaggio',orfano:'viaggio non più nel Registro'};
const FRESH_MS=24*3600000,KEEP_MS=30*24*3600000,EXPIRED_MS=62*24*3600000; // oltre 62 giorni il server rifiuta comunque
export const enabled=()=>runtime.checkpoint?.enabled===true;
const driver=()=>enabled()&&account.isVerified()&&account.getRole()==='driver'?account.getAccountId():null;

function open(){return new Promise((ok,ko)=>{
 const r=indexedDB.open('lts-checkpoint-v1',1);
 r.onupgradeneeded=()=>{r.result.createObjectStore('events',{keyPath:['owner','id']});r.result.createObjectStore('access');};
 r.onsuccess=()=>ok(r.result);r.onerror=()=>ko(Error('Archivio checkpoint non disponibile.'));
});}
/** run(store) è sincrona e può incatenare richieste: tutto in una sola transazione. */
async function tx(name,mode,run){
 const db=await open();
 try{return await new Promise((ok,ko)=>{const t=db.transaction(name,mode);let out;run(t.objectStore(name),v=>{out=v;});
  t.oncomplete=()=>ok(out);t.onerror=t.onabort=()=>ko(Error('Salvataggio del checkpoint non riuscito.'));});}finally{db.close();}
}
const mine=owner=>IDBKeyRange.bound([owner],[owner,[]]);
const rows=owner=>tx('events','readonly',(s,out)=>{const r=s.getAll(mine(owner));r.onsuccess=()=>out(r.result);});
const update=(owner,id,change)=>tx('events','readwrite',s=>{const r=s.get([owner,id]);r.onsuccess=()=>{const next=change(r.result);if(next)s.put(next);else if(r.result)s.delete([owner,id]);};});

async function post(owner,payload){
 const url=new URL(runtime.checkpoint.endpoint);
 if(url.origin!==new URL(runtime.accountAuth.loginEndpoint).origin||url.pathname!=='/functions/v1/lts-checkpoint'||url.search||url.hash)throw Error('Servizio checkpoint non valido.');
 const token=await account.getVerifiedAccessToken();
 if(driver()!==owner)throw Error('Account cambiato.');
 const response=await fetch(url.href,{method:'POST',mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
  signal:AbortSignal.timeout(15000),headers:{Accept:'application/json','Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(payload)});
 const data=await response.json().catch(()=>({}));
 if(driver()!==owner)throw Error('Account cambiato.');
 if(!response.ok)throw Object.assign(Error(data?.error||'Servizio checkpoint non disponibile.'),{status:response.status});
 return data;
}
/** Consenso del server, obbligatorio prima di ogni lettura GPS o scrittura. Offline vale l'ultimo, entro 24 ore. */
export async function access(owner=driver()){
 if(!owner)return null;
 if(navigator.onLine!==false)try{
  const d=await post(owner,{action:'status'}),value=d.enabled===true&&Array.isArray(d.sites)?{at:Date.now(),sites:d.sites}:null;
  await tx('access','readwrite',s=>value?s.put(value,owner):s.delete(owner));return value;
 }catch(e){if([401,403].includes(e.status)){await tx('access','readwrite',s=>s.delete(owner));return null;}}
 const saved=await tx('access','readonly',(s,out)=>{const r=s.get(owner);r.onsuccess=()=>out(r.result);});
 const age=Date.now()-saved?.at;return age>=0&&age<FRESH_MS?saved:null;
}
export const tripEvents=async(owner,tripId)=>(await rows(owner)).filter(e=>e.trip_id===tripId).sort((a,b)=>a.stop-b.stop||Date.parse(a.occurred_at)-Date.parse(b.occurred_at));
let chain=Promise.resolve();
/** Invio in ordine con lo stesso UUID; ogni risposta si applica solo se la riga non è cambiata nel frattempo. */
export function sync(){return chain=chain.catch(()=>{}).then(()=>navigator.locks?.request?navigator.locks.request('lts-checkpoint-sync',send):send());}
async function send(){
 const owner=driver();if(!owner||navigator.onLine===false)return;
 const all=await rows(owner),pending=all.filter(e=>e.pending).sort((a,b)=>Date.parse(a.occurred_at)-Date.parse(b.occurred_at));
 for(const e of all)if(Date.now()-Date.parse(e.occurred_at)>(e.pending?EXPIRED_MS:KEEP_MS))await update(owner,e.id,()=>null);
 if(!pending.length||!await access(owner))return;
 for(const e of pending){
  const r=await post(owner,{action:'save',base:e.version,event:Object.fromEntries(FIELDS.map(k=>[k,e[k]]))}).catch(x=>{if(x.status===400)return {status:'rejected'};throw x;});
  if(r.status==='saved')await update(owner,e.id,now=>now&&(now.rev===e.rev?{...now,...r.event,pending:false,problem:null}:{...now,version:r.event.version}));
  else if(['conflict','duplicate'].includes(r.status)){
   if(r.event.id!==e.id)await update(owner,e.id,()=>null);
   await update(owner,r.event.id,()=>({...r.event,owner,rev:newId(),pending:false,problem:r.status==='conflict'?'Modificato su un altro dispositivo: mostrata la versione del server.':'Già registrato da un altro dispositivo.'}));
  }else if(r.status==='discarded')await update(owner,e.id,now=>now?.rev===e.rev?null:now);
  else await update(owner,e.id,now=>now&&{...now,problem:{trip_missing:'In attesa della sincronizzazione del viaggio.',site_invalid:'Struttura non più disponibile: correggi la sede.',
   time_invalid:'Orario fuori intervallo: correggi l’orario.',trip_mismatch:'Non coerente con il viaggio nel Registro: correggi la struttura o annulla.',sequence_invalid:'Orario fuori sequenza: correggi l’orario.',
   rejected:'Dati non accettati dal server.'}[r.status]||'In attesa di un nuovo tentativo.'});
 }
}
async function pull(owner,tripId){
 const {events}=await post(owner,{action:'list',trip_id:tripId});
 await tx('events','readwrite',s=>{const r=s.getAll(mine(owner));r.onsuccess=()=>{
  const local=new Map(r.result.filter(e=>e.trip_id===tripId).map(e=>[e.id,e])),seen=new Set(events.map(e=>e.id));
  for(const e of events)if(!local.get(e.id)?.pending)s.put({...e,owner,rev:newId(),pending:false,problem:local.get(e.id)?.problem??null});
  for(const e of local.values())if(!e.pending&&!seen.has(e.id))s.delete([owner,e.id]);
 };});
}
async function refresh(owner,tripId){if(navigator.onLine!==false)try{await sync();await pull(owner,tripId);}catch{/* resta la copia locale */}}
let started=false;
export function start(){
 if(!enabled()||started)return;started=true;
 addEventListener('online',()=>sync().catch(()=>{}));sync().catch(()=>{});
}

const localTime=iso=>{const d=new Date(iso);return new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};
export async function openCheckpoints(trip,{el,button,modal,toast}){
 const owner=driver();if(!owner)return;
 const {dialog,body}=modal('Checkpoint',{subtitle:`${trip.container} · ${trip.client}`}),main=el('div',{class:'checkpoint'},el('p',{role:'status'},'Verifica disponibilità…'));
 body.append(main);
 const allowed=await access(owner).catch(()=>null);
 if(!allowed){main.replaceChildren(el('p',{role:'status'},'Checkpoint non attivi. Il Registro Viaggi funziona normalmente.'));return;}
 const select=(label,options,value='')=>{const node=el('select',{'aria-label':label},el('option',{value:''},'Scegli…'),...Object.entries(options).map(([v,t])=>el('option',{value:v},t)));node.value=value;return node;};
 const labels=list=>Object.fromEntries(list.map(s=>[s.id,s.label])),sites=labels(allowed.sites);
 const ofTrip=s=>!s.client||s.client===trip.client&&s.city===trip.city||s.client===trip.secondClient&&s.city===trip.secondCity;
 const usable=labels(allowed.sites.filter(ofTrip)),first=(await tripEvents(owner,trip.id)).at(-1);
 const site=select('Struttura',usable),flow=select('Flusso',FLOWS,first?.flow),operation=select('Operazione',OPERATIONS,first?.operation);
 const still=el('input',{type:'checkbox'}),gps=el('input',{type:'checkbox'}),message=el('p',{role:'status','aria-live':'polite'}),actions=el('div',{class:'checkpoint-actions'}),list=el('ul',{class:'checkpoint-list'});
 const label=(text,node)=>el('label',{class:'field'},el('span',{},text),node),check=(text,node)=>el('label',{class:'checkpoint-check'},node,el('span',{},text));
 main.replaceChildren(label('Struttura',site),label('Flusso',flow),label('Operazione',operation),check('Il veicolo è fermo in sicurezza',still),
  check('Verifica la sede con la posizione (facoltativo)',gps),el('p',{class:'subtitle'},'Se la attivi, la posizione è letta una sola volta quando registri, confrontata su questo telefono e subito eliminata: non viene salvata né inviata.'),actions,message,list);
 let busy=false;
 const save=async(event,note)=>{await tx('events','readwrite',s=>{s.put({...event,owner,rev:newId(),pending:true,problem:null});});toast(note);await paint();await refresh(owner,trip.id);if(dialog.isConnected)await paint();};
 const guarded=run=>async()=>{if(busy)return;busy=true;paintButtons();try{if(driver()!==owner)throw Error('Account cambiato.');await run();}catch(e){message.textContent=e.message;}finally{busy=false;if(dialog.isConnected)await paint();}};
 const record=type=>guarded(async()=>{
  if(!still.checked)throw Error('Registra solo a veicolo fermo.');
  if(!site.value||!flow.value||!operation.value)throw Error('Scegli struttura, flusso e operazione.');
  const occurred_at=new Date().toISOString(),place=allowed.sites.find(s=>s.id===site.value);let verification='manuale';
  const {stop,types}=nextStep(await tripEvents(owner,trip.id));if(!types.includes(type))throw Error('Evento già registrato.');
  if(gps.checked){
   if(!hasPosition(place))message.textContent='Sede senza posizione verificata: registrazione manuale.';
   else{
    if(!await access(owner))throw Error('Checkpoint non più attivi: nulla è stato registrato.');
    message.textContent='Lettura unica della posizione in corso…';verification=await checkPosition(place,navigator.geolocation);
    if(!dialog.isConnected||driver()!==owner)return;
    if(verification==='in_movimento')throw Error('Il veicolo risulta in movimento: nulla è stato registrato. Fermati, poi riprova o registra senza posizione.');
    message.textContent={coerente:'Posizione coerente con la sede.',da_verificare:'Posizione imprecisa o fuori zona: evento registrato come da verificare.',manuale:'Posizione non disponibile: evento registrato manualmente.'}[verification];
   }
  }else message.textContent='';
  await save({id:newId(),trip_id:trip.id,stop,site_id:place.id,type,flow:flow.value,operation:operation.value,occurred_at,verification,cancelled:false,version:0},TYPES[type]+' registrato.');
 });
 let step={types:[]};
 function paintButtons(){actions.replaceChildren(...Object.keys(TYPES).map(t=>button('Registra '+TYPES[t].toLowerCase(),'secondary',record(t),null,{disabled:busy||!still.checked||!step.types.includes(t)})));}
 still.addEventListener('change',paintButtons);
 function correct(e,item){
  const time=el('input',{type:'datetime-local',value:localTime(e.occurred_at),'aria-label':'Nuovo orario'}),place=select('Nuova struttura',usable,e.site_id);
  item.append(el('div',{class:'checkpoint-edit'},label('Orario',time),label('Struttura',place),button('Salva correzione','primary',guarded(async()=>{
   const at=new Date(time.value);if(!(at<=new Date()))throw Error('Inserisci un orario passato valido.');if(!place.value)throw Error('Scegli la struttura.');
   const occurred_at=time.value===localTime(e.occurred_at)?e.occurred_at:at.toISOString();
   if(occurred_at===e.occurred_at&&place.value===e.site_id)throw Error('Nessuna modifica.');
   const now=(await tripEvents(owner,trip.id)).find(x=>x.id===e.id);if(!now||now.cancelled||Date.parse(now.occurred_at)!==Date.parse(e.occurred_at)||now.site_id!==e.site_id)throw Error('Evento cambiato nel frattempo: riapri la correzione.');
   await save({...now,occurred_at,site_id:place.value,verification:'manuale'},'Correzione registrata.');}))));
 }
 async function paint(){
  const events=await tripEvents(owner,trip.id);step=nextStep(events);paintButtons();
  const here=events.find(e=>!e.cancelled&&e.stop===step.stop);
  for(const [node,key] of [[site,'site_id'],[flow,'flow'],[operation,'operation']]){if(here)node.value=here[key];node.disabled=Boolean(here&&node.value);}
  list.replaceChildren(...events.map(e=>{
   const when=new Intl.DateTimeFormat('it-IT',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',timeZoneName:'short'}).format(new Date(e.occurred_at));
   const item=el('li',{},el('strong',{},`${TYPES[e.type]} · tappa ${e.stop}`),el('span',{},`${when} · ${sites[e.site_id]||'Struttura non più attiva'}`),
    el('small',{},[e.cancelled?'Annullato':RESULTS[e.verification],e.version>1?'versione '+e.version:'',e.clock_review?'orario da rivedere':'',!e.cancelled&&REGISTRY[e.registry],e.pending?'da sincronizzare':'sincronizzato',e.problem].filter(Boolean).join(' · ')));
   if(!e.cancelled)item.append(el('div',{class:'inline-actions'},button('Correggi','secondary',()=>{if(!item.querySelector('.checkpoint-edit'))correct(e,item);}),
    button('Annulla evento','secondary',guarded(async()=>{const now=(await tripEvents(owner,trip.id)).find(x=>x.id===e.id);if(now&&!now.cancelled)await save({...now,cancelled:true},'Evento annullato.');}))));
   return item;}));
 }
 await paint();await refresh(owner,trip.id);if(dialog.isConnected&&!busy)await paint();
}
