import * as D from '/LTS-Registro-Viaggi/shared/domain.mjs';
import { quickTripFromRoute } from '/LTS-Registro-Viaggi/shared/quick-trip.mjs';
import {REGISTER_PAGE_SIZE,registerTripCounts,filterRegisterTrips,paginateRegisterTrips,stepRegisterMonth} from '/LTS-Registro-Viaggi/shared/register-explorer.mjs';
import {TRIP_DRAFT_VERSION,tripDraftHasWork,tripDraftHasContent,possibleTripDuplicate,restoreTripEditorSnapshot} from '/LTS-Registro-Viaggi/shared/trip-editor-safety.mjs';
import {unionStates,SyncConflictError} from '/LTS-Registro-Viaggi/shared/sync-merge.mjs';
import {mustRevalidateOnReturn} from '/LTS-Registro-Viaggi/shared/foreground-resume.mjs';
import {describeBackupConflict} from '/LTS-Registro-Viaggi/shared/backup-conflict-details.mjs';
import * as store from '/LTS-Registro-Viaggi/client-store.mjs';
import runtimeConfig from '/LTS-Registro-Viaggi/runtime-config.mjs';
import * as accountAccess from '/LTS-Registro-Viaggi/account-access.mjs';
import {countUnreadDocuments} from '/LTS-Registro-Viaggi/shared/payroll-unread.mjs';
import {createDriverSessionShield,transientDriverSessionError} from '/LTS-Registro-Viaggi/driver-session-guard.mjs';
import {createLtsRealtime} from '/LTS-Registro-Viaggi/realtime-client.mjs';
import {sharedMapsEnabled,sharedMapsCustomers,saveSharedMapsCustomer} from '/LTS-Registro-Viaggi/shared-maps-client.mjs?v=20261110-maps-approval-v1';
import {readMapsCustomer} from '/LTS-Registro-Viaggi/maps-reader-client.mjs';
import {companyFareSnapshot} from '/LTS-Registro-Viaggi/shared/company-fares.mjs';
import {companyExtraSnapshot} from '/LTS-Registro-Viaggi/shared/company-extras.mjs';
import {mapsLinkForCompanySync,filterSharedCustomers} from '/LTS-Registro-Viaggi/shared/maps-company-routing.mjs';
import {dedupedCustomerDirectory,matchingSharedCustomer,canonicalPersonalCustomer} from '/LTS-Registro-Viaggi/shared/customer-site-matches.mjs';
import {combinedTripCustomerChoices,suggestTripCustomerChoices,uniqueTripCity} from '/LTS-Registro-Viaggi/shared/trip-customer-choices.mjs?v=20261230-suggestions-multipresa-v1';
import { parseCustomerCsv, mergeCustomerCsv, exportCustomerCsv, MAX_CUSTOMER_CSV_BYTES } from '/LTS-Registro-Viaggi/shared/customer-csv.mjs';
import {restoreDeletedPersonalCustomer,customerCsvChanges} from '/LTS-Registro-Viaggi/shared/customer-quality.mjs';
import {createSecurityClient} from '/LTS-Registro-Viaggi/security-client.mjs';

