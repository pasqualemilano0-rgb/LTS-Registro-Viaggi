/**
 * LTS Documenti Personali – Smart Scadenze V1.0 (inside «Documenti personali»).
 * Views: Scadenze (patenti e categorie, CQC, carta tachigrafica, ADR,
 * personalizzati; rinnovo), Notifiche (centro notifiche + push) and the
 * pre-existing file archive. Attachments are files of that same archive.
 * The server is the single source of truth (cross-device sync by refetch and
 * version compare-and-swap). The only browser persistence is the minimal
 * dashboard summary (kind + expiry date) bound to this account.
 * All text is inserted with textContent: no HTML from data is ever parsed.
 */
import * as account from '../account-access.mjs';
import * as api from './personal-api.mjs?v=20261204-camera-live-v12';
import * as X from '../shared/document-expiry.mjs';
import * as R from './expiry-rules.mjs';
import {saveExpirySummary,clearExpirySummary} from '../shared/expiry-summary-cache.mjs';
import {detectPushEnvironment,applicationServerKey} from '../push-client.mjs';
import {classifySubscription,migrateSubscription,validOffer} from './push-key-migration.mjs';

const $=id=>document.getElementById(id);
const fmt=iso=>typeof iso==='string'&&iso.length===10?iso.slice(8,10)+'/'+iso.slice(5,7)+'/'+iso.slice(0,4):'—';
const LEVEL_TEXT={red:'Rosso: scaduto o in scadenza entro 30 giorni',orange:'Arancione: in scadenza entro 90 giorni',
 green:'Verde: valido',none:'Senza scadenza'};
let view='scadenze',filter='all',trash=false,generation=0,records=[],attachments={},today=X.todayIn(),busy=false;
let openPreview=()=>{},refreshArchive=()=>{};
// Card aperte/chiuse scelte dall’utente: sopravvivono al refresh di ogni minuto.
const expanded=new Map();
let pendingKind=null;
const push={env:null,key:null,registration:null,subscription:null,enabled:false,conflict:false,busy:false,ready:false,keyId:'v1',offer:null,pending:null};

function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined&&text!==null)n.textContent=String(text);return n;}
function button(label,cls,fn,type='button'){
 const b=el('button',cls,label);b.type=type;
 if(fn)b.addEventListener('click',async event=>{
  b.disabled=true;try{await fn(event);}catch(error){status(error?.message||'Operazione non riuscita.','error');}finally{b.disabled=false;}
 });
 return b;
}
function status(message='',kind='info',id='expiry-status'){
 const box=$(id);if(!box)return;
 box.textContent=message;box.hidden=!message;
 box.classList.toggle('error',kind==='error');box.classList.toggle('success',kind==='success');
}
const panelOpen=()=>!$('notif-panel').hidden;
const active=()=>(!$('personal').hidden||panelOpen())&&!document.hidden&&account.isVerified()&&account.getRole()==='driver';
const titleOf=r=>r.kind==='personalizzato'?(r.label||'Documento personale'):X.kindLabel(r.kind)+(r.label?' · '+r.label:'');
function daysText(days){
 if(days===null)return 'Nessuna scadenza';
 if(days<0)return 'Scaduto da '+(-days)+(days===-1?' giorno':' giorni');
 if(days===0)return 'Scade oggi';
 return days===1?'Scade domani':'Scade tra '+days+' giorni';
}
function indicator(level,label){
 const dot=el('span','validity-dot level-'+level);dot.setAttribute('role','img');
 dot.setAttribute('aria-label',LEVEL_TEXT[level]+(label?' · '+label:''));
 return dot;
}
/** Inside a button the text already states the status: the dot is decoration. */
function decorativeDot(level){const dot=el('span','validity-dot level-'+level);dot.setAttribute('aria-hidden','true');return dot;}

/* ------------------------------------------------- pannello notifiche */
let opener=null,wantPanel=false;
function openPanel(){
 if(panelOpen())return;
 opener=document.activeElement instanceof HTMLElement?document.activeElement:$('notif-settings');
 $('notif-panel').hidden=false;$('notif-settings').setAttribute('aria-expanded','true');
 document.documentElement.classList.add('notif-open');
 try{history.pushState({ltsNotif:1},'');}catch{/* history is optional */}
 status('','info','notif-status');
 void loadNotifications();void pushInit();
 $('notif-close').focus({preventScroll:true});
}
function closePanel({fromPop=false}={}){
 if(!panelOpen())return;
 $('notif-panel').hidden=true;$('notif-settings').setAttribute('aria-expanded','false');
 document.documentElement.classList.remove('notif-open');
 if(!fromPop&&history.state?.ltsNotif){try{history.back();}catch{/* ignore */}}
 const back=opener&&opener.isConnected&&!opener.hidden?opener:$('notif-settings');opener=null;
 if(!back.hidden)back.focus({preventScroll:true});
}
function trapFocus(event){
 if(!panelOpen())return;
 if(event.key==='Escape'){event.preventDefault();closePanel();return;}
 if(event.key!=='Tab')return;
 const items=[...$('notif-panel').querySelectorAll('button:not([disabled]),a[href],input,select,textarea')].filter(n=>!n.hidden&&n.offsetParent!==null);
 if(!items.length)return;
 const first=items[0],last=items[items.length-1],cur=document.activeElement;
 if(!$('notif-panel').contains(cur)){event.preventDefault();first.focus();}
 else if(event.shiftKey&&cur===first){event.preventDefault();last.focus();}
 else if(!event.shiftKey&&cur===last){event.preventDefault();first.focus();}
}

