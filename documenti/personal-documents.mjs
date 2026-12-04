/**
 * «I miei documenti» → Documenti personali (owner-only archive).
 * The server is the single source of truth: every device sees the same list
 * after login, refresh or PWA reinstall. Nothing is stored in the browser;
 * the list is cleared whenever the app goes to the background.
 */
import * as account from '../account-access.mjs';
import * as api from './personal-api.mjs?v=20261204-camera-live-v12';
import {denyFramedPage} from '../frame-guard.mjs';
import {initExpiry,reloadExpiry,hideExpiry} from './personal-expiry.mjs?v=20261204-camera-live-v12';
if(denyFramedPage())throw new Error('Pagina non disponibile in un frame.');
const $=id=>document.getElementById(id);
const folderName=new Map(api.FOLDERS);
let trashView=false,generation=0,busy=false,refreshTimer=null,preview=null;
function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n;}
function status(message='',kind='info'){
 const box=$('personal-status');box.textContent=message;box.hidden=!message;
 box.classList.toggle('error',kind==='error');box.classList.toggle('success',kind==='success');
}
const active=()=>!$('personal').hidden&&!document.hidden&&account.isVerified()&&account.getRole()==='driver';
function fillFolders(select,withAll){
 select.replaceChildren(...(withAll?[new Option('Tutte le cartelle','')]:[]),
  ...api.FOLDERS.map(([v,l])=>new Option(l,v)));
}
function size(bytes){return bytes>=1048576?(bytes/1048576).toFixed(1).replace('.',',')+' MB':Math.max(1,Math.round(bytes/1024))+' KB';}
const when=t=>new Intl.DateTimeFormat('it-IT',{dateStyle:'short',timeStyle:'short'}).format(new Date(t));
function clear(){
 generation++;busy=false;closePreview();
 $('personal-list').replaceChildren();$('personal-list').setAttribute('aria-busy','false');
}
function closePreview(){if(preview?.open)preview.close();preview=null;}
function openPreview(blob,doc){
 const url=URL.createObjectURL(blob);
 const dialog=el('dialog','document-preview');
 dialog.append(el('h2','',doc.title));
 const actions=el('div','preview-actions');
 const save=el('a','outline link-button','Scarica');
 save.href=url;save.download=String(doc.original_filename||'documento').replace(/[^a-zA-Z0-9._-]/g,'_').slice(0,120);
 actions.append(save);dialog.append(actions);
 if(blob.type==='application/pdf'){
  const frame=el('iframe','document-pdf-frame');frame.title='Anteprima '+doc.title;
  frame.setAttribute('sandbox','allow-downloads');frame.setAttribute('referrerpolicy','no-referrer');frame.src=url;
  dialog.append(frame);
 }else{
  const img=el('img','document-image-preview');img.alt='Anteprima '+doc.title;img.src=url;dialog.append(img);
 }
 const close=el('button','text-button','Chiudi');close.type='button';close.addEventListener('click',()=>dialog.close());
 dialog.append(close);
 dialog.addEventListener('close',()=>{URL.revokeObjectURL(url);dialog.remove();if(preview===dialog)preview=null;},{once:true});
 document.body.append(dialog);preview=dialog;dialog.showModal();
}
function editDialog(doc){
 const dialog=el('dialog','document-preview personal-edit');
 const form=el('form');form.method='dialog';
 form.append(el('h2','','Rinomina o sposta'));
 const titleLabel=el('label','', 'Nome');const title=el('input');title.maxLength=120;title.required=true;title.value=doc.title;title.name='title';titleLabel.append(title);
 const folderLabel=el('label','','Cartella');const folder=el('select');fillFolders(folder,false);folder.value=doc.folder;folderLabel.append(folder);
 const buttons=el('div','preview-actions');
 const cancel=el('button','text-button','Annulla');cancel.type='button';cancel.addEventListener('click',()=>dialog.close());
 const save=el('button','primary','Salva');save.type='submit';
 buttons.append(cancel,save);form.append(titleLabel,folderLabel,buttons);dialog.append(form);
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(!title.value.trim()){status('Il nome non può essere vuoto.','error');return;}
  save.disabled=true;
  try{await api.rename(doc.id,doc.version,title.value.trim(),folder.value);dialog.close();status('Documento aggiornato.','success');}
  catch(error){status(error.message,'error');if(error.status===409)dialog.close();}
  finally{save.disabled=false;void load();}
 });
 dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 document.body.append(dialog);dialog.showModal();title.focus();
}
function row(doc){
 const item=el('article','document-row personal-row');item.dataset.id=doc.id;
 const details=el('div');
 details.append(el('strong','',doc.title));
 details.append(el('small','',(folderName.get(doc.folder)||'Altro')+' · '+size(doc.file_size)+' · '+
  (doc.mime_type==='application/pdf'?'PDF':doc.mime_type==='image/png'?'PNG':'JPG')));
 details.append(el('small','',doc.deleted_at?'Nel cestino dal '+when(doc.deleted_at):'Aggiornato il '+when(doc.updated_at)));
 const actions=el('div','actions');
 const button=(label,cls,fn)=>{const b=el('button',cls,label);b.type='button';b.addEventListener('click',async()=>{
  b.disabled=true;try{await fn();}catch(error){status(error.message||'Operazione non riuscita.','error');}finally{b.disabled=false;}});actions.append(b);};
 if(doc.deleted_at){
  button('Ripristina','outline',async()=>{await api.restore(doc.id,doc.version);status('Documento ripristinato.','success');await load();});
 }else{
  button('Apri','outline',async()=>{const g=generation;const blob=await api.download(doc.id);if(g===generation&&active())openPreview(blob,doc);});
  button('Rinomina','text-button',async()=>editDialog(doc));
  button('Elimina','text-button danger',async()=>{
   if(!window.confirm('Spostare «'+doc.title+'» nel cestino? Potrai ripristinarlo in qualsiasi momento dal Cestino.'))return;
   await api.trash(doc.id,doc.version);status('Documento spostato nel cestino.','success');await load();
  });
 }
 item.append(details,actions);
 return item;
}
async function load(){
 // The file archive is one of the three views (Scadenze, Notifiche, Archivio file).
 if(!active()||$('archive-view').hidden)return;
 const g=++generation,owner=account.getAccountId();
 busy=true;$('personal-list').setAttribute('aria-busy','true');$('personal-refresh').disabled=true;
 const loading=el('p','hint personal-loading','Caricamento documenti…');
 if(!$('personal-list').children.length)$('personal-list').append(loading);
 try{
  const filter={trash:trashView};
  if($('personal-filter').value)filter.folder=$('personal-filter').value;
  const result=await api.list(filter);
  if(g!==generation||owner!==account.getAccountId()||!active())return;
  if(!Array.isArray(result?.documents))throw Error('Elenco non valido.');
  const rows=result.documents.map(row);
  $('personal-list').replaceChildren(...rows);
  if(!rows.length)$('personal-list').append(el('p','hint empty-personal',trashView?'Il cestino è vuoto.':'Nessun documento personale. Carica il primo con il modulo qui sopra.'));
 }catch(error){
  if(g===generation){loading.remove();status(error.message||'Impossibile aggiornare l’elenco.','error');}
 }finally{
  if(g===generation){busy=false;$('personal-list').setAttribute('aria-busy','false');$('personal-refresh').disabled=false;}
 }
}
function show(on){
 $('personal').hidden=!on;
 for(const id of ['payroll-toolbar','payroll-panel'])$(id).hidden=on;
 const tab=document.querySelector('[data-personal-tab]');
 tab.classList.toggle('selected',on);tab.setAttribute('aria-pressed',String(on));
 if(on){
  for(const b of document.querySelectorAll('[data-category]')){b.classList.remove('selected');b.setAttribute('aria-pressed','false');}
  status('');reloadExpiry();
 }else{clear();hideExpiry();}
}
export function openPersonal(){show(true);}
function init(){
 if(!api.personalConfigured())return;
 const tab=document.querySelector('[data-personal-tab]');
 tab.hidden=false;
 initExpiry({openPreview,refreshArchive:()=>void load()});
 fillFolders($('personal-folder'),false);$('personal-folder').value='altro';
 fillFolders($('personal-filter'),true);
 tab.addEventListener('click',()=>show(true));
 // Payroll categories take the panel back (capture: before their own handler).
 for(const b of document.querySelectorAll('[data-category]'))b.addEventListener('click',()=>{if(!$('personal').hidden)show(false);},true);
 $('personal-file').addEventListener('change',()=>{
  const f=$('personal-file').files?.[0];
  if(f&&!$('personal-title-input').value.trim())$('personal-title-input').value=f.name.replace(/\.[^.]+$/,'').slice(0,120);
 });
 $('personal-upload').addEventListener('submit',async event=>{
  event.preventDefault();
  if(busy&&$('personal-submit').disabled)return;
  const file=$('personal-file').files?.[0];
  $('personal-submit').disabled=true;$('personal-progress').hidden=false;
  status('Caricamento in corso… non chiudere l’app.');
  try{
   await api.upload(file,{title:$('personal-title-input').value,folder:$('personal-folder').value});
   $('personal-upload').reset();$('personal-folder').value='altro';
   status('Documento caricato e disponibile su tutti i tuoi dispositivi.','success');
   trashView=false;$('personal-trash-toggle').setAttribute('aria-pressed','false');
   await load();
  }catch(error){status(error.message||'Caricamento non riuscito. Riprova.','error');}
  finally{$('personal-submit').disabled=false;$('personal-progress').hidden=true;}
 });
 $('personal-filter').addEventListener('change',()=>void load());
 $('personal-refresh').addEventListener('click',()=>void load());
 $('personal-trash-toggle').addEventListener('click',()=>{
  trashView=!trashView;$('personal-trash-toggle').setAttribute('aria-pressed',String(trashView));
  $('personal-trash-toggle').textContent=trashView?'Torna ai documenti':'Cestino';
  $('personal-list').replaceChildren();void load();
 });
 // Cross-device sync: refetch on return to foreground and every minute while visible.
 document.addEventListener('visibilitychange',()=>{if(document.hidden){clear();hideExpiry({preservePicker:true});}else reloadExpiry();});
 window.addEventListener('pagehide',event=>{clear();hideExpiry({preservePicker:event.persisted===true});});
 // Deep link from a push notice or the dashboard card: open «Personali».
 if(['#scadenze','#notifiche'].includes(location.hash)||/^#scadenze-[a-z]{2,20}$/.test(location.hash)||
    document.documentElement.dataset.ltsPersonalFallback==='1')show(true);
 window.addEventListener('lts-documents-ready',()=>{if(!$('personal').hidden)reloadExpiry();});
 window.addEventListener('lts-account-locked',()=>{clear();if(!$('personal').hidden)status('Sessione chiusa. Accedi nuovamente.','error');});
 refreshTimer=setInterval(()=>{if(!busy)void load();},60000);
}
init();