if(accountAccess.denyUnofficialAccountPage())throw Error('Indirizzo LTS non autorizzato.');
const root = document.querySelector('#app');
const deviceSecurity=createSecurityClient(accountAccess);
// Returning from Control Center is navigation, never permission to restore an account.
// Keep the gate active across retries and reloads until an explicit verified driver login.
let manualRegisterEntry=new URL(location.href).searchParams.get('accesso')==='manuale';
function completeManualRegisterEntry(logged){
 if(!manualRegisterEntry)return true;
 if(logged?.role!=='driver'||!accountAccess.isVerified()||accountAccess.getRole()!=='driver')return false;
 manualRegisterEntry=false;
 const url=new URL(location.href);url.searchParams.delete('accesso');
 try{history.replaceState(history.state,'',url.href);}catch{}
 return true;
}
const today = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`; };
let state = D.emptyState();
let companyCustomers=[]; // In-memory shared list, never part of personal archive/backup.
let companyRates=[]; // Complete corporate catalog, even if a personal rate overrides a route.
let companyRatesLoaded=false;
let companyExtraRates=[]; // One shared extra list across ALL drivers.
let companyExtrasLoaded=false;
let companyRatesRequest=0;
let companyCustomersError='';
let companyCustomersRequest=0;
let companyCustomerSearch=''; // Single live search for company and personal customers.
let customerDirectoryScope='all';
let customerDirectoryLimit=24;
let companyCustomersLoaded=false;
let user = null;
let tab = 'insert';
let tariffTab = 'base';
let month = today().slice(0,7);
let registerQuery='',registerFilter='all',registerLimit=REGISTER_PAGE_SIZE;
let lastDeletedTrip=null;
let lastDeletedCustomer=null;
let editingId = null;
let editFromRegister = false;
let editingBaseline = null;
let draft = newDraft();
let draftBaselineDate=draft.date;
let tripDraftRecoveryMessage='';
let discardingEditorDraft=false;
function editorDraftSnapshot(){return {version:TRIP_DRAFT_VERSION,draft:structuredClone(draft),editingId,editingBaseline,editFromRegister:Boolean(editingId)&&editFromRegister};}
function saveEditorScratchpad(){
 if(discardingEditorDraft||!store.usingAccount()||!accountAccess.isVerified())return Promise.resolve();
 const hasContent=tripDraftHasContent(draft,editingId);
 const action=hasContent?
  store.saveTripEditorDraft(editorDraftSnapshot()):store.clearTripEditorDraft();
 return action.then(()=>{
  const node=document.querySelector('#trip-draft-state');
  if(node){node.textContent=hasContent?'Bozza aggiornata sul dispositivo.':'Nessuna bozza da conservare.';node.dataset.status='saved';}
 }).catch(error=>{
  const node=document.querySelector('#trip-draft-state');
  if(node){node.textContent='Attenzione: bozza non conservata ('+(error.message||'errore di memoria')+').';node.dataset.status='error';}
  throw error;
 });
}
function keepEditorScratchpad(){void saveEditorScratchpad().catch(()=>{});}
async function recoverEditorScratchpad(){
 tripDraftRecoveryMessage='';
 if(!store.usingAccount()||!accountAccess.isVerified())return;
 try{
  const snapshot=await store.readTripEditorDraft();
  const recovered=restoreTripEditorSnapshot(snapshot,state.trips);
  if(!recovered)return;
  if(!tripDraftHasContent(recovered.draft,recovered.editingId)&&!recovered.removedEdit){
   // Legacy date-only scratchpads must not reappear after midnight or reload.
   await store.clearTripEditorDraft();
   if(!tripDraftHasContent(draft,editingId)){draft=newDraft();draftBaselineDate=draft.date;}
   return;
  }
  draftBaselineDate=today();draft=recovered.draft;editingId=recovered.editingId;editingBaseline=recovered.editingBaseline;editFromRegister=recovered.editFromRegister;
  tripDraftRecoveryMessage=recovered.removedEdit?
   'La versione originale del viaggio non è più presente. I dati sono stati recuperati come nuovo viaggio: controllali prima di salvare.':
   'Bozza recuperata dal dispositivo. Controlla e salva quando sei pronto.';
 }catch(error){tripDraftRecoveryMessage='Non è stato possibile leggere la bozza precedente: '+(error.message||'memoria non disponibile');}
}
// Suspend autosaves (including blur/visibility events) until the queued deletion
// has committed and the old editor has been replaced. On failure keep the draft.
async function discardEditorScratchpad(){
 if(discardingEditorDraft)return;
 discardingEditorDraft=true;
 try{
  await store.clearTripEditorDraft();
  editingId=null;editFromRegister=false;editingBaseline=null;draft=newDraft();draftBaselineDate=draft.date;
  tripDraftRecoveryMessage='';
  render();
 }finally{discardingEditorDraft=false;}
}
let busy = false;
let searchValue = '';
let syncMessage = 'Archivio personale';
let syncSavedOnline = false;
let syncWarning = false;
let pdfReport = null;
let toastTimer;
let activationWelcome=false;
let activationFirstOpen=false;
let refreshView = null;
let refreshTripCustomerSuggestions=null;
let refreshTripFareEstimate=null;
let portiFrame = null;
let portiStartupPanel=null,portiStartupTimer=null,portiLoadingTimer=null;
let subscribed = false;
let realtimeBridge=null;
// Presentation-only cache. Authorization and PDF ownership remain server-side.
const PAYROLL_PROFILE_CHECK_INTERVAL_MS=60000;
const PAYROLL_PROFILE_DENIED_CHECK_INTERVAL_MS=600000;
const PAYROLL_PROFILE_RETRY_INTERVAL_MS=30000;
let payrollProfileAccess={owner:null,allowed:false,unread:null,retrySoon:false,checkedAt:0,pending:null,generation:0};
function payrollProfileEligible(){
 return accountAccess.isEnabled()&&store.usingAccount()&&accountAccess.isVerified()&&
  accountAccess.getRole()==='driver'&&
  typeof runtimeConfig.accountAuth?.payrollEndpoint==='string'&&
  Boolean(runtimeConfig.accountAuth.payrollEndpoint.trim());
}
// The personal archive is owner-only and available to every verified driver
// once configured: it does not depend on the payroll pilot allowlist.
function personalArchiveConfigured(){
 return typeof runtimeConfig.accountAuth?.personalDocumentsEndpoint==='string'&&
  Boolean(runtimeConfig.accountAuth.personalDocumentsEndpoint.trim());
}
function resetPayrollProfileAccess(){
 payrollProfileAccess={owner:null,allowed:false,unread:null,retrySoon:false,checkedAt:0,pending:null,
  generation:payrollProfileAccess.generation+1};
 paintDocumentBadge();
}
function payrollProfileCached(owner){
 return payrollProfileEligible()&&Boolean(owner)&&
  payrollProfileAccess.owner===owner&&payrollProfileAccess.allowed;
}
function payrollProfileUnread(owner){
 return payrollProfileCached(owner)?payrollProfileAccess.unread:null;
}
function paintDocumentBadge(){
 const count=payrollProfileUnread(accountAccess.getAccountId());
 document.querySelectorAll('.profile-button').forEach(profile=>{
  profile.querySelector('.profile-document-badge')?.remove();
  profile.setAttribute('aria-label',`Profilo di ${name()||'autista'}`+
   (count>0?`, ${count>=100?'oltre 99':count} documenti non aperti`:''));
  if(count>0)profile.append(el('span',{class:'profile-document-badge','aria-hidden':'true'},
   count>=100?'99+':String(count)));
 });
}
async function prefetchPayrollProfileAccess(force=false){
 if(!payrollProfileEligible()){resetPayrollProfileAccess();return false;}
 const owner=accountAccess.getAccountId();
 if(!owner){resetPayrollProfileAccess();return false;}
 if(payrollProfileAccess.owner!==owner){
  payrollProfileAccess={owner,allowed:false,unread:null,retrySoon:false,checkedAt:0,pending:null,
   generation:payrollProfileAccess.generation+1};
  paintDocumentBadge();
 }
 const interval=payrollProfileAccess.retrySoon?PAYROLL_PROFILE_RETRY_INTERVAL_MS:
  payrollProfileAccess.allowed?PAYROLL_PROFILE_CHECK_INTERVAL_MS:
  PAYROLL_PROFILE_DENIED_CHECK_INTERVAL_MS;
 if(!force&&payrollProfileAccess.checkedAt&&
    Date.now()-payrollProfileAccess.checkedAt<interval)
  return payrollProfileAccess.allowed;
 if(payrollProfileAccess.pending)return payrollProfileAccess.pending;
 const generation=payrollProfileAccess.generation;
 const request=(async()=>{
  let allowed=false,retrySoon=false,unread=null;
  try{
   const api=await import(new URL('documenti/document-api.mjs',import.meta.url).href);
   // Check identity before and after every page. Never continue a stale request
   // using a newly logged-in driver's credentials.
   const listForOwner=async filter=>{
    const current=()=>generation===payrollProfileAccess.generation&&
     owner===accountAccess.getAccountId()&&payrollProfileEligible();
    if(!current())throw Error('Account cambiato.');
    const result=await api.documents(filter);
    if(!current())throw Error('Account cambiato.');
    return result;
   };
   const result=await listForOwner({offset:0});
   unread=await countUnreadDocuments(listForOwner,{owner,firstPage:result,
    onFirstPageValidated:()=>{allowed=true;}});
  }catch(error){
   // Recheck outages quickly; throttle definitive 401/403/428 denials.
   retrySoon=![401,403,428].includes(Number(error?.status));
   if(!retrySoon)allowed=false;
  }
  if(generation!==payrollProfileAccess.generation||
     owner!==accountAccess.getAccountId()||!payrollProfileEligible())return false;
  payrollProfileAccess.allowed=allowed;
  payrollProfileAccess.unread=allowed?unread:null;
  payrollProfileAccess.retrySoon=retrySoon;
  payrollProfileAccess.checkedAt=Date.now();
  paintDocumentBadge();
  return allowed;
 })();
 payrollProfileAccess.pending=request;
 try{return await request;}
 finally{if(payrollProfileAccess.pending===request)payrollProfileAccess.pending=null;}
}
function beginLtsRealtime(){
 if(!store.usingAccount()||!accountAccess.isVerified())return;
 realtimeBridge?.stop();
 realtimeBridge=createLtsRealtime({
  config:runtimeConfig.realtime,
  authenticate:accountAccess.getRealtimeCredentials,
  onChange:kind=>{
   if(!store.usingAccount()||!accountAccess.isVerified())return;
   if(kind==='archive'||kind==='ready')void store.syncPending().catch(()=>{});
   if(kind==='catalog'||kind==='ready'){
    void refreshCompanyCustomers();
    void refreshCompanyRates();
   }
  }
 });
 realtimeBridge.start();
}

let installPrompt = null;
const standaloneMode = window.matchMedia('(display-mode: standalone)');
const isInstalled = () => standaloneMode.matches || navigator.standalone === true || /\bLTSAndroid\/\d+\b/u.test(navigator.userAgent || '');
const isAppleMobile = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;});
function updateInstallButtons(){document.querySelectorAll('[data-install-trigger]').forEach(node=>node.hidden=isInstalled());}
window.addEventListener('appinstalled',()=>{installPrompt=null;document.querySelector('[data-install-dialog]')?.close();updateInstallButtons();});
standaloneMode.addEventListener?.('change',updateInstallButtons);
const tabs = [{id:'insert',label:'Inserisci viaggio',icon:'addTrip'},{id:'register',label:'Registro viaggi',icon:'calendar'},{id:'customers',label:'Clienti',icon:'users'},{id:'tariffs',label:'Tariffe',icon:'wallet'},{id:'porti',label:'Porti',icon:'ship'}];

function newDraft() { return {date:today(),client:'',city:'',container:'',secondClient:'',secondCity:'',services:[],second:false,sumPickupFares:false,note:'',adminNote:'',noteOpen:false,servicesOpen:false}; }
const editorVersion = value => JSON.stringify(value ?? null);
function requireCurrentEditor(expected,current,label){
 if(expected!==editorVersion(current))throw new Error(`${label} è stato aggiornato o eliminato su un altro dispositivo. I dati del modulo sono conservati: chiudi e riapri la scheda aggiornata prima di salvare.`);
}
function tripEditVersion(trip) {
 if(!trip)return null;
 // Prices and timestamps may change as linked tariffs refresh. Only the
 // journey's editable/business fields invalidate an already open edit form.
 return JSON.stringify([trip.date,trip.container,trip.client,trip.city,trip.secondClient,trip.secondCity,trip.sumPickupFares,D.extraPickupRows(trip).map(({id,client,city})=>({id,client,city})),D.SERVICES.filter(service=>trip.services.includes(service.key)).map(service=>service.key),trip.note||'',trip.adminNote||'']);
}
function el(tag, attrs={}, ...children) {
  const node=document.createElement(tag);
  for(const [key,value] of Object.entries(attrs)) {
    if(value===null||value===undefined||value===false) continue;
    if(key==='class') node.className=value;
    else if(key==='text') node.textContent=value;
    else if(key==='on') for(const [event,listener] of Object.entries(value)) node.addEventListener(event,listener);
    else if(key==='checked'||key==='disabled'||key==='selected'||key==='value') node[key]=value;
    else if(key==='dataset') Object.assign(node.dataset,value);
    else node.setAttribute(key,value===true?'':String(value));
  }
  for(const child of children.flat(Infinity)) if(child!==null&&child!==undefined&&child!==false) node.append(child instanceof Node?child:document.createTextNode(String(child)));
  return node;
}
function icon(name) {
  const paths={
    addTrip:['M4 4h16v16H4z','M8 8v8','M12 8v8','M16 8v8','M8 20v2','M16 20v2'],
    calendar:['M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z','M7 3v4','M17 3v4','M3 10h18','M7 14h2','M12 14h2','M7 17h2'],
    users:['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2','M16 4a4 4 0 0 1 0 8','M22 21v-2a4 4 0 0 0-3-3.87'],
    wallet:['M4 6h15a2 2 0 0 1 2 2v11H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14','M21 10h-6v5h6','M17 12.5h.01'],
    chevron:['m9 5 7 7-7 7'], close:['m6 6 12 12','M18 6 6 18'], plus:['M12 5v14','M5 12h14'],
    pin:['M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0z'],
    check:['m5 12 4 4L19 6'], search:['M21 21l-4.3-4.3'], edit:['m16 3 5 5-12 12H4v-5z','m14 5 5 5'],
    trash:['M3 6h18','M9 6V3h6v3','M5 6l1 15h12l1-15','M10 10v7','M14 10v7'],
    pdf:['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z','M14 2v6h6','M8 13h8','M8 17h6'],
    lock:['M5 10h14v11H5z','M8 10V6a4 4 0 0 1 8 0v4'], cloud:['M7 18a5 5 0 1 1 .9-9.9A7 7 0 0 1 21 12a3 3 0 0 1-3 6H7'],
    download:['M12 3v12','m7 10 5 5 5-5','M4 17v4h16v-4'], upload:['M12 16V4','m7 9 5-5 5 5','M4 17v4h16v-4'],
    share:['M12 16V3','m7 8 5-5 5 5','M7 10H4v11h16V10h-3'], info:['M12 11v6','M12 7h.01'],
    link:['M10 13a5 5 0 0 0 7 .5l3-3a5 5 0 0 0-7-7l-2 2','M14 11a5 5 0 0 0-7-.5l-3 3a5 5 0 0 0 7 7l2-2'],
    phone:['M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7l.6 3a2 2 0 0 1-.6 1.8l-1.2 1.2a16 16 0 0 0 6.5 6.5l1.2-1.2a2 2 0 0 1 1.8-.6l3 .6a2 2 0 0 1 1.7 1.9z'],
    truck:['M1 3h14v13H1z','M15 8h4l3 4v4h-7','M3 16v2','M17 16v2'],
    ship:['M5 11V6h14v5','M9 6V3h6v3','m3 12 9-3 9 3-3 7H6z','M12 9v10','M2 21c2 1 3 1 5 0s3-1 5 0 3 1 5 0 3-1 5 0'],
    sliders:['M4 6h6','M14 6h6','M4 12h10','M18 12h2','M4 18h2','M10 18h10','M10 3v6','M14 9v6','M6 15v6'],
    arrow:['M5 12h14','m13 6 6 6-6 6'], refresh:['M20 6v5h-5','M4 18v-5h5','M6 6a8 8 0 0 1 13 2','M18 18A8 8 0 0 1 5 16'],
  };
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('class','icon');svg.setAttribute('aria-hidden','true');
  for(const d of paths[name]||paths.info){const p=document.createElementNS(svg.namespaceURI,'path');p.setAttribute('d',d);svg.append(p);}
  const circles={users:[9,7,4],pin:[12,10,2.5],search:[10.5,10.5,6.5],info:[12,12,9]};
  if(circles[name]){const c=document.createElementNS(svg.namespaceURI,'circle');const [cx,cy,r]=circles[name];c.setAttribute('cx',cx);c.setAttribute('cy',cy);c.setAttribute('r',r);svg.append(c);}
  return svg;
}
const name = () => [state.profile.firstName,state.profile.lastName].filter(Boolean).join(' ');
const initials = () => [state.profile.firstName,state.profile.lastName].map(v=>v?.[0]||'').join('') || 'LTS';
function formatDate(date) { return new Intl.DateTimeFormat('it-IT',{day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(`${date}T12:00:00`)); }
function moneyInput(cents) { return cents===null||cents===undefined?'':(cents/100).toFixed(2).replace('.',','); }
function unique(values) { return [...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'it')); }
function toast(message,error=false) {
  document.querySelector('.toast')?.remove(); clearTimeout(toastTimer);
  const node=el('div',{class:`toast${error?' error':''}`,role:error?'alert':'status'},message);document.body.append(node);
  toastTimer=setTimeout(()=>node.remove(),error?6500:3600);
}
function heading(kicker,title,subtitle,aside=null) {
 return el('div',{class:'view-head section-hero'},el('div',{},el('p',{class:'eyebrow'},kicker),el('h1',{},title),el('p',{class:'subtitle'},subtitle)),aside);
}
function button(label,kind='secondary',handler,ico=null,attrs={}) {
 return el('button',{type:'button',class:kind.split(' ').map(name=>`${name}-button`).join(' '),on:handler?{click:handler}:{},...attrs},ico?icon(ico):null,label);
}
function field(label,name,value='',options={}) {
 const id=options.id||`field-${name}-${Math.random().toString(36).slice(2,7)}`;
 const {hint,optional,onInput,...rest}=options;
 const input=el('input',{id,name,value,autocomplete:'off',autocapitalize:'characters',spellcheck:'false',...rest});
 if(!['date','month','number','file'].includes(input.type)&&input.inputMode!=='decimal') input.addEventListener('input',()=>{const start=input.selectionStart;const end=input.selectionEnd;const upper=input.value.toLocaleUpperCase('it-IT');if(input.value!==upper){input.value=upper;try{input.setSelectionRange(start,end);}catch{}}});
 if(onInput)input.addEventListener('input',onInput);
 const wrap=el('div',{class:'field'},el('label',{class:'field-label',for:id},label,optional?el('span',{class:'optional','aria-hidden':'true'},'Facoltativo'):null),input,hint?el('p',{class:'field-hint'},hint):null);
 return {wrap,input};
}
function decorateTripField(value,ico,kind=''){value.wrap.classList.add('trip-field');if(kind)value.wrap.classList.add(kind);value.wrap.prepend(el('span',{class:'trip-field-icon','aria-hidden':'true'},icon(ico)));return value;}
function datalist(id,values){return el('datalist',{id},unique(values).map(value=>el('option',{value})));}
function syncNode(compact=false){
  return el('div',{class:`sync-status${compact?' sync-status-top':''}${syncWarning?' warning':''}`,
    id:compact?'sync-status-top':'sync-status',hidden:syncSavedOnline,role:compact?'status':null,
    'aria-live':compact?'polite':null},el('span',{class:'status-dot'}),syncMessage,
    syncWarning&&!/conflict|controllare/i.test(syncMessage)?el('button',{type:'button',class:'sync-retry-button',on:{click:async event=>{const target=event.currentTarget;target.disabled=true;try{await store.syncPending();}catch{}finally{target.disabled=false;}}}},'Riprova ora'):null);
}
function setStatus(status){
 const value=typeof status==='string'?status:status?.message||status?.status||'';
 const known={saved:'Dati salvati',saving:'Salvataggio in corso…',syncing:'Salvataggio online in corso…',synced:'Archivio online aggiornato',pending:'Salvato sul dispositivo · sincronizzazione in attesa',conflict:'Modifiche da controllare · apri Profilo → Risolvi sincronizzazione',offline:'Offline · dati conservati su questo dispositivo',error:'Sincronizzazione da verificare',online:'Connessione disponibile',local:'Dati salvati su questo dispositivo'};
 syncMessage=known[value]||value||'Archivio personale';syncWarning=/offline|error|errore|locale|pending|conflict|attesa/i.test(typeof status==='string'?status:status?.status||value);
 syncSavedOnline=!syncWarning&&(status?.status==='synced'||value==='synced'||String(value).trim().toLocaleLowerCase('it-IT')==='dati salvati online');
 const current=document.querySelector('#sync-status');if(current)current.replaceWith(syncNode());
 const top=document.querySelector('#sync-status-top');if(top)top.replaceWith(syncNode(true));
 const wrap=document.querySelector('.sync-banner-wrap');if(wrap)wrap.hidden=syncSavedOnline;
 const hint=document.querySelector('#trip-save-hint');
 if(hint)hint.textContent=status?.status==='synced'?'Registro sincronizzato online.':
  syncWarning?'Sincronizzazione in sospeso: '+syncMessage:'Stato archivio: '+syncMessage;
}
async function persist(nextState){
 if(busy)throw new Error('Attendi il salvataggio in corso.');
 busy=true;document.querySelectorAll('[data-save]').forEach(node=>node.disabled=true);
 try{
  const checked=D.validateState(nextState);
  const result=await store.saveState(checked);
  const previous=state;state=result?.state?D.validateState(result.state):checked;refreshDraftCustomers(previous,state);
  pdfReport=null;
  return state;
 }catch(error){if(error.pendingState){const previous=state;state=D.validateState(error.pendingState);refreshDraftCustomers(previous,state);}throw error;
 }finally{busy=false;document.querySelectorAll('[data-save]').forEach(node=>node.disabled=false);}
}
function refreshDraftCustomers(previous,next){
 const nextById=new Map(next.customers.map(customer=>[customer.id,customer]));
 for(const customer of previous.customers){const current=nextById.get(customer.id);if(current&&customer.name!==current.name){for(const field of ['client','secondClient'])if(D.normalizeText(draft[field])===customer.name)draft[field]=current.name;for(const p of D.extraPickupRows(draft))if(D.normalizeText(p.client)===customer.name)p.client=current.name;}}
}
function clearPortiStartupTimer(){
 if(portiStartupTimer!==null){clearTimeout(portiStartupTimer);portiStartupTimer=null;}
 if(portiLoadingTimer!==null){clearTimeout(portiLoadingTimer);portiLoadingTimer=null;}
}
function disposePortiFrame(){
 clearPortiStartupTimer();
 if(!portiFrame)return;
 // Leaving Porti stops its polling and discards the in-frame booking query.
 const frame=portiFrame;portiFrame=null;
 frame.src='about:blank';frame.remove();
}
function unmountPorti(){
 disposePortiFrame();
 portiStartupPanel?.remove();portiStartupPanel=null;
}
function failPortiStartup(frame){
 if(tab!=='porti'||frame!==portiFrame||!portiStartupPanel?.isConnected)return;
 disposePortiFrame();
 portiStartupPanel.hidden=false;
 portiStartupPanel.setAttribute('data-state','error');
 portiStartupPanel.setAttribute('aria-busy','false');
 portiStartupPanel.replaceChildren(
  el('h2',{},'Porti non disponibili al momento'),
  el('p',{},'Il caricamento non è riuscito. Controlla la connessione e riprova. Il Registro Viaggi resta disponibile.'),
  button('Riprova','primary',()=>{
   if(tab!=='porti'||!store.usingAccount()||!accountAccess.isVerified())return;
   unmountPorti();render();
  },'refresh'),
  button('Torna al registro','secondary',()=>navigate('register'),'calendar'));
}
// History carries only the name of the view, never account or trip data.
function rememberDriverTab(next,{push=false}={}){
 if(!tabs.some(item=>item.id===next))return;
 try{
  if(history.state?.ltsDriverTab===next)return;
  history[push?'pushState':'replaceState']({...history.state,ltsDriverTab:next},'');
 }catch{}
}
function navigate(next,{keepDraft=false,fromHistory=false}={}){
 if(!tabs.some(item=>item.id===next))return;
 if(next!==tab&&tab==='insert'&&!keepDraft&&tripDraftHasWork(draft,editingId,draftBaselineDate)){
  if(busy){toast('Attendi la fine del salvataggio prima di uscire.',true);return;}
  confirmAction('Uscire dal viaggio?',
   'Ci sono dati non salvati nel Registro. Conservali sul dispositivo per riprendere la compilazione più tardi.',
   async()=>{await saveEditorScratchpad();navigate(next,{keepDraft:true});},'Conserva e apri');
  return;
 }
 if(next==='customers'&&tab!=='customers'){companyCustomerSearch='';customerDirectoryScope='all';customerDirectoryLimit=24;}if(next!=='register')activationWelcome=false;if(tab==='porti'&&next!==tab)unmountPorti();if(next!==tab)rememberDriverTab(next,{push:!fromHistory});tab=next;searchValue='';render();if(next==='insert'||next==='customers')void refreshCompanyCustomers();if(['insert','tariffs','customers'].includes(next)&&store.usingAccount()&&navigator.onLine!==false){void store.syncPending().catch(()=>{});void refreshCompanyRates();}const scroll=document.querySelector('.app-scroll');if(scroll)scroll.scrollTop=0;window.scrollTo({top:0,behavior:'auto'});}
window.addEventListener('popstate',event=>{
 const next=event.state?.ltsDriverTab;
 if(!tabs.some(item=>item.id===next)||!root.querySelector('.app-frame'))return;
 if(next===tab)return;
 // Do not change views while authorization is blocked or a dialog is open.
 if(resumingVerification||driverSessionShield.isVisible()||driverSessionShield.isQuiet()||
    busy||document.querySelector('dialog[open]')){
  rememberDriverTab(tab,{push:true});return;
 }
 if(tab==='insert'&&tripDraftHasWork(draft,editingId,draftBaselineDate)){
  rememberDriverTab(tab,{push:true});
  navigate(next); // Existing confirmation saves the draft before leaving.
  return;
 }
 navigate(next,{fromHistory:true});
});
// Decorazione stagionale del solo logo dell'intestazione autista.
function festivePeriod(){
 const [,month,day]=today().split('-').map(Number);
 return (month===12&&day>=20)||(month===1&&day<=6);
}
function driverHeaderLogo(festive){
 const logo=el('img',{src:'/LTS-Registro-Viaggi/assets/lts-logo.png',alt:'LTS',width:116,height:46});
 return festive?el('span',{class:'brand-logo--christmas'},logo):logo;
}
function render(){
 rememberDriverTab(tab);
 const scrollTop=document.querySelector('.app-scroll')?.scrollTop||0;
 refreshView=null;
 refreshTripCustomerSuggestions=null;
 refreshTripFareEstimate=null;
 const frame=el('div',{class:'app-frame'});
 const festive=festivePeriod();
 const header=el('header',{class:'topbar'},el('div',{class:'brand'},driverHeaderLogo(festive),el('div',{class:'brand-copy'},el('p',{class:'eyebrow'},'Registro viaggi'),el('p',{class:'brand-title'},name()||'Il tuo registro'),festive&&el('p',{class:'brand-holiday-greeting'},'Buone feste!'))),el('div',{class:'header-actions'},el('button',{class:'install-icon-button',type:'button','data-install-trigger':true,hidden:isInstalled(),'aria-label':'Installa app',title:'Installa LTS sul telefono',on:{click:startInstall}},icon('download')),el('button',{class:'profile-button',type:'button','aria-label':`Profilo di ${name()||'autista'}`,title:'Profilo e backup',on:{click:()=>openProfile()}},initials())));
 const main=el('main',{class:`app-main view-${tab}`,id:'main-content'});
 const nav=el('nav',{class:'bottom-nav','aria-label':'Navigazione principale'},tabs.map(item=>el('button',{type:'button',class:`nav-item${tab===item.id?' active':''}`,'aria-current':tab===item.id?'page':null,on:{click:()=>navigate(item.id)}},icon(item.icon),el('span',{},item.label))));
 // Detaching an iframe, even if the same node is appended again, resets its
 // browsing context. Refresh the shell around the connected Porti document.
 if(tab==='porti'&&(portiFrame?.isConnected||portiStartupPanel?.isConnected)){
  document.querySelector('.topbar').replaceWith(header);
  document.querySelector('.bottom-nav').replaceWith(nav);
  document.querySelector('#sync-status')?.replaceWith(syncNode());
  paintDocumentBadge();
  return;
 }
 unmountPorti();
 const scroll=el('div',{class:'app-scroll'},header,el('div',{class:'sync-banner-wrap',hidden:syncSavedOnline},syncNode(true)),main);
 frame.append(scroll,nav);root.replaceChildren(frame);
 if(tab==='insert')renderInsert(main); else if(tab==='register')renderRegister(main);else if(tab==='customers')renderCustomers(main);else if(tab==='porti')renderPorti(main);else renderTariffs(main);
 if(tab!=='porti')main.append(syncNode());
 scroll.scrollTop=scrollTop;
 paintDocumentBadge();
}
// Porti follows the Rome calendar, regardless of device timezone.
function isPortiSundayInRome(at=new Date()){
 return new Intl.DateTimeFormat('en-US',{timeZone:'Europe/Rome',weekday:'short'}).format(at)==='Sun';
}
let portiLastSuspended=null;
function renderPorti(main){
 const sunday=isPortiSundayInRome();
 portiLastSuspended=sunday;
 if(sunday){
  main.append(
   el('div',{class:'porti-heading'},el('h1',{},'Porti')),
   el('section',{class:'porti-sunday-notice',role:'status','aria-live':'polite'},
    el('div',{class:'porti-sunday-icon','aria-hidden':'true'},'⚓'),
    el('h2',{},'Porti sospesi la domenica'),
    el('p',{},'Come previsto dal calendario LTS, le consultazioni Porti riprenderanno automaticamente lunedì. Il Registro Viaggi resta operativo.'),
    el('button',{class:'porti-sunday-return',type:'button',on:{click:()=>navigate('register')}},'Apri Registro Viaggi'),
    el('p',{class:'porti-sunday-hint'},'Per urgenze consulta i siti ufficiali dei terminal: questa app non rilascia autorizzazioni.'),
    el('div',{class:'porti-sunday-sources'},
     el('a',{href:'https://www.conateco.it/berth-forecast/',target:'_blank',rel:'noopener noreferrer'},'CO.NA.TE.CO.'),
     el('a',{href:'https://tfg.bucci.it/@/TFGW_TP_ETA',target:'_blank',rel:'noopener noreferrer'},'TFG'),
     el('a',{href:'https://www.salernocontainerterminal.com/vessel-schedule/',target:'_blank',rel:'noopener noreferrer'},'SCT'))
   )
  );
  return;
 }
 const url=(runtimeConfig.basePath??'/')+'porti/index.html?v=20261228-porti-uniform-v1';
 portiStartupPanel=el('section',{class:'porti-startup',hidden:true,role:'status','aria-live':'polite','aria-busy':'true'},
  el('span',{class:'porti-loading-spinner','aria-hidden':'true'}),
  el('h2',{},'Caricamento Porti'),el('p',{},'Connessione ai servizi portuali'));
 portiFrame=el('iframe',{class:'porti-frame','data-porti-starting':true,src:url,title:'Porti e booking',referrerpolicy:'no-referrer'});
 const frame=portiFrame;
 // Covers the full startup: iframe network, handshake AND both module imports.
 // Destroy the failed frame so late imports cannot reveal stale controls.
 portiStartupTimer=setTimeout(()=>failPortiStartup(frame),20000);
 // Start fetching immediately; show feedback only for a perceptible wait.
 portiLoadingTimer=setTimeout(()=>{
  portiLoadingTimer=null;
  if(tab==='porti'&&frame===portiFrame&&portiStartupPanel?.isConnected)portiStartupPanel.hidden=false;
 },300);
 frame.addEventListener('error',()=>failPortiStartup(frame),{once:true});
 main.append(el('div',{class:'porti-heading'},el('h1',{},'Porti')),portiStartupPanel,frame);
}
function syncPortiSundayState(){
 if(tab==='porti'&&portiLastSuspended!==null&&portiLastSuspended!==isPortiSundayInRome()){
  unmountPorti();
  render();
 }
}
setInterval(syncPortiSundayState,60_000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncPortiSundayState();});
// The port module is a subview of a verified LTS account, not a public standalone app.
window.addEventListener('message',event=>{
 if(event.origin!==location.origin)return;
 if(tab!=='porti'||!portiFrame||event.source!==portiFrame.contentWindow)return;
 const type=event.data?.type;
 if(type==='lts-porti-failed'){failPortiStartup(portiFrame);return;}
 if(!store.usingAccount()||!accountAccess.isVerified())return;
 if(type==='lts-porti-ready'){
  event.source.postMessage({type:'lts-porti-authorized'},location.origin);
 }else if(type==='lts-porti-rendered'){
  clearPortiStartupTimer();
  portiFrame.removeAttribute('data-porti-starting');
  portiStartupPanel?.remove();portiStartupPanel=null;
 }
});
function receiveState(record,{source}={}){
 // Local saves finish in persist(); background changes update the open view
 // without replacing its inputs or discarding a journey still being typed.
 if(source==='save'||!record?.state)return;
 const changedIdentity=Boolean(user?.id&&record.user?.id!==user.id);
 const previous=state;state=D.validateState(record.state);refreshDraftCustomers(previous,state);user=record.user||null;pdfReport=null;
 if(changedIdentity){
  resetPayrollProfileAccess();
  draft=newDraft();draftBaselineDate=draft.date;editingId=null;editFromRegister=false;editingBaseline=null;tripDraftRecoveryMessage='';
  lastDeletedTrip=null;registerQuery='';registerFilter='all';registerLimit=REGISTER_PAGE_SIZE;document.querySelectorAll('dialog').forEach(dialog=>dialog.close());render();
  // initialize() owns first-time account onboarding. Avoid opening two
  // profile dialogs after switching from a legacy device archive.
  if(source!=='account'&&(!state.profile.firstName||!state.profile.lastName))openProfile(true);
  return;
 }
 const brandName=document.querySelector('.brand-title');if(brandName)brandName.textContent=name()||'Il tuo registro';
 const profile=document.querySelector('.profile-button');
 if(profile){profile.textContent=initials();paintDocumentBadge();}
 if(refreshView)refreshView();else render();
}
function emptyState(title,message,ico='truck',action=null){return el('section',{class:'panel empty-state'},el('div',{class:'empty-icon'},icon(ico)),el('h3',{},title),el('p',{},message),action);}
/** Read-only tariff list for every verified driver. The personal archive
 * remains the source of trips; the separate catalog shows company prices even
 * on routes for which a driver already has a personal rate. */
async function refreshCompanyRates({quiet=true}={}){
 if(!store.usingAccount()||!accountAccess.isVerified())return false;
 const owner=accountAccess.getAccountId(),request=++companyRatesRequest;
 try{
  const catalog=await accountAccess.driverCompanyCatalog();
  if(owner!==accountAccess.getAccountId()||request!==companyRatesRequest)return false;
  const updated=catalog.tariffs.map(item=>({id:'company:'+item.id,customerId:null,
   client:D.normalizeText(item.client),city:D.normalizeText(item.city),cents:item.cents}));
  const changed=!companyRatesLoaded||!companyExtrasLoaded||
   JSON.stringify(updated)!==JSON.stringify(companyRates)||
   JSON.stringify(catalog.extraRates)!==JSON.stringify(companyExtraRates);
  companyRates=updated;companyRatesLoaded=true;
  companyExtraRates=catalog.extraRates;companyExtrasLoaded=true;
  if(changed&&(tab==='tariffs'||tab==='customers')&&refreshView)refreshView();
  if(changed&&tab==='insert')refreshTripFareEstimate?.();
  return true;
 }catch(error){
  // An offline/cache failure must never erase a previously verified catalog
  // or cause a driver to lose access to their personal trip drafts.
  if(!quiet)throw error;
  return false;
 }
}
/** Read-only shared list. An unavailable network never unlocks an account. */
async function refreshCompanyCustomers(){
 if(!sharedMapsEnabled()||!store.usingAccount()||!accountAccess.isVerified())return;
 const owner=accountAccess.getAccountId(),request=++companyCustomersRequest;
 try{
  const customers=await sharedMapsCustomers();
  if(owner!==accountAccess.getAccountId()||request!==companyCustomersRequest)return;
  const changed=!companyCustomersLoaded||JSON.stringify(companyCustomers)!==JSON.stringify(customers)||Boolean(companyCustomersError);
  companyCustomers=customers;
  companyCustomersLoaded=true;
  companyCustomersError='';
  if(changed&&tab==='insert')refreshTripCustomerSuggestions?.();
  // Keep the currently edited trip, caret, keyboard and open dialogs intact.
  // A background catalog sync must only refresh suggestions/list contents,
  // never reconstruct the entire screen with render().
  if(changed&&tab==='customers')updateCompanyCustomersPanel();
  if(changed&&tab==='insert'){
   const list=document.getElementById('trip-customers');
   const form=list?.closest('form');
   if(form){
    const update=(node,values)=>{
     if(node)node.replaceChildren(...unique(values).map(value=>el('option',{value})));
    };
    update(list,[...state.customers.map(c=>c.name),...state.trips.map(t=>t.client),...companyCustomers.map(c=>c.name)]);
    const first=form.querySelector('[name="client"]');
    update(form.querySelector('#trip-cities'),citySuggestions(first?.value||draft.client));
    const second=form.querySelector('[name="secondClient"]');
    update(form.querySelector('#second-cities'),citySuggestions(second?.value||draft.secondClient));
   }
  }
 }catch{
  // Keep the existing personal data and previously loaded shared suggestions.
  if(owner!==accountAccess.getAccountId()||request!==companyCustomersRequest)return;
  companyCustomersError='Impossibile aggiornare l’elenco clienti aziendali. Verifica la connessione e riprova.';
  if(tab==='customers')updateCompanyCustomersPanel();
 }
}
/** Update only the company list, leaving the search field, caret and keyboard intact. */
/** Combined search without merging or changing the private client archive. */
function updateCompanyCustomersPanel(panel=document.querySelector('.company-customer-list')){
 if(!panel)return;
 const directory=dedupedCustomerDirectory(companyCustomers,state.customers);
 const found=filterSharedCustomers(directory.shared,companyCustomerSearch);
 // "Tutti" has one card per physical site; "Miei" still lets the driver
 // inspect/edit every original private contact, including older duplicates.
 const personal=filterSharedCustomers(
  customerDirectoryScope==='personal'?state.customers:directory.personal,
  companyCustomerSearch);
 const personalTotal=filterSharedCustomers(state.customers,companyCustomerSearch).length;
 const all=[...found.map(customer=>({...customer,directorySource:'shared'})),
  ...personal.map(customer=>({...customer,directorySource:'personal'}))];
 const visible=all.filter(customer=>customerDirectoryScope==='all'||
  customer.directorySource===customerDirectoryScope)
  .sort((a,b)=>a.name.localeCompare(b.name,'it')||a.city.localeCompare(b.city,'it')||
   (a.directorySource==='shared'?-1:1));
 const count=panel.querySelector('.company-customer-count'),
  clear=panel.querySelector('.customer-search-clear'),
  list=panel.querySelector('.customer-directory-results'),
  status=panel.querySelector('.company-customer-error'),
  more=panel.querySelector('.customer-more-results');
 if(status){status.textContent=companyCustomersError;status.hidden=!companyCustomersError;}
 if(clear)clear.hidden=!companyCustomerSearch.trim();
 if(count)count.textContent=visible.length
  ?`${visible.length} ${visible.length===1?'cliente trovato':'clienti trovati'}`
  :companyCustomerSearch.trim()?'Nessun cliente corrisponde alla ricerca.'
   :companyCustomersLoaded||!sharedMapsEnabled()?'Nessun cliente in questa categoria.'
   :'Aggiornamento clienti aziendali in corso…';
 panel.querySelectorAll('[data-customer-scope]').forEach(button=>{
  const chosen=button.dataset.customerScope===customerDirectoryScope;
  button.classList.toggle('selected',chosen);
  button.setAttribute('aria-pressed',String(chosen));
  const number=button.querySelector('.customer-scope-count');
  if(number)number.textContent=String(button.dataset.customerScope==='shared'?
    found.length:button.dataset.customerScope==='personal'?personalTotal:all.length);
 });
 if(list)list.replaceChildren(...visible.slice(0,customerDirectoryLimit).map(customer=>
  customerCard(customer,{shared:customer.directorySource==='shared'})));
 if(more){
  more.hidden=visible.length<=customerDirectoryLimit;
  more.textContent=`Mostra altri clienti (${visible.length-customerDirectoryLimit})`;
 }
}
/** Pre-fill only client and location: never overwrite a stored journey. */
function useCustomerInTrip(customer){
 const client=D.normalizeText(customer.name),city=D.normalizeText(customer.city);
 const apply=()=>{
  draft={...draft,client,city};
  keepEditorScratchpad();navigate('insert',{keepDraft:true});
  toast(city?'Cliente e località inseriti nel viaggio.':'Cliente inserito: completa la località.');
 };
 if(draft.client&&D.normalizeText(draft.client)!==client)
  confirmAction('Sostituire il cliente nel viaggio?',
   'Il cliente già inserito sarà sostituito. Container, data, note e servizi resteranno invariati.',
   apply,'Usa cliente');
 else apply();
}
function companyCustomersPanel(){
 const panel=el('section',{class:'panel company-customer-list customer-hub','aria-label':'Elenco clienti'});
 const searchResults=()=>{
  const next=input.value;
  // On a new search always include both shared and personal customers.
  // Filters can still be applied deliberately after the user starts searching.
  if(!companyCustomerSearch.trim()&&next.trim())customerDirectoryScope='all';
  companyCustomerSearch=next;customerDirectoryLimit=24;
  updateCompanyCustomersPanel(panel);
 };
 const input=el('input',{type:'search',id:'company-customer-search',
  value:companyCustomerSearch,placeholder:'Cerca nome, località o via…',
  'aria-label':'Cerca clienti per nome, città, indirizzo o telefono',
  'aria-controls':'customer-directory-results',autocomplete:'off',
  on:{input:searchResults,search:searchResults,change:searchResults,compositionend:searchResults}});
 const clearSearch=el('button',{type:'button',class:'customer-search-clear',
  hidden:!companyCustomerSearch.trim(),'aria-label':'Cancella ricerca clienti',
  on:{click:()=>{
   input.value='';companyCustomerSearch='';customerDirectoryScope='all';
   customerDirectoryLimit=24;updateCompanyCustomersPanel(panel);input.focus();
  }}},icon('close'));
 const scope=el('div',{class:'customer-scope-tabs',role:'group','aria-label':'Tipologia di clienti'},
  ...[['all','Tutti'],['shared','Aziendali'],['personal','Miei']].map(([key,label])=>
   el('button',{type:'button',class:'customer-scope-button',dataset:{customerScope:key},
    'aria-pressed':String(key===customerDirectoryScope),
    on:{click:()=>{customerDirectoryScope=key;customerDirectoryLimit=24;
     updateCompanyCustomersPanel(panel);}}},
    label,el('span',{class:'customer-scope-count'},'0'))));
 const upload=el('input',{type:'file',accept:'.csv,text/csv',class:'visually-hidden',
  'aria-label':'Importa CSV clienti',
  on:{change:async event=>{const file=event.target.files?.[0];event.target.value='';
   if(file)await importCustomersCsv(file);}}});
 const csvTools=el('details',{class:'customer-more-tools'},
  el('summary',{},icon('upload'),'Importa o esporta CSV'),
  el('div',{class:'csv-tools'},button('Importa CSV','secondary',()=>upload.click(),'upload'),
   button('Esporta CSV','secondary',()=>{
    try{downloadBlob(new Blob([exportCustomerCsv(state)],{type:'text/csv;charset=utf-8'}),
     `LTS-Clienti-${today()}.csv`);toast('Rubrica esportata.');}
    catch(error){toast(error.message,true);}
   },'download')),upload);
 const more=el('button',{type:'button',class:'secondary-button customer-more-results',
  on:{click:()=>{customerDirectoryLimit+=24;updateCompanyCustomersPanel(panel);}}},
  'Mostra altri clienti');
 panel.append(
  el('div',{class:'customer-hub-heading'},
   el('div',{},el('h2',{},'Trova un cliente'),
    el('p',{class:'company-customer-help'},'Un elenco unico, con clienti aziendali e personali.')),
   button('Aggiorna','text',()=>{void refreshCompanyCustomers();},'refresh',
    {'aria-label':'Aggiorna clienti aziendali'})),
  el('div',{class:'company-customer-search'},icon('search'),input,clearSearch),
  scope,
  el('div',{class:'customer-hub-actions'},
   button('Da Google Maps','primary',mapsCustomerDialog,'pin'),
   button('Nuovo cliente','secondary',()=>customerDialog(),'plus')),
  el('p',{class:'company-customer-count',role:'status','aria-live':'polite'}),
  el('p',{class:'company-customer-error',role:'status',hidden:!companyCustomersError}),
  el('div',{class:'catalog-list customer-directory-results',id:'customer-directory-results'}),
  more,csvTools);
 updateCompanyCustomersPanel(panel);
 return panel;
}
/** Read-only pilot panel; no writes and no duplicate trip submission path. */
function renderInsert(main){

 const estimateId=editingId||crypto.randomUUID();const estimateCreatedAt=new Date().toISOString();
 const layout=el('div',{class:'form-layout'});const form=el('form',{class:'panel form-panel',novalidate:true});
 let editorFormMounted=false;
 const editorIsStale=()=>editorFormMounted&&(discardingEditorDraft||!form.isConnected);
 const error=el('div',{class:'form-error',role:'alert'});
 form.append(error);
 const hasCurrentDraft=tripDraftHasWork(draft,editingId,draftBaselineDate);
 if(tripDraftRecoveryMessage||hasCurrentDraft){
  const notice=tripDraftRecoveryMessage;
  const banner=el('div',{class:'trip-recovery-actions'});
  if(notice)banner.append(el('p',{class:'trip-recovery-notice',role:'status'},notice));
  if(hasCurrentDraft)banner.append(el('button',{type:'button',class:'remove-button',on:{click:()=>{
   if(busy){toast('Attendi il completamento del salvataggio.',true);return;}
   confirmAction('Annullare la bozza?','Eliminerai soltanto i dati non salvati del modulo, anche dalla memoria del dispositivo. I viaggi già registrati resteranno invariati.',async()=>{
    await discardEditorScratchpad();
    toast('Bozza annullata. Puoi iniziare un nuovo viaggio.');
   },'Elimina bozza');
  }}},'Annulla bozza'));
  form.append(banner);
  tripDraftRecoveryMessage='';
 }
 if(editingId)form.append(el('div',{class:'editing-banner'},'Stai modificando un viaggio',el('button',{type:'button',class:'remove-button',on:{click:()=>confirmAction('Annullare la modifica?',
  'Le modifiche non ancora salvate saranno eliminate. Il viaggio già registrato non verrà cambiato.',
  async()=>{await discardEditorScratchpad();},'Scarta la bozza')}},'Annulla')));
 const date=field('Data','date',draft.date,{type:'date',required:true,min:'1900-01-01',max:'2199-12-31'});
 date.wrap.classList.add('date-capsule');
 const dateCaptionText=el('span',{},'Data');
 date.wrap.append(el('span',{class:'date-caption','aria-hidden':'true'},icon('calendar'),dateCaptionText));
 const updateDateCaption=()=>{dateCaptionText.textContent=/^\d{4}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/.test(date.input.value)?formatDate(date.input.value):'Data';};
 date.input.addEventListener('input',updateDateCaption);date.input.addEventListener('change',updateDateCaption);updateDateCaption();
 form.append(el('div',{class:'section-hero insert-hero'},el('h1',{},editingId?'Modifica viaggio':'Inserisci viaggio'),date.wrap));
 if(!editingId){const expiryCard=documentExpiryCard();if(expiryCard)form.append(expiryCard);}
 // Dashboard shortcut: reuse the same Google Maps import and confirmation path
 // as Clienti. Preserve the current unsaved journey before opening the dialog.
 if(!editingId)form.append(el('section',{class:'dashboard-maps-shortcut',
  'aria-label':'Aggiungi cliente Google Maps dalla dashboard'},
  el('div',{class:'dashboard-maps-shortcut-copy'},icon('pin'),
   el('div',{},el('strong',{},'Nuovo cliente?'),
    el('p',{},'Aggiungilo da Google Maps senza uscire dalla dashboard.'))),
  button('Aggiungi da Google Maps','secondary',()=>{collect();keepEditorScratchpad();mapsCustomerDialog();},'plus',
   {class:'secondary-button dashboard-maps-shortcut-button',
    'aria-label':'Aggiungi un cliente da Google Maps'})));
 const container=decorateTripField(field('Sigla container','container',draft.container,{placeholder:'MSDU345676.8',class:'container-input',required:true,maxlength:500}),'addTrip','container-field');
 const customerListId='trip-customers'; const cityListId='trip-cities';
 const client=decorateTripField(field('Cliente','client',draft.client,{placeholder:'Nome cliente',required:true,maxlength:500}),'users');
 const city=decorateTripField(field('Località','city',draft.city,{placeholder:'Es. Napoli',list:cityListId,required:true,maxlength:500}),'pin');
 const hint=el('p',{class:'field-hint',id:'tariff-hint'});city.wrap.append(hint);
 const suggestionRefreshes=[];let tripChoicesCache=null;
 const getTripChoices=()=>{if(!tripChoicesCache||tripChoicesCache.personal!==state.customers||tripChoicesCache.trips!==state.trips||tripChoicesCache.shared!==companyCustomers)tripChoicesCache={personal:state.customers,trips:state.trips,shared:companyCustomers,all:combinedTripCustomerChoices({personal:state.customers,trips:state.trips,shared:companyCustomers})};return tripChoicesCache.all;};
 form.append(el('div',{class:'trip-fields'},container.wrap,tripCustomerAutocomplete(client,city),city.wrap),datalist(customerListId,[...state.customers.map(c=>c.name),...state.trips.map(t=>t.client),...companyCustomers.map(c=>c.name)]));
 let cities=datalist(cityListId,citySuggestions(draft.client));form.append(cities);
 const add=el('button',{type:'button',class:'add-pickup trip-option','aria-label':draft.second?'Rimuovi seconda presa':'Aggiungi una seconda presa','aria-expanded':String(Boolean(draft.second)),on:{click:()=>{collect();if(draft.second&&D.extraPickupRows(draft).length){toast('Rimuovi prima le prese aggiuntive.',true);return;}draft.second=!draft.second;draft.sumPickupFares=draft.second;if(!draft.second){draft.secondClient='';draft.secondCity='';draft.extraPickups=[];}keepEditorScratchpad();render();}}},icon('pin'),el('span',{class:'tile-label'},'Seconda presa'),el('span',{class:'plus-disc','aria-hidden':'true'},draft.second?'−':'+'));
 const options=el('div',{class:'trip-options','aria-label':'Opzioni del viaggio'},add);form.append(options);
 let secondClient=null,secondCity=null, fareMode=null;const extraFields=[];
 if(draft.second){
  secondClient=field('Cliente','secondClient',draft.secondClient,{placeholder:'Cliente seconda presa',required:true,maxlength:500});
  secondCity=field('Località','secondCity',draft.secondCity,{placeholder:'Città seconda presa',list:'second-cities',required:true,maxlength:500});
  form.append(el('section',{class:'second-pickup'},el('div',{class:'pickup-heading'},'Seconda presa · stesso container'),tripCustomerAutocomplete(secondClient,secondCity,true),secondCity.wrap,datalist('second-cities',citySuggestions(draft.secondClient))));
  D.extraPickupRows(draft).forEach((row,index)=>{
   const n=index+3, listId='pickup-cities-'+n;
   const c=field('Cliente','extraClient'+n,row.client,{placeholder:'Cliente presa '+n,required:true,maxlength:500});
   const loc=field('Località','extraCity'+n,row.city,{placeholder:'Località presa '+n,list:listId,required:true,maxlength:500});
   extraFields.push({id:row.id,client:c,city:loc,listId});
   const remove=button('Rimuovi presa '+n,'secondary',()=>{collect();confirmAction('Rimuovere la presa '+n+'?','Le altre prese e il container restano invariati.',async()=>{draft.extraPickups=draft.extraPickups.filter(p=>p.id!==row.id);keepEditorScratchpad();render();},'Rimuovi presa');});
   form.append(el('section',{class:'second-pickup'},el('div',{class:'pickup-heading'},'Presa '+n+' · stesso container'),tripCustomerAutocomplete(c,loc,listId),loc.wrap,datalist(listId,citySuggestions(row.client)),remove));
   c.input.addEventListener('change',()=>{autofillCity(c.input,loc.input);updateEstimate();});
  });
  if((accountAccess.supportsMultipickup?.()||state.schemaVersion===2)&&extraFields.length<D.MAX_PICKUPS-2)form.append(button('Aggiungi presa '+(extraFields.length+3),'secondary',()=>{
   collect();draft.extraPickups=[...D.extraPickupRows(draft),{id:crypto.randomUUID(),client:'',city:''}];keepEditorScratchpad();render();document.querySelector('[name="extraClient'+(extraFields.length+3)+'"]')?.focus();
  },'plus'));
  fareMode=el('select' ,{id:'pickup-fare-mode',name:'sumPickupFares','aria-label':'Numero tariffe del viaggio'},
   el('option',{value:'one'},extraFields.length?'Una tariffa · prima presa':'Una tariffa · due clienti'),
   el('option',{value:'two'},extraFields.length?'Somma tutte le tariffe':'Due tariffe · due clienti'));
  fareMode.value=draft.sumPickupFares===false?'one':'two';
  form.append(el('label',{class:'field'},el('span',{class:'field-label'},'Tariffe del viaggio'),fareMode,
   el('span',{class:'field-hint'},'Gli importi sono stabiliti dall’amministrazione. Con una tariffa viene conteggiata solo la prima presa.')));
  fareMode.addEventListener('change',()=>{collect();updateEstimate();keepEditorScratchpad();});
  secondClient.input.addEventListener('change',()=>{autofillCity(secondClient.input,secondCity.input);updateEstimate();});
 }
 /** Client suggestions in normal flow; no selection on pointerdown, so
  * scrolling on a touchscreen is never mistaken for a tap. */
 function tripCustomerAutocomplete(clientField,cityField,second=false){
  const input=clientField.input;
  const menu=el('div',{class:'trip-client-suggestions',id:second===true?'trip-client-suggestions-second':second?'trip-client-suggestions-'+second:'trip-client-suggestions-main',role:'listbox','aria-label':'Clienti memorizzati',hidden:true});
  const holder=el('div',{class:'trip-client-autocomplete'},clientField.wrap,menu);
  input.setAttribute('autocomplete','off');input.setAttribute('role','combobox');
  input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-controls',menu.id);input.setAttribute('aria-expanded','false');
  let choices=[],active=-1,press=null,cleanup=0,suppressUntil=0,redrawPending=false,held=false;
  /** Client the current locality belongs to; empty when it was typed before the client. */
  let cityOwner=cityField.input.value.trim()?D.normalizeText(input.value):'';
  function hide(){clearTimeout(cleanup);press=null;redrawPending=false;menu.hidden=true;active=-1;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');}
  function updateCities(name){
   if(second){const listId=second===true?'second-cities':second;form.querySelector('#'+listId)?.replaceWith(datalist(listId,citySuggestions(name)));}
   else{const updated=datalist(cityListId,citySuggestions(name));cities.replaceWith(updated);cities=updated;}
  }
  function pick(customer){
   if(!choices.includes(customer)||menu.hidden)return;
   input.value=customer.name;cityOwner=D.normalizeText(customer.name);cityField.input.value=customer.city;hide();
   updateCities(customer.name);updateEstimate();keepEditorScratchpad();
  }
  function highlight(){
   [...menu.children].forEach((option,index)=>{option.classList.toggle('active',index===active);option.setAttribute('aria-selected',String(index===active));});
   if(active>=0){input.setAttribute('aria-activedescendant',menu.children[active].id);menu.children[active].scrollIntoView({block:'nearest'});}
   else input.removeAttribute('aria-activedescendant');
  }
  function draw(){
   if(press){redrawPending=true;return;}
   if(document.activeElement!==input){hide();return;}
   const query=input.value.trim(),all=getTripChoices();
   choices=suggestTripCustomerChoices(all,query,12);active=-1;input.removeAttribute('aria-activedescendant');
   if(!choices.length){hide();return;}
   menu.setAttribute('aria-label',!query?'Clienti registrati di recente':choices[0].matchKind==='simile'?'Possibili corrispondenze':'Suggerimenti clienti');
   menu.replaceChildren(...choices.map((customer,index)=>el('button',{type:'button',tabindex:'-1',id:menu.id+'-'+index,role:'option','aria-selected':'false',class:'trip-client-suggestion',
    on:{click:()=>{if(press?.cancelled||Date.now()<suppressUntil){press=null;return;}if(redrawPending){press=null;redrawPending=false;draw();return;}pick(customer);}}},
    el('strong',{},customer.name),
    el('span',{},customer.city||'Località da completare',customer.matchKind==='simile'?' · Nome simile':customer.usageCount>0?' · '+customer.usageCount+(customer.usageCount===1?' viaggio':' viaggi'):''),
    customer.addressConflict?el('small',{class:'trip-client-ambiguous'},'Più indirizzi: verifica la sede'):customer.address?el('small',{title:customer.address},customer.address):null)));
   menu.hidden=false;input.setAttribute('aria-expanded','true');
  }
  const cleanPress=()=>{clearTimeout(cleanup);cleanup=setTimeout(()=>{press=null;if(document.activeElement!==input)hide();else if(redrawPending){redrawPending=false;draw();}},250);};
  menu.addEventListener('pointerdown',event=>{
   if(!event.target.closest('.trip-client-suggestion'))return;
   clearTimeout(cleanup);suppressUntil=0;press={id:event.pointerId,x:event.clientX,y:event.clientY,cancelled:false};
   if(event.pointerType==='mouse')event.preventDefault();
  });
  menu.addEventListener('mousedown',event=>{if(event.target.closest('.trip-client-suggestion'))event.preventDefault();});
  menu.addEventListener('pointermove',event=>{if(press?.id===event.pointerId&&Math.hypot(event.clientX-press.x,event.clientY-press.y)>10){press.cancelled=true;suppressUntil=Date.now()+500;}});
  menu.addEventListener('scroll',()=>{if(press){press.cancelled=true;suppressUntil=Date.now()+500;}});
  menu.addEventListener('pointercancel',event=>{if(press?.id===event.pointerId){press.cancelled=true;suppressUntil=Date.now()+500;cleanPress();}});
  menu.addEventListener('pointerup',event=>{if(press?.id===event.pointerId){if(Math.hypot(event.clientX-press.x,event.clientY-press.y)>10)press.cancelled=true;if(press.cancelled)suppressUntil=Date.now()+500;cleanPress();}});
  input.addEventListener('input',()=>{
   if(cityOwner&&D.normalizeText(input.value)!==cityOwner){cityField.input.value='';cityOwner='';updateCities(input.value);}
   draw();
  });
  input.addEventListener('change',()=>{cityOwner=D.normalizeText(input.value);});
  cityField.input.addEventListener('input',()=>{cityOwner=D.normalizeText(input.value);});
  // The list is in normal flow: closing it mid-press would move the pressed control away.
  form.addEventListener('pointerdown',event=>{
   if(menu.hidden||holder.contains(event.target))return;
   held=true;
   const end=()=>{window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end);setTimeout(()=>{held=false;if(document.activeElement!==input)hide();},event.pointerType==='mouse'?0:350);};
   window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end);
  });
  input.addEventListener('focus',draw);
  input.addEventListener('blur',()=>{if(held)return;if(!press)hide();else{clearTimeout(cleanup);cleanup=setTimeout(()=>{if(document.activeElement!==input)hide();else{press=null;if(redrawPending){redrawPending=false;draw();}}},800);}});
  input.addEventListener('keydown',event=>{
   if(menu.hidden)return;
   if(event.key==='Escape'){event.preventDefault();hide();}
   else if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();active=event.key==='ArrowDown'?(active+1)%choices.length:active<=0?choices.length-1:active-1;highlight();}
   else if(event.key==='Enter'&&active>=0){event.preventDefault();pick(choices[active]);}
  });
  suggestionRefreshes.push(draw);return holder;
 }
 refreshTripCustomerSuggestions=()=>{tripChoicesCache=null;for(const draw of suggestionRefreshes)draw();};
 const noteInput=el('textarea',{id:'trip-note',name:'note',value:draft.note||'',maxlength:2000,rows:3,autocapitalize:'characters',spellcheck:'false',placeholder:'Scrivi una nota per questo viaggio'});
 const noteEditor=el('section',{class:'trip-note-editor',id:'trip-note-editor',hidden:!draft.noteOpen},el('label',{class:'field-label',for:'trip-note'},'Nota del viaggio',el('span',{class:'optional'},'Facoltativa')),noteInput,el('p',{class:'trip-note-help'},icon('lock'),'Visibile solo nell’app · esclusa dal PDF mensile'));
 const noteSymbol=el('span',{class:'plus-disc','aria-hidden':'true'},draft.noteOpen?'−':'+');
 const noteToggle=el('button',{type:'button',class:'trip-option','aria-expanded':String(Boolean(draft.noteOpen)),'aria-controls':'trip-note-editor',on:{click:()=>{collect();draft.noteOpen=!draft.noteOpen;noteEditor.hidden=!draft.noteOpen;noteToggle.setAttribute('aria-expanded',String(draft.noteOpen));noteSymbol.textContent=draft.noteOpen?'−':'+';keepEditorScratchpad();if(draft.noteOpen)noteInput.focus();}}},icon('edit'),el('span',{class:'tile-label'},'INSERISCI NOTA'),noteSymbol);
 options.append(noteToggle);form.append(noteEditor);
 const adminNoteInput=el('textarea',{id:'trip-admin-note',name:'adminNote',value:draft.adminNote||'',maxlength:2000,rows:3,autocapitalize:'characters',spellcheck:'false',placeholder:'Comunicazione per il PDF mensile'});
 const adminNoteEditor=el('section',{class:'trip-note-editor'},el('label',{class:'field-label',for:'trip-admin-note'},'Nota per amministrazione',el('span',{class:'optional'},'Facoltativa')),adminNoteInput,el('p',{class:'trip-note-help'},'Compare solo in fondo al PDF mensile, separata dalla nota viaggio.'));
 noteEditor.append(adminNoteEditor);
 if(editingId&&accountAccess.getRole()==='driver'){
  const historyTripId=editingId,historyOwner=accountAccess.getAccountId();
  const historyPanel=el('section',{class:'trip-note-editor',hidden:true,'aria-label':'Storico note'});
  const historyStatus=el('p',{class:'trip-note-help',role:'status','aria-live':'polite'});
  const historyRows=el('div',{class:'trip-note-history-rows'});
  const stillEditing=()=>form.isConnected&&editingId===historyTripId&&accountAccess.isVerified()&&accountAccess.getAccountId()===historyOwner;
  let before=null,loadingHistory=false;
  const historyMore=el('button',{type:'button',class:'trip-option',hidden:true,on:{click:()=>void loadNoteHistory(false)}},'Altre versioni');
  async function loadNoteHistory(reset){
   if(loadingHistory||!stillEditing())return;
   loadingHistory=true;historyMore.disabled=true;historyStatus.textContent='Caricamento storico…';
   if(reset){historyRows.replaceChildren();before=null;}
   try{
    const data=await accountAccess.tripNoteHistory(historyTripId,before);
    if(!stillEditing())return;
    for(const row of data.rows){
     if(!['note','adminNote'].includes(row.note_kind))continue;
     const value=typeof row.previous_note==='string'&&row.previous_note.trim()?row.previous_note:row.current_note;
     if(typeof value!=='string'||!value.trim()||value.length>2000)continue;
     const target=row.note_kind==='note'?noteInput:adminNoteInput;
     const label=row.note_kind==='note'?'Nota del viaggio':'Nota per amministrazione';
     historyRows.append(el('div',{class:'trip-note-history-entry'},
      el('strong',{},label),el('p',{class:'trip-note-help'},new Date(row.recorded_at).toLocaleString('it-IT')),
      el('p',{class:'trip-note-history-text'},value),
      el('button',{type:'button',class:'trip-option',on:{click:()=>{
       if(!stillEditing())return;
       confirmAction('Ripristinare questa nota?','La versione scelta sostituirà solo questo campo nella bozza. Salva il viaggio per confermare.',async()=>{
        if(!stillEditing())return;
        target.value=value;collect();keepEditorScratchpad();target.focus();
       },'Ripristina nella bozza');
      }}},'Ripristina')));
    }
    before=data.nextBefore??null;historyMore.hidden=!before;
    historyStatus.textContent=historyRows.childElementCount?'Seleziona una versione da ripristinare nella bozza.':'Nessuna versione precedente disponibile.';
   }catch{if(stillEditing())historyStatus.textContent='Storico non disponibile. Le note attuali sono conservate.';}
   finally{loadingHistory=false;historyMore.disabled=false;}
  }
  const historyToggle=el('button',{type:'button',class:'trip-option','aria-expanded':'false',on:{click:()=>{
   if(!stillEditing())return;
   historyPanel.hidden=!historyPanel.hidden;historyToggle.setAttribute('aria-expanded',String(!historyPanel.hidden));
   if(!historyPanel.hidden)void loadNoteHistory(true);
  }}},'Storico note');
  historyPanel.append(historyStatus,historyRows,historyMore);noteEditor.append(historyToggle,historyPanel);
 }
 adminNoteInput.addEventListener('input',()=>{collect();keepEditorScratchpad();});
 noteInput.addEventListener('input',()=>{const start=noteInput.selectionStart,end=noteInput.selectionEnd;const upper=noteInput.value.toLocaleUpperCase('it-IT');if(upper!==noteInput.value){noteInput.value=upper;noteInput.setSelectionRange(start,end);}collect();keepEditorScratchpad();});
 const servicesSymbol=el('span',{class:'plus-disc','aria-hidden':'true'},draft.servicesOpen?'−':'+');
 const servicesToggle=el('button',{type:'button',class:'trip-option','aria-expanded':String(Boolean(draft.servicesOpen)),'aria-controls':'trip-services',on:{click:()=>{collect();draft.servicesOpen=!draft.servicesOpen;services.hidden=!draft.servicesOpen;servicesToggle.setAttribute('aria-expanded',String(draft.servicesOpen));servicesSymbol.textContent=draft.servicesOpen?'−':'+';keepEditorScratchpad();}}},icon('sliders'),el('span',{class:'tile-label'},'Servizi extra'),servicesSymbol);
 options.append(servicesToggle);
 // Do not offer retired standalone REEFER for new trips. An old journey may
 // still contain the service: display it as a historical snapshot and preserve
 // its selected key and price when any unrelated field is edited.
 const retiredReeferInEdit=Boolean(editingId&&state.trips.find(trip=>trip.id===editingId)?.services.includes('reefer'));
 const services=el('div',{class:'service-grid trip-service-editor',id:'trip-services',hidden:!draft.servicesOpen},D.ACTIVE_SERVICES.map(service=>el('label',{class:'service-chip'},el('input',{type:'checkbox',name:'service',value:service.key,'aria-label':service.label,checked:draft.services.includes(service.key),on:{change:()=>{collect();updateEstimate();}}}),el('span',{class:'chip-check','aria-hidden':'true'},'✓'),service.label)));
 if(retiredReeferInEdit)services.append(el('p',{class:'field-hint'},
  'REEFER (storico): resta nel viaggio già salvato con il suo importo originale, ma non è più selezionabile nei nuovi viaggi.'));
 form.append(services);
 const estimate=el('div',{class:'preview-total'});const estimateBreakdown=el('div',{class:'trip-estimate-breakdown',role:'group','aria-label':'Dettaglio importi stimati'});const saturdayNote=el('p',{class:'saturday-note',role:'status',hidden:true});const missing=el('p',{class:'missing-note'});form.append(estimate,estimateBreakdown,saturdayNote,missing);
 const save=el('button',{type:'submit',class:'primary-button full','data-save':true},icon('check'),editingId?'Salva modifiche':'Salva viaggio');
 const draftStatus=el('p',{id:'trip-draft-state',class:'trip-draft-state',role:'status','aria-live':'polite'},'Le modifiche vengono conservate sul dispositivo durante la compilazione.');
 const syncDetail=el('p',{id:'trip-save-hint',class:'trip-save-hint',role:'status','aria-live':'polite'});
 form.append(save,draftStatus,syncDetail,el('p',{class:'privacy-footnote'},icon('lock'),'Le note viaggio restano private; solo le note per amministrazione sono riportate nel PDF.'));
 function collect(){if(editorIsStale())return;draft={date:date.input.value,container:container.input.value,client:client.input.value,city:city.input.value,secondClient:secondClient?.input.value||'',secondCity:secondCity?.input.value||'',...(extraFields.length?{extraPickups:extraFields.map(p=>({id:p.id,client:p.client.input.value,city:p.city.input.value}))}:{}),services:[...form.querySelectorAll('[name=service]:checked')].map(n=>n.value).concat(retiredReeferInEdit?['reefer']:[]),second:draft.second,sumPickupFares:Boolean(draft.second&&fareMode?.value==='two'),note:noteInput.value,adminNote:adminNoteInput.value,noteOpen:Boolean(draft.noteOpen),servicesOpen:Boolean(draft.servicesOpen)};}
 function extraSnapshots(rows,existing){return rows.map(row=>{
  const prior=D.extraPickupRows(existing).find(p=>p.id===row.id&&D.normalizeText(p.client)===D.normalizeText(row.client)&&D.normalizeText(p.city)===D.normalizeText(row.city));
  return {...row,fareCents:row.client&&row.city?companyFareSnapshot(companyRates,companyRatesLoaded,row.client,row.city,{unchanged:Boolean(prior),previous:prior?.fareCents}):null};
 });}
 let missingEstimateTariffs=false;
 function updateEstimate(){
  if(editorIsStale())return;
  collect();
  const firstTariff=companyRatesLoaded?D.findTariff({tariffs:companyRates},draft.client,draft.city):null;
  const existing=state.trips.find(trip=>trip.id===editingId)||null;
  const sameFirst=existing&&D.normalizeText(existing.client)===D.normalizeText(draft.client)&&D.normalizeText(existing.city)===D.normalizeText(draft.city);
  const sameSecond=existing&&D.normalizeText(existing.secondClient)===D.normalizeText(draft.secondClient)&&D.normalizeText(existing.secondCity)===D.normalizeText(draft.secondCity);
  const extraCents=D.emptyExtraRates();
  for(const service of draft.services)
   extraCents[service]=companyExtraSnapshot(companyExtraRates,companyExtrasLoaded,service,{
    unchanged:Boolean(existing?.services?.includes(service)),
    previous:existing?.extraCents?.[service]});
  // Build a read-only candidate even while required fields are incomplete.
  // Replace the edited trip so its own daily allowance is not counted twice.
  const candidate={...draft,id:estimateId,createdAt:existing?.createdAt||estimateCreatedAt,
   fareCents:companyFareSnapshot(companyRates,companyRatesLoaded,draft.client,draft.city,{unchanged:Boolean(sameFirst),previous:existing?.fareCents}),
   secondFareCents:draft.second&&draft.secondCity?companyFareSnapshot(companyRates,companyRatesLoaded,draft.secondClient,draft.secondCity,{unchanged:Boolean(sameSecond),previous:existing?.secondFareCents}):null,
   sumPickupFares:Boolean(draft.second&&draft.secondCity&&draft.sumPickupFares),extraPickups:extraSnapshots(D.extraPickupRows(draft),existing),extraCents};
  const previewContext=D.buildTripAmountContext([...state.trips.filter(trip=>trip.id!==editingId),candidate]);
  const amount=D.tripAmounts(candidate,previewContext);const saturday=D.saturdayAllowanceStatus(candidate,previewContext);
  hint.textContent=firstTariff?`Tariffa aziendale · ${D.formatMoney(firstTariff.cents)}`:'';
  estimate.replaceChildren(el('span',{},icon('wallet'),draft.second&&draft.sumPickupFares?'Trasferte + extra':'Trasferta + extra'),draft.client&&draft.city?el('strong',{},D.formatMoney(amount.totalCents)):el('small',{},'Scegli cliente e città'));
  estimateBreakdown.replaceChildren(
   el('div',{},el('span',{},'Prima presa'),el('strong',{},draft.client&&draft.city?D.formatMoney(candidate.fareCents):'—')),
   ...(draft.second?[el('div',{},el('span',{},'Seconda presa'),el('strong',{},!draft.sumPickupFares?'Non sommata':draft.secondClient&&draft.secondCity?D.formatMoney(candidate.secondFareCents):'—'))]:[]),
   ...D.extraPickupRows(candidate).map((p,i)=>el('div',{},el('span',{},'Presa '+(i+3)),el('strong',{},!draft.sumPickupFares?'Non sommata':p.client&&p.city?D.formatMoney(p.fareCents):'—'))),
   el('div',{},el('span',{},'Servizi extra'),el('strong',{},D.formatMoney(amount.extraCents)))
  );
  saturdayNote.textContent=saturdayNoteText(saturday.status);saturdayNote.hidden=saturday.status==='none';saturdayNote.dataset.saturdayStatus=saturday.status;
  const hasAny=Boolean(draft.client||draft.city||draft.services.length);const unknown=(candidate.fareCents===null&&Boolean(draft.client&&draft.city))||(draft.second&&draft.sumPickupFares&&candidate.secondFareCents===null&&Boolean(draft.secondClient&&draft.secondCity))||(draft.sumPickupFares&&D.extraPickupRows(candidate).some(p=>p.client&&p.city&&p.fareCents===null))||draft.services.some(key=>extraCents[key]===null&&!(key==='sabatoTrasferta'&&saturday.status==='included'));
  missingEstimateTariffs=Boolean(hasAny&&unknown);
  missing.textContent=missingEstimateTariffs?'Alcune tariffe non sono impostate. Prima del salvataggio dovrai confermare il totale parziale.':'';
  missing.style.marginBottom=missing.textContent?'16px':'0';
 }
 for(const {input}of[date,container,client,city,...(secondClient?[secondClient,secondCity]:[]),...extraFields.flatMap(p=>[p.client,p.city])])input.addEventListener('input',()=>{collect();updateEstimate();});
 client.input.addEventListener('change',()=>{autofillCity(client.input,city.input);const next=datalist(cityListId,citySuggestions(client.input.value));cities.replaceWith(next);cities=next;updateEstimate();});
 container.input.addEventListener('blur',()=>{container.input.value=D.normalizeContainer(container.input.value);collect();keepEditorScratchpad();});
 form.addEventListener('input',()=>{collect();keepEditorScratchpad();});
 form.addEventListener('change',()=>{collect();keepEditorScratchpad();});
 form.addEventListener('submit',async event=>{
  event.preventDefault();if(busy)return;collect();error.textContent='';form.querySelectorAll('[aria-invalid]').forEach(n=>n.removeAttribute('aria-invalid'));
  const checked=D.validateTrip(draft);
  if(!checked.valid){error.textContent=Object.values(checked.errors)[0];const firstKey=Object.keys(checked.errors)[0];if(firstKey==='note'||firstKey==='adminNote'){draft.noteOpen=true;noteEditor.hidden=false;noteToggle.setAttribute('aria-expanded','true');noteSymbol.textContent='−';}const firstBad=form.elements[firstKey];if(firstBad instanceof HTMLElement){firstBad.setAttribute('aria-invalid','true');firstBad.focus();}return;}
  updateEstimate();
  const duplicate=possibleTripDuplicate(state.trips,draft,editingId);
  const warnings=[];
  const previousNotes=state.trips.find(t=>t.id===editingId);
  if(previousNotes?.note?.trim()&&!checked.value.note.trim())warnings.push('Stai cancellando la nota viaggio.');
  if(previousNotes?.adminNote?.trim()&&!checked.value.adminNote.trim())warnings.push('Stai cancellando la nota per amministrazione.');
  if(duplicate)warnings.push('Esiste già un viaggio del '+formatDate(duplicate.date)+' con questo container, cliente e località.');
  if(missingEstimateTariffs)warnings.push('Una o più tariffe aziendali non sono disponibili: il totale mostrato è parziale.');
  const commit=async()=>{
  let attemptedTrip=null;
  save.disabled=true;
  try{
   const existing=state.trips.find(t=>t.id===editingId)||null;
   if(editingId&&tripEditVersion(existing)!==editingBaseline)throw new Error('Il viaggio è stato aggiornato o eliminato su un altro dispositivo. La bozza è conservata: annulla la modifica e riapri il viaggio aggiornato dal Registro.');
   const trip=D.createTrip(draft,{...state,tariffs:[]},existing);
   attemptedTrip=trip;
   const sameFirst=Boolean(existing&&D.normalizeText(existing.client)===trip.client&&D.normalizeText(existing.city)===trip.city);
   const sameSecond=Boolean(existing&&D.normalizeText(existing.secondClient)===trip.secondClient&&D.normalizeText(existing.secondCity)===trip.secondCity);
   trip.fareCents=companyFareSnapshot(companyRates,companyRatesLoaded,trip.client,trip.city,{unchanged:sameFirst,previous:existing?.fareCents});
   trip.secondFareCents=trip.secondCity?companyFareSnapshot(companyRates,companyRatesLoaded,trip.secondClient,trip.secondCity,{unchanged:sameSecond,previous:existing?.secondFareCents}):null;
   if(trip.extraPickups?.length)trip.extraPickups=extraSnapshots(trip.extraPickups,existing);
   // Override legacy private defaults: company extras are identical for all drivers.
   // Previously saved service amounts are snapshots and are never repriced here.
   for(const service of trip.services)
    trip.extraCents[service]=companyExtraSnapshot(companyExtraRates,companyExtrasLoaded,service,{
     unchanged:Boolean(existing?.services?.includes(service)),
     previous:existing?.extraCents?.[service]});
   let next={...state,trips:existing?state.trips.map(t=>t.id===existing.id?trip:t):[...state.trips,trip]};
   const clients=D.tripPickupRows(trip).map(p=>({name:p.client,city:p.city}));
   for(const customer of clients)if(!next.customers.some(c=>c.name===customer.name))next=D.upsertCustomer(next,customer);
   const persisted=await persist(next);
   const savedTrip=persisted.trips.find(item=>item.id===trip.id);
   if(!savedTrip||JSON.stringify(D.extraPickupRows(savedTrip))!==JSON.stringify(D.extraPickupRows(trip))||(savedTrip.adminNote??'')!==(trip.adminNote??'')||(savedTrip.note??'')!==(trip.note??'')){
    // Keep the draft and never report a successful save if the returned note differs.
    // Retain the attempted identity so a retry cannot create a duplicate.
    editingId=trip.id;editingBaseline=tripEditVersion(savedTrip||null);
    keepEditorScratchpad();
    throw new Error('Le note o le prese del viaggio non sono state confermate. La bozza resta disponibile: verifica la sincronizzazione prima di riprovare o generare il PDF.');
   }
   const pending=store.getSyncInfo?.().pending;
   const savedDate=draft.date;
   month=savedDate.slice(0,7);registerQuery='';registerFilter='all';registerLimit=REGISTER_PAGE_SIZE;
   const backToRegister=Boolean(existing)&&editFromRegister;
   editFromRegister=false;
   editingId=null;editingBaseline=null;draft={...newDraft(),date:savedDate};draftBaselineDate=savedDate;
   try{await store.clearTripEditorDraft();}catch{tripDraftRecoveryMessage='Il viaggio è salvato, ma la vecchia bozza locale non è stata cancellata. Controlla prima di inserire un altro viaggio.';}
   if(backToRegister)navigate('register',{keepDraft:true});else render();
   toast(pending?'Viaggio salvato sul dispositivo. Sincronizzazione online in attesa.':(existing?'Viaggio aggiornato e sincronizzato.':'Viaggio salvato e sincronizzato.'));
  }catch(err){
   if(err.pendingState&&attemptedTrip&&state.trips.some(saved=>saved.id===attemptedTrip.id)){
    // The local outbox already contains this trip; a retry must EDIT it,
    // not create a duplicate when the online revision is in conflict.
    editingId=attemptedTrip.id;
    editingBaseline=tripEditVersion(attemptedTrip);
    keepEditorScratchpad();
    error.textContent='Viaggio già conservato sul dispositivo. Non inserirlo di nuovo: apri Profilo e risolvi la sincronizzazione prima di riprovare.';
    const title=form.querySelector('.insert-hero h1');if(title)title.textContent='Modifica viaggio';
    if(save.lastChild?.nodeType===Node.TEXT_NODE)save.lastChild.textContent='Salva modifiche';
   }else error.textContent=err.message||'Salvataggio non riuscito. Riprova.';
   save.disabled=false;throw err;
  }
  };
  if(warnings.length)confirmAction('Controlla il viaggio',warnings.join(' ')+ ' Vuoi salvare comunque?',commit,'Conferma e salva');
  else try{await commit();}catch{ /* Il messaggio resta nel modulo, senza perdere i dati. */ }
 });
 refreshTripFareEstimate=updateEstimate;
 updateEstimate();
 const info=store.getSyncInfo?.()||{};
 syncDetail.textContent=info.conflict?'Sincronizzazione bloccata: apri Profilo per risolvere il conflitto.':
  info.pending?'Viaggi salvati localmente; invio online in attesa.':
  info.status==='synced'?'Registro sincronizzato online.':'Verifica lo stato di sincronizzazione nella barra in alto.';
 layout.append(form);
 main.append(layout);
 editorFormMounted=true;
 refreshView=()=>{
  if(editorIsStale())return;
  client.input.value=draft.client;if(secondClient)secondClient.input.value=draft.secondClient;for(const p of extraFields){const row=D.extraPickupRows(draft).find(r=>r.id===p.id);if(row)p.client.input.value=row.client;}
  updateEstimate();
  const list=form.querySelector(`#${customerListId}`);
  list?.replaceWith(datalist(customerListId,[...state.customers.map(c=>c.name),...state.trips.map(t=>t.client),...companyCustomers.map(c=>c.name)]));
  const nextCities=datalist(cityListId,citySuggestions(client.input.value));cities.replaceWith(nextCities);cities=nextCities;
  refreshTripCustomerSuggestions?.();
  if(secondClient){const list=form.querySelector('#second-cities');list?.replaceWith(datalist('second-cities',citySuggestions(secondClient.input.value)));}

 };
}
function citySuggestions(client){const normalized=D.normalizeText(client);if(!normalized)return [];return unique([...companyRates.filter(t=>D.normalizeText(t.client)===normalized).map(t=>D.normalizeText(t.city)),...state.tariffs.filter(t=>D.normalizeText(t.client)===normalized).map(t=>D.normalizeText(t.city)),...state.customers.filter(c=>D.normalizeText(c.name)===normalized).map(c=>D.normalizeText(c.city)),...state.trips.flatMap(t=>D.tripPickupRows(t).filter(p=>D.normalizeText(p.client)===normalized).map(p=>D.normalizeText(p.city))),...companyCustomers.filter(c=>D.normalizeText(c.name)===normalized).map(c=>D.normalizeText(c.city))]);}
function autofillCity(client,city){if(!city.value.trim())city.value=uniqueTripCity(citySuggestions(client.value));}
function editTrip(trip,{focusNote=false}={}){
 const apply=()=>{
  editingId=trip.id;editingBaseline=tripEditVersion(trip);
  draft={...trip,services:[...trip.services],second:Boolean(trip.secondClient||trip.secondCity),note:trip.note||'',adminNote:trip.adminNote||'',noteOpen:focusNote||Boolean(trip.note||trip.adminNote),servicesOpen:true};
  editFromRegister=tab==='register';
  keepEditorScratchpad();navigate('insert',{keepDraft:true});
  if(focusNote)document.querySelector('#trip-note')?.focus();
 };
 if(tripDraftHasWork(draft,editingId,draftBaselineDate)&&editingId!==trip.id)
  confirmAction('Sostituire la bozza corrente?','Stai per aprire la modifica di un altro viaggio. La bozza attuale sarà sostituita.',apply,'Apri modifica');
 else apply();
}
function repeatRoute(trip){
 const apply=()=>{
  editingId=null;editFromRegister=false;
  editingBaseline=null;
  draft=quickTripFromRoute(trip,today());
  keepEditorScratchpad();navigate('insert');
  document.querySelector('input[name="container"]')?.focus();
  toast('Percorso pronto. Inserisci il nuovo container e controlla i dati prima di salvare.');
 };
 // A route shortcut must not silently replace work typed into the current form.
 const filled=tripDraftHasWork(draft,editingId,draftBaselineDate);
 if(filled)confirmAction('Usare questo percorso?',
  'I dati già compilati nel modulo saranno sostituiti. Il viaggio originale non verrà modificato.',
  apply,'Usa percorso');
 else apply();
}
function saturdayNoteText(status){return status==='included'?'SABATO TRASFERTA già conteggiato per questa data':status==='applied'?'SABATO TRASFERTA conteggiato una sola volta nella giornata':'';}
function tripCard(trip,amountContext){
 const amount=D.tripAmounts(trip,amountContext);const saturday=D.saturdayAllowanceStatus(trip,amountContext);
 const card=el('article',{class:'panel trip-card'},el('div',{class:'trip-meta'},el('span',{class:'date-badge'},formatDate(trip.date)),el('span',{class:'trip-money',title:amount.missingTariff?'Totale parziale: alcune tariffe non sono impostate':'Trasferta ed extra'},D.formatMoney(amount.totalCents),amount.missingTariff?' *':'')),el('h3',{class:'trip-container'},trip.container),el('p',{class:'trip-client'},trip.client),el('p',{class:'trip-location'},icon('pin'),trip.city));
 if(trip.secondClient)card.append(el('p',{class:'trip-location'},icon('plus'),`${trip.secondClient} · ${trip.secondCity}`));
 D.extraPickupRows(trip).forEach((p,i)=>card.append(el('p',{class:'trip-location'},icon('plus'),`${i+3}. ${p.client} · ${p.city}`)));
 if(trip.services.length)card.append(el('div',{class:'trip-services'},trip.services.map(key=>{
  const label=D.SERVICES.find(s=>s.key===key)?.label||key;
  const value=key==='sabatoTrasferta'&&saturday.status==='included'
   ? 'già conteggiato nella giornata'
   : D.formatMoney(trip.extraCents?.[key]);
  return el('span',{class:'mini-chip'},label,' · ',value);
 })));
 if(trip.note)card.append(el('p',{class:'trip-note-summary'},el('span',{class:'trip-note-prefix'},'Nota:'),el('span',{class:'trip-note-text',title:trip.note},trip.note)));
 else card.append(el('button',{type:'button',class:'trip-option trip-note-add','aria-label':`INSERISCI NOTA · ${trip.container} · ${formatDate(trip.date)}`,on:{click:()=>editTrip(trip,{focusNote:true})}},el('span',{class:'plus-disc','aria-hidden':'true'},'+'),'INSERISCI NOTA'));
 if(typeof trip.adminNote==='string'&&trip.adminNote.trim())card.append(el('div',{class:'trip-note-summary trip-admin-note-summary'},el('span',{class:'trip-note-prefix'},'Nota per amministrazione'),el('span',{class:'trip-note-text'},trip.adminNote),el('small',{},'Inclusa nel PDF mensile')));
 if(saturday.status!=='none')card.append(el('p',{class:'saturday-note',dataset:{saturdayStatus:saturday.status}},saturdayNoteText(saturday.status)));
 card.append(el('div',{class:'trip-amount-lines'},
  el('div',{class:'trip-amount-line'},el('strong',{},'Trasferta'),el('span',{},D.formatMoney(amount.pickupCents))),
  el('div',{class:'trip-amount-line'},el('strong',{},'Servizi extra'),el('span',{},D.formatMoney(amount.extraCents)))));
 card.append(el('div',{class:'trip-total-band'},el('span',{class:'trip-total-label'},amount.missingTariff?'Totale parziale':'Totale'),
  el('strong',{},D.formatMoney(amount.totalCents))));
 if(amount.missingTariff)card.append(el('p',{class:'trip-total-warning'},'Una o più tariffe non sono impostate. Il totale è parziale.'));
 card.append(el('div',{class:'trip-card-footer'},el('p',{class:'trip-breakdown'},`Prese ${D.formatMoney(amount.pickupCents)} · Extra ${D.formatMoney(amount.extraCents)}`),el('div',{class:'inline-actions'},el('button',{type:'button',class:'icon-button','aria-label':`Modifica viaggio ${trip.container} del ${formatDate(trip.date)}`,on:{click:()=>editTrip(trip)}},icon('edit')),el('button',{type:'button',class:'icon-button','aria-label':`Duplica dati del viaggio ${trip.container} del ${formatDate(trip.date)}`,on:{click:()=>duplicateRegisteredTrip(trip)}},icon('refresh')),el('button',{type:'button',class:'icon-button danger','aria-label':`Elimina viaggio ${trip.container} del ${formatDate(trip.date)}`,on:{click:()=>confirmAction('Eliminare questo viaggio?',`${trip.container} · ${formatDate(trip.date)}. Il viaggio sarà rimosso dal registro.`,async()=>deleteRegisteredTrip(trip))}},icon('trash')))));
 card.append(el('button',{type:'button',class:'trip-repeat-action',
  'aria-label':`Ripeti percorso ${trip.client}, ${trip.city}. Nuovo viaggio senza container e servizi.`,
  on:{click:()=>repeatRoute(trip)}},icon('refresh'),'Ripeti percorso'));
 return card;
}