/* ---------------------------------------------------------------- views */
function setView(next){
 if(next!=='scadenze'&&next!=='archivio')next='scadenze';
 view=next;
 for(const b of document.querySelectorAll('[data-personal-view]')){
  const on=b.dataset.personalView===next;b.classList.toggle('selected',on);b.setAttribute('aria-pressed',String(on));
 }
 for(const pane of document.querySelectorAll('[data-personal-pane]'))pane.hidden=pane.dataset.personalPane!==next;
 status('');
 if(next==='scadenze')void loadRecords();
 else refreshArchive();
}
// A native file picker may background the PWA. Keep only the live editor in
// memory, concealed until the same driver has passed foreground authentication.
const PICKER_TIMEOUT=5*60*1000;
let picker=null;
function resetPicker(){
 if(picker)clearTimeout(picker.timer);
 picker=null;
}
function armPicker(dialog){
 if(!active()||!dialog.open||dialog.hidden)return;
 resetPicker();
 const attempt={dialog,owner:account.getAccountId(),deadline:Date.now()+PICKER_TIMEOUT,suspended:false};
 if(!attempt.owner)return;
 picker=attempt;
 attempt.timer=setTimeout(()=>{
  if(picker!==attempt)return;
  resetPicker();
  if(attempt.suspended&&attempt.dialog.open)attempt.dialog.close();
 },PICKER_TIMEOUT);
}
function resumePicker(){
 if(!picker?.suspended)return;
 const {dialog,owner,deadline}=picker;
 if(document.hidden)return;
 resetPicker();
 if(!dialog.open)return;
 if(!active()||account.getAccountId()!==owner||Date.now()>deadline){
  dialog.close();return;
 }
 dialog.hidden=false;
 dialog.inert=false;
}
function clear({preservePicker=false}={}){
 generation++;push.pending=null;busy=false;records=[];attachments={};filter='all';expanded.clear();
 $('expiry-list')?.replaceChildren();$('notifications-list')?.replaceChildren();$('expiry-summary')?.replaceChildren();
 const candidate=preservePicker&&picker&&picker.dialog.open&&
  picker.owner===account.getAccountId()&&Date.now()<=picker.deadline?picker:null;
 if(candidate){
  candidate.suspended=true;
  candidate.dialog.hidden=true;
  candidate.dialog.inert=true;
 }else resetPicker();
 for(const d of document.querySelectorAll('dialog.expiry-editor'))if(d!==candidate?.dialog)d.close();
}

