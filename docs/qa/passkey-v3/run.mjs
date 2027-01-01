import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {build} from 'esbuild';
import {chromium,devices} from 'playwright';
import {createClient} from '@supabase/supabase-js';
import {fileURLToPath} from 'node:url';
const endpoint='http://127.0.0.1:54321', origin='http://localhost:4173';
assert.equal(process.env.GITHUB_ACTIONS,'true','isolated CI only');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted','GitHub-hosted free runner only');
const statusFile=process.argv[2];assert.ok(statusFile?.startsWith(process.env.RUNNER_TEMP+'/'));
const status=await readFile(statusFile,'utf8');
const readKey=name=>status.match(new RegExp('^'+name+'="?([^"\\r\\n]+)"?$', 'm'))?.[1];
assert.equal(readKey('API_URL'),endpoint,'local API only');
const publicKey=readKey('ANON_KEY')||readKey('PUBLISHABLE_KEY');
const serverKey=readKey('SERVICE_ROLE_KEY')||readKey('SECRET_KEY');
assert.ok(publicKey&&serverKey&&publicKey!==serverKey,'local keys missing');
const restrictedFetch=(input,init)=>{if(new URL(typeof input==='string'?input:input.url).origin!==endpoint)throw Error('nonlocal request');return fetch(input,init)};
const admin=createClient(endpoint,serverKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:restrictedFetch}});
const password=randomBytes(24).toString('base64url')+'aA1!';
const create=async n=>{const email='lts-ci-'+n+'@example.invalid';const {data,error}=await admin.auth.admin.createUser({email,password,email_confirm:true});assert.ok(!error&&data?.user?.id,'synthetic user creation failed');return {email,id:data.user.id}};
const first=await create('driver'),second=await create('other');
const driverRoles=new Map([[first.id,'driver'],[second.id,'driver']]);
const result=await build({entryPoints:[fileURLToPath(new URL('./browser.mjs',import.meta.url))],bundle:true,format:'iife',platform:'browser',write:false,logLevel:'silent'});
let requests=0, policyEnabled=true;
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(req.url==='/'&&req.method==='GET'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta charset=utf-8><title>Isolated CI</title><script src="/qa.js"></script>')}
  if(req.url==='/qa.js'&&req.method==='GET'){res.setHeader('Content-Type','text/javascript');return res.end(result.outputFiles[0].text)}
  if(req.url==='/verify'&&req.method==='POST'){
    requests++;
    try{
      const token=req.headers.authorization?.replace(/^Bearer /,'');
      if(!token||!policyEnabled){res.writeHead(403);return res.end()}
      const {data,error}=await admin.auth.getUser(token);
      const role=driverRoles.get(data?.user?.id);
      if(error||!role){res.writeHead(403);return res.end()}
      res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({live:true,user_id:data.user.id,role,enabled:true}));
    }catch{res.writeHead(403);return res.end()}
  }
  res.writeHead(404);res.end();
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(4173,'localhost',resolve)});
let browser;
let count=0;
const pass=label=>{count++;console.log('PASS '+label)};
try{
  browser=await chromium.launch({headless:true});
  // One virtual authenticator, real WebAuthn signatures against local Auth.
  const context=await browser.newContext({...devices['Pixel 7'],serviceWorkers:'block'});
  await context.route('**/*',route=>{
    const u=new URL(route.request().url());return [origin,endpoint].includes(u.origin)?route.continue():route.abort();
  });
  const page=await context.newPage();
  const cdp=await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const {authenticatorId}=await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  await page.goto(origin);
  await page.evaluate(x=>window.qaInit(x),{url:endpoint,key:publicKey,firstId:first.id,secondId:second.id});
  const pw=await page.evaluate(x=>qa.password(x.email,x.password),{email:first.email,password});assert.equal(pw.ok,true);assert.equal(pw.user,first.id);pass('password initial synthetic driver');
  const listed=await page.evaluate(()=>qa.list());assert.equal(listed.ok,true);assert.deepEqual(listed.ids,[]);pass('initial passkey list empty');
  const created=await page.evaluate(()=>qa.register());assert.equal(created.ok,true,`registration: ${created.reason}`);assert.ok(created.id);
  const creds=await cdp.send('WebAuthn.getCredentials',{authenticatorId});assert.equal(creds.credentials.length,1);pass('real WebAuthn registration');
  const after=await page.evaluate(()=>qa.list());assert.equal(after.ok,true);assert.deepEqual(after.ids,[created.id]);pass('credential listed by Auth');
  assert.equal(await page.evaluate(()=>qa.logout()),true);
  assert.equal((await page.evaluate(()=>qa.state())).active,false);
  const login=await page.evaluate(()=>qa.login());assert.equal(login.ok,true,`login: ${login.reason}`);assert.equal((await page.evaluate(()=>qa.state())).active,false);pass('real passkey login + candidate session closed');
  const wrong=await page.evaluate(()=>qa.wrong());assert.equal(wrong.ok,false);assert.equal((await page.evaluate(()=>qa.state())).active,false);pass('wrong expected driver denied');
  policyEnabled=false;
  const denied=await page.evaluate(()=>qa.login());assert.equal(denied.ok,false);assert.equal((await page.evaluate(()=>qa.state())).active,false);pass('server gate denial + candidate closed');
  policyEnabled=true;
  const before=await page.evaluate(()=>qa.calls());
  await page.evaluate(()=>qa.online(false));assert.equal((await page.evaluate(()=>qa.login())).reason,'offline');assert.equal(await page.evaluate(()=>qa.calls()),before);await page.evaluate(()=>qa.online(true));pass('offline fails closed');
  assert.equal((await page.evaluate(x=>qa.password(x.email,x.password),{email:first.email,password})).ok,true);
  const removed=await page.evaluate(id=>qa.remove(id),created.id);assert.equal(removed.ok,true,`removal: ${removed.reason}`);assert.deepEqual((await page.evaluate(()=>qa.list())).ids,[]);pass('real server-side credential removal');
  assert.equal(await page.evaluate(()=>qa.logout()),true);
  const revoked=await page.evaluate(()=>qa.login());assert.equal(revoked.ok,false);assert.equal((await page.evaluate(()=>qa.state())).active,false);pass('revoked credential rejected');
  assert.equal((await page.evaluate(x=>qa.password(x.email,x.password),{email:first.email,password})).ok,true);assert.equal(await page.evaluate(()=>qa.logout()),true);pass('password fallback remains available');
  assert.ok(requests>=8);pass('server verification observed');
  assert.equal(count,12);console.log('LTS_PASSKEY_LOCAL_AUTH_PASS 12/12');
  await context.close();
}catch(error){
  // Never emit credential material, JWTs, request bodies or raw SDK errors.
  if(error instanceof assert.AssertionError) console.error('QA assertion failed: '+String(error.message).split('\\n')[0]);
  else console.error('QA infrastructure failure: '+error.name);
  process.exitCode=1;
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
