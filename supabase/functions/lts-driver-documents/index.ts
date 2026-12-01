/**
 * LTS «I miei documenti» — archivio PERSONALE dell'autista.
 * Owner-only: every query is bound to the authenticated driver's own user id.
 * Administrators have NO access path here (always 403), by design.
 * JWT is mandatory (gateway verify_jwt + getUser), plus a live server session.
 * No browser access to service_role, tables or Storage. Never hard-deletes.
 */
import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {checkLtsSession} from './lts-session.mjs';
import {inspectPersonalFile,PERSONAL_MAX_BYTES} from './personal-file-security.mjs';
import {readReleaseFlags} from './release-flags.mjs';
import {handleExpiryAction,EXPIRY_ACTIONS} from './expiry-handler.mjs';

const ORIGIN=(()=>{
 const value=Deno.env.get('LTS_DRIVER_DOCS_ALLOWED_ORIGIN')||'https://pasqualemilano0-rgb.github.io';
 let url;
 try{url=new URL(value);}catch{throw Error('LTS driver documents origin non valida');}
 if(url.origin!==value||url.protocol!=='https:'||!url.hostname||url.username||url.password)
  throw Error('LTS driver documents origin non autorizzata');
 return value;
})();
// Fail-closed release switch LTS_DRIVER_DOCS_ENABLED: only the exact value 'yes'
// (lts_release_flags row, else environment) enables the service.
const BUCKET='lts-driver-personal-private';
const MAX_MULTIPART=PERSONAL_MAX_BYTES+32768, MAX_ACTIVE=100, PAGE=50;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AUTH=/^Bearer ([A-Za-z0-9._-]{50,4096})$/;
const FOLDERS=new Set(['patente','cqc','tachigrafo','identita','sanitari','formazione','altro']);
const COLUMNS='id,title,folder,original_filename,mime_type,file_size,version,created_at,updated_at,deleted_at';
const noCache={'Cache-Control':'private, no-store, max-age=0','Pragma':'no-cache',
 'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Vary':'Origin'};
const cors={'Access-Control-Allow-Origin':ORIGIN,...noCache};
const json=(data,status=200)=>new Response(JSON.stringify(data),{
 status,headers:{...cors,'Content-Type':'application/json; charset=utf-8'}});
