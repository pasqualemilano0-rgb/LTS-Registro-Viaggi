/** Smart Checkpoint V1.0. OFF salvo lts_checkpoint_switch.enabled = true (nessun ripiego
 * sull'ambiente; tabella assente o illeggibile = OFF). Nessuna coordinata accettata: ogni campo imprevisto è rifiutato. */
import {checkLtsSession} from './lts-session.mjs';
import {requireAdminMfa} from './lts-admin-mfa.mjs';
const ORIGIN='https://pasqualemilano0-rgb.github.io';
const TOKEN=/^Bearer ([A-Za-z0-9._-]{50,4096})$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ONE_OF={type:['arrivo','inizio_servizio','fine_servizio','partenza'],flow:['import','export'],
 operation:['diretto','sgancio','aggancio'],verification:['coerente','da_verificare','manuale']};
const FIELDS=['id','trip_id','stop','site_id','type','flow','operation','occurred_at','verification','cancelled'];
export const COLUMNS=[...FIELDS,'clock_review','version'].join(',');
const HEAD={'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store',Pragma:'no-cache',
 Vary:'Origin','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const send=(body,status,origin)=>new Response(body===null?null:JSON.stringify(body),{status,headers:{...HEAD,
 ...(origin===ORIGIN?{'Access-Control-Allow-Origin':ORIGIN}:{})}});
const only=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k));
const tripId=v=>typeof v==='string'&&v.length>0&&v.length<=200&&!/[\u0000-\u001f\u007f]/u.test(v);
export function validEvent(e){
 return only(e,FIELDS)&&UUID.test(e.id||'')&&tripId(e.trip_id)&&UUID.test(e.site_id||'')&&
  Number.isInteger(e.stop)&&e.stop>=1&&e.stop<=20&&typeof e.cancelled==='boolean'&&
  Object.entries(ONE_OF).every(([k,values])=>values.includes(e[k]))&&typeof e.occurred_at==='string'&&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?(Z|[+-]\d\d:\d\d)$/.test(e.occurred_at)&&Number.isFinite(Date.parse(e.occurred_at));
}
async function body(req){
 const reader=req.body?.getReader();if(!reader)throw {status:400};
 const decoder=new TextDecoder('utf-8',{fatal:true});let text='',n=0;
 try{for(;;){const {value,done}=await reader.read();if(done)break;
  n+=value.byteLength;if(n>4096){await reader.cancel();throw {status:413};}text+=decoder.decode(value,{stream:true});}
  return JSON.parse(text+decoder.decode());
 }catch(e){throw e?.status?e:{status:400};}
}
async function authorize(req,pair){
 const jwt=TOKEN.exec(req.headers.get('Authorization')||'')?.[1];if(!jwt)throw {status:401};
 const {data,error}=await pair.public.auth.getUser(jwt),id=data?.user?.id;
 if(error||!UUID.test(id||''))throw {status:401};
 const {data:access,error:ae}=await pair.admin.from('lts_account_access').select('user_id,role,enabled,removed_at').eq('user_id',id).maybeSingle();
 if(ae)throw {status:503};
 if(!access?.enabled||access.removed_at||access.user_id!==id)throw {status:403};
 await checkLtsSession(pair.admin,jwt,id);
 return {id,role:access.role,jwt};
}
async function flagOn(db){
 try{const {data,error}=await db.from('lts_checkpoint_switch').select('enabled').maybeSingle();
  return !error&&data?.enabled===true;}catch{return false;}
}
const ok=({data,error})=>{if(error)throw {status:503};return data;};
export async function handleCheckpoint(req,{getClients}){
 const origin=req.headers.get('Origin');
 if(origin&&origin!==ORIGIN)return send({error:'Origine non autorizzata.'},403,null);
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...HEAD,'Access-Control-Allow-Origin':ORIGIN,
  'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'authorization,content-type,accept'}});
 try{
  if(req.method!=='POST')throw {status:405};
  const pair=getClients();if(!pair)throw {status:503};
  const user=await authorize(req,pair),input=await body(req),db=pair.admin,{action}=input||{};
  if(!await flagOn(db)){if(action==='status')return send({enabled:false},200,origin);throw {status:503,error:'Checkpoint non attivi.'};}
  if(action==='aggregates'){
   if(!only(input,['action']))throw {status:400};
   if(user.role!=='admin')throw {status:403};
   const mfa=await requireAdminMfa(db,user.jwt,user.id);if(!mfa?.enrolled||!mfa.verified)throw {status:428};
   return send({aggregates:ok(await db.rpc('lts_checkpoint_aggregates'))},200,origin);
  }
  if(user.role!=='driver')throw {status:403};
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('lts-checkpoint-v1:'+user.id)));
  if(ok(await db.rpc('lts_auth_take_attempt',{p_subject_hash:Array.from(digest,x=>x.toString(16).padStart(2,'0')).join(''),p_max_attempts:300,p_window_seconds:900}))!==true)throw {status:429};
  if(action==='status'&&only(input,['action']))
   return send({enabled:true,sites:ok(await db.from('lts_checkpoint_sites').select('id,label,kind,lat,lng,radius_m').eq('active',true).order('label'))},200,origin);
  if(action==='list'&&only(input,['action','trip_id'])&&tripId(input.trip_id))
   return send({events:ok(await db.from('lts_checkpoint_events').select(COLUMNS).eq('owner_id',user.id).eq('trip_id',input.trip_id).order('occurred_at'))},200,origin);
  if(action==='save'&&only(input,['action','event','base'])&&validEvent(input.event)&&Number.isInteger(input.base)&&input.base>=0)
   return send(ok(await db.rpc('lts_checkpoint_save',{p_user:user.id,p_event:input.event,p_base:input.base})),200,origin);
  throw {status:400};
 }catch(e){const status=Number.isInteger(e?.status)?e.status:503;return send({error:e?.error||'Richiesta checkpoint non riuscita.'},status,origin);}
}