/* ------------------------------------------------------------- records */
const expiryOf=r=>r.effective_expires_on??X.effectiveExpiry(r);
const daysOf=r=>{const e=expiryOf(r);return e?X.daysUntil(e,today):null;};
const levelOf=r=>X.validityStatus(daysOf(r)).level;
/** Più urgente prima; i documenti senza scadenza in fondo. */
function sortedRecords(){
 return [...records].sort((a,b)=>{const da=daysOf(a),db=daysOf(b);
  if(da===null||db===null)return da===null&&db===null?0:da===null?1:-1;return da-db;});
}
function setFilter(next){filter=next;renderSummary(records);renderList();}
function renderSummary(list){
 const box=$('expiry-summary');
 const s=X.summarize(list,today);
 box.className='expiry-summary level-'+s.level;
 if(!s.counts.total){box.replaceChildren(el('p','hint','Aggiungi patente, CQC, carta tachigrafica, ADR o altri documenti: LTS calcola i giorni residui e ti avvisa prima della scadenza.'));return;}
 const chips=el('div','expiry-chips');chips.setAttribute('role','group');chips.setAttribute('aria-label','Filtra per stato');
 const chip=(level,n,text)=>{
  if(!n)return;
  const on=filter===level;
  const c=el('button','expiry-chip level-'+level+(on?' selected':''));c.type='button';c.setAttribute('aria-pressed',String(on));
  if(level!=='all')c.append(decorativeDot(level));
  c.append(el('span','',n+' '+text));
  c.addEventListener('click',()=>setFilter(on&&level!=='all'?'all':level));
  chips.append(c);
 };
 chip('all',s.counts.total,s.counts.total===1?'documento':'documenti');
 chip('red',s.counts.red,s.counts.red===1?'urgente o scaduto':'urgenti o scaduti');
 chip('orange',s.counts.orange,'in scadenza');
 chip('green',s.counts.green,s.counts.green===1?'valido':'validi');
 chip('none',s.counts.none,'senza scadenza');
 const foot=el('div','expiry-summary-foot');
 const first=sortedRecords().find(r=>daysOf(r)!==null);
 if(s.next&&first){
  const next=el('button','expiry-next');next.type='button';
  next.append(el('span','expiry-next-label','Prossima scadenza'),
   el('span','expiry-next-text',titleOf(first)+' · '+daysText(s.next.days).toLowerCase()+' ('+fmt(s.next.expires_on)+')'));
  next.addEventListener('click',()=>focusCard(first.id));
  foot.append(next);
 }
 const anyClosed=records.some(r=>!isOpen(r));
 const all=el('button','text-button expiry-expand-all',anyClosed?'Apri tutte':'Chiudi tutte');all.type='button';
 all.addEventListener('click',()=>{for(const r of records)expanded.set(r.id,anyClosed);renderList();renderSummary(records);});
 foot.append(all);
 box.replaceChildren(chips,foot);
}
function focusCard(id){
 if(filter!=='all'&&!records.some(r=>r.id===id&&levelOf(r)===filter))setFilter('all');
 expanded.set(id,true);renderList();
 const card=[...$('expiry-list').children].find(c=>c.dataset?.id===id);
 if(!card)return;
 card.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});
 card.classList.remove('flash');void card.offsetWidth;card.classList.add('flash');
 card.querySelector('.expiry-card-toggle')?.focus({preventScroll:true});
}
function renderList(){
 const list=$('expiry-list');
 const shown=sortedRecords().filter(r=>trash||filter==='all'||levelOf(r)===filter);
 list.replaceChildren(...shown.map(recordCard));
 if(!records.length)list.append(el('p','hint empty-personal',trash?'Il cestino è vuoto.':'Nessun documento con scadenza.'));
 else if(!shown.length){
  const empty=el('div','hint empty-personal expiry-filter-empty');
  empty.append(el('span','','Nessun documento in questo stato.'),button('Mostra tutti','outline small',async()=>setFilter('all')));
  list.append(empty);
 }
}
const isOpen=r=>expanded.has(r.id)?expanded.get(r.id):(trash||levelOf(r)==='red');
function attachmentButton(id,label){
 const meta=attachments[id];
 if(!meta)return el('span','attachment-missing',label+': non disponibile');
 if(meta.trashed)return el('span','attachment-missing',label+': nel cestino dell’archivio');
 return button(label+(meta.mime_type==='application/pdf'?' (PDF)':''),'outline small',async()=>{
  const g=generation;const blob=await api.download(id);
  if(g===generation&&active())openPreview(blob,{title:label,original_filename:meta.title||'documento'});
 });
}
function reminderText(list){
 const days=(list||[]).filter(d=>d>0).sort((a,b)=>b-a);
 const at=(list||[]).includes(0);
 if(!days.length)return at?'Alla scadenza':'';
 const unit=days.length===1?(days[0]===1?' giorno':' giorni'):' gg';
 return days.join(' · ')+unit+' prima'+(at?' e alla scadenza':'');
}
function countdown(days){
 const box=el('span','expiry-countdown');box.setAttribute('aria-hidden','true');
 if(days===0)box.append(el('b','','Oggi'));
 else box.append(el('b','',String(Math.abs(days))),el('small','',days<0?'gg fa':days===1?'giorno':'giorni'));
 return box;
}
function progress(r,expiry,days){
 const total=r.issued_on&&expiry?X.daysUntil(expiry,r.issued_on):null;
 if(!total||total<=0||days===null||days<0)return null;
 const pct=Math.max(0,Math.min(100,Math.round(days/total*100)));
 const bar=el('div','expiry-progress');bar.setAttribute('role','img');
 bar.setAttribute('aria-label','Validità residua: '+pct+'%');
 const fill=el('span');fill.style.setProperty('--pct',String(Math.max(pct,3)));
 bar.append(fill);return bar;
}
function recordCard(r){
 const expiry=r.effective_expires_on??X.effectiveExpiry(r);
 const days=expiry?X.daysUntil(expiry,today):null;
 const state=X.validityStatus(days);
 const card=el('article','expiry-card level-'+state.level);card.dataset.id=r.id;
 // Intestazione = pulsante: tocca per aprire/chiudere i dettagli.
 const head=el('button','expiry-card-head expiry-card-toggle');head.type='button';
 head.setAttribute('aria-controls','expiry-body-'+r.id);
 head.append(decorativeDot(state.level));
 const titles=el('span','expiry-card-title');
 // The countdown chip already shows the days: the subtitle gives the date.
 const short={green:'Valido',orange:'In scadenza',red:days!==null&&days<0?'Scaduto':'Urgente',none:'Senza scadenza'}[state.level];
 titles.append(el('strong','',titleOf(r)),el('span','expiry-days',r.deleted_at?'Nel cestino':short+(expiry?' · '+fmt(expiry):'')));
 head.append(titles);
 head.setAttribute('aria-label',titleOf(r)+'. '+(r.deleted_at?'Nel cestino':state.label)+(expiry?'. Scadenza '+fmt(expiry):'')+'. Dettagli');
 if(days!==null&&!r.deleted_at)head.append(countdown(days));
 const chevron=el('span','expiry-chevron');chevron.setAttribute('aria-hidden','true');head.append(chevron);
 card.append(head);
 const bar=r.deleted_at?null:progress(r,expiry,days);
 if(bar)card.append(bar);
 const body=el('div','expiry-card-body');body.id='expiry-body-'+r.id;
 const inner=el('div','expiry-card-inner');body.append(inner);card.append(body);
 const paintOpen=open=>{card.classList.toggle('open',open);head.setAttribute('aria-expanded',String(open));body.toggleAttribute('inert',!open);};
 paintOpen(isOpen(r));
 head.addEventListener('click',()=>{const open=!card.classList.contains('open');expanded.set(r.id,open);paintOpen(open);
  const all=document.querySelector('.expiry-expand-all');if(all)all.textContent=records.some(x=>!isOpen(x))?'Apri tutte':'Chiudi tutte';});
 const facts=el('dl','expiry-facts');
 const fact=(k,v,wide)=>{
  if(v===null||v===undefined||v==='')return;
  const item=el('div','expiry-fact'+(wide?' wide':''));item.append(el('dt','',k),el('dd','',v));facts.append(item);
 };
 fact('Numero',r.document_number,true);
 fact('Rilascio',r.issued_on?fmt(r.issued_on):null);
 fact('Scadenza',r.expires_on?fmt(r.expires_on):'Nessuna',!r.issued_on);
 if(r.renewal_count)fact('Rinnovi',String(r.renewal_count),true);
 fact('Preavvisi',reminderText(r.reminder_days),true);
 inner.append(facts);
 if(Array.isArray(r.categories)&&r.categories.length){
  const cats=el('ul','expiry-categories');cats.setAttribute('aria-label','Categorie');
  const names=new Map([...X.CQC_CATEGORIES,...X.ADR_CATEGORIES]);
  for(const c of r.categories){
   const li=el('li','expiry-category');
   const name=el('b','',names.get(c.code)||c.code);
   const exp=R.categoryExpiry(r.kind,c,r.expires_on);
   if(exp){
    const d=X.daysUntil(exp,today),st=X.validityStatus(d);
    li.classList.add('level-'+st.level);li.append(indicator(st.level,st.label+' · '+fmt(exp)),name);
    // Same date as the document: the dot is enough, the date is in the facts.
    if(exp!==r.expires_on)li.append(el('small','',fmt(exp)));
   }else li.append(name);
   cats.append(li);
  }
  inner.append(cats);
 }
 if(r.notes)inner.append(el('p','expiry-notes',r.notes));
 const files=el('div','actions expiry-files');
 if(r.front_document_id)files.append(attachmentButton(r.front_document_id,r.back_document_id?'Fronte':'Allegato'));
 if(r.back_document_id)files.append(attachmentButton(r.back_document_id,'Retro'));
 if(files.children.length)inner.append(files);
 const actions=el('div','actions expiry-actions');
 if(r.deleted_at){
  actions.append(button('Ripristina','outline',async()=>{await api.restoreRecord(r.id,r.version);status('Documento ripristinato.','success');await loadRecords();}));
 }else{
  actions.append(button('Rinnova','primary small',async()=>openEditor(r,'renew')),
   button('Modifica','outline small',async()=>openEditor(r,'edit')),
   button('Elimina','outline small danger',async()=>{
    if(!window.confirm('Spostare «'+titleOf(r)+'» nel cestino? Gli allegati restano nell’archivio file. Potrai ripristinarlo.'))return;
    await api.trashRecord(r.id,r.version);status('Documento spostato nel cestino.','success');await loadRecords();
   }));
 }
 inner.append(actions);
 return card;
}
async function loadRecords(){
 if(!active()||busy)return;
 const g=++generation,owner=account.getAccountId();
 busy=true;$('expiry-list').setAttribute('aria-busy','true');
 if(!$('expiry-list').children.length)$('expiry-list').append(el('p','hint','Caricamento scadenze…'));
 try{
  const result=await api.records(trash);
  if(g!==generation||owner!==account.getAccountId()||!active())return;
  if(!Array.isArray(result?.records))throw Error('Elenco scadenze non valido.');
  today=X.parseIsoDate(result.today)||X.todayIn();
  records=result.records;attachments=result.attachments&&typeof result.attachments==='object'?result.attachments:{};
  if(filter!=='all'&&!records.some(r=>levelOf(r)===filter))filter='all';
  renderList();
  if(pendingKind&&!trash){
   const target=sortedRecords().find(r=>r.kind===pendingKind);pendingKind=null;
   if(target)requestAnimationFrame(()=>focusCard(target.id));
  }
  if(!trash){
   renderSummary(records);
   void saveExpirySummary(owner,{items:records.map(r=>({kind:r.kind,effective_expires_on:r.effective_expires_on??null})),unread:Number($('expiry-unread').dataset.count||0)});
   void refreshUnread();void pushRebind();
  }
 }catch(error){if(g===generation)status(error.message||'Impossibile aggiornare le scadenze.','error');}
 finally{if(g===generation){busy=false;$('expiry-list').setAttribute('aria-busy','false');}}
}

