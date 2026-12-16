/** Transport for the driver's PERSONAL archive. No document data is cached or persisted in the browser. */
import * as account from '../account-access.mjs';
import runtime from '../runtime-config.mjs';
const PATH='/functions/v1/lts-driver-documents';
export const FOLDERS=[['patente','Patente'],['cqc','CQC'],['tachigrafo','Carta tachigrafica'],
 ['identita','Identità'],['sanitari','Visite mediche'],['formazione','Formazione'],['altro','Altro']];
export const MAX_BYTES=8388608;
/** Configured only when this build points the archive at its OWN Auth project. */
export function personalEndpoint(){
 const configured=runtime.accountAuth?.personalDocumentsEndpoint;
 const login=runtime.accountAuth?.loginEndpoint;
 if(typeof configured!=='string'||!configured.trim()||typeof login!=='string')return null;
 let url,auth;
 try{url=new URL(configured);auth=new URL(login);}catch{return null;}
 const expectedAuthOrigin=runtime.environment==='qa'?'https://sywxretbfgwxwhvdcknq.supabase.co':'https://otrqynkscpbeyuvdlgpg.supabase.co';
 if(auth.origin!==expectedAuthOrigin||auth.pathname!=='/functions/v1/lts-phone-auth'||auth.username||auth.password||auth.search||auth.hash||url.protocol!=='https:'||url.pathname!==PATH||url.search||url.hash||
    url.username||url.password||url.origin!==auth.origin)return null;
 return url.href;
}
export const personalConfigured=()=>personalEndpoint()!==null;
async function request(payload,{multipart=false,binary=false}={}){
 const endpoint=personalEndpoint();
 if(!endpoint)throw Error('Archivio personale non configurato.');
 if(!account.isVerified()||account.getRole()!=='driver')throw Error('Accedi con il tuo account autista.');
 const owner=account.getAccountId();
 const token=await account.getVerifiedAccessToken();
 const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),multipart?120000:30000);
 try{
  const response=await fetch(endpoint,{method:'POST',mode:'cors',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',credentials:'omit',
   headers:{Authorization:'Bearer '+token,...(multipart?{}:{'Content-Type':'application/json'})},
   body:multipart?payload:JSON.stringify(payload),signal:abort.signal});
  // A response that arrives after an account switch is discarded.
  if(account.getAccountId()!==owner)throw Error('Account cambiato: operazione annullata.');
  if(!response.ok){
   const body=await response.json().catch(()=>({}));
   const error=Error(body?.error||'Operazione non riuscita ('+response.status+').');
   error.status=response.status;throw error;
  }
  if(binary){
   const type=(response.headers.get('content-type')||'').split(';')[0];
   if(!['application/pdf','image/jpeg','image/png'].includes(type))throw Error('Formato inatteso.');
   const blob=await response.blob();
   if(blob.size<64||blob.size>MAX_BYTES)throw Error('Documento non valido.');
   return new Blob([blob],{type});
  }
  return response.json();
 }catch(error){
  if(error?.name==='AbortError')throw Error('Connessione lenta: operazione interrotta. Riprova.');
  if(error instanceof TypeError)throw Error('Connessione assente: riprova quando sei online.');
  throw error;
 }finally{clearTimeout(timer);}
}
export const list=(filter={})=>request({action:'list',...filter});
export const rename=(id,version,title,folder)=>request({action:'rename',id,version,title,folder});
export const trash=(id,version)=>request({action:'trash',id,version});
export const restore=(id,version)=>request({action:'restore',id,version});
export const download=id=>request({action:'download',id},{binary:true});
const EXT={'image/jpeg':'jpg','image/png':'png','application/pdf':'pdf'};
/** Camera photos: always re-encode (bakes EXIF rotation, fixes >8 MB, HEIC, nameless) to JPEG (max 2560 px) and name by real type. */
async function prepare(file){
 let type=file.type,blob=file;
 const acceptable=(type==='image/jpeg'||type==='image/png')&&file.size<=MAX_BYTES;
 if((/^image\//.test(type)&&!(type==='image/png'&&file.size<=MAX_BYTES))||(!type&&!/\.pdf$/i.test(file.name))){
  {
   let bmp;
   try{bmp=await createImageBitmap(file,{imageOrientation:'from-image'}).catch(()=>createImageBitmap(file));}catch{
    if(acceptable)return new File([file],'documento.'+EXT[type],{type});
    throw Error('Immagine non leggibile: riprova a scattare la foto.');
   }
   const k=Math.min(1,2560/Math.max(bmp.width,bmp.height));
   const c=document.createElement('canvas');c.width=Math.round(bmp.width*k);c.height=Math.round(bmp.height*k);
   c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);bmp.close?.();
   blob=await new Promise(r=>c.toBlob(r,'image/jpeg',0.85));
   if(!blob){
    if(acceptable)return new File([file],'documento.'+EXT[type],{type});
    throw Error('Immagine non convertibile: riprova.');
   }
   type='image/jpeg';
  }
 }
 const ext=EXT[type]||(/\.(pdf|jpe?g|png)$/i.exec(file.name)||[])[1]?.toLowerCase().replace('jpeg','jpg');
 if(!ext)throw Error('Formato non ammesso: usa PDF, JPG o PNG.');
 const base=(file.name||'documento').replace(/\.[^.]*$/,'').replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,60)||'documento';
 return new File([blob],base+'.'+ext,{type:EXT[type]?type:ext==='pdf'?'application/pdf':ext==='png'?'image/png':'image/jpeg'});
}
export async function upload(input,{title,folder}){
 if(!(input instanceof File))throw Error('Seleziona un file.');
 const file=await prepare(input);
 if(file.size>MAX_BYTES)throw Error('File troppo grande: massimo 8 MB.');
 const form=new FormData();
 form.set('title',String(title||'').trim());form.set('folder',String(folder||'altro'));
 form.set('file',file,file.name);
 return request(form,{multipart:true});
}
// Smart Scadenze V1.0 — same owner-only endpoint, same JWT and driver checks.
export const records=(trash=false)=>request({action:'records',trash});
export const createRecord=record=>request({action:'record_create',record});
export const updateRecord=(id,version,record)=>request({action:'record_update',id,version,record});
export const renewRecord=(id,version,record)=>request({action:'record_renew',id,version,record});
export const trashRecord=(id,version)=>request({action:'record_trash',id,version});
export const restoreRecord=(id,version)=>request({action:'record_restore',id,version});
export const notifications=()=>request({action:'notifications'});
export const markNotificationsRead=ids=>request(ids==='all'?{action:'notifications_read',all:true}:{action:'notifications_read',ids});
export const expirySummary=()=>request({action:'summary'});
export const pushConfig=()=>request({action:'push_config'});
// keyId/replacesEndpoint solo se forniti (migrazione V1↔V2): il percorso predefinito invia esattamente il corpo di prima.
export const pushSubscribe=(subscription,timeZone,options={})=>request({action:'push_subscribe',subscription,timeZone,...(options.keyId?{keyId:options.keyId}:{}),...(options.replacesEndpoint?{replacesEndpoint:options.replacesEndpoint}:{})});
export const pushUnsubscribe=subscription=>request({action:'push_unsubscribe',subscription});
export const pushStatus=subscription=>request({action:'push_status',subscription});
export const pushTest=subscription=>request({action:'push_test',subscription});