/** Undo is one-level and only for this verified account's current session.
 * A retained trip snapshot is never re-priced during restoration. */
async function deleteRegisteredTrip(trip){
 requireCurrentEditor(editorVersion(trip),state.trips.find(current=>current.id===trip.id),'Il viaggio');
 try{await persist({...state,trips:state.trips.filter(item=>item.id!==trip.id)});}
 catch(error){
  // The offline outbox may already contain the deletion even if sync is blocked.
  if(!(error.pendingState&&!state.trips.some(item=>item.id===trip.id)))throw error;
 }
 lastDeletedTrip={owner:user?.id||null,trip:structuredClone(trip)};
 render();
 toast(store.getSyncInfo?.().pending?'Eliminazione salvata sul dispositivo. Apri il Registro per annullare.':
  'Viaggio eliminato. Puoi annullare dal Registro viaggi.');
}
async function undoLastDeletedTrip(){
 const item=lastDeletedTrip;
 if(!item||item.owner!==user?.id||!store.usingAccount())throw new Error('Ripristino non disponibile per questo account.');
 if(state.trips.some(trip=>trip.id===item.trip.id)){
  lastDeletedTrip=null;render();toast('Questo viaggio è già presente nel registro.');return;
 }
 try{await persist({...state,trips:[...state.trips,structuredClone(item.trip)]});}
 catch(error){
  if(!(error.pendingState&&state.trips.some(trip=>trip.id===item.trip.id)))throw error;
 }
 lastDeletedTrip=null;month=item.trip.date.slice(0,7);registerFilter='all';registerQuery='';registerLimit=REGISTER_PAGE_SIZE;
 render();toast(store.getSyncInfo?.().pending?'Viaggio ripristinato sul dispositivo, sincronizzazione in attesa.':'Viaggio ripristinato.');
}
function duplicateRegisteredTrip(trip){
 const apply=()=>{
  editingId=null;editFromRegister=false;editingBaseline=null;
  draft={...newDraft(),date:today(),client:trip.client,city:trip.city,
   secondClient:trip.secondClient||'',secondCity:trip.secondCity||'',...(trip.extraPickups?.length?{extraPickups:trip.extraPickups.map(({id,client,city})=>({id,client,city}))}:{}),
   second:Boolean(trip.secondCity),sumPickupFares:Boolean(trip.secondCity)&&trip.sumPickupFares!==false,services:[...(trip.services||[])],
   note:trip.note||'',noteOpen:Boolean(trip.note),servicesOpen:Boolean(trip.services?.length)};
  draftBaselineDate=draft.date;keepEditorScratchpad();navigate('insert',{keepDraft:true});
  document.querySelector('input[name="container"]')?.focus();
  toast('Dati copiati. Inserisci il nuovo container e verifica servizi e tariffe prima di salvare.');
 };
 if(tripDraftHasWork(draft,editingId,draftBaselineDate))
  confirmAction('Sostituire la bozza corrente?',
   'La bozza attuale verrà sostituita con una copia da completare. Il viaggio originale resta invariato.',
   apply,'Duplica dati');
 else apply();
}

