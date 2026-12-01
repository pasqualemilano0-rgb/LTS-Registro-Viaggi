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
function staticGraph(){
 const B='/LTS-Registro-Viaggi/',seen=new Set();
 const walk=file=>{
  for(const m of read(file).matchAll(/^\s*import\s+(?:[^'"]*?from\s+)?['"]([^'"]+)['"]/gm)){
   const raw=m[1];if(!raw.startsWith(B)&&!raw.startsWith('.'))continue;
   const abs=raw.startsWith(B)?raw:new URL(raw,'https://x'+B+file).pathname;
   if(seen.has(abs))continue;seen.add(abs);walk(abs.slice(B.length).split('?')[0]);
  }
 };
 walk('app.mjs');return seen;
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

test('driver startup preloads only exact local module URLs, and only after the origin guard',()=>{
 const app=read('app.mjs'),loader=read('origin-loader.mjs');
 for(const path of ['index.html','shell.html','viaggi/index.html']){
  const page=read(path);
  // Static HTML preloads would fetch protected modules on a cloned origin
  // before origin-loader.mjs can refuse the page (Anti-Clone V1.0).
  assert.doesNotMatch(page,/rel="modulepreload"/,path);
  // async: run the origin check as soon as the loader arrives instead of after
  // the 420 KB deferred jsPDF bundle (used only when a PDF is generated).
  const script=page.match(/<script type="module" async src="([^"]+)" data-origin-modules="([^"]+)" data-origin-preload="([^"]+)"><\/script>/);
  assert.ok(script,path);
  // Last element of <body>: the whole DOM is parsed before the loader can run.
  assert.match(page,/<script type="module" async src="[^"]+origin-loader\.mjs[^>]+><\/script>\s*<\/body>/,path);
  assert.doesNotMatch(app,/globalThis\.jspdf|window\.jspdf/,'app.mjs must not read jsPDF at startup');
  assert.match(script[1],/\/origin-loader\.mjs\?v=/);
  assert.match(script[2],/^\/LTS-Registro-Viaggi\/app\.mjs\?v=[^ ]+$/);
  const links=script[3].split(' ');
  assert.equal(new Set(links).size,links.length);
  // Fast Startup V3: the WHOLE static graph of app.mjs is preloaded in parallel
  // (no import waterfall). Each preload is the exact resolved specifier used by
  // an importer, so nothing downloads twice and nothing outside the graph loads.
  assert.deepEqual([...links].sort(),[...staticGraph()].sort(),path);
 }
 const guard=loader.indexOf('if(!trusted()){'),warm=loader.indexOf("link.rel='modulepreload'");
 assert.ok(guard>0&&warm>guard,'preloads must be emitted only in the trusted branch');
 assert.match(loader,/for\(const url of local\(loader\.dataset\.originPreload\)\)/);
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

// A static import missing from CORE leaves the app on the splash screen when
// launched offline (shared/customer-quality.mjs, Clienti V5, 2026-11-09).
test('the whole static driver import graph is precached for offline launch',()=>{
 const assets=new Set(coreAssetPaths()),seen=new Set(),queue=['origin-loader.mjs','app.mjs'];
 while(queue.length){
  const file=queue.shift();if(seen.has(file))continue;seen.add(file);
  for(const m of read(file).matchAll(/^\s*(?:import|export)\s[^;]*?from\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]/gm)){
   const spec=(m[1]||m[2]).split('?')[0];
   const path=spec.startsWith('/LTS-Registro-Viaggi/')?spec.slice(21):
    spec.startsWith('.')?new URL(spec,'file:///r/'+file).pathname.slice(3):null;
   if(!path)continue;
   assert.ok(assets.has(path),'Not precached: '+path+' (imported by '+file+')');
   queue.push(path);
  }
 }
 assert.ok(seen.size>20);
});