/* --------------------------------------------------------------- editor */
function field(label,input,hint){
 const wrap=el('label','expiry-field');wrap.append(el('span','',label),input);
 if(hint)wrap.append(el('small','hint',hint));
 return wrap;
}
function dateInput(value){const i=el('input');i.type='date';i.min=X.MIN_DATE;i.max=X.MAX_DATE;i.value=value||'';return i;}
function categoryOptions(kind){
 if(kind==='patente')return X.LICENSE_CATEGORIES.map(c=>[c,c]);
 if(kind==='cqc')return X.CQC_CATEGORIES;
 if(kind==='adr')return X.ADR_CATEGORIES;
 return [];
}
function fileSlot(label,currentId,files,hooks={}){
 const box=el('fieldset','expiry-attachment');box.append(el('legend','',label));
 const select=el('select');select.append(new Option('Nessun allegato',''));
 for(const f of files)select.append(new Option(f.title+' ('+(f.mime_type==='application/pdf'?'PDF':f.mime_type==='image/png'?'PNG':'JPG')+')',f.id));
 if(currentId&&!files.some(f=>f.id===currentId))select.append(new Option('Allegato attuale',currentId));
 select.value=currentId||'';
 const upload=el('input');upload.type='file';upload.accept='application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png';
 const ready=el('small','hint');ready.setAttribute('role','status');
 const thumb=el('img','expiry-photo-preview');thumb.alt='Anteprima della foto allegata';thumb.hidden=true;thumb.style.cssText='max-width:100%;max-height:160px;border-radius:10px;object-fit:contain';
 let picked=null,thumbUrl=null;
 const dropThumb=()=>{if(thumbUrl)URL.revokeObjectURL(thumbUrl);thumbUrl=null;thumb.hidden=true;thumb.removeAttribute('src');};
 upload.addEventListener('change',()=>{
  const f=upload.files?.[0]||null;picked=f;dropThumb();
  ready.textContent=f?'Allegato pronto: '+(f.name||'foto')+' ('+Math.max(1,Math.round(f.size/1024))+' KB). Salva per caricarlo.':'';
  if(f&&/^image\//.test(f.type)){thumbUrl=URL.createObjectURL(f);thumb.src=thumbUrl;thumb.hidden=false;}
 });
 // In-page camera: the PWA never leaves the foreground, so Android cannot discard it (native capture did).
 const shoot=el('button','outline','Scatta foto');shoot.type='button';
 const live=el('div','expiry-camera');live.hidden=true;
 let stream=null;
 const stop=()=>{stream?.getTracks().forEach(t=>t.stop());stream=null;live.replaceChildren();live.hidden=true;shoot.disabled=false;};
 shoot.addEventListener('click',async event=>{
  // The Android permission prompt / camera start can background the PWA: treat it like a picker attempt.
  if(event.isTrusted)hooks.arm?.();
  if(!navigator.mediaDevices?.getUserMedia){upload.setAttribute('capture','environment');upload.click();return;}
  shoot.disabled=true;
  try{
   stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:2560}},audio:false});
  }catch{shoot.disabled=false;hooks.settle?.();ready.textContent='Fotocamera non disponibile: scegli un file o abilita il permesso.';return;}
  hooks.settle?.();
  if(document.hidden){stream.getTracks().forEach(t=>t.stop());stream=null;shoot.disabled=false;return;}
  const video=el('video');video.muted=true;video.setAttribute('playsinline','');video.srcObject=stream;video.style.cssText='width:100%;max-height:50vh;object-fit:cover;border-radius:12px;background:#000;display:block';
  const take=el('button','primary','Scatta');take.type='button';
  const cancel=el('button','text-button','Annulla');cancel.type='button';
  cancel.addEventListener('click',stop);
  take.addEventListener('click',()=>{
   if(!video.videoWidth)return;
   const c=document.createElement('canvas');c.width=video.videoWidth;c.height=video.videoHeight;c.getContext('2d').drawImage(video,0,0);
   c.toBlob(b=>{
    if(!b){ready.textContent='Scatto non riuscito: riprova.';return;}
    const dt=new DataTransfer();dt.items.add(new File([b],'foto.jpg',{type:'image/jpeg'}));
    upload.files=dt.files;upload.dispatchEvent(new Event('change'));stop();
   },'image/jpeg',0.88);
  });
  const bar=el('div','preview-actions');
  // Shutter overlaid on the video: always visible together with the preview, never below the fold.
  live.style.position='relative';
  bar.style.cssText='position:absolute;left:0;right:0;bottom:10px;margin:0;justify-content:center;align-items:center';
  cancel.style.cssText='color:#fff;background:rgba(0,0,0,.45);border-radius:10px';
  live.replaceChildren(video,bar);bar.append(take,cancel);live.hidden=false;
  live.scrollIntoView?.({block:'center'});
  video.play().catch(()=>{});
 });
 const onHide=()=>{if(document.hidden)stop();};
 document.addEventListener('visibilitychange',onHide);
 box.append(field('Scegli dall’archivio',select),shoot,live,field('Oppure scegli un file (foto o PDF, max 8 MB)',upload),ready,thumb);
 return {box,select,upload,stop,picked:()=>picked,cameraOpen:()=>!live.hidden,dispose:()=>{stop();dropThumb();document.removeEventListener('visibilitychange',onHide);}};
}
async function openEditor(record,mode){
 const owner=account.getAccountId();
 const renew=mode==='renew',create=mode==='create';
 let files=[];
 try{const list=await api.list({});files=Array.isArray(list?.documents)?list.documents:[];}catch{files=[];}
 if(!active()||!owner||account.getAccountId()!==owner)return;
 const dialog=el('dialog','document-preview expiry-editor');
 const form=el('form');form.noValidate=true;
 const heading=el('div','expiry-editor-head');heading.append(el('h2','',create?'Nuovo documento':renew?'Rinnova documento':'Modifica documento'),el('small','hint','Editor foto v12'));
 if(record?.label)heading.append(el('span','expiry-editor-kind',titleOf(record)));
 form.append(heading);
 if(renew)form.append(el('p','hint','Inserisci le nuove date: il ciclo di avvisi riparte dalla nuova scadenza e gli avvisi precedenti vengono archiviati.'+(record?.kind==='patente'?' Tutte le categorie seguono la nuova scadenza, salvo date diverse indicate sotto.':'')));
 const kind=el('select');for(const [v,l] of X.KINDS)kind.append(new Option(l,v));
 kind.value=record?.kind||'patente';kind.disabled=!create;
 const label=el('input');label.maxLength=80;label.value=record?.label||'';label.autocomplete='off';
 const number=el('input');number.maxLength=40;number.value=record?.document_number||'';number.autocomplete='off';number.autocapitalize='characters';
 const issued=dateInput(renew?today:record?.issued_on),expires=dateInput(renew?'':record?.expires_on);
 const notes=el('textarea');notes.maxLength=1000;notes.rows=3;notes.value=record?.notes||'';
 const cats=el('fieldset','expiry-category-picker');
 // One date per group at most: categories follow the document expiry unless
 // a whole group (or, rarely, a single category) expires on another day.
 const selected=new Set((record?.categories||[]).map(c=>c.code));
 const loaded=R.licenseDatesFromRecord(record?.categories,record?.expires_on);
 const groupDates=renew?{}:{...loaded.groups};
 const overrides=renew?new Map():new Map(loaded.overrides);
 const checkRow=(code,name,onChange)=>{
  const row=el('div','expiry-category-row');
  const check=el('input');check.type='checkbox';check.checked=selected.has(code);check.id='cat-'+code;
  const lab=el('label','',name);lab.htmlFor=check.id;
  check.addEventListener('change',()=>{if(check.checked)selected.add(code);else{selected.delete(code);overrides.delete(code);}onChange();});
  row.append(check,lab);return row;
 };
 const groupBox=group=>{
  const box=el('div','expiry-group');
  const head=el('div','expiry-group-head');head.append(el('strong','',group.label),el('small','',group.rule));
  const grid=el('div','expiry-category-grid');
  const dates=el('div','expiry-group-date');
  const drawDates=()=>{
   const chosenCodes=group.codes.filter(c=>selected.has(c));
   dates.hidden=!chosenCodes.length;
   if(!chosenCodes.length){dates.replaceChildren();return;}
   const mode=el('select');mode.setAttribute('aria-label','Scadenza categorie '+group.label);
   mode.append(new Option('Stessa scadenza della patente','same'),new Option('Data diversa per '+group.label.toLowerCase(),'own'));
   mode.value=groupDates[group.id]?'own':'same';
   const own=dateInput(groupDates[group.id]||'');own.hidden=own.disabled=mode.value!=='own';
   own.setAttribute('aria-label','Scadenza '+group.label+' (colonna 11)');
   own.addEventListener('change',()=>{groupDates[group.id]=own.value||'';});
   mode.addEventListener('change',()=>{
    own.hidden=own.disabled=mode.value!=='own';
    groupDates[group.id]=mode.value==='own'?(own.value||''):null;
    if(mode.value==='own')own.focus();
   });
   const exceptions=el('details','expiry-exceptions');
   exceptions.append(el('summary','','Una categoria scade in un giorno diverso?'));
   for(const code of chosenCodes){
    const d=dateInput(overrides.get(code)||'');d.setAttribute('aria-label','Scadenza categoria '+code);
    d.addEventListener('change',()=>{if(d.value)overrides.set(code,d.value);else overrides.delete(code);});
    exceptions.append(field(code+' (vuoto = come il gruppo)',d));
   }
   exceptions.open=chosenCodes.some(c=>overrides.has(c));
   dates.replaceChildren(field('Scadenza',mode),own,exceptions);
  };
  for(const code of group.codes)grid.append(checkRow(code,code,drawDates));
  drawDates();
  box.append(head,grid,dates);return box;
 };
 const drawCategories=()=>{
  const options=categoryOptions(kind.value);
  cats.hidden=!options.length;
  cats.replaceChildren(el('legend','','Categorie'));
  if(kind.value==='patente'){for(const group of R.LICENSE_GROUPS)cats.append(groupBox(group));return;}
  const grid=el('div','expiry-category-grid');
  for(const [code,name] of options)grid.append(checkRow(code,name,()=>{}));
  if(options.length)cats.append(grid,el('small','hint','Una sola scadenza per tutte le categorie selezionate.'));
 };
 const rule=el('p','hint expiry-rule');
 const expiryLabel=()=>kind.value==='personalizzato'?'Scadenza (facoltativa)':kind.value==='patente'?'Scadenza (campo 4b) *':'Scadenza *';
 const paintRule=()=>{rule.textContent=R.KIND_RULES[kind.value]||'';rule.hidden=!rule.textContent;};
 let autoExtra=[];
 kind.addEventListener('change',()=>{
  selected.clear();overrides.clear();for(const k of Object.keys(groupDates))delete groupDates[k];
  drawCategories();paintRule();
  labelWrap.firstChild.textContent=kind.value==='personalizzato'?'Nome del documento *':'Descrizione (facoltativa)';
  expiresWrap.firstChild.textContent=expiryLabel();
  if(create){
   // Renewal lead time (CQC course, ADR refresher): suggested, still editable.
   for(const d of autoExtra)chosen.delete(d);
   autoExtra=[...(R.KIND_EXTRA_REMINDERS[kind.value]||[])].filter(d=>!chosen.has(d));
   for(const d of autoExtra)chosen.add(d);
   drawReminders();
  }
 });
 drawCategories();paintRule();
 const labelWrap=field(kind.value==='personalizzato'?'Nome del documento *':'Descrizione (facoltativa)',label);
 const expiresWrap=field(expiryLabel(),expires);
 const datePair=el('div','expiry-date-pair');datePair.append(field('Rilascio',issued),expiresWrap);
 const hooks={arm:()=>armPicker(dialog),settle:()=>{if(picker?.dialog===dialog&&!picker.suspended&&!document.hidden)resetPicker();}};
 const front=fileSlot('Fronte o PDF unico',record?.front_document_id,files,hooks),back=fileSlot('Retro (facoltativo)',record?.back_document_id,files,hooks);
 const reminders=el('fieldset','expiry-reminders');reminders.append(el('legend','','Preavvisi · giorni prima della scadenza'));
 const chosen=new Set(record?.reminder_days||X.DEFAULT_REMINDER_DAYS);
 const reminderList=el('div','expiry-reminder-list');
 const drawReminders=()=>{
  reminderList.replaceChildren();
  for(const d of [...new Set([...X.DEFAULT_REMINDER_DAYS,...chosen])].sort((a,b)=>b-a)){
   const id='rem-'+d+'-'+Math.random().toString(36).slice(2,7);
   const c=el('input');c.type='checkbox';c.id=id;c.checked=chosen.has(d)||d===0;c.disabled=d===0;
   c.addEventListener('change',()=>{if(c.checked)chosen.add(d);else chosen.delete(d);});
   const l=el('label','',d===0?'Alla scadenza':d+' gg');l.title=d===0?'Il giorno della scadenza':d===1?'1 giorno prima':d+' giorni prima';l.htmlFor=id;
   const row=el('span','expiry-reminder');row.append(c,l);reminderList.append(row);
  }
 };
 drawReminders();
 const extra=el('input');extra.type='number';extra.min='1';extra.max='365';extra.step='1';extra.inputMode='numeric';extra.placeholder='es. 120';
 const addExtra=button('Aggiungi','outline small',async()=>{
  const n=Number(extra.value);
  if(!Number.isInteger(n)||n<1||n>365){status('Preavviso fra 1 e 365 giorni.','error');return;}
  if(chosen.size>=X.MAX_REMINDERS&&!chosen.has(n)){status('Massimo '+X.MAX_REMINDERS+' preavvisi.','error');return;}
  chosen.add(n);extra.value='';drawReminders();
 });
 const extraRow=el('div','expiry-reminder-extra');extraRow.append(field('Preavviso personalizzato (giorni)',extra),addExtra);
 reminders.append(reminderList,extraRow);
 const error=el('p','notice error');error.hidden=true;error.setAttribute('role','alert');
 const progress=el('p','hint');progress.hidden=true;progress.setAttribute('role','status');
 const save=el('button','primary',renew?'Conferma rinnovo':'Salva');save.type='submit';
 const cancel=button('Annulla','outline',async()=>dialog.close());
 const buttons=el('div','preview-actions expiry-editor-actions');buttons.append(cancel,save);
 form.append(field('Tipo di documento',kind),labelWrap,field('Numero documento',number,'Visibile solo a te; non compare mai nelle notifiche.'),
  rule,datePair,cats,
  front.box,back.box,reminders,field('Note',notes),progress,error,buttons);
 dialog.append(form);
 const categoriesToSave=()=>{
  const order=categoryOptions(kind.value).map(([code])=>code).filter(code=>selected.has(code));
  return kind.value==='patente'?R.licenseCategoriesToSave(order,groupDates,overrides,expires.value||null):order.map(code=>({code,expires_on:null}));
 };
 for(const input of [front.upload,back.upload]){
  input.addEventListener('click',event=>{if(event.isTrusted)armPicker(dialog);});
  const settled=()=>{if(picker?.dialog===dialog&&!picker.suspended&&!document.hidden)resetPicker();};
  input.addEventListener('change',settled);input.addEventListener('cancel',settled);
 }
 form.addEventListener('pointerdown',event=>{
  if(picker?.dialog===dialog&&!picker.suspended&&event.target!==front.upload&&event.target!==back.upload)resetPicker();
 });
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(dialog.hidden||!active()||account.getAccountId()!==owner||save.disabled)return;
  resetPicker();error.hidden=true;save.disabled=true;
  try{
   const upload=async(slot,side)=>{
    const file=slot.upload.files?.[0];
    if(!file)return slot.select.value||null;
    if(slot.sent?.file===file)return slot.sent.id;
    status('Caricamento '+side+' in corso… non chiudere l’app.');
    progress.textContent='Caricamento '+side+' in corso… non chiudere l’app.';progress.hidden=false;
    const base=kind.value==='personalizzato'?(label.value.trim()||'Documento'):X.kindLabel(kind.value);
    const result=await api.upload(file,{title:(base+' – '+side).slice(0,120),folder:X.KIND_FOLDER[kind.value]});
    const id=result?.document?.id;
    if(typeof id!=='string'||!id)throw Error('Caricamento '+side+' non confermato dal server: riprova.');
    slot.sent={file,id};
    return id;
   };
   const input={kind:kind.value,label:label.value,document_number:number.value,issued_on:issued.value,
    expires_on:expires.value,notes:notes.value,reminder_days:[...chosen],
    categories:categoriesToSave(),
    front_document_id:front.select.value||null,back_document_id:back.select.value||null};
   for(const [slot,side] of [[front,'fronte'],[back,'retro']]){
    if(slot.cameraOpen())throw Error('La fotocamera ('+side+') è ancora aperta: premi «Scatta» per fare la foto oppure «Annulla».');
    if(slot.picked()&&!slot.upload.files?.[0])throw Error('La foto ('+side+') non è più disponibile: scattala o sceglila di nuovo.');
   }
   // Validate locally before any upload, then again on the server.
   const missing=kind.value==='patente'&&R.LICENSE_GROUPS.find(g=>groupDates[g.id]===''&&g.codes.some(c=>selected.has(c)));
   if(missing)throw Error('Indica la scadenza per «'+missing.label+'» oppure scegli «Stessa scadenza della patente».');
   X.validateRecordInput({...input,front_document_id:null,back_document_id:null},today);
   if(renew)X.validateRenewal(record,X.validateRecordInput({...input,front_document_id:null,back_document_id:null},today));
   input.front_document_id=await upload(front,'fronte');
   input.back_document_id=await upload(back,'retro');
   const valid=X.validateRecordInput(input,today);
   const saved=create?await api.createRecord(valid):renew?await api.renewRecord(record.id,record.version,valid):await api.updateRecord(record.id,record.version,valid);
   const sent=[front.sent&&'fronte',back.sent&&'retro'].filter(Boolean);
   // The editor closes only when the server confirms the exact attachment links.
   const rec=saved?.record;
   if(!rec||(rec.front_document_id||null)!==(valid.front_document_id||null)||(rec.back_document_id||null)!==(valid.back_document_id||null))
    throw Error('Documento salvato, ma gli allegati non risultano collegati'+(sent.length?' (il file è già nell’Archivio file)':'')+'. Riapri «Modifica» e riprova.');
   dialog.close();
   status((create?'Documento aggiunto: riceverai gli avvisi prima della scadenza.':renew?'Rinnovo registrato: nuova scadenza attiva su tutti i dispositivi.':'Documento aggiornato.')+(sent.length?' Allegati caricati: '+sent.join(' e ')+'.':valid.front_document_id?' Allegato già presente.':' Nessun allegato: nessuna foto è stata aggiunta.'),'success');
   refreshArchive();
  }catch(e){
   error.textContent=e?.message||'Salvataggio non riuscito.';error.hidden=false;status('');
   if(e?.status===409&&/altro dispositivo/.test(e.message||'')){
    if(front.sent||back.sent)status('Le foto sono già nell’Archivio file: riaprile da «Modifica» dopo l’aggiornamento.','error');
    dialog.close();
   }
  }finally{save.disabled=false;progress.hidden=true;void loadRecords();}
 });
 dialog.addEventListener('close',()=>{front.dispose();back.dispose();if(picker?.dialog===dialog)resetPicker();dialog.remove();},{once:true});
 document.body.append(dialog);dialog.showModal();
}

