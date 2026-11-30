/**
 * LTS QA collaudo runner — QA ONLY (LTS-Booking-Auth-QA). Refuses to run elsewhere.
 * Real authenticated end-to-end tests against the deployed QA functions:
 * synthetic users (example.test), real password login, real live sessions,
 * real admin TOTP MFA (aal2), real Storage. Started by the database owner via
 * pg_net with a single-use token (SHA-256 stored in lts_qa_runner_tokens).
 * The report contains check names and HTTP status codes only: never tokens,
 * passwords, TOTP secrets or document bytes.
 */
import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
const QA_REF='sywxretbfgwxwhvdcknq';
const BASE=Deno.env.get('SUPABASE_URL')||'';
const PERSONAL_ORIGIN='https://pasqualemilano0-rgb.github.io';
const PAYROLL_ORIGIN='https://lts-test-pr205.pasqualemilano0.workers.dev';
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
function key(current,legacy){
 const raw=Deno.env.get(current);
 if(raw)try{const v=JSON.parse(raw);if(typeof v?.default==='string'&&v.default.length>10)return v.default;}catch{}
 return Deno.env.get(legacy)||null;
}
const hex=buf=>Array.from(new Uint8Array(buf)).map(x=>x.toString(16).padStart(2,'0')).join('');
const sha256=async bytes=>hex(await crypto.subtle.digest('SHA-256',bytes));
function pdf(tag){
 const head='%PDF-1.5\n',obj='1 0 obj\n<< /Type /Catalog /T (LTS QA '+tag+' synthetic padding) >>\nendobj\n';
 const off=new TextEncoder().encode(head+obj).length;
 return new TextEncoder().encode(head+obj+'xref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Root 1 0 R /Size 2 >>\nstartxref\n'+off+'\n%%EOF\n');
}
const png=()=>Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='),c=>c.charCodeAt(0));
function base32(s){
 const a='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits='';
 for(const ch of s.replace(/=+$/,'').toUpperCase())bits+=a.indexOf(ch).toString(2).padStart(5,'0');
 const out=new Uint8Array(Math.floor(bits.length/8));
 for(let i=0;i<out.length;i++)out[i]=parseInt(bits.slice(i*8,i*8+8),2);
 return out;
}
async function totp(secret){
 const k=await crypto.subtle.importKey('raw',base32(secret),{name:'HMAC',hash:'SHA-1'},false,['sign']);
 const counter=Math.floor(Date.now()/30000),msg=new Uint8Array(8);
 new DataView(msg.buffer).setUint32(4,counter);
 const h=new Uint8Array(await crypto.subtle.sign('HMAC',k,msg)),o=h[19]&15;
 const n=((h[o]&127)<<24|h[o+1]<<16|h[o+2]<<8|h[o+3])%1000000;
 return String(n).padStart(6,'0');
}
async function runTests(db,anon,phase){
 const results=[];
 const check=(name,ok,detail='')=>results.push({name,ok:Boolean(ok),detail:String(detail)});
 const run=crypto.randomUUID().slice(0,8),users={};
 const digits=()=>String(Math.floor(Math.random()*1e6)).padStart(6,'0');
 async function createUser(label,role){
  const email='qa-run-'+run+'-'+label+'@example.test';
  const password=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))));
  const {data,error}=await db.auth.admin.createUser({email,password,email_confirm:true});
  if(error||!data?.user)throw Error('createUser '+label+': '+(error?.message||'no user'));
  const {error:e2}=await db.from('lts_account_access').insert({user_id:data.user.id,phone_e164:'+39000097'+digits(),role,enabled:true});
  if(e2)throw Error('account '+label+': '+e2.message);
  users[label]={id:data.user.id,email,password};
 }
 async function login(label){
  const client=createClient(BASE,anon,opts);
  const {data,error}=await client.auth.signInWithPassword({email:users[label].email,password:users[label].password});
  if(error||!data?.session)throw Error('login '+label+': '+(error?.message||'no session'));
  return {client,token:data.session.access_token};
 }
 async function call(slug,origin,token,body){
  const multipart=body instanceof FormData;
  const r=await fetch(BASE+'/functions/v1/'+slug,{method:'POST',headers:{Origin:origin,apikey:anon,
   ...(token?{Authorization:'Bearer '+token}:{}),...(multipart?{}:{'Content-Type':'application/json'})},
   body:multipart?body:JSON.stringify(body)});
  const type=r.headers.get('content-type')||'';
  const data=type.includes('json')?await r.json().catch(()=>null):new Uint8Array(await r.arrayBuffer());
  return {status:r.status,data,headers:r.headers};
 }
 const P=(token,body)=>call('lts-driver-documents',PERSONAL_ORIGIN,token,body);
 const Q=(token,body)=>call('lts-payroll-secure-qa',PAYROLL_ORIGIN,token,body);
 // Production lts-payroll source deployed in QA (release flags from lts_release_flags).
 const R=(token,body)=>call('lts-payroll',PERSONAL_ORIGIN,token,body);
 const form=(fields,bytes,name,type)=>{const f=new FormData();for(const [k,v] of Object.entries(fields))f.set(k,String(v));
  f.set('file',new File([bytes],name,{type}));return f;};
 try{
  await createUser('driver-a','driver');await createUser('driver-b','driver');await createUser('admin','admin');
  check('setup: 3 synthetic users (example.test) with LTS roles',true);
  const a=await login('driver-a'),b=await login('driver-b'),m=await login('admin');
  check('real password login for driver A, driver B and admin',true);
  let r;
  // Two phases, each in its own invocation (Supabase limits nested calls per trace).
  if(phase==='company'){
  // ---------- Admin MFA (real TOTP) ----------
  r=await Q(m.token,{action:'drivers'});
  check('admin without MFA is refused (428)',r.status===428,r.status);
  const {data:enr,error:enrErr}=await m.client.auth.mfa.enroll({factorType:'totp',friendlyName:'qa-'+run});
  if(enrErr)throw Error('mfa enroll: '+enrErr.message);
  const {data:ch,error:chErr}=await m.client.auth.mfa.challenge({factorId:enr.id});
  if(chErr)throw Error('mfa challenge: '+chErr.message);
  const {error:vErr}=await m.client.auth.mfa.verify({factorId:enr.id,challengeId:ch.id,code:await totp(enr.totp.secret)});
  if(vErr)throw Error('mfa verify: '+vErr.message);
  const adminToken=(await m.client.auth.getSession()).data.session.access_token;
  check('admin TOTP enrolled and verified (aal2 session)',JSON.parse(atob(adminToken.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).aal==='aal2');
  r=await Q(m.token,{action:'drivers'});
  check('pre-MFA admin token still refused after enrolment (428)',r.status===428,r.status);
  r=await Q(adminToken,{action:'drivers'});
  check('admin aal2 sees the driver roster',r.status===200&&r.data?.drivers?.some(d=>d.id===users['driver-a'].id),r.status);
  // ---------- Company documents (payroll QA) ----------
  const payPdf=pdf('cedolino '+run);
  r=await Q(adminToken,form({driverId:users['driver-a'].id,category:'cedolino',year:2026,month:11,label:'QA cedolino '+run},payPdf,'qa.pdf','application/pdf'));
  check('admin uploads a valid PDF as draft (201)',r.status===201&&r.data?.state==='draft',r.status);
  const pid=r.data?.id;
  r=await Q(adminToken,form({driverId:users['driver-a'].id,category:'cedolino',year:2026,month:11,label:'bad'},new TextEncoder().encode('<html>'+'x'.repeat(100)),'bad.pdf','application/pdf'));
  check('admin upload of an invalid PDF is refused (400)',r.status===400,r.status);
  r=await Q(adminToken,form({driverId:users['driver-a'].id,category:'cedolino',year:2026,month:11,label:'dup'},payPdf,'qa.pdf','application/pdf'));
  check('duplicate PDF for the same driver is refused (409)',r.status===409,r.status);
  r=await Q(a.token,{action:'list'});
  check('driver does not see a draft',r.status===200&&!r.data.documents.some(d=>d.id===pid),r.status);
  r=await Q(a.token,form({driverId:users['driver-a'].id,category:'cu',year:2026,label:'x'},pdf('x'),'x.pdf','application/pdf'));
  check('driver cannot upload company documents (403)',r.status===403,r.status);
  r=await Q(adminToken,{action:'publish',id:pid});
  check('admin publishes the draft',r.status===200,r.status);
  r=await Q(a.token,{action:'list'});
  check('driver A sees the published document',r.status===200&&r.data.documents.some(d=>d.id===pid),r.status);
  r=await Q(b.token,{action:'list'});
  check('driver B does not see driver A documents',r.status===200&&!r.data.documents.some(d=>d.id===pid),r.status);
  r=await Q(a.token,{action:'download',id:pid});
  check('cedolino PDF blocked before confirmation (409)',r.status===409,r.status);
  r=await Q(b.token,{action:'acknowledge',id:pid});
  check('driver B cannot confirm driver A cedolino',r.status===409||r.status===403,r.status);
  r=await Q(a.token,{action:'acknowledge',id:pid});
  check('driver A confirms availability',r.status===200,r.status);
  r=await Q(a.token,{action:'download',id:pid});
  check('driver A downloads the exact PDF bytes',r.status===200&&r.data instanceof Uint8Array&&await sha256(r.data)===await sha256(payPdf),r.status);
  r=await Q(b.token,{action:'download',id:pid});
  check('driver B cannot download driver A PDF (403)',r.status===403,r.status);
  r=await Q(adminToken,{action:'revoke',id:pid});
  check('admin revokes the document',r.status===200,r.status);
  r=await Q(a.token,{action:'download',id:pid});
  check('revoked document is no longer downloadable',r.status===403,r.status);
  }
  if(phase==='all-drivers'){
  // QA lts_release_flags: LTS_PAYROLL_ENABLED=yes, LTS_PAYROLL_AUDIENCE=all-drivers.
  // Drivers A and B hold NO allowlist seat.
  r=await R(m.token,{action:'drivers'});
  check('all-drivers: admin without MFA refused (428)',r.status===428,r.status);
  const {data:enr,error:enrErr}=await m.client.auth.mfa.enroll({factorType:'totp',friendlyName:'qa-'+run});
  if(enrErr)throw Error('mfa enroll: '+enrErr.message);
  const {data:ch}=await m.client.auth.mfa.challenge({factorId:enr.id});
  const {error:vErr}=await m.client.auth.mfa.verify({factorId:enr.id,challengeId:ch.id,code:await totp(enr.totp.secret)});
  if(vErr)throw Error('mfa verify: '+vErr.message);
  const adminToken=(await m.client.auth.getSession()).data.session.access_token;
  r=await R(adminToken,{action:'drivers'});
  check('all-drivers: roster marks both synthetic drivers as enabled',r.status===200&&
   [users['driver-a'].id,users['driver-b'].id].every(id=>r.data.drivers.some(d=>d.id===id&&d.documents_enabled===true)),r.status);
  r=await R(b.token,{action:'list'});
  check('all-drivers: driver without allowlist seat can open the archive',r.status===200&&Array.isArray(r.data?.documents),r.status);
  const pdfB=pdf('all B '+run),pdfA=pdf('all A '+run);
  r=await R(adminToken,form({driverId:users['driver-b'].id,category:'cedolino',year:2026,month:11,label:'Cedolino B'},pdfB,'b.pdf','application/pdf'));
  check('all-drivers: admin uploads to driver B (not MILANO PASQUALE)',r.status===201,r.status);
  const idB=r.data?.id;
  r=await R(adminToken,form({driverId:users['driver-a'].id,category:'cu',year:2026,label:'CU A'},pdfA,'a.pdf','application/pdf'));
  check('all-drivers: admin uploads to driver A',r.status===201,r.status);
  const idA=r.data?.id;
  r=await R(b.token,{action:'list'});
  check('all-drivers: draft not visible to the driver',r.status===200&&!r.data.documents.some(d=>d.id===idB),r.status);
  for(const id of [idB,idA]){r=await R(adminToken,{action:'publish',id});check('all-drivers: admin publishes '+(id===idB?'B':'A'),r.status===200,r.status);}
  r=await R(b.token,{action:'list'});
  check('all-drivers: driver B sees only own document',r.status===200&&r.data.documents.some(d=>d.id===idB)&&!r.data.documents.some(d=>d.id===idA),r.status);
  r=await R(b.token,{action:'download',id:idB});
  check('all-drivers: cedolino blocked before confirmation (409)',r.status===409,r.status);
  r=await R(b.token,{action:'acknowledge',id:idB});
  check('all-drivers: driver B confirms availability',r.status===200,r.status);
  r=await R(b.token,{action:'download',id:idB});
  check('all-drivers: driver B downloads exact PDF bytes',r.status===200&&r.data instanceof Uint8Array&&await sha256(r.data)===await sha256(pdfB),r.status);
  r=await R(a.token,{action:'download',id:idA});
  check('all-drivers: CU downloadable by its owner without receipt',r.status===200,r.status);
  r=await R(a.token,{action:'download',id:idB});
  check('all-drivers: driver A cannot download B document (403)',r.status===403,r.status);
  r=await R(a.token,{action:'acknowledge',id:idB});
  check('all-drivers: driver A cannot confirm B cedolino',r.status===409,r.status);
  r=await R(a.token,form({driverId:users['driver-a'].id,category:'cu',year:2026,label:'x'},pdf('x'+run),'x.pdf','application/pdf'));
  check('all-drivers: driver cannot upload',r.status===403,r.status);
  r=await R(adminToken,{action:'revoke',id:idB});
  check('all-drivers: admin revokes',r.status===200,r.status);
  r=await R(b.token,{action:'download',id:idB});
  check('all-drivers: revoked document no longer downloadable',r.status===403,r.status);
  r=await P(b.token,{action:'list'});
  check('personal archive enabled by lts_release_flags (no Edge secret)',r.status===200,r.status);
  r=await R(null,{action:'list'});
  check('all-drivers: missing JWT refused (401)',r.status===401,r.status);
  }
  if(phase==='personal'){
  const adminToken=m.token; // administrator role: refused by role, MFA irrelevant here
  // ---------- Personal archive (owner-only) ----------
  r=await P(a.token,{action:'list'});
  check('personal: driver A empty archive',r.status===200&&Array.isArray(r.data?.documents)&&r.data.documents.length===0,r.status);
  const myPdf=pdf('personale '+run);
  r=await P(a.token,form({title:'Patente C',folder:'patente'},myPdf,'patente.pdf','application/pdf'));
  check('personal: upload PDF (201)',r.status===201,r.status);
  const d1=r.data?.document;
  check('personal: storage path and hash never returned',d1&&!('object_path' in d1)&&!('sha256_hex' in d1));
  r=await P(a.token,form({title:'Patente copia',folder:'patente'},myPdf,'patente.pdf','application/pdf'));
  check('personal: duplicate upload refused (409)',r.status===409,r.status);
  r=await P(a.token,form({title:'Finto',folder:'altro'},new TextEncoder().encode('MZ'+'x'.repeat(200)),'finto.pdf','application/pdf'));
  check('personal: disguised executable refused (400)',r.status===400,r.status);
  r=await P(a.token,form({title:'Carta tachigrafica',folder:'tachigrafo'},png(),'tessera.png','image/png'));
  check('personal: upload PNG (201)',r.status===201,r.status);
  r=await P(a.token,{action:'list'});
  check('personal: driver A lists 2 documents',r.status===200&&r.data.documents.length===2,r.status);
  r=await P(b.token,{action:'list'});
  check('personal: driver B sees none of them',r.status===200&&r.data.documents.length===0,r.status);
  for(const [action,extra] of [['download',{}],['rename',{version:1,title:'Mia',folder:'altro'}],['trash',{version:1}]]){
   r=await P(b.token,{action,id:d1.id,...extra});
   check('personal: driver B '+action+' on A document → 404 (no IDOR)',r.status===404,r.status);
  }
  for(const [action,extra] of [['list',{}],['download',{id:d1.id}]]){
   r=await P(adminToken,{action,...extra});
   check('personal: admin '+action+' refused (403)',r.status===403,r.status);
  }
  r=await P(adminToken,form({title:'x',folder:'altro'},pdf('admin'),'a.pdf','application/pdf'));
  check('personal: admin upload refused (403)',r.status===403,r.status);
  r=await P(a.token,{action:'download',id:d1.id});
  check('personal: driver A downloads exact bytes with sandbox CSP',r.status===200&&r.headers.get('content-security-policy')==='sandbox'&&
   r.data instanceof Uint8Array&&await sha256(r.data)===await sha256(myPdf),r.status);
  r=await P(a.token,{action:'rename',id:d1.id,version:1,title:'Patente C (fronte)',folder:'patente'});
  check('personal: rename with version 1 → version 2',r.status===200&&r.data.document.version===2,r.status);
  r=await P(a.token,{action:'rename',id:d1.id,version:1,title:'Vecchio',folder:'altro'});
  check('personal: stale device rename refused (409)',r.status===409,r.status);
  r=await P(a.token,{action:'trash',id:d1.id,version:2});
  check('personal: move to trash',r.status===200,r.status);
  r=await P(a.token,{action:'download',id:d1.id});
  check('personal: trashed document not downloadable (409)',r.status===409,r.status);
  r=await P(a.token,{action:'list',trash:true});
  check('personal: trash lists the document',r.status===200&&r.data.documents.some(d=>d.id===d1.id),r.status);
  r=await P(a.token,{action:'restore',id:d1.id,version:3});
  check('personal: restore from trash',r.status===200,r.status);
  // Second device / reinstall: a brand-new session sees the same server data.
  const a2=await login('driver-a');
  r=await P(a2.token,{action:'list'});
  check('personal: second device sees the same 2 documents and new title',r.status===200&&r.data.documents.length===2&&
   r.data.documents.some(d=>d.title==='Patente C (fronte)'),r.status);
  // Logout revokes the first session server-side.
  await a.client.auth.signOut({scope:'local'});
  r=await P(a.token,{action:'list'});
  check('personal: token of a logged-out session refused',r.status===401||r.status===403,r.status);
  r=await Q(a.token,{action:'list'});
  check('payroll: token of a logged-out session refused',r.status===401||r.status===403,r.status);
  r=await P(a2.token,{action:'list'});
  check('personal: other device session still valid',r.status===200,r.status);
  r=await P(null,{action:'list'});
  check('personal: missing JWT refused (401)',r.status===401,r.status);
  r=await P('eyJ'+'x'.repeat(60)+'.e30.sig',{action:'list'});
  check('personal: forged JWT refused (401)',r.status===401,r.status);
  r=await call('lts-driver-documents','https://attacker.example',a2.token,{action:'list'});
  check('personal: hostile origin refused (403)',r.status===403,r.status);
  }
 }catch(error){
  check('runner aborted',false,String(error?.message||error).slice(0,200));
 }finally{
  // Clean Storage objects created by this run (rows are removed by the DB owner).
  const ids=Object.values(users).map(u=>u.id);
  if(ids.length){
   const {data:pd}=await db.from('lts_driver_personal_documents').select('object_path').in('owner_id',ids);
   if(pd?.length)await db.storage.from('lts-driver-personal-private').remove(pd.map(x=>x.object_path));
   const {data:qd}=await db.from('lts_payroll_documents_secure_qa').select('object_path').in('driver_id',ids);
   if(qd?.length)await db.storage.from('lts-payroll-secure-qa').remove(qd.map(x=>x.object_path));
   const {data:rd}=await db.from('lts_payroll_documents').select('object_path').in('driver_id',ids);
   if(rd?.length)await db.storage.from('lts-payroll-private').remove(rd.map(x=>x.object_path));
  }
 }
 const failed=results.filter(x=>!x.ok).length;
 return {run,phase,email_pattern:'qa-run-'+run+'-%@example.test',passed:results.length-failed,failed,results};
}
Deno.serve(async req=>{
 const out=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
 if(!BASE.includes(QA_REF))return out({error:'QA only'},404);
 if(req.method!=='POST')return out({error:'method'},405);
 const token=req.headers.get('x-lts-qa-run')||'';
 if(!/^[a-f0-9]{64}$/.test(token))return out({error:'forbidden'},403);
 const secret=key('SUPABASE_SECRET_KEYS','SUPABASE_SERVICE_ROLE_KEY'),anon=key('SUPABASE_PUBLISHABLE_KEYS','SUPABASE_ANON_KEY');
 if(!secret||!anon)return out({error:'config'},503);
 const db=createClient(BASE,secret,opts);
 const {data,error}=await db.from('lts_qa_runner_tokens').update({used_at:new Date().toISOString()})
  .eq('token_sha256',await sha256(new TextEncoder().encode(token))).is('used_at',null).gt('expires_at',new Date().toISOString())
  .select('token_sha256').maybeSingle();
 if(error||!data)return out({error:'forbidden'},403);
 const phase=(await req.json().catch(()=>({})))?.phase;
 if(!['company','personal','all-drivers'].includes(phase))return out({error:'phase'},400);
 return out(await runTests(db,anon,phase));
});
