import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPasskeyQaContract as make, QA_SDK_OPTIONS as options} from '../docs/qa/passkey-v2/qa-contract.mjs';
const DRIVER='00000000-0000-4000-8000-000000000001',OTHER='00000000-0000-4000-8000-000000000002',KEY='00000000-0000-4000-8000-000000000003';
const session=(id=DRIVER)=>({user:{id},access_token:'synthetic-not-an-auth-token',expires_at:Math.floor(Date.now()/1000)+3600});
const ok=data=>({data,error:null});
function harness({active=false,origin='http://localhost:4173',enabled=true}={}){
 let state=active?session():null,keys=[{id:KEY}],online=true,role='driver',live=true,accountEnabled=true,serverUser=DRIVER,signedUser=DRIVER,expires=false,signError=null,signoutError=false,verifyError=false,regError=null,deleteError=null,regResult={id:KEY},foreignList=false;const trace=[];
 const auth={async getSession(){trace.push('getSession');return ok({session:state})},
 async signInWithPasskey(){trace.push('signIn');if(signError)return {error:signError};state=session(signedUser);if(expires)state.expires_at=0;return ok({session:state,user:state.user})},
 async signOut(v){trace.push('signOut');assert.equal(v.scope,'local');if(signoutError)return {error:Error('failure')};state=null;return ok({})},
 async registerPasskey(){trace.push('register');return regError?{error:regError}:ok(regResult)},
 passkey:{async list(){trace.push('list');return ok(foreignList?[{id:'bogus'}]:keys)},async delete({passkeyId}){trace.push('delete');if(deleteError)return {error:deleteError};keys=keys.filter(k=>k.id!==passkeyId);return ok({})}}};
 const config={enabled,origin,expectedQaUserId:DRIVER,auth,verifyDriver:async(token)=>{trace.push('verify');assert.equal(token,'synthetic-not-an-auth-token');if(verifyError)throw Error('network');return {user_id:serverUser,role,live,enabled:accountEnabled}},isOnline:()=>online};
 return {trace,auth,config,get state(){return state},set online(v){online=v},set role(v){role=v},set live(v){live=v},set accountEnabled(v){accountEnabled=v},set serverUser(v){serverUser=v},set signedUser(v){signedUser=v},set expires(v){expires=v},set signError(v){signError=v},set signoutError(v){signoutError=v},set verifyError(v){verifyError=v},set regError(v){regError=v},set deleteError(v){deleteError=v},set regResult(v){regResult=v},set foreignList(v){foreignList=v}};
}
const reject=async(p)=>assert.equal((await p).ok,false);
test('SDK options avoid durable token and auto refresh',()=>assert.deepEqual(options.auth,{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,experimental:{passkey:true}}));
test('default off blocks all SDK calls',async()=>{let h=harness({enabled:false});await reject(make(h.config).login());assert.deepEqual(h.trace,[])});
for(const origin of ['https://pasqualemilano0-rgb.github.io','https://localhost','http://localhost.evil.test','http://localhost:4173/path','http://192.168.1.1:4173','file:///demo']){
 test('reject origin '+origin,async()=>{let h=harness({origin});await reject(make(h.config).login());assert.deepEqual(h.trace,[])})
}
test('offline rejects operations before SDK',async()=>{let h=harness();h.online=false;const c=make(h.config);await reject(c.login());await reject(c.register());await reject(c.list());await reject(c.remove(KEY));assert.deepEqual(h.trace,[])});
test('successful QA login closes candidate and never returns token',async()=>{let h=harness();let r=await make(h.config).login();assert.equal(r.ok,true);assert.equal('access_token'in r,false);assert.equal(h.state,null);assert.deepEqual(h.trace,['getSession','signIn','verify','signOut'])});
for(const [field,value] of [['role','admin'],['role','unknown'],['live',false],['accountEnabled',false],['serverUser',OTHER],['signedUser',OTHER],['expires',true],['verifyError',true]]){
 test('reject '+field,async()=>{let h=harness();h[field]=value;await reject(make(h.config).login());assert.equal(h.state,null);assert.ok(h.trace.includes('signOut'))})
}
test('never overwrite existing session',async()=>{let h=harness({active:true});await reject(make(h.config).login());assert.deepEqual(h.trace,['getSession']);assert.ok(h.state)});
test('cancelled device prompt handled without secrets',async()=>{let h=harness();h.signError={name:'NotAllowedError',message:'private detail'};let r=await make(h.config).login();assert.equal(r.reason,'annullato-o-non-disponibile');assert.equal(JSON.stringify(r).includes('private detail'),false)});
test('expired challenge has no retry',async()=>{let h=harness();h.signError={code:'webauthn_challenge_expired'};let r=await make(h.config).login();assert.equal(r.reason,'webauthn_challenge_expired');assert.equal(h.trace.filter(x=>x==='signIn').length,1)});
test('signout failure fails closed',async()=>{let h=harness();h.signoutError=true;let r=await make(h.config).login();assert.equal(r.reason,'chiusura-qa-non-verificata');assert.equal(r.ok,false)});
test('concurrent invocation cannot start a second ceremony',async()=>{let h=harness();let c=make(h.config);let p=c.login();assert.equal((await c.login()).reason,'operazione-in-corso');await p;assert.equal(h.trace.filter(x=>x==='signIn').length,1)});
test('cancel invalidates pending verification result',async()=>{let h=harness();let release;const c=make({...h.config,verifyDriver:async()=>new Promise(r=>{release=r})});let p=c.login();while(!release)await Promise.resolve();c.cancel();release({live:true,enabled:true,user_id:DRIVER,role:'driver'});await reject(p);assert.equal(h.state,null)});
test('register requires already verified driver',async()=>{let h=harness();await reject(make(h.config).register());assert.ok(!h.trace.includes('register'))});
test('register blocks admin',async()=>{let h=harness({active:true});h.role='admin';await reject(make(h.config).register());assert.ok(!h.trace.includes('register'))});
test('register outputs only QA metadata',async()=>{let h=harness({active:true});let r=await make(h.config).register();assert.deepEqual(r,{ok:true,reason:'registrazione-qa-verificata',passkey:true,id:KEY});assert.equal(h.trace.filter(x=>x==='verify').length,2)});
test('duplicate passkey safe error',async()=>{let h=harness({active:true});h.regError={code:'webauthn_credential_exists'};assert.equal((await make(h.config).register()).reason,'webauthn_credential_exists')});
test('invalid registration response fails closed',async()=>{let h=harness({active:true});h.regResult={id:'invalid',token:'not-public'};await reject(make(h.config).register())});
test('list exposes IDs only after verification',async()=>{let h=harness({active:true});assert.deepEqual((await make(h.config).list()).ids,[KEY])});
test('list refuses malformed IDs',async()=>{let h=harness({active:true});h.foreignList=true;await reject(make(h.config).list())});
test('remove only own explicit passkey and verify absence',async()=>{let h=harness({active:true});const c=make(h.config);await reject(c.remove(OTHER));assert.ok(!h.trace.includes('delete'));assert.equal((await c.remove(KEY)).ok,true);assert.deepEqual((await c.list()).ids,[])});
test('revocation failure never reports success',async()=>{let h=harness({active:true});h.deleteError={code:'webauthn_credential_not_found'};await reject(make(h.config).remove(KEY))});