const fail=(status,message)=>{throw {status,message};};
async function takeRateLimit(db,scope,userId,max){
 const input=new TextEncoder().encode('lts-documents-v1:'+scope+':'+userId);
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',input)))
  .map(x=>x.toString(16).padStart(2,'0')).join('');
 // Existing PostgreSQL fixed-window limiter: persistent across Edge isolates.
 const {data,error}=await db.rpc('lts_auth_take_attempt',{
  p_subject_hash:digest,p_max_attempts:max,p_window_seconds:900
 });
 if(error)fail(503);
 if(data!==true)fail(429,'Troppe richieste di documenti. Riprova tra qualche minuto.');
}
function key(current,legacy){
 const raw=Deno.env.get(current);
 if(raw)try{const val=JSON.parse(raw);if(typeof val?.default==='string'&&val.default.length>10)return val.default;}catch{}
 return Deno.env.get(legacy)||null;
}
function clients(){
 const url=Deno.env.get('SUPABASE_URL');
 const anon=key('SUPABASE_PUBLISHABLE_KEYS','SUPABASE_ANON_KEY');
 const secret=key('SUPABASE_SECRET_KEYS','SUPABASE_SERVICE_ROLE_KEY');
 if(!url||!anon||!secret)fail(503);
 const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
 return {auth:createClient(url,anon,opts),db:createClient(url,secret,opts)};
}
async function boundedBytes(req,max){
 const reader=req.body?.getReader();
 if(!reader)fail(400);
 const length=req.headers.get('content-length');
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>max))fail(413);
 const chunks=[];let size=0;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>max){await reader.cancel();fail(413);}
   chunks.push(value);
  }
 }finally{reader.releaseLock();}
 const buf=new Uint8Array(size);let pos=0;
 for(const chunk of chunks){buf.set(chunk,pos);pos+=chunk.byteLength;}
 return buf;
}
async function objectBody(req){
 if((req.headers.get('content-type')||'').split(';')[0].trim()!=='application/json')fail(415);
 try{
  const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await boundedBytes(req,8192)));
  if(!value||typeof value!=='object'||Array.isArray(value))fail(400);
  return value;
 }catch(e){if(e?.status)throw e;fail(400);}
}
async function authorized(req,api){
 const match=AUTH.exec(req.headers.get('authorization')||'');
 if(!match)fail(401);
 const {data,error}=await api.auth.auth.getUser(match[1]);
 if(error||!UUID.test(data?.user?.id||''))fail(401);
 const userId=data.user.id;
 const {data:access,error:ae}=await api.db.from('lts_account_access')
  .select('user_id,role,enabled,removed_at').eq('user_id',userId).maybeSingle();
 if(ae)fail(503);
 if(!access||access.enabled!==true||access.removed_at)fail(403);
 await checkLtsSession(api.db,match[1],userId);
 // Personal archive: the owner only. No administrator override exists.
 if(access.role!=='driver')fail(403,'Archivio personale riservato al singolo autista.');
 return {userId};
}
const validId=v=>{if(typeof v!=='string'||!UUID.test(v))fail(400);return v;};
const validVersion=v=>{if(!Number.isSafeInteger(v)||v<1)fail(400);return v;};
function cleanTitle(v){
 const t=typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').trim():'';
 if(!t||t.length>120)fail(400,'Il nome deve avere da 1 a 120 caratteri.');
 return t;
}
function validFolder(v){if(!FOLDERS.has(v))fail(400,'Cartella non valida.');return v;}
const pathFor=(owner,id,ext)=>owner+'/'+id+'.'+ext;
const EXT_BY_MIME={'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png'};
async function list(db,actor,q){
 const offset=Number(q.offset??0);
 if(!Number.isSafeInteger(offset)||offset<0||offset>10000)fail(400);
 let query=db.from('lts_driver_personal_documents').select(COLUMNS)
  .eq('owner_id',actor.userId).order('updated_at',{ascending:false}).range(offset,offset+PAGE-1);
 query=q.trash===true?query.not('deleted_at','is',null):query.is('deleted_at',null);
 if(q.folder!==undefined&&q.folder!=='')query=query.eq('folder',validFolder(q.folder));
 const {data,error}=await query;
 if(error)fail(503);
 return data||[];
}
async function owned(db,actor,id){
 const {data,error}=await db.from('lts_driver_personal_documents')
  .select('id,owner_id,object_path,mime_type,version,deleted_at,original_filename')
  .eq('id',validId(id)).eq('owner_id',actor.userId).maybeSingle();
 if(error)fail(503);
 // Another driver's id is indistinguishable from a missing one (no IDOR oracle).
 if(!data)fail(404);
 return data;
}
async function upload(req,db,actor){
 if(!(req.headers.get('content-type')||'').toLowerCase().startsWith('multipart/form-data;'))fail(415);
 const bytes=await boundedBytes(req,MAX_MULTIPART);
 let form;
 try{
  form=await new Request(req.url,{method:'POST',headers:{
   'Content-Type':req.headers.get('content-type')||''},body:bytes}).formData();
 }catch{fail(400);}
 const file=form.get('file');
 if(!(file instanceof File))fail(400,'Seleziona un file da caricare.');
 if(file.size>PERSONAL_MAX_BYTES)fail(413,'File troppo grande: massimo 8 MB.');
 const title=cleanTitle(String(form.get('title')||''));
 const folder=validFolder(String(form.get('folder')||'altro'));
 const {count,error:countErr}=await db.from('lts_driver_personal_documents')
  .select('id',{count:'exact',head:true}).eq('owner_id',actor.userId).is('deleted_at',null);
 if(countErr)fail(503);
 if((count??0)>=MAX_ACTIVE)fail(409,'Hai raggiunto il limite di 100 documenti personali attivi.');
 const buffer=new Uint8Array(await file.arrayBuffer());
 const admission=inspectPersonalFile(buffer,file.name,file.type||'');
 if(!admission.ok)fail(400,admission.reason);
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)))
  .map(x=>x.toString(16).padStart(2,'0')).join('');
 const {data:dup,error:dupErr}=await db.from('lts_driver_personal_documents').select('id')
  .eq('owner_id',actor.userId).eq('sha256_hex',hash).is('deleted_at',null).limit(1);
 if(dupErr)fail(503);
 if(dup?.length)fail(409,'Questo file è già presente nel tuo archivio.');
 const id=crypto.randomUUID(),path=pathFor(actor.userId,id,admission.ext);
 const storage=db.storage.from(BUCKET);
 // upsert:false — an existing object can never be overwritten.
 const {error:putErr}=await storage.upload(path,buffer,{contentType:admission.mime,upsert:false,cacheControl:'0'});
 if(putErr)fail(503,'Caricamento non riuscito. Riprova.');
 const originalName=file.name.replace(/[\r\n\x00-\x1f\x7f]/g,'_').slice(0,180)||'documento.'+admission.ext;
 const {data:created,error:writeErr}=await db.from('lts_driver_personal_documents').insert({
  id,owner_id:actor.userId,title,folder,original_filename:originalName,mime_type:admission.mime,
  object_path:path,file_size:buffer.byteLength,sha256_hex:hash
 }).select(COLUMNS).single();
 if(writeErr||!created){
  await storage.remove([path]);
  if(writeErr?.code==='23505')fail(409,'Questo file è già presente nel tuo archivio.');
  if(writeErr?.code==='P0001'&&writeErr?.message==='LTS_PERSONAL_DOCUMENT_LIMIT')
   fail(409,'Hai raggiunto il limite di 100 documenti personali attivi.');
  fail(503,'Documento non registrato. Riprova.');
 }
 return {document:created};
}
/** Compare-and-swap on version: a stale device can never overwrite a newer change. */
async function change(db,actor,input,patch){
 const id=validId(input.id),version=validVersion(input.version);
 const {data,error}=await db.from('lts_driver_personal_documents')
  .update({...patch,version:version+1,updated_at:new Date().toISOString()})
  .eq('id',id).eq('owner_id',actor.userId).eq('version',version)
  .select(COLUMNS).maybeSingle();
 if(error?.code==='23505')fail(409,'Un documento identico è già attivo nel tuo archivio.');
 if(error?.code==='P0001'&&error?.message==='LTS_PERSONAL_DOCUMENT_LIMIT')
  fail(409,'Hai raggiunto il limite di 100 documenti personali attivi.');
 if(error)fail(503);
 if(data)return {document:data};
 await owned(db,actor,id); // 404 when absent or not owned
 fail(409,'Documento modificato su un altro dispositivo. Aggiorna l’elenco.');
}
async function download(db,actor,id){
 const doc=await owned(db,actor,id);
 if(doc.deleted_at)fail(409,'Ripristina il documento dal cestino per aprirlo.');
 const ext=EXT_BY_MIME[doc.mime_type];
 if(!ext||doc.object_path!==pathFor(actor.userId,doc.id,ext))fail(503);
 const {data:file,error}=await db.storage.from(BUCKET).download(doc.object_path);
 if(error||!file)fail(503,'Documento non disponibile.');
 const {error:auditErr}=await db.from('lts_driver_personal_document_events')
  .insert({document_id:doc.id,owner_id:actor.userId,event:'download'});
 if(auditErr)fail(503);
 return new Response(file,{status:200,headers:{...cors,'Content-Type':doc.mime_type,
  'Content-Disposition':'attachment; filename="LTS-documento.'+ext+'"',
  'Content-Security-Policy':'sandbox'}});
}
Deno.serve(async req=>{
 if(req.headers.get('origin')!==ORIGIN)return json({error:'Origine non autorizzata.'},403);
 if(req.method==='OPTIONS'){
  const method=req.headers.get('access-control-request-method');
  const headers=(req.headers.get('access-control-request-headers')||'')
   .toLowerCase().split(',').map(x=>x.trim()).filter(Boolean);
  if(method!=='POST'||headers.some(x=>!['authorization','content-type'].includes(x)))
   return json({error:'Richiesta CORS non consentita.'},403);
  return new Response(null,{status:204,headers:{...cors,
   'Access-Control-Allow-Methods':'POST, OPTIONS',
   'Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Max-Age':'600'}});
 }
 if(req.method!=='POST')return json({error:'Metodo non consentito.'},405);
 try{
  const api=clients();
  const flags=await readReleaseFlags(api.db,name=>Deno.env.get(name));
  if(flags.LTS_DRIVER_DOCS_ENABLED!=='yes')fail(503,'Archivio personale non ancora attivo.');
  const actor=await authorized(req,api);
  if((req.headers.get('content-type')||'').toLowerCase().startsWith('multipart/form-data;')){
   await takeRateLimit(api.db,'personal-upload',actor.userId,20);
   return json(await upload(req,api.db,actor),201);
  }
  const input=await objectBody(req);
  if(input.action==='list')return json({documents:await list(api.db,actor,input)});
  if(input.action==='rename')return json(await change(api.db,actor,input,
   {title:cleanTitle(input.title),folder:validFolder(input.folder)}));
  if(input.action==='trash')return json(await change(api.db,actor,input,{deleted_at:new Date().toISOString()}));
  if(input.action==='restore')return json(await change(api.db,actor,input,{deleted_at:null}));
  if(input.action==='download'){
   // The shared PostgreSQL limiter rejects limits greater than 100.
   await takeRateLimit(api.db,'personal-download',actor.userId,100);
   return await download(api.db,actor,input.id);
  }
  // Smart Scadenze V1.0: same JWT + live session + driver-only gate as above.
  if(EXPIRY_ACTIONS.has(input.action))return json(await handleExpiryAction({db:api.db,actor,input,
   env:name=>Deno.env.get(name)||null,rateLimit:(scope,max)=>takeRateLimit(api.db,scope,actor.userId,max)}));
  fail(400);
 }catch(e){
  const status=[400,401,403,404,409,413,415,429,503].includes(e?.status)?e.status:503;
  const messages={400:'Richiesta non valida.',401:'Effettua nuovamente l’accesso.',
   403:'Accesso non autorizzato.',404:'Documento non disponibile.',
   409:'Documento già presente o modificato.',413:'File troppo grande: massimo 8 MB.',
   415:'Formato non supportato.',429:'Troppe richieste di documenti. Riprova tra qualche minuto.',
   503:'Servizio documenti temporaneamente non disponibile.'};
  // Unexpected runtime exceptions never disclose internal details.
  const controlled=e?.status===status&&typeof e?.message==='string'&&(status<500||/^(Archivio|Caricamento|Documento|Notifiche)/.test(e.message));
  return json({error:controlled?e.message:messages[status]},status);
 }
});