function renderRegister(main){
 if(activationWelcome){
  const needsProfile=!state.profile.firstName||!state.profile.lastName;
  main.append(el('section',{class:'activation-register-welcome',role:'status','aria-live':'polite','aria-label':'Conferma attivazione account'},
    el('span',{class:'activation-register-check','aria-hidden':'true'},icon('check')),
    el('div',{class:'activation-register-text'},
      el('strong',{},'Account attivato. Benvenuto in LTS!'),
      el('p',{},'Il tuo Registro Viaggi è aperto e collegato al tuo account. I viaggi precedenti restano conservati.'),
      needsProfile?el('p',{class:'activation-register-tip'},'Completa nome e cognome dal profilo per personalizzare il registro.'):null),
    needsProfile?button('Completa profilo','secondary',()=>openProfile(true),'users',{class:'secondary-button activation-profile-action'}):null,
    button('Chiudi','text',()=>{activationWelcome=false;render();},'close',
      {class:'text-button activation-register-dismiss','aria-label':'Chiudi conferma attivazione'})));
 }

 const changeRegisterMonth=value=>{
  if(!/^\d{4}-(0[1-9]|1[0-2])$/u.test(value)||value===month)return;
  month=value;pdfReport=null;registerQuery='';registerFilter='all';registerLimit=REGISTER_PAGE_SIZE;render();
 };
 const monthPicker=el('div',{class:'register-month-picker','aria-label':'Naviga tra i mesi'},
  el('button',{type:'button',class:'register-month-arrow','aria-label':'Mese precedente',
   disabled:stepRegisterMonth(month,-1)===month,
   on:{click:()=>changeRegisterMonth(stepRegisterMonth(month,-1))}},'‹'),
  el('label',{class:'register-month-field'},
   el('span',{class:'month-caption'},D.formatMonth(month)),
   el('input',{id:'month-select',type:'month',value:month,min:'1900-01',max:'2199-12-31'.slice(0,7),
    'aria-label':'Seleziona mese del registro',
    on:{change:event=>changeRegisterMonth(event.target.value)}})),
  el('button',{type:'button',class:'register-month-arrow','aria-label':'Mese successivo',
   disabled:stepRegisterMonth(month,1)===month,
   on:{click:()=>changeRegisterMonth(stepRegisterMonth(month,1))}},'›'));
 main.append(heading('TUTTO AL SUO POSTO','Registro mensile',
  'Trova un viaggio, controlla le tariffe o apri il resoconto del mese.',monthPicker));
 const amountContext=D.buildTripAmountContext(state);
 const trips=D.monthlyTrips(state,month);
 const summary=D.monthlySummary(state,month);
 const counts=registerTripCounts(trips,amountContext);
 const openFilter=(key)=>{
  registerFilter=key;registerQuery='';registerLimit=REGISTER_PAGE_SIZE;
  if(registerSearchInput)registerSearchInput.value='';
  updateRegisterList();document.querySelector('#register-list-title')?.scrollIntoView({block:'nearest'});
 };
 main.append(el('section',{class:'panel overview register-overview','aria-label':'Riepilogo del mese'},
  el('div',{class:'overview-top'},
   el('div',{},el('p',{class:'overview-label'},'Totale del mese · tutti i viaggi'),
    el('p',{class:'overview-amount'},D.formatMoney(summary.totalCents))),
   el('span',{class:'trip-count'},summary.count+' '+(summary.count===1?'viaggio':'viaggi'))),
  el('div',{class:'overview-bottom'},
   el('div',{},'TRASFERTE',el('strong',{},D.formatMoney(summary.pickupCents))),
   el('div',{},'SERVIZI EXTRA',el('strong',{},D.formatMoney(summary.extraCents))))));
 if(counts.unpriced)main.append(el('button',{type:'button',class:'register-alert-action',
  on:{click:()=>openFilter('unpriced')}},icon('info'),
  counts.unpriced+' '+(counts.unpriced===1?'viaggio con tariffe da verificare':'viaggi con tariffe da verificare'),
  el('span',{},'Mostra')));
 if(trips.some(trip=>D.saturdayAllowanceStatus(trip,amountContext).status==='included'))
  main.append(el('p',{class:'saturday-summary-note'},'SABATO TRASFERTA è conteggiato una sola volta per data. Le trasferte di tutti i viaggi si sommano.'));
 const pdf=el('button',{type:'button',class:'pdf-button',disabled:!trips.length,on:{click:async()=>{
  pdf.disabled=true;
  try{
   const owner=accountAccess.getAccountId(),selectedMonth=month;
   const module=await import('/LTS-Registro-Viaggi/shared/pdf.mjs');
   const [jsPDF,logo]=await Promise.all([module.loadPdfEngine(),module.loadPdfLogo()]);
   if(owner!==accountAccess.getAccountId()||!accountAccess.isVerified()||selectedMonth!==month||tab!=='register'){pdf.disabled=false;return;}
   pdfReport=module.generateMonthlyPdf({state,month,logoDataUrl:logo,jsPDF});
   // Every trip stays in the PDF; a very full month is signalled, never shortened.
   render();toast(pdfReport.legibility?.message||'PDF del mese pronto: aprilo o condividilo.');
  }catch(err){toast(err.message||'Impossibile creare il PDF.',true);pdf.disabled=false;}
 }}},icon('pdf'),'PDF del mese');
 main.append(el('div',{class:'month-row register-month-row'},
  el('h2',{id:'register-list-title'},'Viaggi del mese'),
  el('div',{class:'register-header-actions'},
   button('Nuovo viaggio','secondary',()=>navigate('insert'),'plus',{class:'secondary-button'}),
   pdf)));
 if(pdfReport){
  const report=pdfReport;
  main.append(el('div',{class:'panel pdf-ready'},icon('pdf'),
   el('p',{},'Il tuo resoconto è pronto',
    el('small',{},report.pages+' '+(report.pages===1?'pagina A4':'pagine')+' · senza importi'),
    report.legibility?.message?el('small',{class:'pdf-legibility'},report.legibility.message):null),
   button('Apri / condividi','secondary',async()=>{
    try{const module=await import('/LTS-Registro-Viaggi/shared/pdf.mjs');await module.shareOrDownloadPdf(report);}
    catch(err){if(err.name!=='AbortError')toast(err.message||'Impossibile aprire il PDF.',true);}
   },'share')));
 }
 if(lastDeletedTrip&&lastDeletedTrip.owner===user?.id){
  main.append(el('section',{class:'register-undo-banner',role:'status'},
   el('div',{},el('strong',{},'Ultima eliminazione: '+lastDeletedTrip.trip.container),
    el('p',{},'Puoi ripristinare il viaggio eliminato, con gli importi originali.')),
   button('Annulla eliminazione','secondary',async()=>{
    try{await undoLastDeletedTrip();}
    catch(error){toast(error.message||'Ripristino non riuscito.',true);}
   },'refresh',{class:'secondary-button register-undo-button'})));
 }
 // Filtering only changes the view; it never changes the archived journeys.
 const searchWrap=el('div',{class:'register-search-wrap'},icon('search'));
 let registerSearchInput=null;
 const search=el('input',{id:'register-search',type:'search',value:registerQuery,
  placeholder:'Cerca nei viaggi',
  maxlength:120,autocapitalize:'characters',autocomplete:'off',
  'aria-label':'Cerca tra i viaggi del mese: container, cliente, località, data o nota',
  on:{input:event=>{registerQuery=event.target.value;registerLimit=REGISTER_PAGE_SIZE;updateRegisterList();}}});
 registerSearchInput=search;
 const clear=el('button',{type:'button',class:'register-clear',hidden:!registerQuery,
  'aria-label':'Cancella ricerca',
  on:{click:()=>{registerQuery='';search.value='';registerLimit=REGISTER_PAGE_SIZE;updateRegisterList();search.focus();}}},'Cancella');
 searchWrap.append(search,clear);
 const filterLabels=[['all','Tutti'],['unpriced','Tariffe mancanti'],['second','Seconda presa'],['extras','Servizi extra']];
 const filterButtons=new Map();
 const filterWrap=el('div',{class:'register-filter-row',role:'group','aria-label':'Filtra i viaggi'},
  filterLabels.map(([key,label])=>{
   const node=el('button',{type:'button',class:'register-filter'+(registerFilter===key?' active':''),
    'aria-pressed':String(registerFilter===key),
    on:{click:()=>{registerFilter=key;registerLimit=REGISTER_PAGE_SIZE;updateRegisterList();}}},
    label+' ('+counts[key]+')');
   filterButtons.set(key,node);return node;
  }));
 const count=el('p',{class:'register-result-count',role:'status','aria-live':'polite'});
 const list=el('div',{class:'trip-list register-trip-list','aria-label':'Elenco viaggi del mese'});
 const more=el('button',{type:'button',class:'secondary-button register-load-more',hidden:true,
  on:{click:()=>{registerLimit+=REGISTER_PAGE_SIZE;updateRegisterList();}}},'Mostra altri viaggi');
 const tools=el('section',{class:'register-tools','aria-label':'Ricerca e filtri registro'},searchWrap,filterWrap,count);
 main.append(tools,list,more,el('p',{class:'register-pdf-hint'},'Il PDF include tutti i viaggi del mese, anche quando applichi una ricerca o un filtro.'));
 function updateRegisterList(){
  for(const [key,node] of filterButtons){
   const active=registerFilter===key;
   node.classList.toggle('active',active);node.setAttribute('aria-pressed',String(active));
  }
  clear.hidden=!registerQuery;
  const matches=filterRegisterTrips(trips,{query:registerQuery,filter:registerFilter,amountContext});
  const page=paginateRegisterTrips(matches,registerLimit);
  count.textContent=matches.length+' '+(matches.length===1?'viaggio trovato':'viaggi trovati')+
   (matches.length<counts.all?' su '+counts.all+' del mese':'');
  if(!trips.length){
   list.replaceChildren(emptyState('Il mese è tutto da scrivere',
    'Qui compariranno i viaggi inseriti per il mese selezionato.','calendar',
    button('Inserisci un viaggio','primary',()=>navigate('insert'),'plus')));
  }else if(!matches.length){
   list.replaceChildren(emptyState('Nessun viaggio trovato',
    'Modifica la ricerca o scegli un altro filtro. I dati originali non cambiano.','search'));
  }else{
   list.replaceChildren(...page.visible.map(trip=>tripCard(trip,amountContext)));
  }
  more.hidden=!page.hasMore;
  more.textContent='Mostra altri '+Math.min(REGISTER_PAGE_SIZE,page.total-page.visible.length)+
    ' · '+page.visible.length+' di '+page.total;
 }
 updateRegisterList();
 refreshView=()=>{if(tab==='register')render();};

}
function searchBox(placeholder,onSearch){const input=el('input',{type:'search',placeholder,value:searchValue,'aria-label':placeholder,autocapitalize:'characters',on:{input:event=>{searchValue=event.target.value;onSearch();}}});return el('div',{class:'search'},icon('search'),input);}
/** Compact customer cards: operational notes and tariff values are kept out of this list. */
function customerCard(customer,{shared=false}={}){
 const city=String(customer.city||'').trim();
 const address=String(customer.address||'').trim();
 const phone=String(customer.phone||'').trim();
 const dial=phone.replace(/[^0-9+]/gu,'');
 const canCall=/^\+?[0-9]{5,16}$/u.test(dial);
 const actions=el('div',{class:'directory-card-actions'},
  el('button',{type:'button',class:'secondary-button directory-use-customer',
   on:{click:()=>useCustomerInTrip(customer)}},icon('plus'),'Usa nel viaggio'));
 if(shared&&customer.mapsUrl)actions.append(el('a',{class:'directory-open-maps',href:customer.mapsUrl,
  target:'_blank',rel:'noopener noreferrer',
  'aria-label':`Apri Google Maps per ${customer.name}`},icon('pin'),'Apri Maps'));
 else if(!shared)actions.append(el('button',{type:'button',class:'text-button directory-edit-customer',
  on:{click:()=>customerDialog(customer)},
  'aria-label':`Modifica cliente ${customer.name}`},icon('edit'),'Modifica'));
 const content=el('div',{class:'directory-card-content'},
  el('div',{class:'directory-card-title'},el('h3',{},customer.name),
   el('span',{class:shared?'customer-source shared':'customer-source personal'},
    shared?'Aziendale':'Personale')),
  city?el('p',{class:'directory-card-city'},el('span',{class:'directory-field-label'},'Località'),el('span',{},city)):null,
  address?el('p',{class:'directory-card-address'},el('span',{class:'directory-field-label'},'Via'),el('span',{class:'directory-address-text',title:address},address)):null,
  phone?el('p',{class:'directory-card-phone'},el('span',{class:'directory-field-label'},'Telefono'),
   canCall?el('a',{href:'tel:'+dial,'aria-label':`Chiama ${phone}`},icon('phone'),phone):el('span',{},phone)):null);
 return el('article',{class:'panel customer-card directory-card'},content,actions);
}
function renderCustomers(main){
 main.append(heading('LA TUA RUBRICA','Clienti','Cerca una sede o scegli un cliente per il prossimo viaggio.'));
 const undo=customerUndoAction();if(undo)main.append(undo);
 main.append(companyCustomersPanel());
 refreshView=()=>updateCompanyCustomersPanel();
}
function renderTariffs(main){
 main.append(heading('IL VALORE DEI TUOI VIAGGI','Tariffe & extra',
  'Un solo tariffario aziendale, con importi uguali per tutti gli autisti.'));
 main.append(el('div',{class:'segment','aria-label':'Tipo di tariffa'},
  el('button',{type:'button',class:tariffTab==='base'?'selected':'','aria-pressed':tariffTab==='base',
   on:{click:()=>{tariffTab='base';searchValue='';render();}}},'Trasferte'),
  el('button',{type:'button',class:tariffTab==='extras'?'selected':'','aria-pressed':tariffTab==='extras',
   on:{click:()=>{tariffTab='extras';render();}}},'Servizi extra')));
 if(tariffTab==='extras'){renderExtraRates(main);return;}
 const list=el('div',{class:'catalog-list company-route-catalog'}),
  count=el('span',{class:'catalog-count'});
 const companyStatus=el('span',{class:'company-rate-sync-status'},
  'Il tariffario aziendale si aggiorna quando sei online.');
 const refresh=el('button',{type:'button',class:'secondary-button',on:{click:async()=>{
  refresh.disabled=true;companyStatus.textContent='Aggiornamento tariffe in corso…';
  try{
   const [,confirmed]=await Promise.all([store.syncPending(),refreshCompanyRates({quiet:false})]);
   if(!confirmed)throw new Error('Sincronizzazione delle tariffe non confermata: riprova.');
   companyStatus.textContent=companyRates.length?'Trasferte aziendali aggiornate.':'Nessuna trasferta aziendale ancora configurata.';
   toast(companyRates.length?'Tariffe aziendali sincronizzate.':'Il listino aziendale è ancora vuoto.');
  }catch(error){
   companyStatus.textContent=error?.message||'Aggiornamento non disponibile: i dati salvati restano conservati.';
   toast('Non è stato possibile aggiornare le tariffe. Controlla la connessione.',true);
  }finally{refresh.disabled=false;}
 }}},icon('refresh'),'Aggiorna');
 main.append(el('div',{class:'info-note tariff-company-sync','aria-label':'Sincronizzazione tariffe aziendali'},
  icon('lock'),companyStatus,refresh));
 function draw(){
  const results=filterSharedCustomers(companyRates.map(rate=>({...rate,name:rate.client})),searchValue)
   .sort((a,b)=>a.client.localeCompare(b.client,'it')||a.city.localeCompare(b.city,'it'));
  const grouped=new Map();
  for(const rate of results){
   if(!grouped.has(rate.client))grouped.set(rate.client,[]);
   grouped.get(rate.client).push(rate);
  }
  count.textContent=searchValue.trim()
   ?`${results.length} di ${companyRates.length} trasferte trovate`
   :`${companyRates.length} ${companyRates.length===1?'trasferta aziendale':'trasferte aziendali'}`;
  if(!companyStatus.textContent.includes('corso')&&!companyStatus.textContent.includes('aggiornate')&&
     !companyStatus.textContent.includes('Errore')&&!companyStatus.textContent.includes('possibile'))
   companyStatus.textContent=companyRatesLoaded
    ?companyRates.length?'Prezzi aziendali · uguali per tutti gli autisti.'
     :'Il listino è vuoto: l’amministratore deve inserire le trasferte.'
    :'In attesa del tariffario aziendale. Aggiorna con Internet attivo.';
  list.replaceChildren(...[...grouped].map(([client,rows])=>
   el('article',{class:'panel tariff-card company-route-card'},
    el('div',{class:'company-route-heading'},el('h2',{},client),
     el('span',{},`${rows.length} ${rows.length===1?'località':'località'}`)),
    el('ul',{class:'company-route-list'},...rows.map(rate=>
     el('li',{},el('span',{},rate.city),el('strong',{},D.formatMoney(rate.cents))))))));
  if(!results.length)list.append(emptyState(searchValue.trim()?'Nessuna tariffa trovata':
    companyRatesLoaded?'Nessuna trasferta configurata':'Tariffario in aggiornamento',
    searchValue.trim()?'Prova con un altro cliente o una località.':
    'Gli importi vengono inseriti dall’amministratore e saranno uguali per tutti gli autisti.',
    'wallet'));
 }
 main.append(searchBox('Cerca cliente o località',draw),
  el('div',{class:'catalog-top'},count),list);
 draw();refreshView=draw;
}
function renderExtraRates(main){
 main.append(el('div',{class:'info-note'},icon('lock'),
  'Servizi extra aziendali: un importo unico per tutti gli autisti, impostato dall’amministratore. I viaggi già salvati conservano gli importi storici.'));
 const list=el('div',{class:'panel form-panel extras-panel rates-list'});
 const status=el('p',{class:'field-hint'});
 const update=el('button',{type:'button',class:'secondary-button',on:{click:async()=>{
  update.disabled=true;status.textContent='Aggiornamento degli extra aziendali…';
  try{const confirmed=await refreshCompanyRates({quiet:false});
   if(!confirmed)throw new Error('Aggiornamento degli extra non confermato: riprova.');
   show();}
  catch(error){status.textContent=error.message||'Aggiornamento non disponibile.';}
  finally{update.disabled=false;}
 }}},icon('refresh'),'Aggiorna servizi extra');
 function show(){
  list.replaceChildren(...D.ACTIVE_SERVICES.map(service=>{
   const price=companyExtraSnapshot(companyExtraRates,companyExtrasLoaded,service.key);
   return el('div',{class:'rate-row'},el('span',{},service.label),
    el('strong',{},price===null?'Da configurare':D.formatMoney(price)));
  }));
  status.textContent=companyExtrasLoaded
   ?'Listino aziendale sincronizzato: gli importi sono uguali per tutti gli autisti.'
   :'Listino non ancora disponibile. Collegati a Internet e premi Aggiorna.';
 }
 main.append(list,status,update);
 show();refreshView=show;
}
function modal(title,{required=false,subtitle=null}={}){
 const dialog=el('dialog',{class:'dialog','aria-label':title});const body=el('div',{class:'dialog-inner'});const header=el('div',{class:'dialog-header'},el('h2',{},title));
 if(!required)header.append(el('button',{type:'button',class:'dialog-close','aria-label':'Chiudi',on:{click:()=>dialog.close()}},icon('close')));
 body.append(header);if(subtitle)body.append(el('p',{class:'subtitle'},subtitle));dialog.append(body);
 dialog.addEventListener('close',()=>dialog.remove());if(required)dialog.addEventListener('cancel',event=>event.preventDefault());
 document.body.append(dialog);dialog.showModal();return{dialog,body};
}
function confirmAction(title,message,callback,confirmLabel='Elimina'){
 const {dialog,body}=modal(title);body.append(el('p',{class:'profile-description'},message));const error=el('div',{class:'form-error',role:'alert'});body.append(error);
 const confirm=button(confirmLabel,confirmLabel==='Elimina'?'secondary danger':'primary',async()=>{confirm.disabled=true;try{await callback();dialog.close();}catch(err){error.textContent=err.message||'Operazione non riuscita.';confirm.disabled=false;}});
 body.append(el('div',{class:'dialog-actions'},button('Annulla','secondary',()=>dialog.close()),confirm));
}
/** One field: the Maps URL. Successful registration also remembers it locally
 * for offline lookup. Missing address/city/name never triggers a manual form. */
