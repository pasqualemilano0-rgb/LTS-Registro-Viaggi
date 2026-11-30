import runtimeConfig from './runtime-config.mjs';
import {hashRequestData,signDeviceProof} from './security-protocol.mjs';
import {deviceVaultSupported,getOrCreateDeviceKey,readDeviceRegistration,writeDeviceRegistration} from './security-device-vault.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function claims(token){
 try{
  const part=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
  const value=JSON.parse(atob(part.padEnd(Math.ceil(part.length/4)*4,'=')));
  return UUID.test(value?.sub||'')&&UUID.test(value?.session_id||'')?{userId:value.sub,sessionId:value.session_id}:null;
 }catch{return null;}
}
function endpoint(config){
 const address=config?.security?.endpoint;
 if(typeof address!=='string')return null;
 try{
  const url=new URL(address),qa=config.environment==='qa';
  const host=qa?'sywxretbfgwxwhvdcknq.supabase.co':'otrqynkscpbeyuvdlgpg.supabase.co';
  if(url.protocol!=='https:'||url.hostname!==host||url.port||url.username||url.password||url.search||url.hash||
     url.pathname!=='/functions/v1/lts-security-center')return null;
  return url.href;
 }catch{return null;}
}
function cleanLabel(value,fallback){
 const text=typeof value==='string'?value.trim().replace(/[\u0000-\u001f\u007f]/g,' '):'';
 return (text||fallback).slice(0,80);
}
export function createSecurityClient(account,{config=runtimeConfig,fetchImpl=globalThis.fetch}={}){
 const releaseId=config?.security?.releaseId;
 const url=endpoint(config);
 const enabled=()=>config?.security?.enabled===true&&['shadow','enforce'].includes(config?.security?.mode)&&
  /^[A-Za-z0-9._-]{1,80}$/.test(releaseId||'')&&Boolean(url)&&deviceVaultSupported();
 async function request(payload,token){
  if(!url)throw new Error('Security Center non configurato.');
  if(globalThis.navigator?.onLine===false){const error=new Error('Security Center non disponibile offline.');error.offline=true;throw error;}
  let response;
  try{response=await fetchImpl(url,{method:'POST',mode:'cors',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',credentials:'omit',
   headers:{Accept:'application/json','Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(payload)});}
  catch{const error=new Error('Connessione al Security Center non riuscita.');error.status=503;throw error;}
  const type=response.headers.get('content-type')||'';
  if(!type.includes('application/json')){const error=new Error('Risposta Security Center non valida.');error.status=response.status;throw error;}
  const data=await response.json();
  if(!response.ok){const error=new Error(typeof data?.error==='string'?data.error:'Operazione Security Center non riuscita.');error.status=response.status;throw error;}
  return data;
 }
 async function context(){
  if(!enabled())throw new Error('Protezione avanzata non ancora attiva.');
  const token=await account.getVerifiedAccessToken(),identity=claims(token);
  if(!identity)throw new Error('Sessione dispositivo non valida.');
  return {token,...identity};
 }
 async function ensureInstallation(){
  const current=await context(),key=await getOrCreateDeviceKey(current.userId);
  let registration=await readDeviceRegistration(current.userId);
  if(registration?.sessionId===current.sessionId&&registration?.releaseId===releaseId)
   return {...current,key,registration};
  const result=await request({action:'register',releaseId,publicKeyJwk:key.publicJwk,
   label:'Installazione LTS',platform:cleanLabel(globalThis.navigator?.platform,'Browser PWA')},current.token);
  registration={installationId:result.installation.id,sessionId:current.sessionId,releaseId};
  await writeDeviceRegistration(current.userId,registration);
  return {...current,key,registration};
 }
 async function protectedRequest(action,data={}){
  const current=await ensureInstallation(),bodyHash=await hashRequestData(action,data);
  const challenge=await request({action:'challenge',installationId:current.registration.installationId,
   purpose:action,bodyHash},current.token);
  const timestamp=Number(challenge.serverTime),fields={installationId:current.registration.installationId,
   sessionId:current.sessionId,purpose:action,timestamp,nonce:challenge.nonce,bodyHash,releaseId};
  const signature=await signDeviceProof(current.key.privateKey,fields);
  return request({action,data,proof:{...fields,signature}},current.token);
 }
 return Object.freeze({enabled,ensureInstallation,
  heartbeat:()=>protectedRequest('heartbeat'),
  adminSnapshot:()=>protectedRequest('snapshot'),
  revokeInstallation:installationId=>protectedRequest('revoke-installation',{installationId}),
  revokeSession:sessionId=>protectedRequest('revoke-session',{sessionId})
 });
}
