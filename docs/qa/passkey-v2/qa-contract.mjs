/** Isolated candidate only. Not imported by the application, not authentication.
 * SDK interfaces per Supabase passkey experimental documentation.
 * A local test harness may inject an SDK; LTS production remains OFF.
 */
export const QA_SDK_OPTIONS=Object.freeze({
  auth:Object.freeze({persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,
    experimental:Object.freeze({passkey:true})})
});
const allowedOrigin=(origin)=>{
  try{const u=new URL(origin);return u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&u.origin===origin;}catch{return false;}
};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const rejected=(reason)=>({ok:false,reason,passkey:false});
const safeError=e=>{
 if(e?.name==='NotAllowedError'||e?.name==='AbortError')return 'annullato-o-non-disponibile';
 const known=['passkey_disabled','webauthn_credential_exists','webauthn_credential_not_found','webauthn_challenge_expired','webauthn_verification_failed','webauthn_challenge_not_found','too_many_passkeys','email_not_confirmed','phone_not_confirmed','user_banned'];
 return known.includes(e?.code)?e.code:'verifica-non-riuscita';
};
/**
 * QA contract: token remains inside the test adapter; a server authority must
 * revalidate the session and exact driver before an isolated success result.
 * There is deliberately no account-access import, storage or real session adoption.
 * verifyDriver is an injected TEST authority, never a browser role claim.
 */
export function createPasskeyQaContract({enabled=false,origin,expectedQaUserId,auth,verifyDriver,isOnline=()=>false}={}){
 const configured=enabled===true&&allowedOrigin(origin)&&uuid.test(expectedQaUserId||'')&&
  auth&&typeof auth.signInWithPasskey==='function'&&typeof auth.registerPasskey==='function'&&
  typeof auth.getSession==='function'&&typeof auth.signOut==='function'&&
  typeof auth.passkey?.list==='function'&&typeof auth.passkey?.delete==='function'&&typeof verifyDriver==='function';
 let generation=0,busy=false;
 const revokeCandidate=async()=>{try{const result=await auth.signOut({scope:'local'});return !result?.error;}catch{return false;}};
 const validated=async (session,epoch)=>{
  if(epoch!==generation||!isOnline()||session?.user?.id!==expectedQaUserId||typeof session?.access_token!=='string'||!session.access_token||
     !Number.isFinite(session.expires_at)||session.expires_at<=Date.now()/1000)return false;
  const server=await verifyDriver(session.access_token);
  return epoch===generation&&isOnline()&&server?.live===true&&server?.user_id===expectedQaUserId&&server?.role==='driver'&&server?.enabled===true;
 };
 const run=async(fn)=>{
  if(!configured)return rejected('qa-disattivato');
  if(!isOnline())return rejected('offline');
  if(busy)return rejected('operazione-in-corso');
  busy=true;const epoch=generation;
  try{return await fn(epoch);}catch(e){return rejected(safeError(e));}finally{busy=false;}
 };
 const requireDriver=async(epoch)=>{
  const {data,error}=await auth.getSession();
  if(error||!await validated(data?.session,epoch))throw Error('sessione-non-verificata');
 };
 return Object.freeze({
  async login(){return run(async epoch=>{
   // Do not invoke discoverable login while a session already exists.
   const before=await auth.getSession();if(before.error||before.data?.session)return rejected('esci-prima');
   if(epoch!==generation||!isOnline())return rejected('annullato-o-non-disponibile');
   let signed=false;
   try{
    signed=true;const {data,error}=await auth.signInWithPasskey();
    if(error)throw error;
    if(!await validated(data?.session,epoch))throw Error('sessione-non-verificata');
    const revoked=await revokeCandidate();signed=false;
    if(!revoked||generation!==epoch)return rejected('chiusura-qa-non-verificata');
    return {ok:true,reason:'driver-qa-verificato-e-chiusura-client-richiesta',passkey:true};
   }catch(e){if(signed&&!await revokeCandidate())return rejected('chiusura-qa-non-verificata');return rejected(safeError(e));}
  });},
  async register(){return run(async epoch=>{
   await requireDriver(epoch);
   if(epoch!==generation||!isOnline())return rejected('annullato-o-non-disponibile');
   const {data,error}=await auth.registerPasskey();if(error)throw error;
   if(!uuid.test(data?.id||'')||epoch!==generation||!isOnline())return rejected('esito-da-verificare');
   await requireDriver(epoch);return {ok:true,reason:'registrazione-qa-verificata',passkey:true,id:data.id};
  });},
  async list(){return run(async epoch=>{
   await requireDriver(epoch);const {data,error}=await auth.passkey.list();if(error)throw error;
   if(!Array.isArray(data)||data.some(x=>!uuid.test(x?.id||''))||epoch!==generation)return rejected('esito-da-verificare');
   await requireDriver(epoch);
   return {ok:true,reason:'elenco-qa-verificato',passkey:true,ids:data.map(x=>x.id)};
  });},
  async remove(id){return run(async epoch=>{
   if(!uuid.test(id||''))return rejected('id-non-valido');
   await requireDriver(epoch);
   const list=await auth.passkey.list();
   if(list.error||!Array.isArray(list.data)||!list.data.some(x=>x?.id===id))return rejected('passkey-non-propria');
   await requireDriver(epoch);
   if(epoch!==generation||!isOnline())return rejected('annullato-o-non-disponibile');
   const result=await auth.passkey.delete({passkeyId:id});if(result.error)throw result.error;
   const after=await auth.passkey.list();
   if(after.error||!Array.isArray(after.data)||after.data.some(x=>x.id===id)||epoch!==generation)return rejected('rimozione-da-verificare');
   await requireDriver(epoch);return {ok:true,reason:'rimozione-qa-verificata',passkey:false};
  });},
  cancel(){generation++;return {ok:false,reason:'annullato',passkey:false};}
 });
}