/* -------------------------------------------------------- notifications */
async function refreshUnread(){
 try{
  const r=await api.expirySummary();
  if(!active())return;
  paintUnread(Number.isSafeInteger(r?.unread)?r.unread:0);
  void saveExpirySummary(account.getAccountId(),{items:Array.isArray(r?.items)?r.items:[],unread:r?.unread||0});
 }catch{/* the badge is informative only */}
}
function paintUnread(count){
 const badge=$('expiry-unread');badge.dataset.count=String(count);
 badge.textContent=count>99?'99+':String(count);badge.hidden=!count;
 badge.setAttribute('aria-label',count+' notifiche non lette');
 $('notif-settings').setAttribute('aria-label',count?'Impostazioni notifiche, '+count+' non lette':'Impostazioni notifiche');
}
function noticeText(n){
 const days=X.daysUntil(n.expires_on,today);
 const name='«'+(n.kind==='personalizzato'?(n.label||'Documento personale'):X.kindLabel(n.kind))+'»';
 if(days<0)return name+' è scaduto il '+fmt(n.expires_on)+'.';
 if(days===0)return name+' scade oggi ('+fmt(n.expires_on)+').';
 return name+' scade tra '+days+(days===1?' giorno':' giorni')+' ('+fmt(n.expires_on)+').';
}
async function loadNotifications(){
 if(!active())return;
 const g=generation,owner=account.getAccountId();
 const list=$('notifications-list');
 if(!list.children.length)list.append(el('p','hint','Caricamento notifiche…'));
 try{
  const result=await api.notifications();
  if(g!==generation||owner!==account.getAccountId()||!active())return;
  if(!Array.isArray(result?.notifications))throw Error('Notifiche non valide.');
  today=X.parseIsoDate(result.today)||today;
  paintUnread(result.unread||0);
  const items=result.notifications.map(n=>{
   const days=X.daysUntil(n.expires_on,today),st=X.validityStatus(days);
   const row=el('article','notice-row level-'+st.level+(n.read_at?' read':' unread'));
   const text=el('div','notice-text');
   text.append(el('strong','',noticeText(n)),el('small','',(n.threshold===0?'Avviso alla scadenza':'Preavviso di '+n.threshold+' giorni')+' · '+
    new Intl.DateTimeFormat('it-IT',{dateStyle:'short'}).format(new Date(n.created_at))));
   row.append(indicator(st.level,st.label),text);
   if(!n.read_at)row.append(button('Segna come letta','text-button',async()=>{await api.markNotificationsRead([n.id]);await loadNotifications();}));
   return row;
  });
  list.replaceChildren(...items);
  if(!items.length)list.append(el('p','hint empty-personal','Nessuna notifica. Gli avvisi compaiono qui a 90, 60, 30, 15, 7 e 1 giorno e alla scadenza (o secondo i preavvisi scelti).'));
  $('notifications-read-all').disabled=!result.unread;
 }catch(error){if(g===generation)status(error.message||'Impossibile aggiornare le notifiche.','error','notif-status');}
}

