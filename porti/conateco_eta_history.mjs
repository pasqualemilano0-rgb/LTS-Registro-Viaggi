// Isolated proposal: public vessel schedule identity, never booking/driver data.
import {matchConatecoBookingToSchedule} from './conateco_booking.mjs';
export const SOURCE='https://api.conateco.it/ConatecoServicesApi/BerthForecast';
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
export function buildEtaArchive(snapshots,{previous=null,now}={}){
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
export function advanceEtaArchive(previous,snapshots,{now}){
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
export function resolveConatecoWithHistory(booking,feed,archive){
  if(booking?.kind!=='vessel-found'||feed?.source!==SOURCE||!Array.isArray(feed.rows))return {kind:'unverified',reason:'invalid-source'};
  const direct=matchConatecoBookingToSchedule(booking,feed);
  const name=vesselKey(booking.vessel),date=day(booking.eta),now=at(feed.acquired_at);
  const archiveOK=!!name&&!!date&&Number.isFinite(now)&&validArchive(archive)
    &&at(archive.generated_at)<=now&&now-at(archive.generated_at)<=MAX_HISTORY_LAG;
  const entries=archiveOK?archive.entries.filter(e=>e.name===name&&e.eta_day===date):[];
  // Keep the existing unique exact-day match if archive is missing, but never
  // ignore a known conflicting historical ID for that same vessel and ETA.
  if(direct.kind==='match'){
    const id=idKey(direct.row?.voyage_id);
    if(entries.some(e=>e.conflict||e.ids.length!==1||e.ids[0]!==id)
      ||(id&&feed.rows.filter(r=>idKey(r?.voyage_id)===id).length!==1))
      return {kind:'ambiguous',reason:'historical-current-identity-conflict'};
    return {...direct,basis:'vessel-and-eta'};
  }
  if(direct.kind==='ambiguous')return {kind:'ambiguous',reason:'current-eta-conflict'};
  if(!archiveOK)return {kind:'unverified',reason:'history-unavailable'};
  if(entries.length!==1)return {kind:entries.length?'ambiguous':'not-found',reason:'history-missing-or-duplicate'};
  const e=entries[0];
  if(e.conflict||e.ids.length!==1||at(e.first_seen)===at(e.last_seen)||now-at(e.last_seen)>MAX_AGE)
    return {kind:'unverified',reason:'history-insufficient-or-conflicting'};
  // If a current row still uses the booking date but is invalid, do not bypass it.
  if(feed.rows.some(r=>vesselKey(r?.vessel)===name&&day(r?.eta)===date))return {kind:'unverified',reason:'current-eta-invalid'};
  const candidates=feed.rows.filter(r=>idKey(r?.voyage_id)===e.ids[0]);
  if(candidates.length!==1||vesselKey(candidates[0]?.vessel)!==name||candidates[0].source_conflict===true
    ||!day(candidates[0]?.eta)||!String(candidates[0]?.voyage??'').trim())return {kind:'unverified',reason:'current-identity-not-unique'};
  return {kind:'match',basis:'historical-voyage-id',row:candidates[0],booking_eta_day:date,
    previous_seen:e.first_seen,last_seen:e.last_seen};
}
