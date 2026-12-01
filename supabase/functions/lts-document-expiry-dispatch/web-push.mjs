/**
 * Minimal Web Push sender: RFC 8291 (aes128gcm message encryption) and
 * RFC 8292 (VAPID ES256). WebCrypto only — runs unchanged in Deno Edge and in
 * Node tests, no third-party dependency. Identical copy in each function folder.
 * Only HTTPS endpoints of the known browser push services are accepted and
 * redirects are refused, so a stored endpoint can never become an SSRF probe.
 */
const enc=new TextEncoder();
const PUSH_HOSTS=new Set(['fcm.googleapis.com','web.push.apple.com','updates.push.services.mozilla.com']);
const WNS=/^[a-z0-9-]{1,40}\.notify\.windows\.com$/;
export const PUSH_TIMEOUT_MS=8000, MAX_PUSH_PAYLOAD=512;

export function b64url(bytes){
 let s='';for(const b of new Uint8Array(bytes))s+=String.fromCharCode(b);
 return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
export function fromB64url(value){
 if(typeof value!=='string'||!/^[A-Za-z0-9_-]*$/.test(value))throw TypeError('Invalid base64url');
 const s=atob(value.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(value.length/4)*4,'='));
 return Uint8Array.from(s,c=>c.charCodeAt(0));
}
function concat(...parts){
 const out=new Uint8Array(parts.reduce((n,p)=>n+p.byteLength,0));let at=0;
 for(const p of parts){out.set(new Uint8Array(p),at);at+=p.byteLength;}
 return out;
}

/** Validates a browser PushSubscription JSON. Returns normalised fields or null. */
export function validSubscription(value){
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const {endpoint,keys}=value;
 if(typeof endpoint!=='string'||endpoint.length>1024)return null;
 let url;try{url=new URL(endpoint);}catch{return null;}
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.hash||
    !(PUSH_HOSTS.has(url.hostname)||WNS.test(url.hostname)))return null;
 if(!keys||typeof keys.p256dh!=='string'||typeof keys.auth!=='string')return null;
 let p256dh,auth;
 try{p256dh=fromB64url(keys.p256dh);auth=fromB64url(keys.auth);}catch{return null;}
 if(p256dh.length!==65||p256dh[0]!==4||auth.length!==16)return null;
 return {endpoint:url.href,p256dh:keys.p256dh,auth:keys.auth};
}
export async function endpointHash(endpoint){
 const digest=await crypto.subtle.digest('SHA-256',enc.encode('lts-doc-push-v1:'+endpoint));
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}

/** VAPID key material from Edge secrets. Returns null (push disabled) when incomplete. */
export async function loadVapid({privateJwk,publicKey,subject}){
 try{
  if(typeof publicKey!=='string'||!/^[A-Za-z0-9_-]{87}$/.test(publicKey))return null;
  if(typeof subject!=='string'||!/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(subject)||subject.length>200)return null;
  const jwk=typeof privateJwk==='string'?JSON.parse(privateJwk):null;
  if(!jwk||jwk.kty!=='EC'||jwk.crv!=='P-256'||typeof jwk.d!=='string')return null;
  const raw=fromB64url(publicKey);
  if(raw.length!==65||raw[0]!==4||b64url(raw.slice(1,33))!==jwk.x||b64url(raw.slice(33))!==jwk.y)return null;
  const key=await crypto.subtle.importKey('jwk',{kty:'EC',crv:'P-256',x:jwk.x,y:jwk.y,d:jwk.d,ext:true},
   {name:'ECDSA',namedCurve:'P-256'},false,['sign']);
  return {key,publicKey,subject};
 }catch{return null;}
}

export async function vapidAuthorization(vapid,endpoint,now=Date.now()){
 const aud=new URL(endpoint).origin;
 const header=b64url(enc.encode(JSON.stringify({typ:'JWT',alg:'ES256'})));
 const claims=b64url(enc.encode(JSON.stringify({aud,exp:Math.floor(now/1000)+12*3600,sub:vapid.subject})));
 const signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},vapid.key,enc.encode(header+'.'+claims));
 return 'vapid t='+header+'.'+claims+'.'+b64url(signature)+', k='+vapid.publicKey;
}

async function hkdf(salt,ikm,info,bits){
 const key=await crypto.subtle.importKey('raw',ikm,'HKDF',false,['deriveBits']);
 return new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},key,bits));
}

/** RFC 8291 single-record aes128gcm body for one subscription. */
export async function encryptPayload(subscription,plaintext,{salt=crypto.getRandomValues(new Uint8Array(16)),serverKeys=null}={}){
 const data=typeof plaintext==='string'?enc.encode(plaintext):new Uint8Array(plaintext);
 if(data.byteLength>MAX_PUSH_PAYLOAD)throw RangeError('Push payload too large');
 const uaPublic=fromB64url(subscription.p256dh),authSecret=fromB64url(subscription.auth);
 const pair=serverKeys||await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
 const asPublic=new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey));
 const peer=await crypto.subtle.importKey('raw',uaPublic,{name:'ECDH',namedCurve:'P-256'},false,[]);
 const shared=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:peer},pair.privateKey,256));
 const ikm=await hkdf(authSecret,shared,concat(enc.encode('WebPush: info\0'),uaPublic,asPublic),256);
 const cek=await hkdf(salt,ikm,enc.encode('Content-Encoding: aes128gcm\0'),128);
 const nonce=await hkdf(salt,ikm,enc.encode('Content-Encoding: nonce\0'),96);
 const aes=await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['encrypt']);
 const cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},aes,concat(data,new Uint8Array([2]))));
 const header=new Uint8Array(21);header.set(salt,0);new DataView(header.buffer).setUint32(16,4096);header[20]=65;
 return concat(header,asPublic,cipher);
}

/**
 * Sends one push. Returns {status, outcome} where outcome is
 * 'sent' | 'gone' (404/410: drop subscription) | 'retry' (429/5xx/network) | 'failed'.
 */
export async function sendPush({subscription,payload,vapid,topic,ttl=86400,fetchImpl=fetch,now=Date.now()}){
 const valid=validSubscription({endpoint:subscription.endpoint,keys:{p256dh:subscription.p256dh,auth:subscription.auth}});
 if(!valid)return {status:0,outcome:'gone'};
 if(topic!==undefined&&(typeof topic!=='string'||!/^[A-Za-z0-9_-]{1,32}$/.test(topic)))throw TypeError('Invalid topic');
 const body=await encryptPayload(valid,payload);
 const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),PUSH_TIMEOUT_MS);
 try{
  const response=await fetchImpl(valid.endpoint,{method:'POST',redirect:'manual',signal:abort.signal,headers:{
   Authorization:await vapidAuthorization(vapid,valid.endpoint,now),'Content-Encoding':'aes128gcm',
   'Content-Type':'application/octet-stream',TTL:String(ttl),Urgency:'normal',...(topic?{Topic:topic}:{})},body});
  const status=response.status;
  try{await response.body?.cancel();}catch{}
  if(status>=200&&status<300)return {status,outcome:'sent'};
  if(status===404||status===410)return {status,outcome:'gone'};
  if(status===429||status>=500)return {status,outcome:'retry'};
  return {status,outcome:'failed'};
 }catch{return {status:0,outcome:'retry'};}
 finally{clearTimeout(timer);}
}
