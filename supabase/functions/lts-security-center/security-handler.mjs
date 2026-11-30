import {checkLtsSession} from './lts-session.mjs';
import {requireAdminMfa} from './lts-admin-mfa.mjs';
import {hashRequestData,publicKeyThumbprint,sha256Hex,verifyDeviceProof,toBase64Url} from '../_shared/security-protocol.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[0-9a-f]{64}$/;
const RELEASE=/^[A-Za-z0-9._-]{1,80}$/;
const PURPOSE=/^[a-z][a-z0-9-]{1,63}$/;
const AUTH=/^Bearer ([A-Za-z0-9._-]{50,4096})$/;
const MODES=new Set(['off','shadow','enforce']);
const FLAG_NAMES=['LTS_SECURITY_DEVICE_BINDING_MODE','LTS_SECURITY_PASSKEY_MODE','LTS_SECURITY_RELEASE_SIGNATURE_MODE'];

function safeOrigin(value){
 try{const u=new URL(value);return u.origin===value&&u.protocol==='https:'&&!u.username&&!u.password?value:null;}
 catch{return null;}
}
function boundedText(value,max,fallback){
 const text=typeof value==='string'?value.trim().replace(/[\u0000-\u001f\u007f]/g,' '):'';
 return text?text.slice(0,max):fallback;
}
function exactKeys(value,allowed){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.includes(key)))throw {status:400};
}
function validateShape(input){
 if(input.action==='capabilities')return exactKeys(input,['action']);
 if(input.action==='register')return exactKeys(input,['action','releaseId','publicKeyJwk','label','platform']);
 if(input.action==='challenge')return exactKeys(input,['action','installationId','purpose','bodyHash']);
 if(!['heartbeat','snapshot','revoke-installation','revoke-session'].includes(input.action))throw {status:400};
 exactKeys(input,['action','data','proof']);exactKeys(input.data??{},input.action.startsWith('revoke-')?
  [input.action==='revoke-session'?'sessionId':'installationId']:[]);
 if(input.proof)exactKeys(input.proof,['installationId','sessionId','purpose','timestamp','nonce','bodyHash','releaseId','signature']);
}
function requestId(req){
 const supplied=req.headers.get('x-request-id');
 return supplied&&/^[A-Za-z0-9_-]{8,100}$/.test(supplied)?supplied:crypto.randomUUID().replaceAll('-','');
}
async function body(req){
 if((req.headers.get('content-type')||'').split(';')[0].trim()!=='application/json')throw {status:415};
 const length=req.headers.get('content-length');
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>65536))throw {status:413};
 const text=await req.text();
 if(new TextEncoder().encode(text).byteLength>65536)throw {status:413};
 try{const value=JSON.parse(text);if(!value||typeof value!=='object'||Array.isArray(value))throw 0;return value;}
 catch{throw {status:400};}
}
async function policy(db){
 const {data,error}=await db.from('lts_release_flags').select('name,value').in('name',FLAG_NAMES);
 if(error)throw {status:503};
 const values=Object.fromEntries((data||[]).map(row=>[row.name,row.value]));
 const device=values.LTS_SECURITY_DEVICE_BINDING_MODE||'off';
 if(!MODES.has(device))throw {status:503};
 return {deviceBindingMode:device,
  passkeyMode:values.LTS_SECURITY_PASSKEY_MODE==='optional'?'optional':'off',
  releaseSignatureMode:values.LTS_SECURITY_RELEASE_SIGNATURE_MODE==='enforce'?'enforce':'off'};
}
async function rate(db,scope,subject,max){
 const digest=await sha256Hex('lts-security-v1:'+scope+':'+subject);
 const {data,error}=await db.rpc('lts_auth_take_attempt',{
  p_subject_hash:digest,p_max_attempts:max,p_window_seconds:900
 });
 if(error)throw {status:503};
 if(data!==true)throw {status:429};
}
async function event(db,actor,type,severity='info',details={},installationId=null,id=null){
 const clean={};
 for(const [key,value] of Object.entries(details||{})){
  if(['reason','purpose','mode','targetId','releaseId'].includes(key)&&
     (typeof value==='string'||typeof value==='boolean'||typeof value==='number'))clean[key]=value;
 }
 await db.from('lts_security_events').insert({
  owner_id:actor?.userId||null,actor_id:actor?.userId||null,
  installation_id:UUID.test(installationId||'')?installationId:null,
  session_id:actor?.sessionId||null,event_type:type,severity,
  request_id:id||null,details:clean
 });
}
async function actor(req,api){
 const match=AUTH.exec(req.headers.get('authorization')||'');
 if(!match)throw {status:401};
 const jwt=match[1];
 const {data,error}=await api.auth.auth.getUser(jwt);
 if(error||!UUID.test(data?.user?.id||''))throw {status:401};
 const userId=data.user.id;
 const {data:access,error:accessError}=await api.db.from('lts_account_access')
  .select('user_id,role,enabled,removed_at').eq('user_id',userId).maybeSingle();
 if(accessError)throw {status:503};
 if(!access||access.enabled!==true||access.removed_at||!['driver','admin'].includes(access.role))throw {status:403};
 const sessionId=await checkLtsSession(api.db,jwt,userId);
 return {userId,role:access.role,sessionId,jwt};
}
async function installation(db,who,id){
 if(!UUID.test(id||''))throw {status:400};
 const {data,error}=await db.from('lts_security_installations')
  .select('id,owner_id,session_id,public_key_jwk,release_id,revoked_at')
  .eq('id',id).eq('owner_id',who.userId).eq('session_id',who.sessionId).maybeSingle();
 if(error)throw {status:503};
 if(!data||data.revoked_at)throw {status:403};
 return data;
}
async function register(db,who,input,releaseId,id,mode){
 const jwk=input.publicKeyJwk;
 if(!jwk||Object.keys(jwk).some(key=>!['kty','crv','x','y'].includes(key))||
    jwk.kty!=='EC'||jwk.crv!=='P-256'||!/^[A-Za-z0-9_-]{43}$/.test(jwk.x||'')||!/^[A-Za-z0-9_-]{43}$/.test(jwk.y||''))throw {status:400};
 const thumbprint=await publicKeyThumbprint(jwk);
 // Importing the JWK rejects points that are not valid P-256 public keys.
 try{await crypto.subtle.importKey('jwk',{...jwk,ext:true,key_ops:['verify']},{name:'ECDSA',namedCurve:'P-256'},false,['verify']);}
 catch{throw {status:400};}
 const {data:prior,error:readError}=await db.from('lts_security_installations')
  .select('id,revoked_at').eq('owner_id',who.userId).eq('public_key_thumbprint',thumbprint).maybeSingle();
 if(readError)throw {status:503};
 if(prior?.revoked_at)throw {status:403};
 const {data:bound,error:boundError}=await db.from('lts_security_installations').select('id')
  .eq('owner_id',who.userId).eq('session_id',who.sessionId).is('revoked_at',null).limit(1).maybeSingle();
 if(boundError)throw {status:503};
 // Once enforcement is active, a stolen token cannot add a second key to an
 // already-bound session. New sessions may still perform their first binding.
 if(mode==='enforce'&&bound&&bound.id!==prior?.id)throw {status:409};
 if(mode==='shadow'&&bound&&!prior)
  await event(db,who,'additional_key_registered','warning',{mode},bound.id,id).catch(()=>{});
 const patch={session_id:who.sessionId,public_key_jwk:jwk,
  label:boundedText(input.label,80,'Dispositivo LTS'),
  platform:boundedText(input.platform,80,'non dichiarata'),release_id:releaseId,last_seen_at:new Date().toISOString()};
 let saved;
 if(prior){
  const result=await db.from('lts_security_installations').update(patch).eq('id',prior.id).is('revoked_at',null).select('id,label,platform,release_id,created_at,last_seen_at').single();
  if(result.error)throw {status:result.error.code==='23505'||result.error.code==='23514'?409:503};saved=result.data;
 }else{
  const result=await db.from('lts_security_installations').insert({owner_id:who.userId,public_key_thumbprint:thumbprint,...patch})
   .select('id,label,platform,release_id,created_at,last_seen_at').single();
  if(result.error)throw {status:result.error.code==='23505'||result.error.code==='23514'?409:503};saved=result.data;
 }
 await event(db,who,'installation_registered','info',{releaseId},saved.id,id).catch(()=>{});
 return {installation:{id:saved.id,label:saved.label,platform:saved.platform,releaseId:saved.release_id,
  createdAt:saved.created_at,lastActivityAt:saved.last_seen_at},keyThumbprint:thumbprint};
}
async function challenge(db,who,input,now){
 await installation(db,who,input.installationId);
 if(!PURPOSE.test(input.purpose||'')||!HASH.test(input.bodyHash||''))throw {status:400};
 const nonce=toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
 const nonceHash=await sha256Hex(nonce),issued=new Date(now),expires=new Date(now+90_000);
 const {error}=await db.from('lts_security_nonces').insert({nonce_hash:nonceHash,
  installation_id:input.installationId,owner_id:who.userId,session_id:who.sessionId,
  purpose:input.purpose,body_hash:input.bodyHash,issued_at:issued.toISOString(),expires_at:expires.toISOString()});
 if(error)throw {status:503};
 return {nonce,serverTime:Math.floor(now/1000),expiresAt:expires.toISOString()};
}
async function requireProof(db,who,input,mode,id,now){
 const proof=input.proof,data=input.data??{};
 if(!proof){
  await event(db,who,'device_proof_missing','warning',{mode},null,id).catch(()=>{});
  if(mode==='enforce')throw {status:428};
  return {verified:false,installationId:null,data};
 }
 const install=await installation(db,who,proof.installationId);
 const bodyHash=await hashRequestData(input.action,data);
 if(proof.bodyHash!==bodyHash||proof.purpose!==input.action||!RELEASE.test(proof.releaseId||'')||
    !Number.isSafeInteger(proof.timestamp)||Math.abs(Math.floor(now/1000)-proof.timestamp)>120){
  await event(db,who,'device_proof_rejected','high',{reason:'binding'},proof.installationId,id).catch(()=>{});
  throw {status:403};
 }
 if(mode==='enforce'){
  const {data:release,error}=await db.from('lts_security_authorized_releases').select('release_id')
   .eq('release_id',proof.releaseId).eq('status','active').is('revoked_at',null).maybeSingle();
  if(error)throw {status:503};
  if(!release)throw {status:426};
 }
 const fields={installationId:proof.installationId,sessionId:who.sessionId,purpose:input.action,
  timestamp:proof.timestamp,nonce:proof.nonce,bodyHash,releaseId:proof.releaseId};
 if(!await verifyDeviceProof(install.public_key_jwk,fields,proof.signature)){
  await event(db,who,'device_proof_rejected','high',{reason:'signature'},proof.installationId,id).catch(()=>{});
  throw {status:403};
 }
 const nonceHash=await sha256Hex(proof.nonce);
 const {data:consumed,error}=await db.rpc('lts_security_consume_nonce',{
  p_owner_id:who.userId,p_session_id:who.sessionId,p_installation_id:proof.installationId,
  p_nonce_hash:nonceHash,p_purpose:input.action,p_body_hash:bodyHash
 });
 if(error)throw {status:503};
 if(consumed!==true){
  await event(db,who,'replay_rejected','high',{purpose:input.action},proof.installationId,id).catch(()=>{});
  throw {status:409};
 }
 return {verified:true,installationId:proof.installationId,data};
}
function adminOnly(who){if(who.role!=='admin')throw {status:403};}

