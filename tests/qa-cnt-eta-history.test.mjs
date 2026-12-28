import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildEtaArchive,advanceEtaArchive,resolveConatecoWithHistory,SOURCE} from '../porti/conateco_eta_history.mjs';
import {advanceEtaArchive as publisherAdvance,publish,preview,FEEDS,BASE} from '../cloudflare/public-snapshot-publisher/index.mjs';
import {parseConatecoBooking} from '../porti/conateco_booking.mjs';
import {evaluateConateco} from '../porti/conateco_rules.mjs';
const {archive:seed,current}=JSON.parse(readFileSync(new URL('./fixtures/cnt-eta-history-evidence.json',import.meta.url)));
const booking=parseConatecoBooking({B_NOMNAVE:'BG BLUE',B_ETA:'20261230060000'});
const clone=structuredClone;
const NEW='2026-12-29T01:00:00.000Z',OLD='2026-12-29T00:30:00.000Z',FIRST='2026-12-28T23:00:00.000Z';
const A='a'.repeat(40),T='b'.repeat(40),N='c'.repeat(40);
const rows=[{vessel:'TEST VESSEL',voyage_id:'202600001',voyage:'A1',eta:'2027-01-05 00:00',source_conflict:false}];
const snap=(acquired_at,rs=rows)=>({source:SOURCE,acquired_at,rows:rs});
const sample=buildEtaArchive([snap(FIRST),snap(OLD)],{now:OLD});
function fixture({changed=true,reprogrammed=true}={}){
 const previous={},snapshots={},statuses={};
 for(const [t,spec] of Object.entries(FEEDS)){
  const r={vessel:'TEST VESSEL',...Object.fromEntries(spec.fields.filter(k=>k!=='vessel').map(k=>[k,'']))};
  if(t==='cnt')Object.assign(r,rows[0]);
  const prior={source:spec.source,acquired_at:changed?OLD:NEW,source_updated_at:t==='tfg'?'2026-12-28T22:00:00.000Z':null,rows:[r]};
  previous[t]=prior;
  snapshots[t]={...clone(prior),acquired_at:NEW,monitor_origin:'cloudflare_official_read'};
  if(t==='cnt'&&reprogrammed)snapshots[t].rows[0].eta='2027-01-06 00:00';
  statuses[t]={state:'ok',last_error_code:null,last_attempt_at:NEW,last_success_at:NEW,source_updated_at:prior.source_updated_at,rows:1};
 }
 const calls=[];
 const kv={get:async k=>{calls.push(['get',k]);const [kind,t]=k.split(':');if(kind==='monitor')return {version:2,terminal:k.split(':')[2],schedule:snapshots[k.split(':')[2]],status:statuses[k.split(':')[2]]};return kind==='schedule'?snapshots[t]:statuses[t]},
 list:async o=>{calls.push(['list',o.prefix]);return {keys:[{name:o.prefix+'backup'}],list_complete:true}},
 put:async()=>{throw Error('KV write attempted')},delete:async()=>{throw Error('KV delete attempted')}};
 return {previous,snapshots,statuses,kv,calls};
}
function fakeGit(f,{history=sample,historyReadFail=false,historyBlobFail=false,refFail=false,baseFail=false}={}){
 const calls=[];let blob=0,uploaded=[];
 const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
 const fetcher=async(url,o={})=>{
  assert.ok(url.startsWith(BASE+'/'));const p=url.slice(BASE.length),method=o.method||'GET',body=o.body?JSON.parse(o.body):null;calls.push({p,method,body});
  if(p==='/git/ref/heads/main')return response({object:{sha:A}});
  if(p==='/git/commits/'+A)return response({tree:{sha:T}});
  if(p.startsWith('/contents/')){
   if(p==='/contents/porti/data/conateco_eta_history.json?ref='+A){
     if(historyReadFail)return response({message:'Not found'},404);
     return response({encoding:'base64',content:Buffer.from(JSON.stringify(history)).toString('base64')});
   }
   const t=Object.keys(FEEDS).find(k=>p==='/contents/porti/data/'+FEEDS[k].filename+'?ref='+A);assert.ok(t,p);
   return response({encoding:'base64',content:Buffer.from(JSON.stringify(f.previous[t])).toString('base64')});
  }
  if(p==='/git/blobs'){
    const parsed=JSON.parse(body.content);if(baseFail&&parsed.rows)return response({message:'error'},503);
    if(historyBlobFail&&parsed.entries)return response({message:'error'},503);
    blob++;const sha=blob.toString(16).repeat(40);uploaded.push({sha,parsed});return response({sha});
  }
  if(p==='/git/trees'){assert.equal(body.base_tree,T);return response({sha:N})}
  if(p==='/git/commits'){assert.deepEqual(body.parents,[A]);return response({sha:N})}
  if(p==='/git/refs/heads/main'){assert.equal(body.force,false);return refFail?response({message:'not a fast forward'},422):response({ref:'refs/heads/main'})}
  throw Error('unexpected path '+p);
 };
 return {fetcher,calls,uploaded};
}
const env=(f,mode='enabled')=>({PUBLISH_ENABLED:'yes',GITHUB_PUBLIC_CONTENTS_TOKEN:'dummy-token-here-is-long',SCHEDULES_KV:f.kv,KV_MONITOR_MODE:'atomic_v2',CNT_ETA_HISTORY_MODE:mode});
const run=(f,g,mode)=>publish(env(f,mode),{now:Date.parse(NEW)+5000,fetcher:g.fetcher});
test('full backfill confirms exact historical ID, not second BG BLUE voyage',()=>{
 let m=resolveConatecoWithHistory(booking,current,seed);assert.equal(m.basis,'historical-voyage-id');assert.equal(m.row.voyage_id,'202600438');assert.equal(m.row.voyage,'651N');
 assert.equal(m.row.closing,'2027-01-04 12:00');assert.equal(evaluateConateco(m.row,current,new Date('2026-12-28T13:40:00Z')).kind,'good');
 assert.equal(evaluateConateco(m.row,current,new Date('2026-12-28T14:40:00Z')).kind,'unknown');
 assert.equal(evaluateConateco(m.row,{...current,refresh_failed:true},new Date('2026-12-28T13:40:00Z')).kind,'unknown');
 assert.equal(seed.entries.find(e=>e.name==='BGBLUE'&&e.eta_day==='2026-12-30').ids[0],'202600438');
});
test('strict archive rejects extra keys, duplicate aliases and stale generation',()=>{
 const bad=clone(seed);bad.extra='PRIVATE';assert.notEqual(resolveConatecoWithHistory(booking,current,bad).kind,'match');
 const dup=clone(seed);dup.entries.push(clone(dup.entries[0]));assert.notEqual(resolveConatecoWithHistory(booking,current,dup).kind,'match');
 assert.notEqual(resolveConatecoWithHistory(booking,{...current,acquired_at:'2026-12-30T02:00:00.000Z'},seed).kind,'match');
});
test('maintained archive retains previous ETA and adds changed ETA immediately',()=>{
 const changed=snap(NEW,[{...rows[0],eta:'2027-01-06 00:00'}]);const n=advanceEtaArchive(sample,[snap(OLD),changed],{now:NEW});
 assert.equal(n.changed,true);assert.equal(n.archive.entries.length,2);
 assert.equal(n.archive.entries.find(e=>e.eta_day==='2027-01-05').ids[0],'202600001');
 assert.equal(n.archive.entries.find(e=>e.eta_day==='2027-01-06').ids[0],'202600001');
});
test('second observation retained, later identical observation on same day does not rewrite',()=>{
 const single=buildEtaArchive([snap(OLD)],{now:OLD});
 const t=advanceEtaArchive(single,[snap(NEW)],{now:NEW});assert.equal(t.changed,true);
 const next='2026-12-29T01:30:00.000Z';
 assert.equal(advanceEtaArchive(t.archive,[snap(next)],{now:next}).changed,false);
});
test('48 stable cycles with established alias cause one history publication per UTC day',()=>{
 let a=buildEtaArchive([snap('2026-12-28T20:00:00.000Z'),snap('2026-12-28T20:30:00.000Z')],{now:'2026-12-28T20:30:00.000Z'});
 let changes=0;for(let i=0;i<48;i++){const t=new Date(Date.parse('2026-12-29T00:00:00.000Z')+1800000*i).toISOString();const n=advanceEtaArchive(a,[snap(t)],{now:t});if(n.changed)changes++;a=n.archive}assert.equal(changes,1);
});
test('conflicts on same day are kept; expired aliases leave only after retention',()=>{
 const n=advanceEtaArchive(sample,[snap(NEW,[{...rows[0],voyage_id:'202600002'}])],{now:NEW});assert.equal(n.archive.entries[0].conflict,true);
 const expired='2027-02-14T01:00:00.000Z'; const q=advanceEtaArchive(n.archive,[snap(expired,[{...rows[0],eta:'2027-02-20 00:00'}])],{now:expired});
 assert.equal(q.archive.entries.length,1);assert.equal(q.archive.entries[0].eta_day,'2027-02-20');
});
test('400 deterministic archive cycles: browser and single-module publisher parity, no private fields',()=>{
 let a=sample,b=clone(sample);
 for(let i=0;i<400;i++){const t=new Date(Date.parse(NEW)+1800000*i).toISOString(),r=[{...rows[0],eta:'2027-01-'+String(5+(i%11)).padStart(2,'0')+' 00:00',voyage_id:i%23===0?'202600002':'202600001',booking:'NEVER-PUBLISH',notes:'NEVER-PUBLISH'}];const input=[snap(t,r)];
 const x=advanceEtaArchive(a,input,{now:t}),y=publisherAdvance(b,input,{now:t});assert.deepEqual(x,y);assert.ok(!JSON.stringify(x.archive).includes('NEVER-PUBLISH'));a=x.archive;b=y.archive;}
});
test('OFF exactly preserves previous GitHub and KV path counts',async()=>{
 const f=fixture(),g=fakeGit(f);const r=await run(f,g,'off');assert.equal(r.eta_history,undefined);assert.equal(g.calls.filter(c=>c.method==='GET').length,5);
 assert.equal(g.calls.find(c=>c.p==='/git/trees').body.tree.length,3);assert.equal(f.calls.filter(c=>c[0]==='get').length,3);assert.equal(f.calls.filter(c=>c[0]==='list').length,3);
});
test('enabled: one additional GET/blob, same single tree/commit/ref and 3 KV reads + list',async()=>{
 const f=fixture(),g=fakeGit(f);const r=await run(f,g);assert.equal(r.eta_history,'published');assert.equal(g.calls.filter(c=>c.method==='GET').length,6);
 assert.equal(g.calls.filter(c=>c.p==='/git/blobs').length,4);let tree=g.calls.find(c=>c.p==='/git/trees').body.tree;assert.deepEqual(tree.map(x=>x.path),['porti/data/conateco.json','porti/data/tfg_schedule.json','porti/data/sct.json','porti/data/conateco_eta_history.json']);
 assert.equal(g.calls.filter(c=>c.p==='/git/refs/heads/main').length,1);assert.equal(g.calls.filter(c=>c.p==='/git/commits').length,1);assert.equal(f.calls.length,6);
 assert.ok(g.uploaded.find(x=>x.parsed.entries).parsed.entries.every(e=>Object.keys(e).sort().join(',')==='conflict,eta_day,first_seen,ids,last_seen,name'));
});
test('unchanged CNT snapshot: no archive read or blob',async()=>{
 const f=fixture({changed:false,reprogrammed:false}),g=fakeGit(f);const r=await run(f,g);assert.equal(r.status,'unchanged');assert.equal(g.calls.length,5);
});
test('same-day unchanged alias: extra GET only, no extra blob',async()=>{
 const f=fixture({reprogrammed:false}),g=fakeGit(f);const r=await run(f,g);assert.equal(r.eta_history,'unchanged');assert.equal(g.calls.filter(c=>c.p==='/git/blobs').length,3);
});
for(const [title,options] of [['missing archive',{historyReadFail:true}],['corrupt archive',{history:{bad:'PRIVATE'}}],['failed archive blob',{historyBlobFail:true}]]){
 test('archive '+title+' does not block the original three feeds',async()=>{
  const f=fixture(),g=fakeGit(f,options);const r=await run(f,g);assert.equal(r.status,'published');assert.equal(r.eta_history,'unavailable');assert.equal(g.calls.find(c=>c.p==='/git/trees').body.tree.length,3);
 });
}
test('applicable old archive with gap >36h requires backfill',async()=>{
 const f=fixture(),old=buildEtaArchive([snap('2026-12-26T01:00:00.000Z')],{now:'2026-12-26T01:00:00.000Z'});const g=fakeGit(f,{history:old});
 const r=await run(f,g);assert.equal(r.eta_history,'unavailable');
});
test('failed base blob or snapshot validation never writes a ref or history',async()=>{
 const f=fixture(),g=fakeGit(f,{baseFail:true});await assert.rejects(run(f,g));assert.equal(g.calls.filter(c=>c.p==='/git/refs/heads/main').length,0);
 const b=fixture(),x=fakeGit(b);b.statuses.tfg.state='fallback';await assert.rejects(run(b,x));assert.equal(x.calls.filter(c=>c.method!=='GET').length,0);assert.ok(!x.calls.some(c=>c.p.includes('eta_history')));
});
test('non-fast-forward race still refuses overwrite (no second ref attempt)',async()=>{
 const f=fixture(),g=fakeGit(f,{refFail:true});await assert.rejects(run(f,g));assert.equal(g.calls.filter(c=>c.p==='/git/refs/heads/main').length,1);
});
test('preview history is read-only and no real booking query',async()=>{
 const f=fixture(),g=fakeGit(f);const r=await preview({...env(f),PUBLISH_ENABLED:'no'},{now:Date.parse(NEW)+5000,fetcher:g.fetcher});
 assert.equal(r.eta_history,'ready');assert.ok(g.calls.every(c=>c.method==='GET'));assert.equal(f.calls.length,6);
});
test('PWA caches code but never archive JSON; preload and module revision agree',()=>{
 const sw=readFileSync(new URL('../sw.js',import.meta.url),'utf8'),page=readFileSync(new URL('../porti/index.html',import.meta.url),'utf8'),app=readFileSync(new URL('../porti/app.js',import.meta.url),'utf8');
 assert.match(sw,/porti\/conateco_eta_history\.mjs/);assert.doesNotMatch(sw,/conateco_eta_history\.json/);assert.match(sw,/PORT_BASE \+ 'data\/'/);
 assert.match(page,/conateco_eta_history\.mjs\?v=20261228-cnt-eta-history-v1/);assert.match(app,/conateco_eta_history\.mjs\?v=20261228-cnt-eta-history-v1/);assert.match(app,/fetch\('\.\/data\/conateco_eta_history\.json'/);
});

test('direct day match cannot override a known historic identity conflict',()=>{
 const b=parseConatecoBooking({B_NOMNAVE:'BG BLUE',B_ETA:'20270112000000'}),a=clone(seed);
 const e=a.entries.find(e=>e.name==='BGBLUE'&&e.eta_day==='2027-01-12');
 assert.ok(e);e.ids.push('202600438');e.conflict=true;
 assert.equal(resolveConatecoWithHistory(b,current,a).kind,'ambiguous');
 assert.equal(resolveConatecoWithHistory(b,current,null).row.voyage_id,'202600439');
});

test('current generated public archive stays bounded, valid and free of booking fields',()=>{
 const body=readFileSync(new URL('../porti/data/conateco_eta_history.json',import.meta.url),'utf8'),archive=JSON.parse(body);
 assert.ok(Buffer.byteLength(body)<=500000);assert.ok(archive.entries.length<=2000);assert.equal(archive.source,SOURCE);
 assert.doesNotThrow(()=>advanceEtaArchive(archive,[],{now:archive.generated_at}));
 assert.ok(archive.entries.every(e=>Object.keys(e).sort().join(',')==='conflict,eta_day,first_seen,ids,last_seen,name'));
});
