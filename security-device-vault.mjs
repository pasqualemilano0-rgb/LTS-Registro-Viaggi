import {generateDeviceKeyPair,exportDevicePublicJwk,publicKeyThumbprint} from './security-protocol.mjs';

const DB_NAME='lts-security-device-v1',STORE='bindings';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function supported(){return Boolean(globalThis.indexedDB&&globalThis.crypto?.subtle&&globalThis.crypto?.getRandomValues);}
function openDb(){
 if(!supported())return Promise.reject(new Error('Chiave dispositivo non disponibile.'));
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open(DB_NAME,1);
  req.onupgradeneeded=()=>req.result.createObjectStore(STORE);
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(new Error('Memoria dispositivo non disponibile.'));
  req.onblocked=()=>reject(new Error('Memoria dispositivo occupata.'));
 });
}
function transact(db,mode,run){
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(STORE,mode),request=run(tx.objectStore(STORE));
  let result;
  if(request)request.onsuccess=()=>{result=request.result;};
  tx.oncomplete=()=>resolve(result);
  tx.onerror=tx.onabort=()=>reject(new Error('Memoria dispositivo non aggiornata.'));
 });
}
const keyName=ownerId=>'key:'+ownerId;
const registrationName=ownerId=>'registration:'+ownerId;
export async function getOrCreateDeviceKey(ownerId){
 if(!UUID.test(ownerId||''))throw new Error('Account dispositivo non valido.');
 const db=await openDb();
 try{
  let saved=await transact(db,'readonly',store=>store.get(keyName(ownerId)));
  if(saved?.privateKey?.type==='private'&&saved.privateKey.extractable===false&&saved?.publicJwk){
   return saved;
  }
  const pair=await generateDeviceKeyPair();
  const publicJwk=await exportDevicePublicJwk(pair.publicKey);
  saved={privateKey:pair.privateKey,publicJwk,thumbprint:await publicKeyThumbprint(publicJwk),createdAt:Date.now()};
  await transact(db,'readwrite',store=>store.put(saved,keyName(ownerId)));
  return saved;
 }finally{db.close();}
}
export async function readDeviceRegistration(ownerId){
 if(!UUID.test(ownerId||''))return null;
 const db=await openDb();
 try{
  const saved=await transact(db,'readonly',store=>store.get(registrationName(ownerId)));
  return saved&&UUID.test(saved.installationId||'')&&UUID.test(saved.sessionId||'')?saved:null;
 }finally{db.close();}
}
export async function writeDeviceRegistration(ownerId,registration){
 if(!UUID.test(ownerId||'')||!UUID.test(registration?.installationId||'')||!UUID.test(registration?.sessionId||''))
  throw new Error('Registrazione dispositivo non valida.');
 const db=await openDb();
 try{await transact(db,'readwrite',store=>store.put({...registration,updatedAt:Date.now()},registrationName(ownerId)));return true;}
 finally{db.close();}
}
export async function clearDeviceRegistration(ownerId){
 if(!UUID.test(ownerId||''))return false;
 const db=await openDb();
 try{await transact(db,'readwrite',store=>store.delete(registrationName(ownerId)));return true;}
 finally{db.close();}
}
export function deviceVaultSupported(){return supported();}
