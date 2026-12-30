// Public-only LTS port schedules: validated KV -> one atomic non-force GitHub commit.
// Activation requires BOTH PUBLISH_ENABLED="yes" and a narrowly scoped secret.
// No bookings, driver records, personal information, uploads, secrets or deploy actions.
export const FEEDS=Object.freeze({
  cnt:{filename:'conateco.json',source:'https://api.conateco.it/ConatecoServicesApi/BerthForecast',
    fields:['vessel','voyage','eta','vessel_status','category','voyage_id','carrier','acceptance_flag','acceptance_icon','stop_cargo','external_depot','opening','closing','notes','source_conflict']},
  tfg:{filename:'tfg_schedule.json',source:'https://tfg.bucci.it/@/TFGW_TP_ETA',
    fields:['vessel','arrival_voyage','departure_voyage','eta','acceptance','custom_close_time','fast_corridor_cut_off','gate_cut_off','destination']},
  sct:{filename:'sct.json',source:'https://www.salernocontainerterminal.com/ca/an/vessel_schedule.php',
    fields:['vessel','voyage','eta','closing','acceptance_dry','acceptance_reef','status']}
});
// BEGIN GENERATED CNT ETA HISTORY BUILDER (from porti/conateco_eta_history.mjs).
const {advanceEtaArchive}=(()=>{
const SOURCE='https://api.conateco.it/ConatecoServicesApi/BerthForecast';
const MAX_AGE=45*86400000, MAX_ENTRIES=2000, MAX_HISTORY_LAG=36*3600000;
const vesselKey=v=>typeof v==='string'&&v.length<=90?v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]/g,''):'';
const idKey=v=>typeof v==='string'&&/^[0-9]{6,20}$/.test(v)?v:'';
function day(v){
  if(typeof v!=='string')return '';
  const c=v.match(/^(\d{4})(\d{2})(\d{2})(?:\d{6})$/);
  let p=c?[c[1],c[2],c[3],v.slice(8,10),v.slice(10,12),v.slice(12,14)]:null;
  if(!p){
    const i=v.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
    const l=v.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ ,]+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
    if(i)p=i.slice(1);else if(l)p=[l[3],l[2],l[1],l[4],l[5],l[6]];
  }
  if(!p)return '';
  const [y,m,d,h,mi,s]=p,t=new Date(Date.UTC(+y,+m-1,+d));
  return t.getUTCFullYear()===+y&&t.getUTCMonth()===+m-1&&t.getUTCDate()===+d
    &&(h===undefined||+h<24)&&(mi===undefined||+mi<60)&&(s===undefined||+s<60)?y+'-'+m+'-'+d:'';
}
const at=v=>typeof v==='string'&&/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v?Date.parse(v):NaN;
const key=(name,date)=>name+'|'+date;
const exactKeys=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===keys;
function validArchive(a){
  return exactKeys(a,'entries,generated_at,source,version')&&a?.version===1&&a.source===SOURCE&&Number.isFinite(at(a.generated_at))&&Array.isArray(a.entries)&&a.entries.length<=MAX_ENTRIES
    &&new Set(a.entries.map(e=>e&&key(e.name,e.eta_day))).size===a.entries.length
    &&a.entries.every(e=>exactKeys(e,'conflict,eta_day,first_seen,ids,last_seen,name')&&typeof e.name==='string'&&e.name===vesselKey(e.name)&&e.name&&day(e.eta_day)===e.eta_day
      &&Array.isArray(e.ids)&&e.ids.length<=10&&new Set(e.ids).size===e.ids.length&&e.ids.every(id=>idKey(id)===id)&&(e.ids.length===1||e.conflict===true)
      &&typeof e.conflict==='boolean'&&Number.isFinite(at(e.first_seen))&&Number.isFinite(at(e.last_seen))
      &&at(e.first_seen)<=at(e.last_seen)&&at(e.last_seen)<=at(a.generated_at));
}
// Aggregate aliases with source observation times; only vessel/day/id. Current acceptance
// flags are intentionally never included. No persistent user booking data.
function buildEtaArchive(snapshots,{previous=null,now}={}){
  const n=at(now);if(!Number.isFinite(n))throw Error('INVALID_GENERATED_AT');
  if(previous!==null&&(!validArchive(previous)||at(previous.generated_at)>n))throw Error('INVALID_PREVIOUS_HISTORY');
  const map=new Map();
  function add(name,date,ids,conflict,first,last){
    if(!name||!date||at(last)<n-MAX_AGE)return;
    const k=key(name,date);const old=map.get(k);
    const merged=[...new Set([...(old?.ids??[]),...ids])].sort();
    map.set(k,{name,eta_day:date,ids:merged.slice(0,10),conflict:!!conflict||!!old?.conflict||merged.length>1,
      first_seen:old&&at(old.first_seen)<at(first)?old.first_seen:first,last_seen:old&&at(old.last_seen)>at(last)?old.last_seen:last});
  }
  for(const e of previous?.entries??[])add(e.name,e.eta_day,e.ids,e.conflict,e.first_seen,e.last_seen);
  for(const snap of snapshots){
    if(snap?.source!==SOURCE||!Array.isArray(snap.rows)||!Number.isFinite(at(snap.acquired_at))||at(snap.acquired_at)>n||at(snap.acquired_at)<n-MAX_AGE)throw Error('INVALID_PUBLIC_SNAPSHOT');
    for(const row of snap.rows){
      const name=vesselKey(row?.vessel),date=day(row?.eta),id=idKey(row?.voyage_id);
      if(name&&date)add(name,date,id?[id]:[],!id||row.source_conflict===true,snap.acquired_at,snap.acquired_at);
    }
  }
  const entries=[...map.values()].sort((a,b)=>a.name.localeCompare(b.name)||a.eta_day.localeCompare(b.eta_day));
  if(entries.length>MAX_ENTRIES)throw Error('HISTORY_LIMIT'); // never silently truncate ambiguity
  return {version:1,source:SOURCE,generated_at:now,entries};
}
// Existing publisher already has previous and validated current forecast snapshots.
 // Preserve immediate new/conflicting identities and the second observation;
 // later unchanged observations refresh at most once per UTC day.