/* ------------------------------------------------------------------ push */
function pushPaint(message,error=false){
 const s=$('push-state');s.textContent=message;s.classList.toggle('error',error);
 $('push-enable').disabled=!push.ready||push.busy||Boolean(push.pending)||push.conflict||globalThis.Notification?.permission==='denied';
 $('push-enable').textContent=push.enabled?'Aggiorna su questo dispositivo':'Attiva notifiche push';
 $('push-test').disabled=!push.enabled||push.busy;$('push-disable').disabled=!push.enabled||push.busy;
 $('push-actions').hidden=!push.env?.supported||!push.ready;
 $('push-upgrade').hidden=!push.pending&&(!push.offer||!push.enabled);$('push-upgrade').disabled=push.busy;
 $('push-upgrade').textContent=push.pending?'Continua':'Aggiorna sicurezza notifiche';
}
async function pushInit(){
 push.env=detectPushEnvironment(window);
 if(!push.env.supported){
  push.ready=false;
  pushPaint(push.env.message);
  return;
 }
 if(push.busy||push.pending)return;
 push.busy=true;pushPaint('Controllo notifiche…');
 try{
  const config=await api.pushConfig();
  if(!config?.available){push.ready=false;pushPaint('Notifiche push non ancora attive. Il centro notifiche e la dashboard funzionano comunque.');return;}
  push.key=applicationServerKey(config.publicKey);
  let timer;
  push.registration=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Apri prima LTS dalla schermata Home, poi torna qui.')),12000);})]).finally(()=>clearTimeout(timer));
  push.subscription=await push.registration.pushManager.getSubscription();
  const granted=Notification.permission==='granted';
  const status=push.subscription&&granted?await api.pushStatus(push.subscription.toJSON()):null;
  const kind=classifySubscription({subscription:push.subscription,v1Key:push.key,status});
  push.conflict=kind.conflict;push.keyId=kind.keyId||'v1';push.offer=push.conflict?null:validOffer(status);
  push.ready=true;
  if(push.conflict){
   pushPaint('Questo dispositivo ha già un’altra registrazione notifiche LTS: per non interrompere i promemoria esistenti non viene modificata. Le scadenze restano nel Centro notifiche.');return;
  }
  push.enabled=Boolean(push.subscription&&granted&&status?.enabled);
  pushPaint(Notification.permission==='denied'?'Notifiche bloccate: consentile nelle impostazioni del dispositivo per LTS.':
   push.enabled?'Avvisi push attivi su questo dispositivo, anche ad app chiusa.':'Attiva le notifiche per ricevere gli avvisi anche ad app chiusa.');
 }catch(error){push.ready=false;pushPaint(error?.message||'Notifiche non verificabili ora. Riprova più tardi.',true);}
 finally{push.busy=false;$('push-test').disabled=!push.enabled;$('push-disable').disabled=!push.enabled;$('push-enable').disabled=!push.ready||push.conflict;}
}
async function pushEnable(){
 if(!push.ready||push.busy||push.pending||push.conflict)return;
 push.busy=true;
 try{
  // No await before this call: Safari requires the button activation.
  const permission=Notification.permission==='granted'?'granted':await Notification.requestPermission();
  if(permission!=='granted'){pushPaint(permission==='denied'?'Notifiche non consentite. Puoi abilitarle nelle impostazioni del dispositivo.':'Nessun consenso: gli avvisi push restano disattivati.');return;}
  push.subscription=await push.registration.pushManager.getSubscription()||
   await push.registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:push.key});
  const timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone||X.EXPIRY_TIME_ZONE;
  const result=await api.pushSubscribe(push.subscription.toJSON(),timeZone,push.keyId==='v2'?{keyId:'v2'}:{});
  if(result?.enabled!==true)throw Error('Attivazione non confermata.');
  push.enabled=true;pushPaint('Avvisi push attivi su questo dispositivo, anche ad app chiusa.');
 }catch(error){pushPaint(error?.message||'Attivazione non completata. Riprova.',true);}
 finally{push.busy=false;pushPaint($('push-state').textContent,$('push-state').classList.contains('error'));}
}
async function pushMigrate(){
 if(push.busy||Notification.permission!=='granted'||(!push.pending&&(!push.offer||!push.enabled||!push.subscription)))return;
 push.busy=true;pushPaint('Aggiornamento delle notifiche in corso…');
 try{
  // A continuation is invoked directly from the click, before asynchronous work.
  const timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone||X.EXPIRY_TIME_ZONE;
  const owner=account.getAccountId();
  const r=await (push.pending?push.pending():migrateSubscription({registration:push.registration,subscription:push.subscription,api,offer:push.offer,
   previous:{keyId:push.keyId,key:push.key},timeZone,isCurrent:()=>active()&&account.getAccountId()===owner}));
  if(!active()||account.getAccountId()!==owner)return;
  push.subscription=r.subscription;push.pending=r.resume||null;
  if(r.pending){push.enabled=false;pushPaint(r.message,true);}
  else if(r.ok){push.keyId=r.keyId;push.offer=null;push.enabled=true;pushPaint('Notifiche aggiornate su questo dispositivo.');}
  else if(r.recovered){push.keyId=r.keyId;push.offer=null;push.enabled=true;pushPaint(r.proofPending?'Notifiche precedenti registrate. Premi Prova per verificare la consegna.':'Notifiche precedenti ripristinate.',true);}
  else{push.enabled=false;pushPaint('Aggiornamento non confermato. Premi «Attiva notifiche push» per riattivare gli avvisi.',true);}
 }catch(error){pushPaint(error?.message||'Aggiornamento non riuscito.',true);}
 finally{push.busy=false;pushPaint($('push-state').textContent,$('push-state').classList.contains('error'));}
}
async function pushDisable(){
 if(!push.subscription||push.busy)return;
 push.busy=true;
 try{
  // Server-side only: the browser registration may also serve the trip reminders.
  await api.pushUnsubscribe(push.subscription.toJSON());
  push.enabled=false;pushPaint('Avvisi push disattivati su questo dispositivo. Il centro notifiche resta attivo.');
 }catch(error){pushPaint(error?.message||'Disattivazione non confermata. Riprova.',true);}
 finally{push.busy=false;pushPaint($('push-state').textContent,$('push-state').classList.contains('error'));}
}
async function pushTest(){
 if(!push.enabled||push.busy)return;
 push.busy=true;
 try{
  const r=await api.pushTest(push.subscription.toJSON());
  pushPaint(r?.sent?'Prova inviata: controlla le notifiche del dispositivo.':'Prova non confermata dal servizio push. Riprova più tardi.',!r?.sent);
 }catch(error){pushPaint(error?.message||'Prova non riuscita.',true);}
 finally{push.busy=false;pushPaint($('push-state').textContent,$('push-state').classList.contains('error'));}
}

