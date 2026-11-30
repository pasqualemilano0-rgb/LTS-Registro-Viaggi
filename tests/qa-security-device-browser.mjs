/** Browser-backed device vault regression. Uses only a synthetic loopback origin. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {extname,resolve,sep} from 'node:path';

const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const runner=process.env.LTS_BROWSER_PLAYWRIGHT;
const {chromium,webkit}=createRequire(import.meta.url)(runner?runner+'/node_modules/playwright':'playwright');
const engine=process.env.LTS_BROWSER_ENGINE==='webkit'?'webkit':'chromium';
const browserType=engine==='webkit'?webkit:chromium;
const mime={'.html':'text/html; charset=utf-8','.mjs':'text/javascript; charset=utf-8'};
const server=createServer(async(req,res)=>{
 const path=decodeURIComponent(new URL(req.url,'http://local').pathname).replace(/^\/+/, '');
 if(!path){res.writeHead(200,{'Content-Type':mime['.html'],'Cache-Control':'no-store'}).end('<!doctype html><title>device vault</title>');return;}
 const file=resolve(root,path);
 if(!file.startsWith(root+sep)){res.writeHead(403).end();return;}
 try{const body=await readFile(file);res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':'no-store'}).end(body);}
 catch{res.writeHead(404).end();}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const origin='http://127.0.0.1:'+server.address().port;
const ownerA='11111111-1111-4111-8111-111111111111';
const ownerB='22222222-2222-4222-8222-222222222222';
let browser;
try{
 browser=await browserType.launch(engine==='chromium'?{headless:true,args:['--no-sandbox']}:{headless:true});
 const context=await browser.newContext({serviceWorkers:'block'});
 const page=await context.newPage();
 await page.goto(origin+'/');
 const online=await page.evaluate(async({ownerA,ownerB})=>{
  const vault=await import('/security-device-vault.mjs');
  const protocol=await import('/security-protocol.mjs');
  globalThis.__ltsVault=vault;
  const first=await vault.getOrCreateDeviceKey(ownerA);
  const again=await vault.getOrCreateDeviceKey(ownerA);
  const other=await vault.getOrCreateDeviceKey(ownerB);
  let exported=true;
  try{await crypto.subtle.exportKey('jwk',first.privateKey);}catch{exported=false;}
  const bodyHash=await protocol.hashRequestData('heartbeat',{});
  const fields={installationId:'44444444-4444-4444-8444-444444444444',
   sessionId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',purpose:'heartbeat',
   timestamp:Math.floor(Date.now()/1000),nonce:'n'.repeat(43),bodyHash,releaseId:'anti-clone-v1-candidate'};
  const signature=await protocol.signDeviceProof(first.privateKey,fields);
  const verified=await protocol.verifyDeviceProof(first.publicJwk,fields,signature);
  await vault.writeDeviceRegistration(ownerA,{installationId:fields.installationId,sessionId:fields.sessionId});
  const registration=await vault.readDeviceRegistration(ownerA);
  return {supported:vault.deviceVaultSupported(),extractable:first.privateKey.extractable,exported,
   same:first.thumbprint===again.thumbprint,separate:first.thumbprint!==other.thumbprint,
   verified,thumbprint:first.thumbprint,registration};
 },{ownerA,ownerB});
 assert.deepEqual({supported:online.supported,extractable:online.extractable,exported:online.exported,
  same:online.same,separate:online.separate,verified:online.verified},
 {supported:true,extractable:false,exported:false,same:true,separate:true,verified:true});
 assert.equal(online.registration.installationId,'44444444-4444-4444-8444-444444444444');
 await context.setOffline(true);
 const offline=await page.evaluate(async owner=>{
  const saved=await globalThis.__ltsVault.getOrCreateDeviceKey(owner);
  return {thumbprint:saved.thumbprint,extractable:saved.privateKey.extractable};
 },ownerA);
 assert.equal(offline.thumbprint,online.thumbprint);
 assert.equal(offline.extractable,false);
 await context.setOffline(false);
 assert.equal(await page.evaluate(owner=>globalThis.__ltsVault.clearDeviceRegistration(owner),ownerA),true);
 assert.equal(await page.evaluate(owner=>globalThis.__ltsVault.readDeviceRegistration(owner),ownerA),null);
 await context.close();
 console.log(`PASS ${engine} device vault: non-exportable account-bound key, signed proof, IndexedDB and offline reuse`);
}finally{
 await browser?.close();
 await new Promise(ok=>server.close(ok));
}