function advanceEtaArchive(previous,snapshots,{now}){
  if(!validArchive(previous))throw Error('INVALID_PREVIOUS_HISTORY');
  const next=buildEtaArchive(snapshots,{previous,now});
  const old=new Map(previous.entries.map(e=>[key(e.name,e.eta_day),e]));
  for(const entry of next.entries){
    const was=old.get(key(entry.name,entry.eta_day));
    if(was&&was.conflict===entry.conflict&&JSON.stringify(was.ids)===JSON.stringify(entry.ids)
      &&was.first_seen!==was.last_seen&&was.last_seen.slice(0,10)===entry.last_seen.slice(0,10))
      entry.last_seen=was.last_seen;
  }
  if(JSON.stringify(previous.entries)===JSON.stringify(next.entries))return {changed:false,archive:previous};
  return {changed:true,archive:next};
}
return {advanceEtaArchive};
})();
export {advanceEtaArchive};
// END GENERATED CNT ETA HISTORY BUILDER.
const CNT_HISTORY_PATH='porti/data/conateco_eta_history.json';
const CNT_HISTORY_LAG=36*3600000;
export const BASE='https://api.github.com/repos/pasqualemilano0-rgb/LTS-Registro-Viaggi';
const MAX_BYTES=500000,MAX_AGE_MS=45*60000,MAX_FUTURE_MS=5*60000;
const ROOT=new Set(['source','acquired_at','source_updated_at','rows','updated_at','data_changed_at','monitor_origin','live','booking_verified']);
const SHA=/^[a-f0-9]{40}$/;
export class PublishRejected extends Error { constructor(code){super(code);this.name='PublishRejected';} }
function requireTrue(test,code){if(!test)throw new PublishRejected(code);}
function time(value,code){
  requireTrue(typeof value==='string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && /(?:Z|[+-]\d{2}:\d{2})$/.test(value),code);
  const n=Date.parse(value);requireTrue(Number.isFinite(n),code);return n;
}
function safeFields(value,allowed,code){
  requireTrue(value && typeof value==='object'&&!Array.isArray(value),code);
  requireTrue(Object.keys(value).every(k=>allowed.has(k)),code);
}
function safeRows(rows,spec){
  requireTrue(Array.isArray(rows)&&rows.length>=1&&rows.length<=2000,'INVALID_ROWS');
  const allowed=new Set(spec.fields);
  for(const row of rows){
    safeFields(row,allowed,'UNEXPECTED_PUBLIC_FIELD');
    requireTrue(typeof row.vessel==='string'&&row.vessel.trim().length>0,'INVALID_VESSEL');
    for(const value of Object.values(row)){
      requireTrue(value===null||typeof value==='string'||typeof value==='boolean'||
        (typeof value==='number'&&Number.isFinite(value)),'PRIVATE_OR_NESTED_VALUE');
      requireTrue(typeof value!=='string'||value.length<=500,'OVERSIZE_FIELD');
    }
  }
}
// Strictly bounded monitor diagnostics: no arbitrary KV fields or upstream text
// are permitted in logs. This does not relax snapshot validation or the gate.
const MONITOR_HEALTH_CODES=new Set([
  'BAD_SCHEDULE','SOURCE_HTTP','SOURCE_CONTENT_TYPE','SOURCE_TOO_LARGE',
  'CNT_BAD_CATEGORY','CNT_NO_VALID_ROWS','SCT_HTML_SIZE',
  'SCT_TOO_MANY_ROWS','SCT_NO_VALID_ROWS','TFG_SOURCE_INVALID',
  'TFG_NO_PARSER','UNEXPECTED_ROW_DROP','OLDER_TERMINAL_UPDATE',
  'GITHUB_HTTP','GITHUB_TOO_LARGE','GITHUB_SNAPSHOT_INVALID',
  'GITHUB_ROW_DROP','GITHUB_OLDER_SOURCE','UPSTREAM_UNAVAILABLE'
]);
function safeHealthTimestamp(value){
  if(typeof value!=='string'||!/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))return null;
  const ms=Date.parse(value);
  return Number.isFinite(ms)&&new Date(ms).toISOString()===value?value:null;
}
export function terminalHealthDiagnostic(terminal,status){
  const safe=status&&typeof status==='object'&&!Array.isArray(status)?status:{};
  return {
    terminal:Object.hasOwn(FEEDS,terminal)?terminal:'unknown',
    state:['ok','fallback','error'].includes(safe.state)?safe.state:'unknown',
    error_code:safe.last_error_code===null?null:
      MONITOR_HEALTH_CODES.has(safe.last_error_code)?safe.last_error_code:'UNCLASSIFIED',
    last_attempt_at:safeHealthTimestamp(safe.last_attempt_at),
    last_success_at:safeHealthTimestamp(safe.last_success_at)
  };
}
export function reportPublishError(error,logger=console){
  if(error instanceof PublishRejected&&error.message==='UNHEALTHY_TERMINAL'&&error.terminalHealth){
    const health=error.terminalHealth;
    logger.error('PUBLIC_PORTI_TERMINAL_HEALTH',
      JSON.stringify(terminalHealthDiagnostic(health.terminal,{
        state:health.state,last_error_code:health.error_code,
        last_attempt_at:health.last_attempt_at,last_success_at:health.last_success_at
      })));
  }
  logger.error('PUBLIC_PORTI_PUBLISH_ERROR',
    error instanceof PublishRejected?error.message:'UNEXPECTED_FAILURE');
}
export function vet(terminal,snapshot,status,previous,now=Date.now()){
  const spec=FEEDS[terminal];requireTrue(!!spec,'UNKNOWN_TERMINAL');
  safeFields(snapshot,ROOT,'UNEXPECTED_SNAPSHOT_FIELD');
  requireTrue(snapshot.source===spec.source&&snapshot.monitor_origin==='cloudflare_official_read','UNVERIFIED_SOURCE');
  safeFields(status,new Set(['state','last_error_code','last_attempt_at','last_success_at','source_updated_at','rows']),'INVALID_STATUS');
  if(status.state!=='ok'||status.last_error_code!==null){
    const error=new PublishRejected('UNHEALTHY_TERMINAL');
    error.terminalHealth=terminalHealthDiagnostic(terminal,status);
    throw error;
  }
  const acquired=time(snapshot.acquired_at,'INVALID_ACQUIRED_AT');
  requireTrue(acquired>=now-MAX_AGE_MS&&acquired<=now+MAX_FUTURE_MS,'STALE_OR_FUTURE');
  requireTrue(time(status.last_success_at,'INVALID_MONITOR_TIME')===acquired,'MONITOR_MISMATCH');
  safeRows(snapshot.rows,spec);
  requireTrue(snapshot.rows.length===status.rows,'ROW_COUNT_MISMATCH');
  if(snapshot.booking_verified!==undefined)requireTrue(snapshot.booking_verified===false,'BOOKING_DATA_NOT_PUBLIC');
  const updated=snapshot.source_updated_at;
  if(terminal==='tfg')requireTrue(typeof updated==='string'&&updated.length>0,'TFG_UPDATE_MISSING');
  if(updated!==undefined&&updated!==null)requireTrue(time(updated,'BAD_SOURCE_UPDATED')<=now+MAX_FUTURE_MS,'FUTURE_SOURCE_UPDATE');
  if(status.source_updated_at!==undefined)requireTrue(status.source_updated_at===(updated??null),'SOURCE_VERSION_MISMATCH');
  if(previous!==null){
    safeFields(previous,new Set(['source','source_updated_at','rows','acquired_at','updated_at','data_changed_at']),'BAD_PREVIOUS_ROOT');
    requireTrue(previous.source===spec.source,'PREVIOUS_SOURCE_MISMATCH');
    safeRows(previous.rows,spec);
    const old=time(previous.acquired_at,'BAD_PREVIOUS_TIME');
    requireTrue(acquired>=old,'ACQUISITION_ROLLBACK');
    requireTrue(previous.rows.length<4 || snapshot.rows.length>=Math.max(2,Math.floor(previous.rows.length/2)),'UNEXPECTED_ROW_LOSS');
    if(terminal==='tfg'&&previous.source_updated_at)requireTrue(time(updated,'BAD_TFG_VERSION')>=time(previous.source_updated_at,'BAD_OLD_TFG_VERSION'),'TFG_VERSION_ROLLBACK');
  }
  const result={source:spec.source,source_updated_at:updated??null,acquired_at:snapshot.acquired_at,rows:snapshot.rows};
  if(terminal==='sct'){
    for(const k of ['updated_at','data_changed_at'])if(snapshot[k]!=null){
      time(snapshot[k],'INVALID_SCT_TIMESTAMP');result[k]=snapshot[k];
    }
  }
  const body=JSON.stringify(result,null,2)+'\n';
  requireTrue(new TextEncoder().encode(body).length<=MAX_BYTES,'OVERSIZED_PUBLIC_SNAPSHOT');
  return{body,acquired,rows:result.rows.length,changed:!previous||acquired>time(previous.acquired_at,'BAD_PREVIOUS_TIME')};
}
// KV may return an empty page while more keys remain (expired/deleted tombstones).
// Preserve the recovery gate: never interpret an incomplete page as a missing backup.
export async function hasRecoveryPoint(kv,terminal){
  const prefix='backup:v1:'+terminal+':',seen=new Set();
  let cursor;
  for(let page=0;page<10;page++){
    const options={prefix,limit:100};
    if(cursor)options.cursor=cursor;
    const result=await kv.list(options);
    requireTrue(Array.isArray(result?.keys),'RECOVERY_POINT_LIST_INVALID_'+terminal);
    if(result.keys.some(key=>typeof key?.name==='string'&&key.name.startsWith(prefix)))return true;
    if(result.list_complete===true)return false;
    requireTrue(result.list_complete===false&&typeof result.cursor==='string'&&
      result.cursor.length>0&&!seen.has(result.cursor),'RECOVERY_POINT_LIST_INVALID_'+terminal);
    seen.add(result.cursor);
    cursor=result.cursor;
  }
  throw new PublishRejected('RECOVERY_POINT_LIST_INCOMPLETE_'+terminal);
}
// Versioned single-key mode is opt-in. Never silently fall back to legacy
// records on missing/invalid v2 state, and retain every existing vet/backup gate.
async function monitorPair(env,terminal){
  const mode=env.KV_MONITOR_MODE;
  if(mode===undefined||mode==='legacy')return Promise.all([
    env.SCHEDULES_KV.get('schedule:'+terminal,'json'),
    env.SCHEDULES_KV.get('status:'+terminal,'json')
  ]);
  requireTrue(mode==='atomic_v2','INVALID_MONITOR_MODE');
  const record=await env.SCHEDULES_KV.get('monitor:v2:'+terminal,'json');
  requireTrue(record&&typeof record==='object'&&!Array.isArray(record)
    &&record.version===2&&record.terminal===terminal
    &&Object.keys(record).sort().join(',')==='schedule,status,terminal,version',
    'INVALID_MONITOR_RECORD');
  return [record.schedule,record.status];
}
export async function readAll(env,now=Date.now(),previous={}){
  requireTrue(env&&env.SCHEDULES_KV&&typeof env.SCHEDULES_KV.get==='function'&&typeof env.SCHEDULES_KV.list==='function','KV_UNAVAILABLE');
  const output={};
  for(const terminal of Object.keys(FEEDS)){
    const [[snapshot,status],backupPresent]=await Promise.all([
      monitorPair(env,terminal),
      hasRecoveryPoint(env.SCHEDULES_KV,terminal)
    ]);
    requireTrue(backupPresent,'RECOVERY_POINT_MISSING_'+terminal);
    output[terminal]=vet(terminal,snapshot,status,previous[terminal]??null,now);
  }
  return output;
}
// Fixed-category diagnostics: never log GitHub response bodies or token material.
export function classifyGitHubRef422(payload){
  if(!payload||typeof payload!=='object')return 'UNKNOWN';
  const texts=[payload.message];
  if(Array.isArray(payload.errors))
    for(const item of payload.errors.slice(0,8))texts.push(item?.message);
  const signal=texts.filter(v=>typeof v==='string').map(v=>v.slice(0,500).toLowerCase()).join(' ');
  if(/repository rule violations|ruleset|protected branch|protected ref|changes must be made through a pull request|required status checks|pull request is required/.test(signal))return 'RULESET';
  if(/not a fast.forward|non.fast.forward|reference update failed|branch was modified|out.of.date ref/.test(signal))return 'NON_FAST_FORWARD';
  if(/invalid sha|sha does not exist|git object does not exist|object not found/.test(signal))return 'INVALID_REF';
  return 'UNKNOWN';
}
async function github(path,{method='GET',body,token,fetcher=fetch}={}){
  requireTrue(path.startsWith('/git/')||path.startsWith('/contents/'),'UNEXPECTED_GITHUB_ROUTE');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),18000);
  try{
    const headers={'Accept':'application/vnd.github+json','User-Agent':'LTS-Porti-Snapshot-Publisher/1.0',
      'X-GitHub-Api-Version':'2022-11-28'};
    if(token)headers.Authorization='Bearer '+token;
    if(body!==undefined)headers['Content-Type']='application/json';
    const response=await fetcher(BASE+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),
      redirect:'manual',signal:controller.signal});
    // HTTP 422 can mean a ruleset block, a stale ref or another validation error.
    // Limit parsing to 8 KiB and expose only a fixed, non-sensitive category.
    if(method==='PATCH'&&path==='/git/refs/heads/main'&&response.status===422){
      let reason='UNKNOWN';
      const size=Number(response.headers?.get?.('Content-Length')||0);
      if(Number.isFinite(size)&&size>=0&&size<=8192){
        try{
          const raw=await response.text();
          if(raw.length<=8192)reason=classifyGitHubRef422(JSON.parse(raw));
        }catch{ /* malformed responses stay UNKNOWN */ }
      }
      throw new PublishRejected('GITHUB_PATCH_HTTP_422_'+reason);
    }
    requireTrue(response.ok&&!response.redirected&&response.status<300,'GITHUB_'+method+'_HTTP_'+response.status);
    const size=Number(response.headers?.get?.('Content-Length')||0);
    requireTrue(size<=2000000,'GITHUB_RESPONSE_OVERSIZED');
    const raw=await response.text();
    requireTrue(raw.length<=2000000,'GITHUB_RESPONSE_OVERSIZED');
    return JSON.parse(raw);
  }catch(e){
    if(e instanceof PublishRejected)throw e;
    throw new PublishRejected('GITHUB_UNAVAILABLE_OR_INVALID_JSON');
  }finally{clearTimeout(timer);}
}
// GitHub App installation authentication. App credentials are never logged or returned.
function appConfigured(env){
  return !!(env?.GITHUB_APP_ID||env?.GITHUB_APP_INSTALLATION_ID||env?.GITHUB_APP_PRIVATE_KEY);
}
function derLength(n){
  if(n<128)return Uint8Array.of(n);
  const bytes=[];while(n){bytes.unshift(n&255);n>>>=8;}
  return Uint8Array.of(128|bytes.length,...bytes);
}
function derTag(tag,data){
  return Uint8Array.of(tag,...derLength(data.length),...data);
}
function pemBytes(pem){
  requireTrue(typeof pem==='string'&&pem.length<12000,'APP_PRIVATE_KEY_INVALID');
  const normalized=pem.replace(/\\n/g,'\n').trim();
  const pkcs1=normalized.includes('-----BEGIN RSA PRIVATE KEY-----');
  const header=pkcs1?'RSA PRIVATE KEY':'PRIVATE KEY';
  requireTrue(normalized.includes('-----BEGIN '+header+'-----')&&normalized.includes('-----END '+header+'-----'),'APP_PRIVATE_KEY_INVALID');
  const clean=normalized.replace(new RegExp('-----BEGIN '+header+'-----|-----END '+header+'-----|\\s','g'),'');
  requireTrue(/^[A-Za-z0-9+/=]+$/.test(clean),'APP_PRIVATE_KEY_INVALID');
  let bytes;
  try{bytes=Uint8Array.from(atob(clean),c=>c.charCodeAt(0));}
  catch{throw new PublishRejected('APP_PRIVATE_KEY_INVALID');}
  if(!pkcs1)return bytes;
  // GitHub App downloads commonly contain PKCS#1 RSA keys; WebCrypto requires PKCS#8.
  const version=Uint8Array.of(2,1,0);
  const algorithm=Uint8Array.of(0x30,0x0d,0x06,0x09,0x2a,0x86,0x48,0x86,0xf7,0x0d,0x01,0x01,0x01,0x05,0x00);
  return derTag(0x30,Uint8Array.of(...version,...algorithm,...derTag(0x04,bytes)));
}
export async function appInstallationToken(env,{now=Date.now(),fetcher=fetch}={}){
  requireTrue(/^\d+$/.test(String(env?.GITHUB_APP_ID||''))&&
    /^\d+$/.test(String(env?.GITHUB_APP_INSTALLATION_ID||'')),'APP_IDS_INVALID');
  let key;
  try{key=await crypto.subtle.importKey('pkcs8',pemBytes(env.GITHUB_APP_PRIVATE_KEY),
    {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);}
  catch{throw new PublishRejected('APP_PRIVATE_KEY_INVALID');}
  const enc=v=>btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(v))))
    .replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
  const issued=Math.floor(now/1000);
  const header=enc({alg:'RS256',typ:'JWT'});
  const payload=enc({iat:issued-60,exp:issued+540,iss:String(env.GITHUB_APP_ID)});
  const unsigned=header+'.'+payload;
  const signature=new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,new TextEncoder().encode(unsigned)));
  const jwt=unsigned+'.'+btoa(String.fromCharCode(...signature)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),18000);
  try{
    const response=await fetcher('https://api.github.com/app/installations/'+env.GITHUB_APP_INSTALLATION_ID+'/access_tokens',{
      method:'POST',redirect:'manual',signal:controller.signal,
      headers:{Authorization:'Bearer '+jwt,Accept:'application/vnd.github+json',
        'X-GitHub-Api-Version':'2022-11-28','User-Agent':'LTS-Porti-Snapshot-Publisher/1.0'},
      body:JSON.stringify({repositories:['LTS-Registro-Viaggi'],permissions:{contents:'write'}})
    });
    requireTrue(response.ok&&!response.redirected&&response.status===201,'APP_TOKEN_HTTP_'+response.status);
    const raw=await response.text();
    requireTrue(raw.length<=100000,'APP_TOKEN_RESPONSE_OVERSIZED');
    let data;
    try{data=JSON.parse(raw);}catch{throw new PublishRejected('APP_TOKEN_INVALID_RESPONSE');}
    requireTrue(typeof data.token==='string'&&data.token.length>=20,'APP_TOKEN_INVALID_RESPONSE');
    return data.token;
  }catch(e){
    if(e instanceof PublishRejected)throw e;
    throw new PublishRejected('APP_TOKEN_UNAVAILABLE');
  }finally{clearTimeout(timer);}
}
function decodeBlob(o){
  requireTrue(o?.encoding==='base64'&&typeof o.content==='string','GITHUB_BASE64_EXPECTED');
  const bytes=Uint8Array.from(atob(o.content.replace(/\s/g,'')),ch=>ch.charCodeAt(0));
  requireTrue(bytes.length<=MAX_BYTES,'PREVIOUS_SNAPSHOT_OVERSIZED');
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
  catch{throw new PublishRejected('PREVIOUS_SNAPSHOT_CORRUPT');}
}
async function readBaseline(fetcher,token){
  const ref=await github('/git/ref/heads/main',{token,fetcher});
  const parent=ref?.object?.sha;requireTrue(SHA.test(parent),'BAD_MAIN_REF');
  const commit=await github('/git/commits/'+parent,{token,fetcher});
  requireTrue(SHA.test(commit?.tree?.sha),'BAD_BASE_TREE');
  const old={};
  for(const [terminal,spec] of Object.entries(FEEDS)){
    const data=await github('/contents/porti/data/'+spec.filename+'?ref='+parent,{token,fetcher});
    old[terminal]=decodeBlob(data);
  }
  return{parent,treeSha:commit.tree.sha,old};
}
// Optional history never relaxes the baseline gate and is isolated from the
// three public feed blobs. No extra KV I/O; no writes when feature is OFF.
async function prepareEtaHistory(env,vetted,old,parent,{token,fetcher}){
  if(env?.CNT_ETA_HISTORY_MODE!=='enabled')return null;
  if(!vetted.cnt?.changed)return {status:'unchanged'};
  try{
    const previous=decodeBlob(await github('/contents/'+CNT_HISTORY_PATH+'?ref='+parent,{token,fetcher}));
    const latest=JSON.parse(vetted.cnt.body);
    requireTrue(Number.isFinite(Date.parse(previous.generated_at))&&vetted.cnt.acquired-Date.parse(previous.generated_at)<=CNT_HISTORY_LAG,'HISTORY_REQUIRES_BACKFILL');
    const prior=(old.cnt&&Date.parse(old.cnt.acquired_at)>=vetted.cnt.acquired-45*86400000)?[old.cnt]:[];
    const next=advanceEtaArchive(previous,[...prior,latest],{now:latest.acquired_at});
    if(!next.changed)return {status:'unchanged'};
    const body=JSON.stringify(next.archive,null,2)+'\n';
    requireTrue(new TextEncoder().encode(body).length<=MAX_BYTES,'HISTORY_OVERSIZED');
    return {status:'ready',body};
  }catch{return {status:'unavailable'};}
}
export async function preview(env,{now=Date.now(),fetcher=fetch}={}){
  const {parent,old}=await readBaseline(fetcher);
  const vetted=await readAll(env,now,old);
  const history=await prepareEtaHistory(env,vetted,old,parent,{fetcher});
  return{status:'ready',mode:'read_only',parent,updated:Object.keys(vetted).filter(t=>vetted[t].changed),...(history?{eta_history:history.status}:{}),
    terminals:Object.fromEntries(Object.entries(vetted).map(([t,v])=>[t,{rows:v.rows,acquired_at:new Date(v.acquired).toISOString()}]))};
}
export async function publish(env,{now=Date.now(),fetcher=fetch}={}){
  // This check is deliberately ahead of ALL external requests and KV access.
  requireTrue(env?.PUBLISH_ENABLED==='yes','PUBLISH_DISABLED_OR_SECRET_MISSING');
  // An incomplete App configuration fails closed: never silently downgrade to a personal token.
  const token=appConfigured(env)?await appInstallationToken(env,{now,fetcher}):env.GITHUB_PUBLIC_CONTENTS_TOKEN;
  requireTrue(typeof token==='string'&&token.length>=20,'PUBLISH_DISABLED_OR_SECRET_MISSING');
  const {parent,treeSha,old}=await readBaseline(fetcher,token);
  const vetted=await readAll(env,now,old); // validate ALL before creating any Git object
  const updated=Object.keys(vetted).filter(t=>vetted[t].changed);
  if(!updated.length)return{status:'unchanged',updated:[],parent};
  const history=await prepareEtaHistory(env,vetted,old,parent,{token,fetcher});
  const tree=[];
  for(const terminal of updated){
    const r=await github('/git/blobs',{method:'POST',body:{content:vetted[terminal].body,encoding:'utf-8'},token,fetcher});
    requireTrue(SHA.test(r?.sha),'INVALID_GIT_BLOB');
    tree.push({path:'porti/data/'+FEEDS[terminal].filename,mode:'100644',type:'blob',sha:r.sha});
  }
  if(history?.status==='ready'){
    try{
      const r=await github('/git/blobs',{method:'POST',body:{content:history.body,encoding:'utf-8'},token,fetcher});
      requireTrue(SHA.test(r?.sha),'INVALID_HISTORY_BLOB');
      tree.push({path:CNT_HISTORY_PATH,mode:'100644',type:'blob',sha:r.sha});
      history.status='published';
    }catch{history.status='unavailable';}
  }
  const newTree=await github('/git/trees',{method:'POST',body:{base_tree:treeSha,tree},token,fetcher});
  requireTrue(SHA.test(newTree?.sha),'INVALID_GIT_TREE');
  const message='data(porti): publish verified Cloudflare vessel schedules (no Actions)';
  const next=await github('/git/commits',{method:'POST',body:{message,tree:newTree.sha,parents:[parent]},token,fetcher});
  requireTrue(SHA.test(next?.sha),'INVALID_GIT_COMMIT');
  await github('/git/refs/heads/main',{method:'PATCH',body:{sha:next.sha,force:false},token,fetcher});
  return{status:'published',updated,parent,commit:next.sha,...(history?{eta_history:history.status}:{})};
}
// Preserve failed scheduled execution without handing an arbitrary exception to runtime logging.
export function safeScheduledFailure(error){
  return new PublishRejected(error instanceof PublishRejected?error.message:'UNEXPECTED_FAILURE');
}
export default{
  async fetch(request,env){
    const url=new URL(request.url);
    if(request.method!=='GET'||!['/health','/preview'].includes(url.pathname))return new Response('Not found',{status:404});
    if(url.pathname==='/preview'&&(env?.PUBLISH_ENABLED==='yes'||env?.QA_PREVIEW_ENABLED!=='yes'))return new Response('Not found',{status:404});
    try{
      const result=url.pathname==='/preview'?await preview(env):await readAll(env);
      const body=url.pathname==='/preview'?result:{status:'ok',mode:'read_only',publishing_enabled:env?.PUBLISH_ENABLED==='yes',
        terminals:Object.fromEntries(Object.entries(result).map(([k,v])=>[k,{rows:v.rows,acquired_at:new Date(v.acquired).toISOString()}]))};
      return new Response(JSON.stringify(body),
        {headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
    }catch(e){return new Response(JSON.stringify({status:'blocked',reason:e instanceof PublishRejected?e.message:'CHECK_FAILED'}),
      {status:503,headers:{'content-type':'application/json','cache-control':'no-store'}});}
  },
  async scheduled(_event,env,ctx){
    ctx.waitUntil(publish(env).then(result=>console.log(JSON.stringify({event:'PUBLIC_PORTI_PUBLISH',status:result.status,terminals:result.updated,...(result.eta_history?{eta_history:result.eta_history}:{})})))
      .catch(error=>{reportPublishError(error);throw safeScheduledFailure(error);}));
  }
};