/** Same driver back on a device with push already on: re-bind it to the live
 * session without prompts (logout/re-login would otherwise silence it). */
let rebound=false;
async function pushRebind(){
 if(rebound||globalThis.Notification?.permission!=='granted'||!navigator.serviceWorker?.getRegistration)return;
 rebound=true;
 try{
  const registration=await navigator.serviceWorker.getRegistration();
  const subscription=await registration?.pushManager?.getSubscription();
  if(subscription&&active())await api.pushStatus(subscription.toJSON());
 }catch{/* informative only */}
}

/* ------------------------------------------------------------------ init */
export function reloadExpiry(){
 if(!$('personal')?.hidden)setView(view);
 if(wantPanel){wantPanel=false;openPanel();}else if(panelOpen()){void loadNotifications();void pushInit();}
}
export function hideExpiry(options){clear(options);}
export function initExpiry(options={}){
 if(typeof options.openPreview==='function')openPreview=options.openPreview;
 if(typeof options.refreshArchive==='function')refreshArchive=options.refreshArchive;
 for(const b of document.querySelectorAll('[data-personal-view]'))b.addEventListener('click',()=>setView(b.dataset.personalView));
 $('notif-settings').hidden=false;
 $('notif-settings').addEventListener('click',()=>(panelOpen()?closePanel():openPanel()));
 $('notif-close').addEventListener('click',()=>closePanel());
 $('notif-panel').querySelector('[data-notif-close]').addEventListener('click',()=>closePanel());
 document.addEventListener('keydown',trapFocus);
 window.addEventListener('popstate',()=>closePanel({fromPop:true}));
 $('expiry-add').addEventListener('click',()=>void openEditor(null,'create').catch(e=>status(e.message,'error')));
 $('expiry-trash-toggle').addEventListener('click',()=>{
  trash=!trash;$('expiry-trash-toggle').setAttribute('aria-pressed',String(trash));
  $('expiry-trash-toggle').textContent=trash?'Torna alle scadenze':'Cestino';
  $('expiry-add').hidden=trash;$('expiry-summary').hidden=trash;$('expiry-list').replaceChildren();void loadRecords();
 });
 $('notifications-read-all').addEventListener('click',async()=>{
  try{await api.markNotificationsRead('all');await loadNotifications();}catch(e){status(e.message,'error','notif-status');}
 });
 $('push-enable').addEventListener('click',()=>void pushEnable());
 $('push-upgrade').addEventListener('click',()=>void pushMigrate());
 $('push-disable').addEventListener('click',()=>void pushDisable());
 $('push-test').addEventListener('click',()=>void pushTest());
 if(location.hash==='#notifiche')wantPanel=true;
 // Dalla dashboard: «#scadenze-cqc» apre e mostra la card di quel tipo.
 const deep=/^#scadenze-([a-z]{2,20})$/.exec(location.hash);
 if(deep&&X.KINDS.some(([k])=>k===deep[1]))pendingKind=deep[1];
 window.addEventListener('lts-documents-ready',resumePicker);
 window.addEventListener('lts-documents-unavailable',()=>clear());
 for(const name of ['lts-documents-unavailable','lts-account-locked'])window.addEventListener(name,()=>closePanel());
 window.addEventListener('lts-account-locked',()=>{clear();void clearExpirySummary();});
 setInterval(()=>{if(active()&&!busy&&!document.querySelector('dialog.expiry-editor[open]')){
  today=X.todayIn();if(!$('personal').hidden&&view==='scadenze')void loadRecords();if(panelOpen())void loadNotifications();
 }},60000);
}