export function createSecurityHandler({getClients,allowedOrigin,now=()=>Date.now()}){
 const origin=safeOrigin(allowedOrigin);
 if(!origin)throw Error('Origine LTS Security Center non valida.');
 const baseHeaders={'Cache-Control':'private, no-store, max-age=0',Pragma:'no-cache',
  'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',Vary:'Origin'};
 const response=(payload,status=200)=>new Response(JSON.stringify(payload),{status,headers:{...baseHeaders,
  'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':origin}});
 return async req=>{
  const incoming=req.headers.get('origin');
  if(incoming!==origin)return response({error:'Origine non autorizzata.'},403);
  if(req.method==='OPTIONS'){
   const requested=(req.headers.get('access-control-request-headers')||'').toLowerCase().split(',').map(x=>x.trim()).filter(Boolean);
   if(requested.some(x=>!['authorization','content-type'].includes(x)))return response({error:'Preflight non consentita.'},403);
   return new Response(null,{status:204,headers:{...baseHeaders,'Access-Control-Allow-Origin':origin,
    'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Max-Age':'300'}});
  }
  if(req.method!=='POST')return response({error:'Metodo non consentito.'},405);
  const id=requestId(req);
  try{
   const api=getClients();if(!api)throw {status:503};
   const who=await actor(req,api),input=await body(req),rules=await policy(api.db);
   if(typeof input.action!=='string')throw {status:400};
   validateShape(input);
   const maximum=input.action==='challenge'?100:input.action==='register'?10:
    input.action.startsWith('revoke-')?20:60;
   await rate(api.db,input.action,who.userId,maximum);
   if(input.action==='capabilities')return response({policy:rules});
   if(rules.deviceBindingMode==='off')throw {status:409,message:'Protezione dispositivo non ancora attiva.'};
   const releaseId=input.releaseId;
   if(input.action==='register'){
    if(!RELEASE.test(releaseId||''))throw {status:400};
    return response({...await register(api.db,who,input,releaseId,id,rules.deviceBindingMode),policy:rules},201);
   }
   if(input.action==='challenge')return response(await challenge(api.db,who,input,now()));
   const verified=await requireProof(api.db,who,input,rules.deviceBindingMode,id,now());
   if(input.action==='heartbeat'){
    await event(api.db,who,'device_heartbeat','info',{releaseId:input.proof?.releaseId||''},verified.installationId,id).catch(()=>{});
    return response({active:true,verified:verified.verified,policy:rules});
   }
   adminOnly(who);await requireAdminMfa(api.db,who.jwt,who.userId);
   if(input.action==='snapshot'){
    const {data,error}=await api.db.rpc('lts_security_admin_snapshot');
    if(error||!data)throw {status:503};
    return response({snapshot:data,proofVerified:verified.verified});
   }
   if(input.action==='revoke-installation'){
    const target=verified.data?.installationId;if(!UUID.test(target||''))throw {status:400};
    const {data,error}=await api.db.from('lts_security_installations')
     .update({revoked_at:new Date(now()).toISOString(),revoked_by:who.userId})
     .eq('id',target).is('revoked_at',null).select('id').maybeSingle();
    if(error)throw {status:503};if(!data)throw {status:404};
    await event(api.db,who,'installation_revoked','warning',{targetId:target},target,id).catch(()=>{});
    return response({revoked:true,targetId:target});
   }
   if(input.action==='revoke-session'){
    const target=verified.data?.sessionId;if(!UUID.test(target||''))throw {status:400};
    const {data,error}=await api.db.rpc('lts_security_revoke_session',{p_session_id:target,p_actor_id:who.userId});
    if(error)throw {status:503};if(data!==true)throw {status:404};
    await event(api.db,who,'session_revoked','warning',{targetId:target},verified.installationId,id).catch(()=>{});
    return response({revoked:true,targetId:target,currentSession:target===who.sessionId});
   }
   throw {status:400};
  }catch(error){
   const status=Number.isInteger(error?.status)&&error.status>=400&&error.status<=599?error.status:503;
   const messages={400:'Richiesta non valida.',401:'Autenticazione richiesta.',403:'Operazione non autorizzata.',
    409:'Richiesta già utilizzata o non disponibile.',413:'Richiesta troppo grande.',415:'JSON obbligatorio.',
    426:'Versione LTS non autorizzata.',428:'Prova dispositivo richiesta.',429:'Troppe richieste.',503:'Security Center temporaneamente non disponibile.'};
   return response({error:error?.message||messages[status]||messages[503]},status);
  }
 };
}