function mapsCustomerDialog(){
 const {dialog,body}=modal('Cliente da Google Maps',{subtitle:
  'Incolla il link condiviso dalla scheda di un luogo su Google Maps. Potrai verificare e completare i dati prima del salvataggio.'});
 const form=el('form',{novalidate:true});
 const input=el('input',{type:'url',name:'mapsUrl',
  placeholder:'https://maps.app.goo.gl/…',autocapitalize:'none',spellcheck:'false',
  autocomplete:'off',maxlength:4096,'aria-label':'Link Google Maps'});
 const error=el('div',{class:'form-error',role:'alert'});
 const submit=el('button',{type:'submit',class:'primary-button full'},icon('pin'),'Leggi link');
 const help=el('p',{class:'field-hint',hidden:true});
 const manual=button('Compila manualmente','text',()=>{
  dialog.close();customerDialog();
  toast('Il cliente inserito senza verifica del link rimane personale.');
 },null,{class:'text-button full'});
 form.append(el('label',{class:'field'},el('span',{},'Link Google Maps'),input),
  error,help,submit,manual);
 form.addEventListener('submit',async event=>{
  event.preventDefault();error.textContent='';help.hidden=true;
  const link=input.value.trim();
  if(!link){error.textContent='Incolla un link Google Maps.';input.focus();return;}
  submit.disabled=true;submit.textContent='Lettura in corso…';
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),16000);
  try{
   const proposal=await readMapsCustomer(link,{signal:controller.signal});
   if(!dialog.open)return;
   dialog.close();customerDialog(null,proposal);
  }catch(err){
   if(!dialog.open)return;
   error.textContent=err.name==='AbortError'
    ?'Google Maps non ha risposto in tempo. Il link resta qui: riprova.'
    :err.message||'Google Maps non disponibile. Riprova.';
   help.hidden=false;
   help.textContent='Se il link non si risolve, apri il luogo su Google Maps → Condividi → Copia link. '+
    'In alternativa puoi aggiungere il cliente manualmente alla tua rubrica personale.';
  }finally{clearTimeout(timeout);submit.disabled=false;submit.replaceChildren(icon('pin'),'Leggi link');}
 });
 body.append(form);input.focus();
}
async function importCustomersCsv(file){
 try{
  if(file.size>MAX_CUSTOMER_CSV_BYTES)throw new Error('Il CSV non deve superare 2 MB.');
  let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());}catch{throw new Error('Salva il CSV in formato UTF-8 e riprova.');}
  const rows=parseCustomerCsv(text);const preview=mergeCustomerCsv(state,rows);
  const changes=customerCsvChanges(state.customers,rows);
  const {dialog,body}=modal('Importa clienti CSV',{subtitle:`${preview.count} clienti nel file: ${preview.added} nuovi, ${preview.updated} da aggiornare.`});
  body.append(el('p',{class:'profile-description'},'Vengono aggiornati solo i campi compilati dei clienti con lo stesso nome. Gli altri clienti, le tariffe e i viaggi restano conservati.'),
   el('p',{class:'customer-csv-diff'},changes.total?changes.total+' clienti con modifiche effettive: '+changes.shown.map(change=>change.name+' ('+(change.kind==='new'?'nuovo':change.fields.join(', '))+')').join('; ')+(changes.total>changes.shown.length?' · altri '+(changes.total-changes.shown.length):''):'Nessuna modifica effettiva ai clienti esistenti.'),el('ul',{class:'csv-preview'},rows.slice(0,5).map(row=>el('li',{},el('strong',{},row.name),el('span',{},[row.city,row.address].filter(Boolean).join(' · '))))));
  if(rows.length>5)body.append(el('p',{class:'field-hint'},`E altri ${rows.length-5} record nel file.`));
  const error=el('div',{class:'form-error',role:'alert'});const confirm=button('Importa clienti','primary',async()=>{confirm.disabled=true;error.textContent='';try{const next=mergeCustomerCsv(state,rows);await persist(next.state);dialog.close();render();toast(`${next.count} clienti controllati: rubrica aggiornata.`);}catch(err){error.textContent=err.message;confirm.disabled=false;}});
  body.append(error,el('div',{class:'dialog-actions'},button('Annulla','secondary',()=>dialog.close()),confirm));
 }catch(err){toast(err.message||'Impossibile leggere il CSV.',true);}
}
/** A short-lived, account-scoped undo. Never restores a company customer. */
async function undoLastDeletedCustomer(){
 const snapshot=lastDeletedCustomer;
 if(!snapshot||snapshot.owner!==accountAccess.getAccountId()||
  !store.usingAccount()||!accountAccess.isVerified()){
  lastDeletedCustomer=null;toast('Ripristino non disponibile per questo account.',true);return;
 }
 try{
  const next=restoreDeletedPersonalCustomer(state,snapshot.customer,snapshot.tariffs);
  await persist(D.validateState(next));
  lastDeletedCustomer=null;render();toast('Cliente personale e relative tariffe ripristinati.');
 }catch(error){toast(error.message||'Impossibile ripristinare il cliente.',true);}
}
function customerUndoAction(){
 if(!lastDeletedCustomer||lastDeletedCustomer.owner!==accountAccess.getAccountId()||
  !store.usingAccount()||!accountAccess.isVerified())return null;
 return el('div',{class:'customer-undo-bar',role:'status'},
  el('span',{},'Cliente eliminato: '+lastDeletedCustomer.customer.name),
  button('Annulla eliminazione','secondary',()=>{void undoLastDeletedCustomer();},'refresh'));
}
function customerDialog(customer=null,proposal=null,{focusRates=false}={}){
 // The directory decorates its personal rows for rendering. Resolve the
 // original archive entry before establishing the optimistic edit fingerprint.
 // Never allow an aziendale-only card to be edited/deleted as a personal row.
 if(customer){
  const original=canonicalPersonalCustomer(state.customers,customer);
  if(!original){
   toast('Questo cliente personale non è più disponibile nel tuo registro. Aggiorna la rubrica e riprova.',true);
   return;
  }
  customer=original;
 }
 const expectedCustomer=editorVersion(customer);
 const seed=customer||proposal;const {dialog,body}=modal(customer?'Modifica cliente':proposal?'Controlla cliente da Maps':'Nuovo cliente',{subtitle:proposal?'Controlla nome, città e indirizzo. Completa i dati mancanti: il cliente sarà aggiunto solo premendo Salva cliente.':'Inserisci i recapiti utili. Il telefono è facoltativo.'});const form=el('form',{novalidate:true});const error=el('div',{class:'form-error',role:'alert'});
 if(proposal?.warnings?.length)form.append(el('p',{class:'info-note'},proposal.warnings.join(' ')));
 if(proposal?.mapsUrl&&sharedMapsEnabled()){
  form.append(el('p',{class:'info-note'},'Dopo il salvataggio, il cliente Google Maps sarà inviato al centro di controllo per l’approvazione e l’assegnazione della tariffa. Sarà condiviso con tutti solo dopo la conferma dell’amministratore.'));
 }
 const customerName=field('Nome cliente','name',seed?.name||'',{placeholder:'Ragione sociale',required:true,maxlength:500});const city=field('Località','city',seed?.city||'',{placeholder:'Città',optional:true,maxlength:500});const address=field('Indirizzo','address',seed?.address||'',{placeholder:'Via e numero civico',optional:true,maxlength:1000});const vat=field('Partita IVA','vat',seed?.vat||'',{placeholder:'Partita IVA',optional:true,maxlength:100});
 const phone=field('Telefono','phone',seed?.phone||'',{placeholder:'Numero di telefono (facoltativo)',optional:true,maxlength:40,type:'tel',inputmode:'tel'});
 if(proposal?.mapsUrl){
  form.append(error,customerName.wrap,city.wrap,address.wrap);
  form.append(el('p',{class:'field-hint'},'Le nuove sedi Google Maps richiedono approvazione amministrativa. I recapiti personali non vengono pubblicati.'));
 }else form.append(error,customerName.wrap,city.wrap,address.wrap,phone.wrap,vat.wrap);
 form.append(el('p',{class:'info-note'},icon('lock'),'Le trasferte sono uguali per tutti gli autisti e si modificano solo dal tariffario aziendale.'));
 const actions=el('div',{class:'dialog-actions'});
 if(customer)actions.append(button('Elimina','secondary danger',()=>{
  dialog.close();confirmAction('Eliminare questo cliente?',`${customer.name}. Verranno rimosse solo le sue tariffe personali. I viaggi già salvati e il tariffario aziendale rimarranno invariati.`,async()=>{requireCurrentEditor(expectedCustomer,state.customers.find(current=>current.id===customer.id),'Il cliente');const deletedCustomer={...customer};
   const deletedTariffs=state.tariffs.filter(t=>t.customerId===customer.id||t.client===customer.name).map(t=>({...t}));
   const owner=accountAccess.getAccountId();
   await persist({...state,customers:state.customers.filter(c=>c.id!==customer.id),tariffs:state.tariffs.filter(t=>t.customerId!==customer.id&&t.client!==customer.name)});
   lastDeletedCustomer={customer:deletedCustomer,tariffs:deletedTariffs,owner};
   render();toast('Cliente eliminato. Puoi annullare dalla sezione Clienti.');});
 }));
 actions.append(el('button',{type:'submit',class:'primary-button','data-save':true},'Salva cliente'));form.append(actions);
 form.addEventListener('submit',async event=>{event.preventDefault();error.textContent='';try{
  if(customer)requireCurrentEditor(expectedCustomer,state.customers.find(current=>current.id===customer.id),'Il cliente');
  const candidate={name:customerName.input.value,city:city.input.value,address:address.input.value,
   vat:vat.input.value,phone:phone.input.value};
  // Maps entries are reviewed by the administrator before joining the shared register.
  // The backend deduplicates repeated site and link submissions.
  // A Maps save must not first create a second, private customer entry.
  const mapsLink=mapsLinkForCompanySync({existingCustomer:customer,proposal,enabled:sharedMapsEnabled()});
  if(mapsLink){
   const shared=await saveSharedMapsCustomer(mapsLink,candidate);
   if(!shared.pending)await refreshCompanyCustomers();
   dialog.close();render();
   toast(shared.pending?'Richiesta inviata al centro di controllo. In attesa di approvazione e tariffa.':
    shared.created?'Sede aggiunta all’elenco aziendale condiviso.':
    shared.updated?'Sede aziendale già presente: indirizzo aggiornato.':
    'Sede già presente nell’elenco condiviso: nessun duplicato creato.');
   return;
  }
  // For a new manual customer, check the latest server-side shared registry
  // before writing a personal copy. Offline never modifies the shared list.
  if(!customer&&sharedMapsEnabled()&&store.usingAccount()&&accountAccess.isVerified()&&navigator.onLine!==false){
   try{
    const latest=await sharedMapsCustomers();
    if(Array.isArray(latest)){
     companyCustomers=latest;companyCustomersLoaded=true;companyCustomersError='';
    }
   }catch{
    // Keep offline-first personal saves available. The directory will hide a
    // matching private row once the company registry is reachable again.
    companyCustomersError='Confronto online temporaneamente non disponibile.';
   }
  }
  const existingShared=matchingSharedCustomer(companyCustomers,candidate);
  if(!customer&&existingShared){
   error.textContent='Cliente già presente nella rubrica aziendale: '+
    existingShared.name+' · '+existingShared.city+'. Non occorre inserirlo di nuovo.';
   error.scrollIntoView({block:'nearest'});
   return;
  }
  const next=D.upsertCustomer(state,{id:customer?.id,...candidate});
  await persist(next);
  dialog.close();render();
  toast('Cliente personale salvato. La rubrica aziendale viene aggiornata solo da link Google Maps.');
 }catch(err){error.textContent=err.message;error.scrollIntoView({block:'nearest'});}});body.append(form);
 customerName.input.focus();
}
function openProfile(required=false){
 const expectedProfile=editorVersion(state.profile);
 const {dialog,body}=modal(required?'Benvenuto a bordo':'Il tuo profilo',{required});
 if(!required){
  dialog.classList.add('profile-restyle-dialog');
  const profileHeader=body.querySelector('.dialog-header');
  profileHeader.append(el('img',{class:'profile-restyle-logo',src:'/LTS-Registro-Viaggi/assets/lts-logo.png',alt:'LTS'}));
  profileHeader.append(el('p',{class:'profile-restyle-subtitle'},'Gestisci il tuo account LTS'));
 }

 if(required){body.prepend(el('img',{class:'onboarding-logo',src:'/LTS-Registro-Viaggi/assets/lts-logo.png',alt:'LTS'}));body.append(el('div',{class:'onboarding-install','data-install-trigger':true,hidden:isInstalled()},button('Installa app','primary',startInstall,'download',{class:'primary-button full'}),el('p',{},'Porta LTS sulla schermata Home del tuo telefono.')),el('p',{class:'subtitle'},'Inserisci nome e cognome. Compariranno sul tuo resoconto mensile.'));}
 else body.append(el('div',{class:'profile-hero'},el('div',{class:'profile-avatar'},initials()),el('div',{},el('p',{class:'profile-description'},'IL TUO REGISTRO PERSONALE'),el('p',{class:'catalog-title'},name()))));
 const form=el('form',{novalidate:true});const error=el('div',{class:'form-error',role:'alert'});const first=field('Nome','firstName',state.profile.firstName,{placeholder:'Il tuo nome',autocomplete:'given-name',required:true,maxlength:200});const last=field('Cognome','lastName',state.profile.lastName,{placeholder:'Il tuo cognome',autocomplete:'family-name',required:true,maxlength:200});
 form.append(error,first.wrap,last.wrap,el('button',{type:'submit',class:'primary-button full','data-save':true},icon('check'),required?'Inizia a registrare':'Salva profilo'));
 form.addEventListener('submit',async event=>{event.preventDefault();error.textContent='';if(!first.input.value.trim()||!last.input.value.trim()){error.textContent='Inserisci nome e cognome dell’autista.';(!first.input.value.trim()?first.input:last.input).focus();return;}try{requireCurrentEditor(expectedProfile,state.profile,'Il profilo');await persist({...state,profile:{firstName:D.normalizeText(first.input.value),lastName:D.normalizeText(last.input.value)}});dialog.close();render();toast('Profilo salvato.');}catch(err){error.textContent=err.message;}});
 if(required)body.append(form);
 else body.append(el('details',{class:'profile-edit-disclosure'},
  el('summary',{},'Modifica nome e cognome',el('span',{class:'profile-edit-chevron','aria-hidden':'true'},'⌄')),form));
 if(required&&store.usingAccount())body.append(button('Recupera vecchi viaggi','text',()=>{dialog.close();showLegacyArchiveRecovery();},'download',{class:'text-button full'}));
 if(!required){
  const importInput=el('input',{type:'file',accept:'.json,.zip,application/json,application/zip',class:'visually-hidden','aria-label':'Seleziona un backup',on:{change:async event=>{const file=event.target.files?.[0];if(!file)return;dialog.close();await importFile(file);}}});
  const installItem=menuButton('Installa app','Aggiungi LTS alla schermata Home.','download',startInstall);installItem.dataset.installTrigger='';installItem.hidden=isInstalled();
  body.append(el('div',{class:'profile-separator'}),el('div',{class:'profile-menu'},menuButton('Sincronizza adesso','Invia online le modifiche salvate sul telefono.','cloud',async()=>{try{const result=await store.syncPending();if(result?.state)state=D.validateState(result.state);dialog.close();render();toast('Sincronizzazione completata.');}catch(err){toast(err.message||'Sincronizzazione non riuscita.',true);}}),menuButton('Esporta backup','Salva una copia in File o su Google Drive.','download',()=>downloadBackup()),menuButton('Importa backup','Backup web JSON o archivio Android ZIP.','upload',()=>importInput.click()),menuButton('Ricarica dati online','Recupera la versione online dopo aver conservato un backup.','refresh',()=>{dialog.close();confirmAction('Ricaricare i dati online?','Prima esporta un backup. Le modifiche non sincronizzate sul telefono saranno sostituite dai dati online.',async()=>{const result=await store.loadState({preferRemote:true});state=D.validateState(result.state);user=result.user||null;draft=newDraft();editingId=null;editFromRegister=false;editingBaseline=null;render();toast('Registro online ricaricato.');},'Ricarica');}),installItem,importInput));
  const syncInfo=store.getSyncInfo();
  if(!store.usingAccount())body.querySelector('.profile-menu').prepend(menuButton('Collega dispositivi',syncInfo.linked?'Archivio condiviso: viaggi, clienti e tariffe si aggiornano online.':'Collega iPhone e Android con un codice temporaneo.','link',()=>{dialog.close();deviceLinkDialog();}));
  if(accountAccess.isEnabled()){
    // Payroll entry is added only after a successful owner-scoped server check.
    // No client-only role/name toggle can grant access to private documents.
    // Administrative operations belong to the separately opened LTS Admin app.
    if(store.usingAccount()){
      body.querySelector('.profile-menu').prepend(menuButton('Recupera archivio precedente','Salva il vecchio backup e importa i dati conservati su questo telefono.','download',()=>{dialog.close();showLegacyArchiveRecovery();}));
      body.querySelector('.profile-menu').prepend(menuButton('Esci dall’account','Blocca la schermata e conserva il registro online. Prima sincronizza eventuali modifiche.','lock',()=>{
        try{
          store.leaveAccountView();
          void accountAccess.logout().then(result=>{
            if(!result.revoked)toast('Accesso locale chiuso. Revoca online non confermata: riprova con Internet attivo.',true);
          });
          dialog.close();
          document.querySelectorAll('dialog[open]').forEach(node=>node.close());
          renderAccountGate('Sei uscito dal tuo account.');
        }catch(error){toast(error.message,true);}
      }));
    }else{
      body.querySelector('.profile-menu').prepend(menuButton('Accedi con account autista','Numero di telefono e password; l’archivio attuale non viene trasferito automaticamente.','lock',()=>{
        dialog.close();showAccountLogin();
      }));
    }
  }
  if(syncInfo.conflict)body.querySelector('.profile-menu').prepend(menuButton('Risolvi sincronizzazione','Controlla le due copie: nessuna modifica viene scartata automaticamente.','info',()=>{dialog.close();syncConflictDialog();}));
  body.querySelector('.profile-menu').append(menuButton('Esporta per Android','ZIP compatibile da importare nell’app LTS Android.','download',downloadAndroidBackup));
  // Group the EXISTING buttons; their callbacks and access checks are unchanged.
  const oldProfileMenu=body.querySelector('.profile-menu');
  const profileActions=new Map([...oldProfileMenu.querySelectorAll('button.menu-button')]
    .map(item=>[item.dataset.profileAction,item]));
  const groups=[];
  const addProfileGroup=(title,subtitle,kind,names)=>{
    const entries=names.map(label=>profileActions.get(label)).filter(Boolean);
    if(!entries.length)return null;
    const list=el('div',{class:'profile-menu profile-menu-rows'},...entries);
    const group=el('section',{class:'profile-action-group profile-action-group--'+kind,'aria-label':title},
      el('div',{class:'profile-group-heading'},el('h3',{},title),el('p',{},subtitle)),list);
    groups.push(group);
    return group;
  };
  addProfileGroup('Accesso rapido','Le funzioni collegate al tuo account.','services',
    ['I MIEI DOCUMENTI','Accedi con account autista']);
  addProfileGroup('Dati e sincronizzazione','Mantieni aggiornato il registro sui tuoi dispositivi.','sync',
    ['Risolvi sincronizzazione','Sincronizza adesso','Collega dispositivi']);
  addProfileGroup('Archivio e backup','Salva, trasferisci o recupera una copia dei tuoi viaggi.','backup',
    ['Esporta backup','Importa backup','Recupera archivio precedente','Esporta per Android','Ricarica dati online']);
  addProfileGroup('Account e sicurezza','Accesso e impostazioni del dispositivo.','security',
    ['Installa app','Esci dall’account']);
  if(profileActions.get('Esci dall’account'))profileActions.get('Esci dall’account').classList.add('menu-button-logout');
  const importField=oldProfileMenu.querySelector('input[type=file]');
  if(importField)body.append(importField);
  // Preserve any future actions not yet assigned to a section.
  const ungrouped=[...oldProfileMenu.querySelectorAll('button.menu-button')];
  if(ungrouped.length){
    const backupGroup=groups.find(g=>g.classList.contains('profile-action-group--backup'));
    const list=backupGroup?.querySelector('.profile-menu');
    if(list)list.append(...ungrouped);
    else addProfileGroup('Altre funzioni','Ulteriori strumenti del profilo.','extras',
      ungrouped.map(item=>item.dataset.profileAction));
  }
  oldProfileMenu.replaceWith(...groups);
  if(payrollProfileEligible()){
    const accountOwner=accountAccess.getAccountId();
    const showAuthorizedDocuments=authorized=>{
      // A payroll denial (expired pilot seat) must not hide the personal archive.
      authorized=authorized||personalArchiveConfigured();
      if(!dialog.open||!payrollProfileEligible()||
         accountAccess.getAccountId()!==accountOwner)return;
      const current=body.querySelector('[data-profile-action="I MIEI DOCUMENTI"]');
      if(!authorized){
        current?.remove();
        const group=body.querySelector('.profile-action-group--services');
        if(group&&!group.querySelector('.menu-button'))group.remove();
        return;
      }
      if(current)return;
      const item=menuButton('I MIEI DOCUMENTI',
        personalArchiveConfigured()?'CEDOLINI · CU · DOCUMENTI PERSONALI. Visibili solo a te.':
          'CEDOLINO · CU · ALTRI DOCUMENTI. Solo i tuoi PDF pubblicati.',
        'pdf',()=>{
          const target=new URL('documenti/',import.meta.url);
          if(location.pathname.startsWith('/LTS-Registro-Viaggi/viaggi/'))target.pathname='/LTS-Registro-Viaggi/viaggi/documenti/';
          target.searchParams.set('from','profile');
          dialog.close();window.location.assign(target.href);
        });
      const existing=body.querySelector('.profile-action-group--services .profile-menu');
      if(existing)existing.prepend(item);
      else{
        const list=el('div',{class:'profile-menu profile-menu-rows'},item);
        const group=el('section',{class:'profile-action-group profile-action-group--services',
          'aria-label':'Accesso rapido'},
          el('div',{class:'profile-group-heading'},
            el('h3',{},'Accesso rapido'),
            el('p',{},'Le funzioni collegate al tuo account.')),list);
        const first=body.querySelector('.profile-action-group');
        if(first)first.before(group);else body.append(group);
      }
    };
    // Previously server-approved access is rendered synchronously, with
    // background refresh; no new network call for every opening of Profile.
    if(payrollProfileCached(accountOwner))showAuthorizedDocuments(true);
    else if(personalArchiveConfigured())showAuthorizedDocuments(true);
    void prefetchPayrollProfileAccess().then(showAuthorizedDocuments);
  }

  body.append(el('div',{class:'info-note',style:'margin-top:17px;margin-bottom:0'},icon('lock'),'Il PDF mensile contiene viaggi e servizi. Le tariffe e gli importi restano solo nell’app.'));
  body.append(el('p',{class:'subtle-footer'},store.usingAccount()
    ?'Registro dell’account verificato. I viaggi degli altri account non sono accessibili. Non condividere la password; conserva un backup prima di cambiare telefono.'
    :syncInfo.linked?'Dispositivi collegati allo stesso archivio. Le modifiche si sincronizzano quando l’app è aperta e connessa. Conserva un backup prima di cancellare i dati di Safari.':'Accesso libero del dispositivo, senza password. Puoi passare all’account autista senza trasferimenti automatici dei viaggi.'));
  if(user?.email)body.append(el('p',{class:'subtle-footer'},user.email));
 }
 if(required)first.input.focus();
}
function archiveSummary(value){
 const summary=value?.profile?{...value.profile,trips:value.trips.length,customers:value.customers.length,tariffs:value.tariffs.length}:value||{};
 return el('div',{class:'device-archive-summary'},el('strong',{},[summary.firstName,summary.lastName].filter(Boolean).join(' ')||'Autista da completare'),el('span',{},`${summary.trips||0} viaggi · ${summary.customers||0} clienti · ${summary.tariffs||0} tariffe`));
}
function deviceLinkDialog(){
 const {dialog,body}=modal('Collega dispositivi',{subtitle:'Usa lo stesso archivio su iPhone e Android. Il collegamento richiede un codice personale, senza creare un account.'});
 dialog.dataset.deviceLink='';
 dialog.addEventListener('close',()=>queueMicrotask(()=>{if((!state.profile.firstName||!state.profile.lastName)&&!document.querySelector('dialog[open]'))openProfile(true);}));
 const info=store.getSyncInfo();
 body.append(el('div',{class:'device-link-status'},icon(info.linked?'check':'lock'),info.linked?'Archivio condiviso attivo':'Questo dispositivo ha un archivio personale'));
 if(!runtimeConfig.deviceToken){
  body.append(el('p',{class:'profile-description'},'Per collegare i dispositivi apri LTS dall’indirizzo GitHub. Prima esporta un backup del registro presente in questa pagina.'),button('Esporta backup','secondary',downloadBackup,'download'),el('a',{class:'primary-button full',href:'https://pasqualemilano0-rgb.github.io/LTS-Registro-Viaggi/',style:'margin-top:16px'},'Apri LTS su GitHub'));return;
 }
 body.append(el('p',{class:'profile-description'},'1. Sul dispositivo con il tuo registro genera un codice. 2. Sull’altro dispositivo incollalo e controlla i dati prima di collegare. Non condividere il codice con altre persone.'));
 const error=el('div',{class:'form-error',role:'alert'});const generated=el('div',{class:'device-code-result'});
 const create=button('Genera codice','secondary',async()=>{
  create.disabled=true;error.textContent='';
  try{
   const result=await store.createDeviceLink();
   const code=el('input',{type:'text',readonly:true,value:result.code,autocapitalize:'none',spellcheck:'false','aria-label':'Codice da copiare',class:'device-code'});
   const copy=button('Copia codice','secondary',async()=>{try{await navigator.clipboard.writeText(result.code);copy.textContent='Codice copiato';}catch{code.focus();code.select();toast('Tieni premuto sul codice e scegli Copia.');}},'link');
   generated.replaceChildren(archiveSummary(result.summary),code,copy,el('p',{class:'field-hint'},`Codice monouso, valido fino alle ${new Intl.DateTimeFormat('it-IT',{hour:'2-digit',minute:'2-digit'}).format(new Date(result.expiresAt))}.`));
  }catch(err){error.textContent=err.message;}finally{create.disabled=false;}
 },'link');
 const form=el('form',{class:'device-link-form',novalidate:true});
 const input=el('input',{type:'text',name:'deviceLinkCode',autocapitalize:'none',autocomplete:'off',spellcheck:'false',maxlength:100,placeholder:'Incolla il codice','aria-label':'Codice dell’altro dispositivo'});
 const preview=el('div',{class:'device-link-preview'});const submit=el('button',{type:'submit',class:'primary-button full'},icon('link'),'Controlla codice');
 form.append(el('label',{class:'field'},el('span',{class:'field-label'},'Codice dell’altro dispositivo'),input),submit);
 input.addEventListener('input',()=>preview.replaceChildren());
 form.addEventListener('submit',async event=>{
  event.preventDefault();submit.disabled=true;error.textContent='';preview.replaceChildren();const code=input.value.trim();
  try{
   const result=await store.previewDeviceLink(code);
   if(result.alreadyLinked){preview.append(el('p',{class:'info-note'},'Questi dispositivi usano già lo stesso archivio. Premi Sincronizza adesso nel profilo per aggiornare i dati.'));return;}
   const selectedCode=code;
   const preference=el('select',{'aria-label':'Dati da preferire in caso di differenze'},el('option',{value:'remote'},'Preferisci il dispositivo che ha generato il codice'),el('option',{value:'local'},'Preferisci questo dispositivo'));
   preview.append(el('p',{class:'section-label'},'Archivio da collegare'),archiveSummary(result.summary),el('p',{class:'section-label',style:'margin-top:17px'},'Su questo dispositivo'),archiveSummary(state),el('p',{class:'profile-description'},'Viaggi, clienti e tariffe dei due archivi saranno uniti. I viaggi con identificativi diversi vengono mantenuti: controlla eventuali doppioni dopo il collegamento. La copia precedente resta conservata.'),el('label',{class:'field',style:'margin-top:16px'},el('span',{class:'field-label'},'Se lo stesso dato ha valori diversi'),preference),el('p',{class:'field-hint'},'La preferenza riguarda solo i dati diversi. Se lo stesso viaggio è presente con dati diversi, viene usata la versione scelta senza duplicarlo. Gli altri dati di entrambi i dispositivi restano conservati.'));
   const confirm=button('Collega e unisci','primary',async()=>{
    confirm.disabled=true;input.disabled=true;submit.disabled=true;error.textContent='';
    try{
     const record=await store.redeemDeviceLink(selectedCode,{prefer:preference.value,preview:result});
     state=D.validateState(record.state);user=record.user;dialog.close();render();
     toast(record.pending?'Dispositivi collegati. Unione conservata sul telefono: completa la sincronizzazione quando torni online.':'Dispositivi collegati: archivio condiviso aggiornato.',Boolean(record.pending));
    }catch(err){error.textContent=err.message;confirm.disabled=false;input.disabled=false;submit.disabled=false;}
   },'check',{class:'primary-button full',style:'margin-top:17px'});
   preview.append(confirm);
  }catch(err){error.textContent=err.message;}finally{submit.disabled=false;}
 });
 body.append(error,create,generated,el('div',{class:'profile-separator'}),form,preview,el('p',{class:'field-hint',style:'margin-top:20px'},'Le modifiche si aggiornano mentre l’app è aperta e connessa. Offline il telefono conserva i dati e li invia alla riconnessione.'));
}
function conflictComparison(copies,path){
 const read=(object,keys)=>keys.reduce((value,key)=>value&&Object.hasOwn(value,key)?value[key]:undefined,object);
 let label='Dato dell’archivio',local,remote,money=false;
 if(path.startsWith('profile.')){const key=path.slice(8);label=key==='firstName'?'Nome autista':'Cognome autista';local=copies.local.profile[key];remote=copies.remote.profile[key];}
 else if(path.startsWith('extraRates.')){const key=path.slice(11);label=D.SERVICES.find(service=>service.key===key)?.label||'Tariffa extra';local=copies.local.extraRates[key];remote=copies.remote.extraRates[key];money=true;}
 else for(const collection of ['customers','tariffs','trips']){
  const rows=[...copies.local[collection],...copies.remote[collection]];const row=rows.find(row=>path===`${collection}[${row.id}]`||path.startsWith(`${collection}[${row.id}].`));if(!row)continue;
  const prefix=`${collection}[${row.id}]`;const keys=path.slice(prefix.length).replace(/^\./,'').split('.').filter(Boolean);
  const localRow=copies.local[collection].find(value=>value.id===row.id),remoteRow=copies.remote[collection].find(value=>value.id===row.id);
  local=keys.length?read(localRow,keys):localRow;remote=keys.length?read(remoteRow,keys):remoteRow;money=keys.at(-1)==='cents'||keys.at(-1)?.endsWith('Cents')||keys[0]==='extraCents';
  label=collection==='customers'?`Cliente ${row.name}`:collection==='tariffs'?`Tariffa ${row.client} · ${row.city}`:`Viaggio ${formatDate(row.date)} · ${row.container}`;
  const labels={name:'Nome',city:'Località',address:'Indirizzo',vat:'Partita IVA',phone:'Telefono',client:'Cliente',container:'Container',date:'Data',note:'Nota del viaggio',adminNote:'Nota amministrazione',services:'Servizi',cents:'Importo',fareCents:'Trasferta',secondClient:'Cliente seconda presa',secondCity:'Località seconda presa',secondFareCents:'Seconda trasferta',sumPickupFares:'Modalità tariffa'};
  if(keys.length)label+=` · ${labels[keys.at(-1)]||D.SERVICES.find(service=>service.key===keys.at(-1))?.label||'Dettaglio'}`;break;
 }
 const display=value=>value===undefined?'Eliminato':value===null||value===''?'Non impostato':money&&typeof value==='number'?D.formatMoney(value):typeof value==='boolean'?(value?'Sì':'No'):Array.isArray(value)?value.map(key=>D.SERVICES.find(service=>service.key===key)?.label||key).join(', '):typeof value==='object'?`${value.container||value.name||value.client||'Dato presente'}${value.city?' · '+value.city:''}`:String(value);
 return el('div',{class:'device-conflict-value'},el('strong',{},label),el('span',{},'Questo dispositivo: ',el('b',{},display(local))),el('span',{},'Online: ',el('b',{},display(remote))));
}
async function syncConflictDialog(){
 const {dialog,body}=modal('Risolvi sincronizzazione',{subtitle:'Lo stesso dato è stato modificato su due dispositivi. Controlla le copie e scegli quali valori usare solo per le differenze.'});
 const error=el('div',{class:'form-error',role:'alert'});body.append(error);
 try{
  const copies=await store.inspectSyncConflict();
  body.append(el('p',{class:'section-label'},'Copia su questo dispositivo'),archiveSummary(copies.local),el('p',{class:'section-label',style:'margin-top:18px'},'Copia online'),archiveSummary(copies.remote));
  const fields=new Set((copies.paths||[]).map(path=>path.startsWith('profile')?'Profilo autista':path.startsWith('extraRates')?'Tariffe extra':path.startsWith('customers')?'Clienti':path.startsWith('tariffs')?'Tariffe':path.startsWith('trips')?'Viaggi':'Archivio'));
  if(fields.size)body.append(el('p',{class:'profile-description',style:'margin-top:16px'},`Dati da controllare: ${[...fields].join(', ')}.`));
  body.append(el('div',{class:'device-conflict-list'},(copies.paths||[]).slice(0,20).map(path=>conflictComparison(copies,path))));
  if((copies.paths||[]).length>20)body.append(el('p',{class:'field-hint'},`Sono presenti altre ${copies.paths.length-20} differenze. Esporta il backup prima di scegliere la versione da usare.`));
  body.append(button('Esporta copia di questo dispositivo','secondary',downloadBackup,'download',{class:'secondary-button full',style:'margin-top:18px'}));
  const select=el('select',{'aria-label':'Valori da usare per le differenze'},el('option',{value:'remote'},'Usa i valori online'),el('option',{value:'local'},'Usa i valori di questo dispositivo'));
  body.append(el('label',{class:'field',style:'margin-top:18px'},el('span',{class:'field-label'},'Per i dati modificati da entrambi'),select),el('p',{class:'field-hint'},'Le modifiche senza conflitto si uniscono. Prima di confermare puoi esportare una copia di sicurezza.'));
  const confirm=button('Conferma e sincronizza','primary',async()=>{confirm.disabled=true;error.textContent='';try{const record=await store.resolveSyncConflict(select.value,copies.revision);state=D.validateState(record.state);user=record.user;dialog.close();render();toast('Modifiche unite e sincronizzate.');}catch(err){error.textContent=err.message;confirm.disabled=false;}},'check',{class:'primary-button full',style:'margin-top:18px'});
  body.append(confirm);
 }catch(err){error.textContent=err.message;}
}
function menuButton(title,description,ico,handler){return el('button',{type:'button',class:'menu-button','data-profile-action':title,on:{click:handler}},icon(ico),el('span',{},title==='I MIEI DOCUMENTI'?'I miei documenti':title,el('small',{},description)),el('span',{class:'menu-arrow'},title==='I MIEI DOCUMENTI'?icon('chevron'):'›'));}
function downloadBlob(blob,fileName){const url=URL.createObjectURL(blob);const anchor=el('a',{href:url,download:fileName});document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
async function downloadBackup(){
 try{
  const text=D.exportBackup(state);const fileName=`LTS-Backup-${today()}.json`;const blob=new Blob([text],{type:'application/json'});const file=new File([blob],fileName,{type:'application/json'});
  if(navigator.canShare?.({files:[file]})&&navigator.share){await navigator.share({files:[file],title:'Backup LTS Registro Viaggi'});}else downloadBlob(blob,fileName);
  toast('Backup pronto. Conservalo in una cartella sicura.');
 }catch(err){if(err.name!=='AbortError')toast(err.message||'Impossibile esportare il backup.',true);}
}
function downloadAndroidBackup(){
 const {dialog,body}=modal('Esporta per Android',{subtitle:'Trasferisce profilo, viaggi, clienti e tariffe nell’app Android tramite un file ZIP.'});
 const reminders=el('input',{type:'checkbox',name:'androidReminders'});const error=el('div',{class:'form-error',role:'alert'});
 body.append(el('label',{class:'export-reminders'},reminders,el('span',{},'Attiva i promemoria su Android',el('small',{},'14:00, 18:00 e fine mese. La scelta verrà applicata quando ripristini lo ZIP su Android.'))),error);
 const confirm=button('Esporta ZIP','primary',async()=>{confirm.disabled=true;error.textContent='';try{await exportAndroidFile(reminders.checked);dialog.close();}catch(err){if(err.name!=='AbortError')error.textContent=err.message||'Impossibile esportare il backup Android.';confirm.disabled=false;}});
 body.append(el('div',{class:'dialog-actions'},button('Annulla','secondary',()=>dialog.close()),confirm));
}
async function exportAndroidFile(remindersEnabled){
 try{
  if(!state.profile.firstName||!state.profile.lastName)throw new Error('Completa prima nome e cognome nel profilo.');
  const {exportAndroidBackup}=await import('/LTS-Registro-Viaggi/shared/android-backup-export.mjs');const bytes=await exportAndroidBackup(state,{remindersEnabled});const fileName=`LTS-Backup-Android-${today()}.zip`;const blob=new Blob([bytes],{type:'application/zip'});const file=new File([blob],fileName,{type:'application/zip'});
  if(navigator.canShare?.({files:[file]})&&navigator.share)await navigator.share({files:[file],title:'Backup LTS per Android'});else downloadBlob(blob,fileName);
  toast('ZIP pronto: importalo dal profilo dell’app Android.');
 }catch(err){throw err;}
}
async function importFile(file){
 try{
  if(file.size>32*1024*1024)throw new Error('Il backup supera il limite di 32 MB.');
  let imported;
  if(/\.zip$/i.test(file.name)||file.type==='application/zip'){const module=await import('/LTS-Registro-Viaggi/shared/android-backup.mjs');imported=await module.readAndroidBackup(file);}else imported=D.importBackup(await file.text());
  imported=D.validateState(imported);
  if(!store.usingAccount()||!accountAccess.isVerified())
    throw new Error('Accedi con le tue credenziali prima di importare un backup.');
  const previous=D.validateState(state);
  const originalFingerprint=JSON.stringify(previous);
  let preview=null,conflicts=[];
  try{preview=unionStates(previous,imported,{prefer:null});}
  catch(err){
    if(!(err instanceof SyncConflictError)||!Array.isArray(err.paths)||!err.paths.length)
      throw new Error('Non è possibile costruire un’unione sicura: '+(err.message||'archivio non compatibile')+'. Le copie originali restano intatte.');
    conflicts=[...new Set(err.paths)];
  }
  const details=conflicts.map(path=>{
    const info=describeBackupConflict(path,previous,imported);
    if(!info)throw new Error('Differenza non riconosciuta: '+path+'. Nessun dato è stato modificato. Conserva i backup e richiedi assistenza.');
    return {path,...info};
  });
  const summary=data=>data.trips.length+' viaggi, '+data.customers.length+' clienti, '+data.tariffs.length+' tariffe';
  const {dialog,body}=modal(conflicts.length?'Risolvi conflitti del backup':'Unisci backup senza perdere dati',
    {subtitle:conflicts.length?'Scegli quale valore conservare per ogni differenza. Nessun viaggio verrà eliminato automaticamente.':'I dati del file vengono aggiunti al tuo account. I dati già presenti non saranno sostituiti e il file originale resterà intatto.'});
  const error=el('p',{class:'form-error',role:'alert'});
  const choices=Object.create(null);
  const after=el('p',{class:'field-hint backup-merge-preview'},
    preview?'Dopo l’unione: '+summary(preview):'Dopo l’unione: risolvi prima tutte le differenze.');
  body.append(el('p',{class:'field-hint'},'Registro attuale: '+summary(previous)),
    el('p',{class:'field-hint'},'Backup scelto: '+summary(imported)),after);
  const selects=[];
  if(details.length){
    body.append(el('p',{class:'info-note'},'Tutti i dati attuali e quelli del backup sono mostrati per il confronto. Scegli per ogni riga: il salvataggio sarà possibile solo quando tutte le differenze saranno risolte.'));
    const conflictsList=el('div',{class:'backup-conflicts','aria-label':'Differenze tra registro e backup'});
    for(const item of details){
      const field=el('div',{class:'backup-conflict-item'});
      field.append(el('strong',{},item.title),
        el('p',{},el('b',{},'Registro attuale: '),item.current),
        el('p',{},el('b',{},'Backup: '),item.backup));
      const input=el('select',{class:'backup-conflict-select','aria-label':'Scelta per '+item.title});
      input.append(el('option',{value:''},'Seleziona cosa conservare'),
        el('option',{value:'remote'},'Mantieni valore del registro attuale'),
        el('option',{value:'local'},'Usa valore del backup'));
      if(item.allowBoth)input.append(el('option',{value:'both'},'Conserva entrambi: sono due viaggi diversi'));
      input.addEventListener('change',()=>{
        if(input.value)choices[item.path]=input.value;else delete choices[item.path];
        refreshPreview();
      });
      selects.push(input);
      field.append(input);
      if(item.allowBoth)field.append(el('p',{class:'field-hint'},'Conserva entrambi solo se data, cliente o percorso identificano viaggi realmente distinti. Altrimenti rischi doppie tariffe.'));
      conflictsList.append(field);
    }
    body.append(conflictsList);
  }
  const acknowledge=el('input',{type:'checkbox','aria-label':'Ho verificato e conservato il backup attuale'});
  let backupStarted=false;
  const confirm=button('Unisci i due registri','primary',async()=>{
    if(!acknowledge.checked||!backupStarted){error.textContent='Prima scarica e conserva il backup del registro attuale.';return;}
    if(selects.some(input=>!input.value)){error.textContent='Completa tutte le scelte prima di continuare.';return;}
    if(!window.confirm('Confermi che il backup appartiene al tuo account e hai controllato tutte le differenze? I dati attuali e la copia ZIP originale resteranno conservati.'))return;
    confirm.disabled=true;error.textContent='';
    try{
      await accountAccess.verifySession();
      if(JSON.stringify(D.validateState(state))!==originalFingerprint)
        throw new Error('Il registro è cambiato durante l’anteprima. Riapri Importa backup per evitare di perdere modifiche.');
      const combined=unionStates(D.validateState(state),imported,{prefer:null,choices});
      await persist(combined);
      draft=newDraft();draftBaselineDate=draft.date;editingId=null;editFromRegister=false;editingBaseline=null;
      month=state.trips.length?D.sortTrips(state.trips)[0].date.slice(0,7):today().slice(0,7);
      dialog.close();navigate('register');
      toast('Backup unito. Verifica viaggi, clienti e tariffe dopo la sincronizzazione.');
      if(!state.profile.firstName||!state.profile.lastName)openProfile(true);
    }catch(e){error.textContent=e.message||'Unione non riuscita: i dati precedenti sono conservati.';confirm.disabled=false;}
  });
  const refreshPreview=()=>{
    const missing=selects.filter(input=>!input.value).length;
    if(missing){
      preview=null;after.textContent='Dopo l’unione: '+missing+' scelte ancora da completare.';error.textContent='';
    }else{
      try{
        preview=unionStates(previous,imported,{prefer:null,choices});
        after.textContent='Dopo l’unione: '+summary(preview);
        error.textContent='';
      }catch(e){
        preview=null;after.textContent='L’unione non è ancora sicura.';
        error.textContent=e.message||'Controlla le scelte.';
      }
    }
    confirm.disabled=!(preview&&acknowledge.checked&&backupStarted);
  };
  confirm.disabled=true;
  const backupButton=button('1. Scarica backup del registro attuale','secondary',()=>{
    try{
      downloadBlob(new Blob([D.exportBackup(previous)],{type:'application/json'}),'LTS-Backup-Prima-Unione-'+today()+'.json');
      backupStarted=true;
      refreshPreview();
      error.textContent='Controlla che il backup sia stato salvato sul telefono prima di procedere.';
    }catch(e){error.textContent=e.message||'Impossibile esportare il registro attuale.';}
  },'download');
  acknowledge.addEventListener('change',refreshPreview);
  body.append(error,backupButton,
    el('label',{class:'export-reminders'},acknowledge,
      el('span',{},'Ho controllato che il backup del registro attuale sia salvato e conservo anche il file da importare.')),
    confirm,button('Annulla','text',()=>dialog.close()));
  refreshPreview();
 }catch(err){toast(err.message||'Il backup non può essere letto.',true);}
}
async function startInstall(){
 if(isInstalled()){toast('LTS è già aperta come app.');return;}
 if(installPrompt&&location.pathname.startsWith('/LTS-Registro-Viaggi/viaggi/')){
  const prompt=installPrompt;installPrompt=null;
  try{await prompt.prompt();const choice=await prompt.userChoice;if(choice?.outcome==='accepted')return;}catch{}
 }
 installDialog();
}
function installDialog(){
 if(document.querySelector('[data-install-dialog]'))return;
 const apple=isAppleMobile();
 const {dialog,body}=modal('Installa LTS',{subtitle:apple?'Aggiungi il registro alla schermata Home del tuo iPhone.':'Tieni il tuo registro a portata di mano, sulla schermata Home.'});dialog.dataset.installDialog='';
 body.prepend(el('img',{class:'install-app-icon',src:'/LTS-Registro-Viaggi/assets/apple-touch-icon.png',alt:'LTS Registro Viaggi',width:76,height:76}));
 const steps=el('ol',{class:'install-guide'});
 if(apple){
  steps.append(el('li',{},el('div',{},el('strong',{},'Apri questa pagina in Safari'),el('p',{},'Se stai usando il browser interno di un’altra app, copia il link qui sotto e aprilo direttamente in Safari.'))),el('li',{},el('div',{},el('strong',{},icon('share'),'Tocca Condividi'),el('p',{},'Cerca il quadrato con la freccia verso l’alto. Può essere nel menu di Safari.'))),el('li',{},el('div',{},el('strong',{},'Aggiungi alla schermata Home'),el('p',{},'Se compare “Apri come app web”, attivalo. Poi premi “Aggiungi”.'))));
  body.append(steps,el('div',{class:'info-note'},icon('info'),'La conferma finale si fa nel menu di Safari. Se manca la voce, scorri fino a “Modifica azioni”.'));
 }else{
  steps.append(el('li',{},el('div',{},el('strong',{},'Apri il menu del browser'),el('p',{},'Su telefono cerca il pulsante ⋮ o il menu Condividi.'))),el('li',{},el('div',{},el('strong',{},'Scegli “Installa app”'),el('p',{},'Può chiamarsi anche “Aggiungi alla schermata Home”. Su iPhone usa Condividi in Safari.'))),el('li',{},el('div',{},el('strong',{},'Conferma l’aggiunta'),el('p',{},'Apri LTS dalla nuova icona sul telefono.'))));body.append(steps);
 }
 const url=new URL('viaggi/',import.meta.url).href;
 if(!location.pathname.startsWith('/LTS-Registro-Viaggi/viaggi/'))body.append(el('a',{href:url,class:'primary-button full'},'Apri la pagina dedicata per installare LTS Viaggi'));
 const link=el('input',{type:'url',value:url,readonly:true,'aria-label':'Link dell’app LTS',class:'install-url'});
 const copy=button('Copia link','secondary',async()=>{try{if(!navigator.clipboard?.writeText)throw new Error();await navigator.clipboard.writeText(url);copy.textContent='Link copiato';}catch{link.focus();link.select();toast('Tieni premuto sul link e scegli Copia.');}},'link');
 body.append(el('div',{class:'install-link'},link,copy),button('Torna al registro','text',()=>dialog.close(),null,{class:'text-button full'}));
}
/**
 * Login is opt-in for existing device archives. Logging into Supabase never
 * copies or reassigns their records. Users can explicitly export/import a ZIP.
 */
function accountLoginFields({fromGate=false,initialPhone=''}={}){
  const form=el('form',{class:`panel form-panel account-login-form${fromGate?' account-login-form-gate':''}`,novalidate:true});
  const error=el('p',{class:'form-error',role:'alert','aria-live':'assertive'});
  const prefix=fromGate?'accesso-gate':'accesso-dialogo';
  const tel=el('input',{id:prefix+'-telefono',type:'tel',name:'phone',inputmode:'tel',autocomplete:'username',
    placeholder:'+39 3XX XXX XXXX',required:true,maxlength:40,value:initialPhone,'aria-label':'Numero di cellulare'});
  const pass=el('input',{id:prefix+'-password',type:'password',name:'password',autocomplete:'current-password',
    placeholder:'Inserisci la password',required:true,maxlength:256,'aria-label':'Password'});
  const visibility=el('button',{type:'button',class:'account-password-toggle',
    'aria-label':'Mostra password','aria-controls':pass.id,'aria-pressed':'false'},'Mostra');
  visibility.addEventListener('click',()=>{
    const showing=pass.type==='password';
    pass.type=showing?'text':'password';
    visibility.textContent=showing?'Nascondi':'Mostra';
    visibility.setAttribute('aria-label',showing?'Nascondi password':'Mostra password');
    visibility.setAttribute('aria-pressed',String(showing));
    pass.focus({preventScroll:true});
  });
  const submit=el('button',{type:'submit',class:'primary-button full account-submit'},icon('lock'),'Accedi al registro',icon('arrow'));
  const number=el('div',{class:'field'},
    el('label',{class:'field-label',for:tel.id},'Numero di cellulare'),
    el('div',{class:'account-input-wrap'},el('span',{class:'account-input-icon'},icon('phone')),tel),
    el('p',{class:'field-hint'},'Per i numeri italiani puoi scrivere 3XXXXXXXXX: +39 viene aggiunto automaticamente.'));
  const password=el('div',{class:'field'},
    el('label',{class:'field-label',for:pass.id},'Password'),
    el('div',{class:'account-input-wrap account-password-wrap'},el('span',{class:'account-input-icon'},icon('lock')),pass,visibility));
  const note=el('div',{class:'account-security-note'},icon('info'),
    el('p',{},'L’account deve essere attivato dall’amministratore. Non inviare la password tramite chat.'));
  const activate=button('Attiva account','text',showDriverActivation,'users',
    {class:'text-button account-help-link'});
  const recover=button('Recupera password','text',()=>{
   if(!fromGate)form.closest('dialog')?.close();
   showDriverPasswordRecovery(tel.value);
  },'lock',{class:'text-button account-help-link account-recovery-link'});
  form.append(error,number,password,submit,note,
    el('div',{class:'account-help-actions'},activate,recover));
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if(busy)return;
    error.textContent='';busy=true;submit.disabled=true;
    try{
      if(!fromGate&&(store.getSyncInfo().pending||store.getSyncInfo().conflict))
        throw new Error('Sincronizza prima le modifiche dell’archivio dispositivo oppure esporta un backup.');
      let phone=tel.value.trim();
      if(/^3\\d{9}$/.test(phone))phone='+39'+phone;
      if(manualRegisterEntry&&accountAccess.hasSession())
        throw new Error('Chiudi esplicitamente la sessione precedente prima di cambiare account.');
      const logged=await accountAccess.login(phone,pass.value);
      pass.value='';
      if(!completeManualRegisterEntry(logged)){
        renderAccountGate('Per accedere al Registro Viaggi serve un account autista. Torna al Control Center oppure esci e cambia account.');
        return;
      }
      if(logged.role==='admin'&&logged.mfa_enrolled&&!logged.mfa_verified){
        renderAccountGate('Per completare la verifica amministratore, apri separatamente LTS Admin. Per cambiare account, usa Esci e cambia account.');
        return;
      }
      if(logged.role==='driver'&&!logged.remembered)
        toast('Accesso riuscito. Questo browser non consente di ricordare la sessione.',true);
      document.querySelectorAll('dialog[open]').forEach(node=>node.close());
      busy=false;submit.disabled=false;
      await initialize();
      return;
    }catch(err){
      error.textContent=err.message||'Impossibile accedere. Riprova.';
      pass.value='';
    }finally{busy=false;submit.disabled=false;}
  });
  return form;
}
function showAccountLogin(initialPhone=''){
  if(!accountAccess.isEnabled())return;
  const {body}=modal('Accesso autisti',{
    subtitle:'Apri soltanto i viaggi del tuo account. L’archivio dispositivo precedente non viene cancellato né importato automaticamente.'});
  body.append(accountLoginFields({initialPhone}),el('p',{class:'field-hint'},
    'Se devi recuperare viaggi precedenti, esportali prima dall’archivio dispositivo. Dopo il login usa Importa backup e conferma.'));
}

