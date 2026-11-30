import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync,statSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const sw=read('sw.js');
const root=new URL('../',import.meta.url);
function coreAssetPaths(){
 const chunk=sw.match(/const CORE = \[([\s\S]*?)\];/);
 assert.ok(chunk,'service worker precache CORE list is required');
 return [...chunk[1].matchAll(/["']\/LTS-Registro-Viaggi\/([^"'?#]+)["']/g)].map(m=>m[1]);
}
test('every declared PWA core asset exists and is not an empty placeholder',()=>{
 const files=coreAssetPaths();
 assert.ok(files.length>30,'unexpectedly short offline core list');
 assert.equal(new Set(files).size,files.length,'duplicate precached asset');
 for(const path of files){
  assert.ok(!path.includes('..')&&!path.startsWith('/'),'invalid core path: '+path);
  const url=new URL('../'+path,import.meta.url);
  assert.ok(existsSync(url),'missing precached asset: '+path);
  assert.ok(statSync(url).size>0,'empty precached asset: '+path);
 }
});
test('offline shell stays identical to index and external data is not precached',()=>{
 assert.equal(read('index.html'),read('shell.html'));
 const assets=coreAssetPaths();
 assert.ok(assets.includes('account-access.mjs'));
 assert.ok(assets.includes('visual-theme.css'));
 assert.ok(assets.includes('app.mjs'));
 assert.ok(!assets.some(path=>/^(api\/|functions\/)/.test(path)));
 assert.match(sw,/url[.]origin !== self[.]location[.]origin/);
});

test('driver startup preloads only exact local module URLs already used by the app',()=>{
 const app=read('app.mjs');
 for(const path of ['index.html','shell.html','viaggi/index.html']){
  const page=read(path);
  const links=[...page.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map(m=>m[1]);
  const entry=page.match(/<script type="module" src="([^"]+)"/)[1];
  assert.equal(links.length,5);
  assert.equal(new Set(links).size,links.length);
  assert.equal(links[0],entry);
  for(const url of links.slice(1))assert.ok(app.includes("'"+url+"'"),url);
  assert.ok(page.indexOf('rel="modulepreload"')<page.indexOf('<script'));
 }
});
test('all direct static driver imports are in the offline core',()=>{
 const assets=new Set(coreAssetPaths());
 for(const [,path] of read('app.mjs').matchAll(/^import .* from '\/LTS-Registro-Viaggi\/([^'?]+)(?:\?[^']*)?';/gm)){
  assert.ok(assets.has(path),'Missing static dependency: '+path);
 }
});
function installHarness({failure='',redirect='',putFailure=''}={}){
 const events=new Map(),started=[],stored=[];
 let active=0,peak=0,skip=0;
 const self={addEventListener:(name,fn)=>events.set(name,fn),skipWaiting:async()=>{skip++}};
 const fetch=async(url,options)=>{
  assert.equal(options.cache,'reload');assert.equal(options.credentials,'same-origin');
  started.push(url);active++;peak=Math.max(peak,active);
  await new Promise(resolve=>setImmediate(resolve));active--;
  return {ok:url!==failure,redirected:url===redirect};
 };
 const caches={open:async()=>({put:async url=>{
  if(url===putFailure)throw Error('cache write failed');stored.push(url);
 }})};
 runInNewContext(sw,{self,caches,fetch,URL,Response});
 let done;events.get('install')({waitUntil(value){done=value}});
 return {done,started,stored,peak:()=>peak,skips:()=>skip};
}
test('offline install limits parallel downloads to four and activates only after the full core',async()=>{
 const h=installHarness();await h.done;
 const paths=coreAssetPaths().map(path=>'/LTS-Registro-Viaggi/'+path);
 assert.deepEqual(h.started,paths);
 assert.deepEqual([...h.stored].sort(),[...paths].sort());
 assert.equal(h.peak(),4);assert.equal(h.skips(),1);
});
test('a failed fetch, redirect or cache write prevents activation and stops later batches',async()=>{
 const first='/LTS-Registro-Viaggi/'+coreAssetPaths()[0];
 for(const key of ['failure','redirect','putFailure']){
  const h=installHarness({[key]:first});
  await assert.rejects(h.done);
  assert.equal(h.skips(),0);assert.equal(h.started.length,4);
  assert.equal(h.stored.length,3);
 }
});
