/**
 * «I miei documenti» — personal archive. Runs the REAL Edge handler source
 * (supabase/functions/lts-driver-documents/index.ts) in a VM with a synthetic
 * Supabase that reproduces the migration's guarantees (owner binding, version
 * CAS, unique active hash, no hard delete). No network, no real data.
 * Database/RLS behaviour itself is verified separately on the QA project.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {checkLtsSession} from '../supabase/functions/lts-driver-documents/lts-session.mjs';
import {inspectPersonalFile,PERSONAL_MAX_BYTES} from '../supabase/functions/lts-driver-documents/personal-file-security.mjs';
import {readReleaseFlags} from '../supabase/functions/lts-driver-documents/release-flags.mjs';
import {handleExpiryAction,EXPIRY_ACTIONS} from '../supabase/functions/lts-driver-documents/expiry-handler.mjs';

const dir=new URL('../supabase/functions/lts-driver-documents/',import.meta.url);
const src=readFileSync(new URL('index.ts',dir),'utf8').replace(/^import .+;\s*$/gm,'');
const A='00000000-0000-4000-8000-00000000000a',B='00000000-0000-4000-8000-00000000000b',M='00000000-0000-4000-8000-00000000000c';
const ORIGIN='https://pasqualemilano0-rgb.github.io';
const endpoint='https://unit.supabase.co/functions/v1/lts-driver-documents';
const jwt=(sub,sid)=>'h.'+Buffer.from(JSON.stringify({sub,session_id:sid})).toString('base64url')+'.s'.padEnd(40,'x');
const S={a:'10000000-0000-4000-8000-00000000000a',b:'10000000-0000-4000-8000-00000000000b',m:'10000000-0000-4000-8000-00000000000c',dead:'10000000-0000-4000-8000-0000000000dd'};
const tokens={a:jwt(A,S.a),b:jwt(B,S.b),admin:jwt(M,S.m),revoked:jwt(A,S.dead)};

export function pdfBytes(tag=''){ // tag goes into the dictionary as syntax
 const head='%PDF-1.5\n',obj='1 0 obj\n<< /Type /Catalog '+tag+' /T (padding-padding-padding) >>\nendobj\n';
 const off=Buffer.byteLength(head+obj,'latin1');
 return Buffer.from(head+obj+'xref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Root 1 0 R /Size 2 >>\nstartxref\n'+off+'\n%%EOF\n','latin1');
}
const jpegBytes=()=>Buffer.concat([Buffer.from([0xFF,0xD8,0xFF,0xE0]),Buffer.alloc(120,7),Buffer.from([0xFF,0xD9])]);
const pngBytes=()=>Buffer.concat([Buffer.from([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A,0,0,0,13]),Buffer.from('IHDR'),Buffer.alloc(80,1),Buffer.from('IEND'),Buffer.alloc(4)]);

function fixture({enabled=true,roles={[A]:'driver',[B]:'driver',[M]:'admin'},dbError=false,
 rateAllowed=true,rateError=false,flags=[],flagsError=false}={}){
 const docs=[],events=[],objects=new Map();
 const sessions=new Set([S.a,S.b,S.m]);
 const guardUpdate=(row,patch)=>{
  for(const k of ['id','owner_id','object_path','sha256_hex','file_size','mime_type','original_filename','created_at'])
   if(k in patch&&patch[k]!==row[k])throw Error('immutable');
  if(patch.version!==row.version+1)throw Error('version');
 };
 const uniqueActive=(owner,sha,except)=>docs.some(d=>d.owner_id===owner&&d.sha256_hex===sha&&d.deleted_at===null&&d.id!==except);
 class Q{
  constructor(t){this.t=t;this.f=[];}
  select(c,opts){this.head=opts?.head;this.cols=typeof c==='string'?c.split(','):null;return this;}
  pick(r){return this.cols?Object.fromEntries(this.cols.map(k=>[k,r[k]])):{...r};}
  eq(k,v){this.f.push(r=>r[k]===v);return this;}
  is(k,v){this.f.push(r=>r[k]===v);return this;}
  in(k,v){this.f.push(r=>v.includes(r[k]));return this;}
  not(k,op,v){this.f.push(r=>r[k]!==v);return this;}
  order(){return this;} range(){return this;} limit(){return this;}
  update(p){this.patch=p;return this;}
  rows(){const src=this.t==='lts_driver_personal_documents'?docs:this.t==='lts_driver_personal_document_events'?events:
   this.t==='lts_release_flags'?flags:this.t==='lts_account_access'?Object.entries(roles).map(([user_id,role])=>({user_id,role,enabled:true,removed_at:null})):[];
   return src.filter(r=>this.f.every(f=>f(r)));}
  async run(){
   if(this.t==='lts_release_flags'&&flagsError)return {data:null,error:{message:'flags down'}};
   if(dbError&&this.t!=='lts_release_flags')return {data:null,error:{message:'PRIVATE_DB_DETAIL'}};
   const rows=this.rows();
   if(this.patch){
    const row=rows[0];if(!row)return {data:null,error:null};
    guardUpdate(row,this.patch);
    if(this.patch.deleted_at===null&&uniqueActive(row.owner_id,row.sha256_hex,row.id))return {data:null,error:{code:'23505'}};
    Object.assign(row,this.patch);events.push({document_id:row.id,event:'change'});
    return {data:this.pick(row),error:null};
   }
   if(this.head)return {count:rows.length,data:null,error:null};
   return {data:rows.map(r=>this.pick(r)),error:null};
  }
  async maybeSingle(){const r=await this.run();return r.data&&Array.isArray(r.data)?{data:r.data[0]||null,error:null}:r;}
  then(ok,ko){return this.run().then(ok,ko);}
  insert(entry){
   const t=this.t;
   if(t==='lts_driver_personal_document_events'){events.push(entry);return Promise.resolve({error:null});}
   return {select(cols){const args=[cols];return {single:async()=>{const arguments_=args;
    if(uniqueActive(entry.owner_id,entry.sha256_hex))return {data:null,error:{code:'23505'}};
    const row={...entry,version:1,deleted_at:null,created_at:'2026-11-30T10:00:00Z',updated_at:'2026-11-30T10:00:00Z'};
    docs.push(row);events.push({document_id:row.id,event:'upload'});
    const cols=(arguments_[0]||'').split(',');return {data:Object.fromEntries(cols.map(k=>[k,row[k]])),error:null};}}}};
  }
  delete(){throw Error('hard delete is never used');}
 }
 const writes=[],reads=[],removed=[],rateCalls=[];
 const db={
  from:t=>new Q(t),
  rpc:async(name,args)=>{
   if(name==='lts_session_is_active')return {data:sessions.has(args.p_session_id),error:null};
   if(name==='lts_auth_take_attempt'){
    rateCalls.push(args);
    return rateError?{data:null,error:{message:'rate store down'}}:{data:rateAllowed&&args.p_max_attempts>=1&&args.p_max_attempts<=100,error:null};
   }
   return {data:null,error:'x'};
  },
  storage:{from:bucket=>{assert.equal(bucket,'lts-driver-personal-private');return {
   upload:async(path,bytes,opts)=>{assert.equal(opts.upsert,false);if(objects.has(path))return {error:{message:'exists'}};objects.set(path,bytes);writes.push(path);return {error:null};},
   remove:async paths=>{removed.push(...paths);paths.forEach(p=>objects.delete(p));return {error:null};},
   download:async path=>{reads.push(path);return objects.has(path)?{data:new Blob([objects.get(path)]),error:null}:{data:null,error:{}};}
  };}}
 };
 const ids={[tokens.a]:A,[tokens.b]:B,[tokens.admin]:M,[tokens.revoked]:A};
 const auth={auth:{getUser:async t=>({data:{user:ids[t]?{id:ids[t]}:null},error:ids[t]?null:'bad'})}};
 let handler;
 runInNewContext(src,{createClient:(_u,k)=>k.startsWith('pub')?auth:db,checkLtsSession,inspectPersonalFile,PERSONAL_MAX_BYTES,readReleaseFlags,handleExpiryAction,EXPIRY_ACTIONS,
  Deno:{env:{get:k=>({LTS_DRIVER_DOCS_ENABLED:enabled?'yes':null,SUPABASE_URL:'https://unit.supabase.co',
   SUPABASE_PUBLISHABLE_KEYS:JSON.stringify({default:'pub-key-0123456789'}),SUPABASE_SECRET_KEYS:JSON.stringify({default:'sec-key-0123456789'})})[k]||null},
   serve(fn){handler=fn;}},
  URL,Request,Response,Blob,File,FormData,TextDecoder,TextEncoder,crypto,atob,console},{timeout:2000});
 const call=async(token,action,extra={},origin=ORIGIN)=>{
  const r=await handler(new Request(endpoint,{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},
   body:JSON.stringify({action,...extra})}));
  const type=r.headers.get('content-type')||'';
  return {status:r.status,headers:r.headers,data:type.includes('json')?await r.json():Buffer.from(await r.arrayBuffer())};
 };
 const upload=async(token,bytes=pdfBytes(),name='patente.pdf',fields={title:'Patente C',folder:'patente'},type)=>{
  const form=new FormData();
  form.set('file',new File([bytes],name,type===undefined?{}:{type}));
  for(const [k,v] of Object.entries(fields))form.set(k,v);
  const r=await handler(new Request(endpoint,{method:'POST',headers:{Origin:ORIGIN,Authorization:'Bearer '+token},body:form}));
  return {status:r.status,data:await r.json()};
 };
 return {call,upload,docs,events,objects,writes,reads,removed,rateCalls,raw:req=>handler(req)};
}

test('file admission checks real bytes, extension and declared type',()=>{
 assert.equal(inspectPersonalFile(pdfBytes(),'a.pdf','application/pdf').ok,true);
 assert.equal(inspectPersonalFile(jpegBytes(),'a.JPEG','image/jpeg').mime,'image/jpeg');
 assert.equal(inspectPersonalFile(pngBytes(),'a.png').mime,'image/png');
 assert.equal(inspectPersonalFile(pngBytes(),'a.png','application/octet-stream').ok,true,'generic Android type');
 for(const [b,n,t] of [[pdfBytes(),'a.png',''],[jpegBytes(),'a.pdf',''],[pngBytes(),'a.png','image/jpeg'],
  [Buffer.from('MZ'+'x'.repeat(200)),'a.pdf',''],[pdfBytes('/JavaScript'),'a.pdf',''],[pdfBytes(),'a.exe',''],
  [jpegBytes().subarray(0,60),'a.jpg',''],[Buffer.concat([pngBytes().subarray(0,90)]),'a.png','']])
  assert.equal(inspectPersonalFile(b,n,t).ok,false,n+' '+t);
 assert.equal(inspectPersonalFile(new Uint8Array(PERSONAL_MAX_BYTES+1),'a.pdf').ok,false);
});
test('driver uploads PDF/JPG/PNG; listed only to the owner, newest first',async()=>{
 const x=fixture();
 for(const [b,n] of [[pdfBytes(),'patente.pdf'],[jpegBytes(),'cqc.jpg'],[pngBytes(),'tessera.png']])
  {const r=await x.upload(tokens.a,b,n);assert.equal(r.status,201,n+' '+JSON.stringify(r.data));}
 assert.deepEqual(x.writes.map(p=>p.split('/')[0]),[A,A,A]);
 assert.ok(x.writes.every((p,i)=>p===A+'/'+x.docs[i].id+'.'+['pdf','jpg','png'][i]));
 const mine=await x.call(tokens.a,'list');
 assert.equal(mine.status,200);assert.equal(mine.data.documents.length,3);
 assert.equal(JSON.stringify(mine.data).includes('object_path'),false,'storage keys never leave the server');
 assert.equal(JSON.stringify(mine.data).includes('sha256'),false);
 assert.deepEqual((await x.call(tokens.b,'list')).data.documents,[],'driver B sees nothing of A');
 assert.equal(x.events.filter(e=>e.event==='upload').length,3);
});
test('administrator has no access to personal archives (list, upload, read, change)',async()=>{
 const x=fixture();await x.upload(tokens.a);
 const id=x.docs[0].id;
 for(const [action,extra] of [['list',{}],['download',{id}],['rename',{id,version:1,title:'x',folder:'altro'}],['trash',{id,version:1}]])
  assert.equal((await x.call(tokens.admin,action,extra)).status,403,action);
 assert.equal((await x.upload(tokens.admin)).status,403);
 assert.equal(x.reads.length,0);assert.equal(x.docs[0].version,1);
});
test('IDOR: another driver id behaves exactly like a missing document',async()=>{
 const x=fixture();await x.upload(tokens.a);
 const id=x.docs[0].id,missing='20000000-0000-4000-8000-000000000999';
 for(const target of [id,missing]){
  for(const [action,extra] of [['download',{}],['rename',{version:1,title:'Mia',folder:'altro'}],['trash',{version:1}],['restore',{version:1}]]){
   const r=await x.call(tokens.b,action,{id:target,...extra});
   assert.equal(r.status,404,action);assert.equal(r.data.error,'Documento non disponibile.');
  }
 }
 assert.equal(x.reads.length,0);assert.equal(x.docs[0].title,'Patente C');assert.equal(x.docs[0].deleted_at,null);
 for(const bad of ['../'+id,id+'/x','',null,42])assert.equal((await x.call(tokens.a,'download',{id:bad})).status,400);
});
test('download returns the exact bytes with safe headers and an audit event',async()=>{
 const x=fixture();const bytes=jpegBytes();await x.upload(tokens.a,bytes,'foto.jpg',{title:'Tessera',folder:'identita'});
 const r=await x.call(tokens.a,'download',{id:x.docs[0].id});
 assert.equal(r.status,200);assert.deepEqual(r.data,bytes);
 assert.equal(r.headers.get('content-type'),'image/jpeg');
 assert.match(r.headers.get('content-disposition'),/^attachment;/);
 assert.equal(r.headers.get('content-security-policy'),'sandbox');
 assert.match(r.headers.get('cache-control'),/no-store/);
 assert.equal(x.events.filter(e=>e.event==='download').length,1);
});
test('persistent upload/download rate limits fail closed before Storage access',async()=>{
 const denied=fixture({rateAllowed:false});
 assert.equal((await denied.upload(tokens.a)).status,429);
 assert.equal(denied.writes.length,0);
 const broken=fixture({rateError:true});
 assert.equal((await broken.upload(tokens.a)).status,503);
 assert.equal(broken.writes.length,0);
 const allowed=fixture();await allowed.upload(tokens.a);
 const result=await allowed.call(tokens.a,'download',{id:allowed.docs[0].id});
 assert.equal(result.status,200);
 assert.deepEqual(allowed.rateCalls.map(x=>[x.p_max_attempts,x.p_window_seconds]),[[20,900],[100,900]]);
 for(const call of allowed.rateCalls)assert.match(call.p_subject_hash,/^[a-f0-9]{64}$/);
});
test('rename/organise uses version compare-and-swap across devices',async()=>{
 const x=fixture();await x.upload(tokens.a);const id=x.docs[0].id;
 const phone=await x.call(tokens.a,'rename',{id,version:1,title:'  Patente C  ',folder:'patente'});
 assert.equal(phone.status,200);assert.equal(phone.data.document.version,2);assert.equal(phone.data.document.title,'Patente C');
 const stale=await x.call(tokens.a,'rename',{id,version:1,title:'Vecchia',folder:'altro'});
 assert.equal(stale.status,409);assert.match(stale.data.error,/altro dispositivo/);
 assert.equal(x.docs[0].title,'Patente C','stale device never overwrites');
 assert.equal((await x.call(tokens.a,'rename',{id,version:2,title:'CQC merci',folder:'cqc'})).data.document.folder,'cqc');
 for(const bad of [{title:'',folder:'cqc'},{title:'x'.repeat(121),folder:'cqc'},{title:'ok',folder:'../etc'},{title:'ok',folder:'cqc',version:0}])
  assert.equal((await x.call(tokens.a,'rename',{id,version:3,...bad})).status,400);
});
test('delete = confirmed move to trash, restorable, never removed from Storage',async()=>{
 const x=fixture();await x.upload(tokens.a);const id=x.docs[0].id;
 assert.equal((await x.call(tokens.a,'trash',{id,version:1})).status,200);
 assert.equal((await x.call(tokens.a,'list')).data.documents.length,0);
 const bin=await x.call(tokens.a,'list',{trash:true});
 assert.equal(bin.data.documents.length,1);assert.ok(bin.data.documents[0].deleted_at);
 assert.equal((await x.call(tokens.a,'download',{id})).status,409,'trashed file must be restored first');
 assert.equal((await x.call(tokens.a,'restore',{id,version:2})).status,200);
 assert.equal((await x.call(tokens.a,'list')).data.documents.length,1);
 assert.equal(x.objects.size,1);assert.deepEqual(x.removed,[]);
 assert.equal(x.docs.length,1,'row never hard-deleted');
});
test('duplicates, restore conflicts and the 100-document quota are refused',async()=>{
 const x=fixture();
 assert.equal((await x.upload(tokens.a)).status,201);
 const dup=await x.upload(tokens.a);assert.equal(dup.status,409);assert.equal(x.writes.length,1,'duplicate never stored');
 assert.equal((await x.upload(tokens.b)).status,201,'same bytes allowed for a different owner');
 const id=x.docs[0].id;await x.call(tokens.a,'trash',{id,version:1});
 assert.equal((await x.upload(tokens.a)).status,201,'re-upload after trashing');
 assert.equal((await x.call(tokens.a,'restore',{id,version:2})).status,409,'restore would create an active duplicate');
 const y=fixture();
 for(let i=0;i<100;i++)y.docs.push({id:'30000000-0000-4000-8000-'+String(i).padStart(12,'0'),owner_id:A,sha256_hex:String(i),deleted_at:null,version:1});
 assert.equal((await y.upload(tokens.a)).status,409);assert.equal(y.writes.length,0);
});
test('invalid, oversized or disguised files never reach Storage',async()=>{
 const x=fixture();
 for(const [b,n,t] of [[Buffer.from('<html>'+'x'.repeat(200)),'doc.pdf','application/pdf'],[pdfBytes('/OpenAction'),'doc.pdf',undefined],
  [jpegBytes(),'doc.png',undefined],[pdfBytes(),'doc.pdf','text/html']]){
  const r=await x.upload(tokens.a,b,n,undefined,t);assert.equal(r.status,400,n);
 }
 assert.equal((await x.upload(tokens.a,pdfBytes(),'d.pdf',{title:'',folder:'altro'})).status,400);
 assert.equal((await x.upload(tokens.a,pdfBytes(),'d.pdf',{title:'ok',folder:'segreti'})).status,400);
 assert.equal(x.writes.length,0);assert.equal(x.docs.length,0);
});
test('authentication: missing, invalid or revoked tokens and hostile origins',async()=>{
 const x=fixture();
 assert.equal((await x.call('','list')).status,401);
 assert.equal((await x.call('z'.repeat(60),'list')).status,401);
 assert.equal((await x.call(tokens.revoked,'list')).status,403,'revoked server session');
 assert.equal((await x.call(tokens.a,'list',{},'https://evil.invalid')).status,403);
 const pre=await x.raw(new Request(endpoint,{method:'OPTIONS',headers:{Origin:ORIGIN,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,content-type'}}));
 assert.equal(pre.status,204);
 const bypass=await x.raw(new Request(endpoint,{method:'OPTIONS',headers:{Origin:ORIGIN,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'x-owner-override'}}));
 assert.equal(bypass.status,403);
 assert.equal((await x.raw(new Request(endpoint,{method:'GET',headers:{Origin:ORIGIN}}))).status,405);
});
test('client-supplied owner fields are ignored; uploads always bind to the caller',async()=>{
 const x=fixture();
 await x.upload(tokens.b,pdfBytes(),'x.pdf',{title:'Mio',folder:'altro',owner_id:A,ownerId:A,driverId:A});
 assert.equal(x.docs[0].owner_id,B);
 assert.deepEqual((await x.call(tokens.a,'list',{owner_id:B,ownerId:B})).data.documents,[]);
});
test('service switch is fail-closed and internal errors stay generic',async()=>{
 const off=fixture({enabled:false});
 const r=await off.call(tokens.a,'list');assert.equal(r.status,503);assert.match(r.data.error,/non ancora attivo/);
 assert.equal((await off.upload(tokens.a)).status,503);
 const broken=fixture({dbError:true});
 const e=await broken.call(tokens.a,'list');
 assert.equal(e.status,503);assert.equal(JSON.stringify(e.data).includes('PRIVATE_DB_DETAIL'),false);
});
test('helper modules are byte-identical to the audited payroll copies',()=>{
 for(const f of ['lts-session.mjs','pdf-security.mjs'])
  assert.equal(readFileSync(new URL(f,dir),'utf8'),readFileSync(new URL('../supabase/functions/lts-payroll/'+f,import.meta.url),'utf8'),f);
});
test('migration: owner-bound, no client grants, no delete, reversible without data loss',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/20261130120000_driver_personal_documents.sql',import.meta.url),'utf8');
 assert.match(sql,/revoke all on public\.lts_driver_personal_documents from public, anon, authenticated, service_role/);
 assert.match(sql,/grant select, insert, update on public\.lts_driver_personal_documents to service_role/);
 assert.doesNotMatch(sql,/grant[^;]*delete/i);
 assert.doesNotMatch(sql,/create policy/i);
 assert.match(sql,/never hard-deleted/);assert.match(sql,/public, false|false, 8388608/);
 const down=readFileSync(new URL('../supabase/rollback/20261130120000_driver_personal_documents.down.sql',import.meta.url),'utf8');
 assert.match(down,/Rollback refused: personal documents exist/);
});
test('QA runner refuses to run outside QA and needs a single-use token',()=>{
 const src=readFileSync(new URL('../supabase/qa/functions/lts-qa-collaudo-runner/index.ts',import.meta.url),'utf8');
 assert.match(src,/if\(!BASE\.includes\(QA_REF\)\)return out\(\{error:'QA only'\},404\)/);
 assert.match(src,/\.is\('used_at',null\)\.gt\('expires_at'/);
 assert.match(src,/@example\.test/);
 assert.doesNotMatch(src,/otrqynkscpbeyuvdlgpg/,'never targets production');
 assert.doesNotMatch(src,/results\.push\([^)]*(password|token|secret)/i);
});

test('release switch from lts_release_flags: DB row wins, missing row falls back to env, read error = off',async()=>{
 const dbOn=fixture({enabled:false,flags:[{name:'LTS_DRIVER_DOCS_ENABLED',value:'yes'}]});
 assert.equal((await dbOn.call(tokens.a,'list')).status,200,'owner can enable without an Edge secret');
 const dbOff=fixture({enabled:true,flags:[{name:'LTS_DRIVER_DOCS_ENABLED',value:'no'}]});
 assert.equal((await dbOff.call(tokens.a,'list')).status,503,'DB row switches off instantly');
 const nearMiss=fixture({enabled:false,flags:[{name:'LTS_DRIVER_DOCS_ENABLED',value:'YES'}]});
 assert.equal((await nearMiss.call(tokens.a,'list')).status,503);
 const broken=fixture({enabled:true,flagsError:true});
 assert.equal((await broken.call(tokens.a,'list')).status,503,'unreadable flags keep the service closed even if env says yes');
 assert.equal((await dbOn.call(tokens.admin,'list')).status,403,'admin still excluded when enabled');
});
test('release-flags module is identical in both functions',()=>{
 assert.equal(readFileSync(new URL('release-flags.mjs',dir),'utf8'),
  readFileSync(new URL('../supabase/functions/lts-payroll/release-flags.mjs',import.meta.url),'utf8'));
});

test('Smart Scadenze actions share the same gate: admin 403, revoked session 403, release off 503, unknown 400',async()=>{
 const f=fixture();
 for(const action of ['records','summary','notifications','push_config','record_create']){
  assert.equal((await f.call(tokens.admin,action)).status,403,action);
  assert.equal((await f.call(tokens.revoked,action)).status,403,action);
  assert.equal((await f.call('not-a-token',action)).status,401,action);
 }
 assert.equal((await f.call(tokens.a,'records',{},'https://evil.example')).status,403);
 assert.equal((await f.call(tokens.a,'unknown_action')).status,400);
 const push=await f.call(tokens.a,'push_config');
 assert.equal(push.status,200);assert.deepEqual(push.data,{available:false,publicKey:null},'no VAPID secret: push disabled, centre still works');
 const off=fixture({enabled:false});
 assert.equal((await off.call(tokens.a,'records')).status,503);
});