/** Recovery for drivers uses the existing admin-issued one-time reset code.
 * The original account UID and all personal trips remain unchanged. */
function showDriverPasswordRecovery(initialPhone=''){
 const {dialog,body}=modal('Recupera password autista',{
  subtitle:'Chiedi all’amministratore LTS un codice di ripristino, poi inseriscilo per scegliere una nuova password.'});
 const form=el('form',{class:'panel form-panel account-driver-recovery-form',novalidate:true});
 const error=el('p',{class:'form-error',role:'alert','aria-live':'assertive'});
 const phone=el('input',{id:'recover-phone',type:'tel',inputmode:'tel',autocomplete:'username',
  placeholder:'3XXXXXXXXX',value:initialPhone,maxlength:40,required:true});
 const code=el('input',{id:'recover-code',type:'text',autocomplete:'off',autocapitalize:'none',
  spellcheck:false,maxlength:43,required:true,placeholder:'Codice privato di 43 caratteri'});
 const pass=el('input',{id:'recover-password',type:'password',autocomplete:'new-password',
  minlength:12,maxlength:128,required:true,placeholder:'Nuova password'});
 const confirm=el('input',{id:'recover-confirm',type:'password',autocomplete:'new-password',
  minlength:12,maxlength:128,required:true,placeholder:'Ripeti nuova password'});
 const field=(label,input)=>el('div',{class:'field account-recovery-field'},
  el('label',{class:'field-label',for:input.id},label),input);
 const submit=el('button',{type:'submit',class:'primary-button full'},icon('lock'),'Reimposta password');
 const help=el('div',{class:'info-note account-driver-recovery-help'},icon('info'),
  el('span',{},'L’amministratore usa Autisti → Ripristina password. Il codice è monouso e dura 24 ore; non arriva automaticamente via SMS.'));
 form.append(error,field('Numero di cellulare',phone),field('Codice di ripristino',code),
  field('Nuova password (almeno 12 caratteri)',pass),field('Conferma password',confirm),submit,help);
 form.addEventListener('submit',async event=>{
  event.preventDefault();if(submit.disabled)return;
  error.textContent='';
  const number=phone.value.trim(),secret=code.value.trim(),newPass=pass.value;
  if(!(/^3\d{9}$/.test(number)||/^\+[1-9]\d{7,14}$/.test(number))){
   error.textContent='Inserisci il numero di cellulare, con +39 se necessario.';phone.focus();return;
  }
  if(!/^[A-Za-z0-9_-]{43}$/.test(secret)){
   error.textContent='Copia interamente il codice di ripristino di 43 caratteri.';code.focus();return;
  }
  if(newPass.length<12||newPass.length>128||newPass.trim()!==newPass||
    /[\u0000-\u001f\u007f]/.test(newPass)||!/[A-Za-z]/.test(newPass)||!/\d/.test(newPass)){
   error.textContent='Scegli 12–128 caratteri, con lettere e numeri, senza spazi iniziali o finali.';pass.focus();return;
  }
  if(newPass!==confirm.value){
   error.textContent='Le password non coincidono.';confirm.focus();return;
  }
  submit.disabled=true;
  try{
   const result=await accountAccess.recoverDriverPassword({phone:number,code:secret,password:newPass});
   if(result?.ok!==true)throw new Error('Ripristino non confermato. Richiedi assistenza.');
   const signInPhone=/^3\d{9}$/.test(number)?'+39'+number:number;
   form.replaceChildren(
    el('section',{class:'account-driver-recovery-success',role:'status','aria-live':'polite'},
     el('span',{class:'account-driver-recovery-check','aria-hidden':'true'},icon('check')),
     el('h3',{},'Password aggiornata'),
     el('p',{},'Ora puoi accedere con la nuova password. Il tuo account e i viaggi già registrati restano conservati.')),
    button('Torna all’accesso','primary',()=>{
      dialog.close();
      const gate=root.querySelector('#accesso-gate-telefono');
      if(gate){gate.value=signInPhone;gate.focus({preventScroll:true});}
      else showAccountLogin(signInPhone);
    },'log-in',{class:'primary-button full'}));
  }catch(err){
   error.textContent=err?.message||'Ripristino non riuscito. Controlla il codice o chiedine uno nuovo.';
  }finally{
   pass.value='';confirm.value='';submit.disabled=false;
  }
 });
 body.append(form);phone.focus({preventScroll:true});
}

