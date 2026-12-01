const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[0-9a-f]{64}$/;
const RELEASE=/^[A-Za-z0-9._-]{1,80}$/;
const PURPOSE=/^[a-z][a-z0-9-]{1,63}$/;
const BASE64URL=/^[A-Za-z0-9_-]+$/;
const encoder=new TextEncoder();

export function canonicalJson(value){
 if(value===null||typeof value==='boolean')return JSON.stringify(value);
 if(typeof value==='string')return JSON.stringify(value);
 if(typeof value==='number'){
  if(!Number.isFinite(value))throw Error('Valore numerico non valido.');
  return JSON.stringify(value);
 }
 if(Array.isArray(value))return '['+value.map(canonicalJson).join(',')+']';
 if(typeof value==='object'){
  const proto=Object.getPrototypeOf(value);
  if(proto!==Object.prototype&&proto!==null)throw Error('Oggetto non valido.');
  return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonicalJson(value[key])).join(',')+'}';
 }
 throw Error('Valore non serializzabile.');
}

export function toBase64Url(bytes){
 const data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
 let binary='';
 for(let i=0;i<data.length;i+=0x8000)binary+=String.fromCharCode(...data.subarray(i,i+0x8000));
 return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}

export function fromBase64Url(value,max=4096){
 if(typeof value!=='string'||!value||value.length>max||!BASE64URL.test(value))throw Error('Base64url non valido.');
 const normalized=value.replace(/-/g,'+').replace(/_/g,'/');
 const raw=atob(normalized.padEnd(Math.ceil(normalized.length/4)*4,'='));
 return Uint8Array.from(raw,c=>c.charCodeAt(0));
}

export async function sha256Hex(value,subtle=globalThis.crypto?.subtle){
 if(!subtle)throw Error('WebCrypto non disponibile.');
 const bytes=typeof value==='string'?encoder.encode(value):value;
 const digest=new Uint8Array(await subtle.digest('SHA-256',bytes));
 return [...digest].map(x=>x.toString(16).padStart(2,'0')).join('');
}

export async function hashRequestData(action,data,subtle=globalThis.crypto?.subtle){
 if(!PURPOSE.test(action||''))throw Error('Azione di sicurezza non valida.');
 return sha256Hex(canonicalJson({action,data}),subtle);
}

export function proofMessage({installationId,sessionId,purpose,timestamp,nonce,bodyHash,releaseId}){
 if(!UUID.test(installationId||'')||!UUID.test(sessionId||'')||!PURPOSE.test(purpose||'')||
    !Number.isSafeInteger(timestamp)||timestamp<1||!HASH.test(bodyHash||'')||
    !RELEASE.test(releaseId||'')||typeof nonce!=='string'||nonce.length<32||nonce.length>100||!BASE64URL.test(nonce))
  throw Error('Prova dispositivo non valida.');
 return ['LTS-DEVICE-PROOF-V1',installationId,sessionId,purpose,String(timestamp),nonce,bodyHash,releaseId].join('\n');
}

export async function generateDeviceKeyPair(subtle=globalThis.crypto?.subtle){
 if(!subtle)throw Error('WebCrypto non disponibile.');
 return subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
}

export async function exportDevicePublicJwk(publicKey,subtle=globalThis.crypto?.subtle){
 if(!subtle)throw Error('WebCrypto non disponibile.');
 const jwk=await subtle.exportKey('jwk',publicKey);
 if(jwk.kty!=='EC'||jwk.crv!=='P-256'||typeof jwk.x!=='string'||typeof jwk.y!=='string')
  throw Error('Chiave pubblica non valida.');
 return {kty:'EC',crv:'P-256',x:jwk.x,y:jwk.y};
}

export async function publicKeyThumbprint(jwk,subtle=globalThis.crypto?.subtle){
 if(jwk?.kty!=='EC'||jwk?.crv!=='P-256'||typeof jwk.x!=='string'||typeof jwk.y!=='string')
  throw Error('Chiave pubblica non valida.');
 return sha256Hex(canonicalJson({crv:'P-256',kty:'EC',x:jwk.x,y:jwk.y}),subtle);
}

export async function signDeviceProof(privateKey,fields,subtle=globalThis.crypto?.subtle){
 if(!subtle||privateKey?.type!=='private'||privateKey.extractable!==false)throw Error('Chiave dispositivo non valida.');
 const signature=await subtle.sign({name:'ECDSA',hash:'SHA-256'},privateKey,encoder.encode(proofMessage(fields)));
 return toBase64Url(signature);
}

export async function verifyDeviceProof(jwk,fields,signature,subtle=globalThis.crypto?.subtle){
 if(!subtle)return false;
 try{
  const key=await subtle.importKey('jwk',{...jwk,ext:true,key_ops:['verify']},
   {name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  return await subtle.verify({name:'ECDSA',hash:'SHA-256'},key,
   fromBase64Url(signature,200),encoder.encode(proofMessage(fields)));
 }catch{return false;}
}
