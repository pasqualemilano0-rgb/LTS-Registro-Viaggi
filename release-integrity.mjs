import {canonicalJson,fromBase64Url,sha256Hex} from './security-protocol.mjs';

const HASH=/^[0-9a-f]{64}$/;
const RELEASE=/^[A-Za-z0-9._-]{1,80}$/;
const PATH=/^(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]{1,180}$/;
function signedPayload(manifest){
 if(!manifest||typeof manifest!=='object'||Array.isArray(manifest)||
    !RELEASE.test(manifest.releaseId||'')||!Number.isSafeInteger(manifest.issuedAt)||
    !manifest.files||typeof manifest.files!=='object'||Array.isArray(manifest.files))throw Error('Manifest release non valido.');
 const files={};
 for(const path of Object.keys(manifest.files).sort()){
  if(!PATH.test(path)||path.startsWith('/')||!HASH.test(manifest.files[path]||''))throw Error('File release non valido.');
  files[path]=manifest.files[path];
 }
 if(!Object.keys(files).length||Object.keys(files).length>100)throw Error('Manifest release vuoto o troppo grande.');
 return {releaseId:manifest.releaseId,issuedAt:manifest.issuedAt,files};
}
export async function verifyReleaseSignature(manifest,signature,publicJwk,subtle=globalThis.crypto?.subtle){
 if(!subtle||publicJwk?.kty!=='OKP'||publicJwk?.crv!=='Ed25519'||typeof publicJwk.x!=='string')return false;
 try{
  const key=await subtle.importKey('jwk',{kty:'OKP',crv:'Ed25519',x:publicJwk.x,ext:true,key_ops:['verify']},
   {name:'Ed25519'},false,['verify']);
  return await subtle.verify({name:'Ed25519'},key,fromBase64Url(signature,200),
   new TextEncoder().encode(canonicalJson(signedPayload(manifest))));
 }catch{return false;}
}
export async function verifyReleaseFiles(manifest,{baseUrl=globalThis.location?.href,fetchImpl=globalThis.fetch}={}){
 const payload=signedPayload(manifest),base=new URL(baseUrl),results=[];
 for(const [path,expected] of Object.entries(payload.files)){
  const url=new URL(path,base);
  if(url.origin!==base.origin)throw Error('Origine file release non valida.');
  const response=await fetchImpl(url,{method:'GET',cache:'reload',redirect:'error',credentials:'same-origin'});
  if(!response.ok)throw Error('File release non disponibile.');
  const actual=await sha256Hex(new Uint8Array(await response.arrayBuffer()));
  results.push({path,expected,actual,valid:actual===expected});
 }
 return {valid:results.every(row=>row.valid),releaseId:payload.releaseId,files:results};
}