/** Success is announced only after the onboarding endpoint confirms redemption. */
function showActivationOpening(){
 const overlay=el('div',{class:'activation-feedback-layer',role:'status','aria-live':'polite'},
   el('section',{class:'activation-feedback-card','aria-label':'Conferma attivazione account'},
     el('span',{class:'activation-feedback-check','aria-hidden':'true'},icon('check')),
     el('p',{class:'activation-feedback-eyebrow'},'ACCESSO AUTISTI LTS'),
     el('h2',{},'Account attivato!'),
     el('p',{class:'activation-feedback-message'},'Attivazione confermata. Sto aprendo il tuo Registro Viaggi in sicurezza…'),
     el('span',{class:'activation-feedback-progress','aria-hidden':'true'})));
 document.body.append(overlay);
 return {
  close:()=>overlay.remove(),
  manualAccess:()=>{
   overlay.setAttribute('role','alert');
   const card=overlay.querySelector('.activation-feedback-card');
   card.querySelector('.activation-feedback-progress')?.remove();
   card.querySelector('.activation-feedback-message').textContent=
     'Account attivato correttamente. Non è stato possibile aprire automaticamente il registro. Accedi con il tuo numero e la password appena scelta.';
   card.append(button('Accedi al Registro Viaggi','primary',()=>{
     overlay.remove();renderAccountGate();
     root.querySelector('input[name="phone"]')?.focus();
   },'arrow',{class:'primary-button full activation-feedback-action'}));
  }
 };
}
function showDriverActivation(){
 const {dialog,body}=modal('Attiva o ripristina il tuo account',{
   subtitle:'Per la prima attivazione o il reinserimento dello stesso autista, usa il codice ricevuto privatamente dall’amministratore. Il codice dura 24 ore e si usa una sola volta.'});
 const form=el('form',{class:'panel form-panel',novalidate:true});
 const error=el('p',{class:'form-error',role:'alert'});
 const phone=el('input',{type:'tel',autocomplete:'tel',inputmode:'tel',placeholder:'3XXXXXXXXX',maxlength:40,required:true,'aria-label':'Numero di cellulare'});
 const code=el('input',{type:'text',autocomplete:'off',autocapitalize:'none',spellcheck:false,maxlength:80,required:true,'aria-label':'Codice invito'});
 const password=el('input',{type:'password',autocomplete:'new-password',minlength:12,maxlength:128,required:true,'aria-label':'Crea password'});
 const confirm=el('input',{type:'password',autocomplete:'new-password',minlength:12,maxlength:128,required:true,'aria-label':'Ripeti password'});
 const submit=el('button',{type:'submit',class:'primary-button full'},'Attiva account');
 const fieldNode=(label,node)=>el('div',{class:'field'},el('label',{class:'field-label'},label),node);
 const existingNote=el('div',{class:'info-note account-activation-existing'},icon('info'),
   el('span',{},'Stesso autista già registrato? Non serve creare un altro account. Se devi ripristinare la password, usa lo stesso numero e il codice di reinserimento fornito dall’amministratore. I tuoi viaggi restano collegati all’account originale.'));
 form.append(existingNote,error,fieldNode('Numero di telefono (+39 automatico)',phone),
   fieldNode('Codice invito monouso',code),fieldNode('Scegli la password (almeno 12 caratteri, lettere e numeri)',password),
   fieldNode('Conferma password',confirm),submit,
   el('p',{class:'field-hint'},'La password viene inviata via HTTPS a Supabase Auth. Non è visibile all’amministratore e non viene memorizzata nel registro. Il codice invito non costituisce una verifica SMS.'));
 form.addEventListener('submit',async e=>{
   e.preventDefault();error.textContent='';
   if(password.value!==confirm.value){error.textContent='Le password non coincidono.';return;}
   if(password.value.length<12||!/[A-Za-z]/.test(password.value)||!/\d/.test(password.value)){
     error.textContent='Usa almeno 12 caratteri, con lettere e numeri.';return;
   }
   submit.disabled=true;
   try{
     const activationPhone=phone.value.trim();
     const currentPassword=password.value; // In-memory only; never saved or logged.
     await accountAccess.activateDriverInvitation({
       phone:activationPhone,code:code.value.trim(),password:currentPassword
     });
     password.value='';confirm.value='';code.value='';
     dialog.close();
     const feedback=showActivationOpening();
     try{
       // An invitation redemption is not itself an authenticated session.
       const signInPhone=/^3\d{9}$/.test(activationPhone)?'+39'+activationPhone:activationPhone;
       const logged=await accountAccess.login(signInPhone,currentPassword);
       if(logged.role!=='driver'||!accountAccess.isVerified()){
         accountAccess.signOut();
         throw new Error('Identità autista non verificata.');
       }
       if(!completeManualRegisterEntry(logged))throw new Error('Identità autista non verificata.');
       tab='register';month=today().slice(0,7);
       activationFirstOpen=true;activationWelcome=true;
       await initialize();
       activationFirstOpen=false;
       if(!accountAccess.isVerified()||!store.usingAccount()||!root.querySelector('.app-frame'))
         throw new Error('Registro personale non disponibile.');
       feedback.close();
       if(!logged.remembered)
         toast('Registro aperto. Il browser potrebbe richiedere un nuovo accesso dopo la chiusura.',true);
     }catch(openError){
       // The account is active, but no register is claimed open after failure.
       activationFirstOpen=false;activationWelcome=false;
       feedback.manualAccess();
     }
   }catch(err){
     // New and already-registered drivers must both reject breached passwords.
     // Server checks a breach before claiming the one-time invitation/reset code.
     const message=err?.message||'Operazione non riuscita. Chiedi aiuto all’amministratore.';
     error.textContent=/Password già presente in violazioni note/i.test(message)
       ?'Questa password risulta compromessa. Anche se sei lo stesso autista, scegline una nuova. Il codice non è stato utilizzato e i viaggi sono conservati.'
       :message;
   }
   finally{password.value='';confirm.value='';submit.disabled=false;}
 });
 body.append(form,el('div',{class:'account-activation-help'},
   el('p',{class:'field-hint'},'Se ricordi la password del tuo account già attivo, accedi direttamente. Per ripristinarla chiedi un codice all’amministratore.'),
   button('Torna all’accesso','text',()=>{dialog.close();showAccountLogin();},'log-in')));
 phone.focus();
}
function showDriverAdmin(){
 if(!store.usingAccount()||accountAccess.getRole()!=='admin'||!accountAccess.isVerified()){
   toast('Accedi prima come amministratore.',true);return;
 }
 const {dialog,body}=modal('Gestisci autisti',{
   subtitle:'Puoi rimuovere anche gli autisti già attivati. L’accesso viene bloccato, ma lo stesso numero, account e tutti i viaggi restano recuperabili dal reinserimento.'});
 const form=el('form',{class:'panel form-panel',novalidate:true});
 const error=el('p',{class:'form-error',role:'alert'});
 const first=el('input',{type:'text',autocomplete:'off',maxlength:80,required:true,'aria-label':'Nome'});
 const last=el('input',{type:'text',autocomplete:'off',maxlength:80,required:true,'aria-label':'Cognome'});
 const phone=el('input',{type:'tel',autocomplete:'off',inputmode:'tel',maxlength:40,required:true,placeholder:'3XXXXXXXXX','aria-label':'Cellulare autista'});
 const submit=el('button',{type:'submit',class:'primary-button full'},'Genera invito');
 const fieldNode=(label,node)=>el('div',{class:'field'},el('label',{class:'field-label'},label),node);
 form.append(error,fieldNode('Nome autista',first),fieldNode('Cognome autista',last),
   fieldNode('Telefono (+39 automatico)',phone),submit);
 form.append(button('Reinserisci account rimosso','secondary',async()=>{
   error.textContent='';result.hidden=true;
   if(!first.value.trim()||!last.value.trim()||!phone.value.trim()){
     error.textContent='Inserisci nome, cognome e lo stesso numero di telefono dell’account rimosso.';return;
   }
   if(!window.confirm('Reinserire l’account già attivato per '+phone.value.trim()+'? L’accesso con la password precedente sarà riabilitato e tutti i viaggi resteranno collegati allo stesso account.'))return;
   try{
     const restored=await accountAccess.manageDrivers('reinsert-activated',{
       phone:phone.value.trim(),firstName:first.value.trim(),lastName:last.value.trim()});
     result.replaceChildren(el('strong',{},'Autista reinserito: '+restored.phone),
       el('p',{class:'field-hint'},'Lo stesso account e i viaggi sono stati conservati. L’autista può accedere con la password precedente.'));
     result.hidden=false;first.value='';last.value='';phone.value='';await updateList();
   }catch(err){error.textContent=err.message||'Reinserimento non riuscito.';}
 }));
 const result=el('div',{class:'panel',hidden:true});
 const roster=el('div',{class:'driver-management-list'});
 const listError=el('p',{class:'form-error',role:'alert'});
 async function updateList(){
   listError.textContent='';roster.replaceChildren(el('p',{class:'field-hint'},'Caricamento autisti…'));
   try{
     const info=await accountAccess.manageDrivers('list');
     const entries=Array.isArray(info?.drivers)?info.drivers:[];
     const labels={active:'Attivo',disabled:'Disattivato',invited:'Invito in attesa',pending:'Da invitare',
       expired:'Invito scaduto',processing:'Attivazione in corso',revoked:'Invito annullato',completed:'Attivato',
       resetting:'Ripristino credenziali in attesa'};
     roster.replaceChildren();
     if(!entries.length)roster.append(el('p',{class:'field-hint'},'Nessun autista ancora inserito.'));
     for(const entry of entries){
       const item=el('div',{class:'panel'},
         el('strong',{},[entry.firstName,entry.lastName].filter(Boolean).join(' ')||'Autista'),
         el('p',{class:'field-hint'},entry.phone+' · '+(labels[entry.status]||'Da verificare')));
       if(['active','disabled'].includes(entry.status)){
         const enabled=entry.status==='disabled';
         item.append(button(enabled?'Riattiva':'Disattiva','secondary',async()=>{
           if(!window.confirm((enabled?'Riattivare':'Disattivare')+' il login di '+entry.phone+'?'))return;
           try{await accountAccess.manageDrivers('set-access',{phone:entry.phone,enabled});toast('Accesso aggiornato.');await updateList();}
           catch(err){listError.textContent=err.message;}
         }));
         // Credential recovery preserves the original Supabase user_id,
         // personal archive and Android backup, unlike deleting the Auth user.
         item.append(button('Reinserisci credenziali','secondary',async()=>{
           if(!window.confirm('Reinserire le credenziali di '+entry.phone+'? Il vecchio accesso sarà sospeso subito. L’autista userà un nuovo codice e sceglierà una nuova password. Il suo account e tutti i viaggi resteranno conservati. Continuare?'))return;
           try{
             const issued=await accountAccess.manageDrivers('issue-reset',{phone:entry.phone});
             const code=el('input',{type:'text',readonly:true,value:issued.code,
               autocomplete:'off',spellcheck:false,'aria-label':'Codice privato di ripristino'});
             result.replaceChildren(
               el('strong',{},'Nuovo codice per reinserire '+entry.phone),
               el('p',{class:'field-hint'},'Accesso sospeso. Nessun viaggio eliminato. Consegna questo codice privatamente: scade fra 24 ore.'),
               code,button('Copia codice','secondary',async()=>{
                 try{await navigator.clipboard.writeText(issued.code);toast('Codice copiato.');}
                 catch{code.focus();code.select();toast('Seleziona e copia il codice.');}
               }),
               el('p',{class:'field-hint'},'L’autista apre LTS → Recupera password, inserisce lo stesso numero, il nuovo codice e una password nuova. Il registro esistente resta collegato.'));
             result.hidden=false;
             await updateList();
             result.scrollIntoView({behavior:'smooth',block:'center'});
           }catch(err){listError.textContent=err.message||'Impossibile avviare il ripristino.';}
         }));
       }else if(entry.status==='resetting'){
         item.append(el('p',{class:'field-hint'},'Codice di reinserimento già emesso. Se è stato smarrito, annullalo e genera un nuovo codice. L’account resta sospeso fino al completamento.'));
         item.append(button('Annulla ripristino','secondary',async()=>{
           if(!window.confirm('Annullare il ripristino per '+entry.phone+'? L’account resterà disattivato finché non lo riattivi.'))return;
           try{
             await accountAccess.manageDrivers('revoke-reset',{phone:entry.phone});
             toast('Codice annullato; account ancora disattivato.');
             await updateList();
           }catch(err){listError.textContent=err.message||'Impossibile annullare il ripristino.';}
         }));
       }else if(['invited','processing'].includes(entry.status)){
         item.append(button(entry.status==='processing'?'Annulla attivazione':'Annulla invito','secondary',async()=>{
           if(!window.confirm('Annullare il codice di attivazione per '+entry.phone+'? Un’attivazione in corso verrà interrotta.'))return;
           try{await accountAccess.manageDrivers('revoke-invite',{phone:entry.phone});await updateList();}
           catch(err){listError.textContent=err.message;}
         }));
       }else if(['pending','expired','revoked'].includes(entry.status)){
         item.append(button(entry.status==='pending'?'Genera invito':'Rigenera invito','secondary',()=>{
           if(submit.disabled)return;
           first.value=entry.firstName||'';
           last.value=entry.lastName||'';
           phone.value=entry.phone||'';
           if(!first.value.trim()||!last.value.trim()||!phone.value.trim()){
             listError.textContent='Completa i dati dell’autista nel modulo in alto.';
             form.scrollIntoView({block:'start'});
             return;
           }
           // The visible click runs the same verified admin action as the form.
           form.requestSubmit();
         }));
       }
       // A pending candidate is not an account: removing it only revokes
       // activation codes and hides the candidate. Future re-invites are safe.
       if(['pending','invited','processing','expired','revoked'].includes(entry.status)){
         item.append(button('Rimuovi autista','secondary',async()=>{
           if(!window.confirm('Rimuovere '+entry.phone+' dall’elenco degli autisti non attivati? I codici d’invito saranno annullati. Potrai reinserire lo stesso numero in seguito.'))return;
           try{
             await accountAccess.manageDrivers('remove-pending',{phone:entry.phone});
             toast('Autista rimosso. Puoi reinserire il numero.');
             await updateList();
           }catch(err){listError.textContent=err.message||'Impossibile rimuovere l’autista.';}
         }));
       }
       if(['active','disabled','resetting'].includes(entry.status)){
         item.append(button('Rimuovi autista','secondary',async()=>{
           if(!window.confirm('Rimuovere '+entry.phone+' dall’elenco? Il login sarà bloccato immediatamente. Account e viaggi NON saranno cancellati. Potrai reinserire lo stesso numero dal modulo in alto.'))return;
           try{
             await accountAccess.manageDrivers('remove-activated',{phone:entry.phone});
             toast('Autista rimosso: accesso bloccato, viaggi conservati.');
             await updateList();
           }catch(err){listError.textContent=err.message||'Impossibile rimuovere l’autista.';}
         }));
       }
       roster.append(item);
     }
   }catch(err){listError.textContent=err.message||'Impossibile leggere gli autisti.';}
 }
 form.addEventListener('submit',async e=>{
   e.preventDefault();error.textContent='';submit.disabled=true;result.hidden=true;result.replaceChildren();
   try{
     const issued=await accountAccess.manageDrivers('issue',{
       firstName:first.value.trim(),lastName:last.value.trim(),phone:phone.value.trim()});
     const code=el('input',{type:'text',readonly:true,value:issued.code,
       autocomplete:'off',spellcheck:false,'aria-label':'Codice invito privato'});
     result.append(el('strong',{},'Invito creato per '+issued.firstName+' '+issued.lastName),
       el('p',{class:'field-hint'},'Numero: '+issued.phone+'. Scade dopo 24 ore. Mostra questo codice solo alla persona autorizzata; non salvarlo nel registro.'),
       code,button('Copia codice','secondary',async()=>{
         try{await navigator.clipboard.writeText(issued.code);toast('Codice copiato. Consegnalo privatamente.');}
         catch{code.focus();code.select();toast('Seleziona e copia il codice.');}
       }),
       el('p',{class:'field-hint'},'Consegna il codice con un canale privato. L’autista apre LTS → Attiva account e sceglie la password. Nessun SMS viene inviato automaticamente.'));
     result.hidden=false;first.value='';last.value='';phone.value='';
     await updateList();
     result.scrollIntoView({behavior:'smooth',block:'center'});
   }catch(err){error.textContent=err.message||'Impossibile creare l’invito.';}
   finally{submit.disabled=false;}
 });
 body.append(form,result,el('h3',{},'Elenco autisti'),listError,roster,
   button('Aggiorna elenco','secondary',()=>updateList(),'refresh'));
 updateList();
}
async function showLegacyArchiveRecovery(preview=null) {
  if(!store.usingAccount()||!accountAccess.isVerified())return;
  try { preview=preview||await store.previewLegacyArchive(); }
  catch(err){toast(err.message||'Impossibile controllare i vecchi dati sul dispositivo.',true);return;}
  if(!preview){toast('Nessun archivio precedente trovato in questo browser. Per dati da un altro dispositivo usa Importa backup.');return;}
  const {dialog,body}=modal('Recupera i viaggi precedenti',{
    subtitle:'Questi dati erano salvati sul dispositivo prima dell’accesso con password. Importali solo se appartengono a te. Il vecchio archivio resta conservato.'});
  const details=el('div',{class:'panel'},
    el('strong',{},preview.name||'Vecchio registro senza nome'),
    el('p',{class:'field-hint'},preview.trips+' viaggi · '+preview.customers+' clienti · '+preview.tariffs+' tariffe'));
  const message=el('p',{class:'field-hint'},'Prima salva un backup. Il trasferimento non elimina la copia precedente e non sostituisce automaticamente eventuali dati dell’account.');
  const error=el('p',{class:'form-error',role:'alert'});
  let backupRequested=false;
  const restore=button('Unisci nel mio account','primary',async()=>{
    if(!backupRequested){error.textContent='Salva prima il backup del vecchio archivio.';return;}
    if(!window.confirm('Confermi che questo vecchio registro è tuo e vuoi unirlo al tuo account? La copia sul dispositivo resta intatta.'))return;
    restore.disabled=true;error.textContent='';
    try{
      const result=await store.importLegacyArchive();
      state=D.validateState(result.state);user=result.user||null;
      dialog.close();render();
      toast(result.pending?'Dati recuperati sul telefono. Sincronizza appena torna Internet.':'Dati precedenti recuperati nel tuo account.');
      if(!state.profile.firstName||!state.profile.lastName)openProfile(true);
    }catch(e){error.textContent=e.message||'Importazione non riuscita. I dati precedenti sono conservati.';restore.disabled=false;}
  });
  restore.disabled=true;
  const backup=button('Scarica backup dei dati precedenti','secondary',async()=>{
    backup.disabled=true;error.textContent='';
    try{
      const data=await store.exportLegacyBackup();
      downloadBlob(new Blob([data],{type:'application/json'}),`LTS-Backup-Prima-Account-${today()}.json`);
      backupRequested=true;restore.disabled=false;
      toast('Backup scaricato: verifica di averlo conservato prima di procedere.');
    }catch(e){error.textContent=e.message||'Esportazione del vecchio archivio non riuscita.';}
    finally{backup.disabled=false;}
  },'download');
  const later=button('Non ora','text',()=>{
    dialog.close();
    if(!state.profile.firstName||!state.profile.lastName)openProfile(true);
  });
  body.append(details,message,error,backup,restore,later);
}
/** Promotional installation card displayed only before login and outside standalone mode.
 * Uses the existing browser-native PWA installation flow, never changes authentication. */
