import test from 'node:test';
import assert from 'node:assert/strict';
import {initialDemo,demoTransition as t} from '../docs/qa/passkey-v1/model.mjs';
const go=(...events)=>events.reduce(t,initialDemo());
test('first access by credentials only; never opens a real session',()=>{
 const s=go('password-demo');assert.equal(s.screen,'profile');assert.equal(s.simulated,true);
 assert.equal(s.enrolled,false);
});
test('enrollment requires prior sign in in the simulated flow',()=>assert.deepEqual(go('enrol','confirm-enrol'),initialDemo()));
test('enrollment, cancellation and retry',()=>{
 assert.equal(go('password-demo','enrol','cancel-enrol').enrolled,false);
 assert.equal(go('password-demo','enrol','confirm-enrol').enrolled,true);
});
test('passkey unavailable before enrollment; password fallback remains',()=>{
 let s=go('passkey-demo'); assert.equal(s.screen,'login');assert.match(s.notice,/Nessuna/);
 assert.equal(t(s,'password-demo').screen,'profile');
});
test('passkey verification is explicit; cancel returns to password fallback',()=>{
 const s=go('password-demo','enrol','confirm-enrol','logout','passkey-demo');
 assert.equal(s.screen,'verification');assert.equal(t(s,'cancel-passkey').screen,'login');
 assert.equal(t(s,'confirm-passkey').screen,'profile');
});
test('removal requires confirmation and leaves password fallback',()=>{
 const s=go('password-demo','enrol','confirm-enrol','remove');
 assert.equal(t(s,'cancel-remove').enrolled,true);
 const next=t(s,'confirm-remove');assert.equal(next.enrolled,false);
 assert.equal(go('password-demo','enrol','confirm-enrol','remove','confirm-remove','logout','passkey-demo').screen,'login');
});
test('unknown events have no side effects; mock never creates a token',()=>{
 const s=go('unknown');assert.deepEqual(s,initialDemo());
 for(const e of ['password-demo','enrol','confirm-enrol','logout','passkey-demo','confirm-passkey']){
  const n=t(s,e);assert.equal(n.simulated,true);assert.equal('access_token' in n,false);
 }
});

test('exhaustive reachable state transitions retain simulation-only invariant',()=>{
 const events=['password-demo','enrol','confirm-enrol','cancel-enrol','logout','passkey-demo','confirm-passkey','cancel-passkey','remove','confirm-remove','cancel-remove','unknown'];
 const todo=[initialDemo()],seen=new Map();
 while(todo.length){const s=todo.pop();const id=JSON.stringify(s);if(seen.has(id))continue;seen.set(id,s);
  for(const event of events){const n=t(s,event);assert.equal(n.simulated,true);
   assert.deepEqual(Object.keys(n).sort(),['busy','enrolled','notice','screen','simulated']);
   assert.ok(['login','profile','activation','verification','removal'].includes(n.screen));
   if(['verification','removal'].includes(n.screen))assert.equal(n.enrolled,true);
   if(n.screen==='activation')assert.equal(n.enrolled,false);
   if(s.screen==='login' && n.screen==='profile')assert.equal(event,'password-demo');
   if(event==='confirm-passkey' && s.screen!=='verification')assert.deepEqual(n,s);
   todo.push(n);
  }
 }
 assert.ok(seen.size>8);
});
test('standalone inline demo matches tested reducer byte-for-byte',async()=>{
 const {readFile}=await import('node:fs/promises');
 const html=await readFile(new URL('../docs/qa/passkey-v1/anteprima.html',import.meta.url),'utf8');
 const mod=await readFile(new URL('../docs/qa/passkey-v1/model.mjs',import.meta.url),'utf8');
 const inline=html.match(/<script>([\s\S]*?)\n\nlet state=/u)?.[1];
 assert.equal(inline?.trim(),mod.replaceAll('export ','').trim());
 assert.match(html,/connect-src 'none'; form-action 'none'/u);
});