function accountInstallBanner(){
 return el('aside',{class:'account-install-banner','data-install-trigger':true,
  hidden:isInstalled(),'aria-label':'Installa LTS sul telefono'},
  el('div',{class:'account-install-banner-main'},
   el('span',{class:'account-install-banner-mark','aria-hidden':'true'},icon('download')),
   el('div',{class:'account-install-banner-copy'},
    el('strong',{},'LTS sempre con te'),
    el('p',{},'Aggiungi l’app alla schermata Home del telefono.'))),
  button('Installa app','secondary',startInstall,'download',
   {class:'account-install-banner-action','aria-label':'Installa LTS sul dispositivo'}),
  el('span',{class:'account-install-banner-wave','aria-hidden':'true'}));
}
function renderAccountGate(message=''){
 resetPayrollProfileAccess();
 realtimeBridge?.stop();realtimeBridge=null;
 companyCustomers=[];
 companyCustomersError='';
 companyCustomerSearch='';customerDirectoryScope='all';customerDirectoryLimit=24;companyCustomersLoaded=false;companyCustomersRequest++;
 companyRates=[];companyRatesLoaded=false;
 companyExtraRates=[];companyExtrasLoaded=false;companyRatesRequest++;
 const hasPreviousSession=accountAccess.hasSession();
 const recovery=hasPreviousSession?el('div',{class:'account-session-recovery'},
   el('p',{},manualRegisterEntry?'La sessione precedente è ancora conservata. Per accedere come autista, esci esplicitamente e inserisci le credenziali.':'Questo dispositivo conserva una sessione precedente. Per rientrare nello stesso account, inserisci nuovamente la password. Per usare un altro account, esci prima.'),
   button('Esci e cambia account','secondary',()=>{
     // The offline/archive copy stays stored under its original owner.
     void accountAccess.logout().then(result=>{
       if(!result.revoked)toast('Sessione locale chiusa. La revoca online non è confermata.',true);
     });
     store.lockRevokedAccount();
     renderAccountGate('Sessione locale chiusa. Puoi accedere con un altro account.');
   },'log-out',{class:'secondary-button account-session-switch'})):null;
  // Never leave an authenticated profile, document or port iframe on screen.
  unmountPorti();state=D.emptyState();user=null;draft=newDraft();draftBaselineDate=draft.date;
  pdfReport=null;editingId=null;editFromRegister=false;editingBaseline=null;busy=false;
  document.querySelectorAll('dialog[open]').forEach(node=>node.close());
  const gate=el('section',{class:'boot account-gate account-gate-premium'},
    el('div',{class:'account-hero'},
      el('div',{class:'account-hero-brand'},
        el('img',{src:'/LTS-Registro-Viaggi/assets/lts-logo.png',alt:'LTS Registro Viaggi'}),
        el('span',{},'REGISTRO VIAGGI'),
        el('span',{class:'account-italian-accent','aria-hidden':'true'})),
      el('div',{class:'account-hero-heading'},
        el('p',{class:'account-hero-kicker'},'AREA AUTISTI'),
        el('h1',{},'Accedi al tuo registro'),
        el('p',{},'Il tuo registro viaggi, sempre a portata di mano.'))),
    el('div',{class:'account-login-stage'},
      message?el('p',{class:'form-error account-gate-error',role:'alert'},message):null,
      recovery,
      manualRegisterEntry&&hasPreviousSession?null:accountLoginFields({fromGate:true}),
      accountInstallBanner(),
      manualRegisterEntry
        ?el('div',{class:'account-login-extras'},
          el('a',{href:'/LTS-Registro-Viaggi/amministratore/',class:'secondary-button'},'Torna al Control Center'))
        :el('div',{class:'account-login-extras'},
          button('Riprova accesso automatico','secondary',()=>initialize(),'refresh',
            {class:'secondary-button account-retry-button'})),
      el('div',{class:'account-footnote'},icon('lock'),
        el('p',{},'I dati precedenti restano sul dispositivo. Dopo l’accesso potrai eseguire un backup e recuperarli nel tuo account.'))));
  root.replaceChildren(gate);
}
// Keep the existing authenticated register and unsaved form in memory during
// recoverable connectivity problems; mask it until the backend verifies again.
const driverSessionShield=createDriverSessionShield({
 document,root,onRetry:()=>{void verifyDriverOnResume();}
});
window.addEventListener('lts-account-locked',()=>{
 documentExpiryState={owner:null,checkedAt:0,pending:null};
 void import('/LTS-Registro-Viaggi/shared/expiry-summary-cache.mjs').then(m=>m.clearExpirySummary()).catch(()=>{});
 driverSessionShield.close();
 store.lockRevokedAccount();
 renderAccountGate('Sessione non più autorizzata. Accedi nuovamente.');
});
let resumingVerification=false;
let lastDriverVerifiedAt=0;
let driverBackgroundAt=null;
let resumeRetryTimer=null;
let resumeFailureCount=0;
function clearResumeRetry(){
 if(resumeRetryTimer!==null){clearTimeout(resumeRetryTimer);resumeRetryTimer=null;}
}
function scheduleResumeRetry(){
 clearResumeRetry();
 if(document.hidden||!driverSessionShield.isVisible()||!store.usingAccount()||!accountAccess.hasSession())return;
 // Retry with bounded backoff and jitter; do not force reload or clear local drafts.
 const delay=Math.min(30000,2000*Math.pow(2,Math.min(resumeFailureCount,4)))+Math.floor(Math.random()*750);
 resumeRetryTimer=setTimeout(()=>{resumeRetryTimer=null;void verifyDriverOnResume();},delay);
}
async function verifyDriverOnResume(){
 if(document.hidden||resumingVerification||!store.usingAccount()||!accountAccess.hasSession())return;
 clearResumeRetry();
 resumingVerification=true;
 // Resume in place. The archive is inert while the server checks it, but
 // the user does not see the full-screen reconnect splash on every wake-up.
 if(driverSessionShield.isVisible())
  driverSessionShield.show('Verifica della sessione in corso…',{retryable:false});
 else driverSessionShield.quiet();
 try{
  await accountAccess.verifySession();
  if(!accountAccess.isVerified())throw new Error('Sessione non verificata.');
  resumeFailureCount=0;
  lastDriverVerifiedAt=Date.now();
  driverBackgroundAt=null;
  clearResumeRetry();
  driverSessionShield.close();
  void prefetchPayrollProfileAccess(payrollProfileAccess.allowed);
  void refreshCompanyCustomers();
  if(['insert','tariffs','customers'].includes(tab))void refreshCompanyRates();
 }catch(error){
  if(!accountAccess.hasSession()||!transientDriverSessionError(error)){
   clearResumeRetry();
   resumeFailureCount=0;
   driverSessionShield.close();
   store.lockRevokedAccount();
   renderAccountGate('Sessione non più autorizzata. Accedi nuovamente.');
  }else{
   resumeFailureCount++;
   driverSessionShield.show(navigator.onLine===false||error?.offline
    ?'Rete non disponibile. La sessione è conservata; la riconnessione avverrà automaticamente.'
    :'Verifica del server temporaneamente non riuscita. Nuovo tentativo automatico in corso; nessun nuovo accesso necessario.',
    {retryable:true});
  }
 }finally{
  resumingVerification=false;
  if(driverSessionShield.isVisible())scheduleResumeRetry();
 }
}
function resumeDriverWhenVisible(){
 if(document.hidden || (!root.querySelector('.app-frame')&&!driverSessionShield.isVisible()))return;
 const required=mustRevalidateOnReturn({
  verified:accountAccess.isVerified(),hasSession:accountAccess.hasSession(),
  sameOwner:store.usingAccount(),lastVerifiedAt:lastDriverVerifiedAt,
  backgroundAt:driverBackgroundAt,blocked:driverSessionShield.isVisible()
 });
 driverBackgroundAt=null;
 if(required)void verifyDriverOnResume();
 else void prefetchPayrollProfileAccess(payrollProfileAccess.allowed);
}
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){driverBackgroundAt=Date.now();clearResumeRetry();}
 else resumeDriverWhenVisible();
});
window.addEventListener('pagehide',()=>{driverBackgroundAt=Date.now();clearResumeRetry();});
window.addEventListener('pageshow',event=>{if(event.persisted)resumeDriverWhenVisible();});
window.addEventListener('online',()=>{
 if(driverSessionShield.isVisible())void verifyDriverOnResume();
 else void prefetchPayrollProfileAccess(payrollProfileAccess.allowed);
});
window.addEventListener('offline',()=>{
 if(driverSessionShield.isVisible())scheduleResumeRetry();
});


async function renderFirstBootGate(message=''){
 renderAccountGate(message);
}
// A saved refresh credential remains usable after a temporary network outage.
// Do not replace that state with a password form simply because boot was offline.
function renderSavedSessionConnectionGate(message){
 driverSessionShield.close();
 const box=el('section',{class:'boot account-connection-gate',role:'status',
  'aria-label':'Accesso autista in attesa della rete'},
  el('div',{class:'account-connection-card'},
   el('img',{src:'/LTS-Registro-Viaggi/assets/lts-logo.png',alt:'LTS'}),
   el('p',{class:'account-connection-kicker'},'REGISTRO VIAGGI'),
   el('h1',{},'Accesso salvato'),
   el('p',{class:'account-connection-message'},message),
   el('p',{class:'account-connection-note'},
    'La tua sessione non è stata cancellata. Per proteggere i dati, il registro si riapre soltanto dopo la verifica online.'),
   button('Riprova connessione','primary',()=>{void retrySavedDriverSession();},'refresh')));
 root.replaceChildren(box);
}
async function renderFirstBootConnectionGate(message){
 renderSavedSessionConnectionGate(message);
}
let savedSessionRetryRunning=false;
async function retrySavedDriverSession(){
 if(savedSessionRetryRunning)return;
 savedSessionRetryRunning=true;
 try{await initialize();}finally{savedSessionRetryRunning=false;}
}
window.addEventListener('online',()=>{
 if(!document.hidden&&root.querySelector('.account-connection-gate'))
  void retrySavedDriverSession();
});

/** Startup placeholder only: no account data, replaced by the gate or the register. */
function renderStartupLoader(){
 root.replaceChildren(el('div',{class:'boot boot-loading',role:'status','aria-live':'polite'},
  el('img',{src:'/LTS-Registro-Viaggi/assets/lts-logo.png',alt:'LTS'}),
  el('div',{class:'loader','aria-hidden':'true'}),
  el('p',{},'Apertura del registro in corso…')));
}
async function initialize(){
 try{
  if(manualRegisterEntry){
    await renderFirstBootGate('Accesso autista richiesto. Nessun account viene aperto automaticamente dal Control Center.');
    return;
  }
  // The saved-session check waits for the server before any data is shown.
  // Show a neutral loading state meanwhile, never an empty page.
  renderStartupLoader();
  // Local User Timing only; no telemetry, account identifiers or remote logging.
  performance.clearMarks('lts-startup-auth-ready');
  performance.clearMarks('lts-startup-rendered');
  performance.clearMeasures('lts-startup-verified-render');
  let result;
  if(accountAccess.accountGateRequired()){
    const startingWithoutSession=!accountAccess.hasSession();
    try{
      result=await store.activateAccountFromSession({fastStartup:true});
      if(!result){await renderFirstBootGate();return;}
    }catch(error){
      // A revoked or unverified account never receives a cached archive.
      if((startingWithoutSession||accountAccess.hasSession())&&transientDriverSessionError(error))
        await renderFirstBootConnectionGate(
          'La verifica del server non è riuscita. La sessione e i viaggi locali restano conservati.');
      else
        await renderFirstBootGate(error.message||'Accesso account non verificato.');
      return;
    }
  }else result=await store.loadState();
  state=D.validateState(result?.state||result);user=result?.user||null;
  if(store.usingAccount()&&accountAccess.isVerified())lastDriverVerifiedAt=Date.now();
  const subscribe=store.subscribeStatus||store.onStatus;if(subscribe)subscribe(setStatus);
  if(!subscribed&&store.subscribeState){store.subscribeState(receiveState);subscribed=true;}
  if(result?.status)setStatus(result.status);
  await recoverEditorScratchpad();
  if(accountAccess.accountGateRequired()&&(!store.usingAccount()||!accountAccess.isVerified()||accountAccess.getAccountId()!==user?.id)){
   await renderFirstBootGate('Sessione non verificata. Accedi nuovamente.');return;
  }
  performance.mark('lts-startup-auth-ready');
  const notificationTab=location.hash.slice(1);if(['insert','register'].includes(notificationTab))tab=notificationTab;
  else if(tabs.some(item=>item.id===history.state?.ltsDriverTab))tab=history.state.ltsDriverTab;
  render();
  performance.mark('lts-startup-rendered');
  performance.measure('lts-startup-verified-render',{start:0,end:'lts-startup-rendered'});
  if(result?.startupFromCache)store.refreshStartupArchive();
  if(store.usingAccount()&&accountAccess.isVerified()){
   void prefetchPayrollProfileAccess();
   // Best-effort security heartbeat never blocks the verified first render.
   void deviceSecurity.heartbeat().catch(()=>{});
  }
  beginLtsRealtime();
  void refreshCompanyCustomers();
  void refreshCompanyRates();
  if(!activationFirstOpen && store.usingAccount() && !store.hasImportedLegacyArchive() &&
    state.trips.length===0 && state.customers.length===0 && state.tariffs.length===0) {
    try {
      const previous=await store.previewLegacyArchive();
      if(previous){await showLegacyArchiveRecovery(previous);return;}
    }catch{ /* Never block the verified account if old device storage is unavailable. */ }
  }
  if(!activationFirstOpen&&(!state.profile.firstName||!state.profile.lastName))openProfile(true);
  if(new URL(location.href).searchParams.get('installa')==='1'&&!isInstalled())installDialog();
 }catch(err){
  root.replaceChildren(el('div',{class:'boot'},el('img',{src:'/LTS-Registro-Viaggi/assets/lts-logo.png',alt:'LTS'}),el('div',{class:'boot-error'},el('h2',{},'Il registro non è disponibile'),el('p',{class:'subtitle'},err.message||'Controlla la connessione e riprova.'),button('Riprova','primary',()=>initialize(),'refresh'))));
 }
}
// Update the complete read-only corporate catalog while drivers are looking at it.
// The private archive still synchronizes separately in client-store.mjs.
setInterval(()=>{
 if(['insert','tariffs','customers'].includes(tab)&&!document.hidden&&navigator.onLine!==false&&
   store.usingAccount()&&accountAccess.isVerified())void refreshCompanyRates();
},8000);
window.addEventListener('online',()=>{
 if(['insert','tariffs','customers'].includes(tab)&&store.usingAccount()&&accountAccess.isVerified())void refreshCompanyRates();
});
setInterval(()=>{
 if(['insert','customers'].includes(tab)&&!document.hidden&&navigator.onLine!==false&&
   store.usingAccount()&&accountAccess.isVerified())void refreshCompanyCustomers();
},8000);
window.addEventListener('online',()=>{
 if(['insert','customers'].includes(tab)&&store.usingAccount()&&accountAccess.isVerified())void refreshCompanyCustomers();
});
// Check for new code without restarting a live app or losing unsaved trips.
// The activated worker serves the new release on the next genuine opening.
const hadAppWorkerAtStartup=Boolean(navigator.serviceWorker?.controller);
let appWorkerChangePending=false,lastAppWorkerCheck=0;
function announceAppUpdate(){
 if(appWorkerChangePending)return false;
 appWorkerChangePending=true;
 toast('Aggiornamento disponibile. Salva il lavoro e riapri LTS quando vuoi.');
 return true;
}
navigator.serviceWorker?.addEventListener('controllerchange',()=>{
 if(!hadAppWorkerAtStartup)return;
 announceAppUpdate();
});
async function checkInstalledAppVersion(){
 if(document.hidden||navigator.onLine===false||!navigator.serviceWorker)return;
 if(Date.now()-lastAppWorkerCheck<60000)return;
 lastAppWorkerCheck=Date.now();
 try{const registration=await navigator.serviceWorker.ready;await registration.update();}
 catch{ /* Offline data and editing remain available even if update checking fails. */ }
}
window.addEventListener('focus',()=>void checkInstalledAppVersion());
window.addEventListener('pageshow',()=>void checkInstalledAppVersion());
document.addEventListener('visibilitychange',()=>{
 if(!document.hidden)void checkInstalledAppVersion();
});
setInterval(()=>void checkInstalledAppVersion(),120000);
// Keep access warm in memory for the next profile opening.
setInterval(()=>{
 if(!document.hidden&&navigator.onLine!==false)void prefetchPayrollProfileAccess();
},PAYROLL_PROFILE_CHECK_INTERVAL_MS);
window.addEventListener('online',()=>realtimeBridge?.resume());
window.addEventListener('focus',()=>realtimeBridge?.resume());
window.addEventListener('offline',()=>realtimeBridge?.resume());
document.addEventListener('visibilitychange',()=>realtimeBridge?.resume());
document.addEventListener('visibilitychange',()=>{if(document.hidden&&tripDraftHasWork(draft,editingId,draftBaselineDate))keepEditorScratchpad();});
window.addEventListener('beforeunload',event=>{if(busy||tripDraftHasWork(draft,editingId,draftBaselineDate)){event.preventDefault();event.returnValue='';}});
navigator.serviceWorker?.addEventListener('message',event=>{
 const data=event.data;
 if(data?.type!=='LTS_REMINDER_OPEN'||!['insert','register'].includes(data.section))return;
 if(data.section==='register'&&typeof data.month==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(data.month))month=data.month;
 document.querySelectorAll('dialog[open]').forEach(dialog=>dialog.close());
 navigate(data.section);
});
// LTS Documenti Personali – Smart Scadenze V1.0: dashboard summary card.
// Offline: rendered from the minimal per-account summary (kind + expiry date),
// remaining days recomputed on the device. Online: refreshed at most every 5
// minutes from the owner-only Edge function. No numbers, notes or files here.
const DOCUMENT_EXPIRY_REFRESH_MS=5*60*1000;
let documentExpiryState={owner:null,checkedAt:0,pending:null};
function documentExpiryEligible(){
 return personalArchiveConfigured()&&accountAccess.isEnabled()&&store.usingAccount()&&
  accountAccess.isVerified()&&accountAccess.getRole()==='driver';
}
/** Aperta/chiusa scelta dall’autista: resta tale ai ridisegni della dashboard. */
let documentExpiryOpen=false;
function openDocumentExpiries(hash='scadenze'){
 const target=new URL('documenti/',import.meta.url);
 if(location.pathname.startsWith('/LTS-Registro-Viaggi/viaggi/'))target.pathname='/LTS-Registro-Viaggi/viaggi/documenti/';
 target.searchParams.set('from','profile');target.hash=typeof hash==='string'?hash:'scadenze';
 window.location.assign(target.href);
}
async function paintDocumentExpiryCard(card,owner){
 try{
  const [rules,cache]=await Promise.all([import('/LTS-Registro-Viaggi/shared/document-expiry.mjs'),
   import('/LTS-Registro-Viaggi/shared/expiry-summary-cache.mjs')]);
  const draw=(summary,offline)=>{
   if(!card.isConnected||owner!==accountAccess.getAccountId()||!summary)return;
   const result=rules.summarize(summary.items,rules.todayIn());
   const {counts,next,level}=result;
   // Sulla schermata viaggi la card compare solo dalla fase arancione (entro 90
   // giorni) in poi: con tutti i documenti in regola non disturba.
   if(!counts.total||(level!=='orange'&&level!=='red')){card.hidden=true;return;}
   const headline=level==='red'?`${counts.red} ${counts.red===1?'documento scaduto o in scadenza':'documenti scaduti o in scadenza'} entro 30 giorni`:
    level==='orange'?`${counts.orange} ${counts.orange===1?'documento':'documenti'} in scadenza entro 90 giorni`:
    'Documenti personali in regola';
   const detail=next?`Prossima: ${rules.kindLabel(next.kind)} · `+(next.days<0?`scaduta da ${-next.days} gg`:next.days===0?'scade oggi':`tra ${next.days} gg`):'Nessuna scadenza impostata';
   card.className='doc-expiry-card level-'+level+(documentExpiryOpen?' open':'');
   const panelId='doc-expiry-panel';
   const head=el('button',{type:'button',class:'doc-expiry-head','aria-expanded':String(documentExpiryOpen),'aria-controls':panelId,
     'aria-label':'Scadenze documenti: '+headline+'. '+detail+'. '+(documentExpiryOpen?'Nascondi':'Mostra')+' l’elenco.'},
    el('span',{class:'doc-expiry-dot','aria-hidden':'true'}),
    el('span',{class:'doc-expiry-copy'},el('strong',{},headline),el('small',{},detail+(offline?' · dati salvati sul dispositivo':''))),
    el('span',{class:'doc-expiry-toggle','aria-hidden':'true'},icon('chevron')));
   // Elenco compatto: solo tipo e data (la cache non contiene altro), più urgente prima.
   const today=rules.todayIn();
   const rows=summary.items.map(item=>{
    const expiry=item.effective_expires_on||null,days=expiry?rules.daysUntil(expiry,today):null;
    return {kind:item.kind,expiry,days,level:rules.validityStatus(days).level};
   }).sort((a,b)=>a.days===null||b.days===null?(a.days===null)-(b.days===null):a.days-b.days);
   const fmtDate=iso=>iso.slice(8,10)+'/'+iso.slice(5,7)+'/'+iso.slice(0,4);
   const list=el('ul',{class:'doc-expiry-list'},rows.map(row=>el('li',{},el('button',{type:'button',class:'doc-expiry-row level-'+row.level,
     'aria-label':rules.kindLabel(row.kind)+': '+rules.validityStatus(row.days).label+(row.expiry?', scadenza '+fmtDate(row.expiry):'')+'. Apri.',
     on:{click:()=>openDocumentExpiries('scadenze-'+row.kind)}},
    el('span',{class:'doc-expiry-dot','aria-hidden':'true'}),
    el('span',{class:'doc-expiry-row-copy'},el('strong',{},rules.kindLabel(row.kind)),el('small',{},row.expiry?'Scadenza '+fmtDate(row.expiry):'Senza scadenza')),
    row.days===null?null:el('span',{class:'doc-expiry-days'},row.days<0?`${-row.days} gg fa`:row.days===0?'oggi':`${row.days} gg`)))));
   const actions=el('div',{class:'doc-expiry-actions'},
    el('button',{type:'button',class:'doc-expiry-link',on:{click:()=>openDocumentExpiries('scadenze')}},'Tutti i documenti',icon('chevron')),
    summary.unread?el('button',{type:'button',class:'doc-expiry-link doc-expiry-unread',on:{click:()=>openDocumentExpiries('notifiche')}},
     el('span',{class:'doc-expiry-badge'},summary.unread>99?'99+':String(summary.unread)),'Avvisi da leggere'):null);
   const panel=el('div',{class:'doc-expiry-panel',id:panelId},el('div',{class:'doc-expiry-panel-inner'},list,actions));
   if(!documentExpiryOpen)panel.setAttribute('inert','');
   head.addEventListener('click',()=>{
    documentExpiryOpen=!documentExpiryOpen;
    card.classList.toggle('open',documentExpiryOpen);head.setAttribute('aria-expanded',String(documentExpiryOpen));
    head.setAttribute('aria-label',head.getAttribute('aria-label').replace(/(Nascondi|Mostra) l’elenco\.$/,(documentExpiryOpen?'Nascondi':'Mostra')+' l’elenco.'));
    panel.toggleAttribute('inert',!documentExpiryOpen);
   });
   card.replaceChildren(head,panel);
   if(summary.unread)head.querySelector('.doc-expiry-copy').append(el('span',{class:'doc-expiry-pill'},`${summary.unread>99?'99+':summary.unread} ${summary.unread===1?'avviso':'avvisi'} da leggere`));
   card.hidden=false;
  };
  draw(await cache.readExpirySummary(owner),navigator.onLine===false);
  if(navigator.onLine===false)return;
  if(documentExpiryState.owner!==owner)documentExpiryState={owner,checkedAt:0,pending:null};
  if(Date.now()-documentExpiryState.checkedAt<DOCUMENT_EXPIRY_REFRESH_MS&&!documentExpiryState.pending)return;
  if(!documentExpiryState.pending)documentExpiryState.pending=(async()=>{
   const api=await import(new URL('documenti/personal-api.mjs',import.meta.url).href);
   const fresh=await api.expirySummary();
   if(owner!==accountAccess.getAccountId())return null;
   await cache.saveExpirySummary(owner,{items:fresh?.items||[],unread:fresh?.unread||0});
   documentExpiryState.checkedAt=Date.now();
   return cache.readExpirySummary(owner);
  })().finally(()=>{documentExpiryState.pending=null;});
  draw(await documentExpiryState.pending,false);
 }catch{ /* Informative card: the register keeps working without it. */ }
}
function documentExpiryCard(){
 if(!documentExpiryEligible())return null;
 const card=el('div',{class:'doc-expiry-card',hidden:true});
 void paintDocumentExpiryCard(card,accountAccess.getAccountId());
 return card;
}
/** Embedded credential entry is disabled where host-level frame headers are unavailable. */
function denyEmbeddedRegister(){
 if(window.top===window.self)return false;
 root.replaceChildren(el('div',{class:'boot boot-error'},
  el('h2',{},'Apri LTS direttamente'),
  el('p',{class:'subtitle'},'Per sicurezza, l’accesso non è disponibile nelle pagine incorporate in altri siti.'),
  el('a',{href:'https://pasqualemilano0-rgb.github.io/LTS-Registro-Viaggi/',target:'_top',rel:'noopener noreferrer'},'Apri LTS nel browser')));
 return true;
}
if(!denyEmbeddedRegister())initialize();
