/** Combined customer/site suggestions for the trip editor; no archive writes. */
import {normalizedStreetKey} from './customer-site-matches.mjs';
const normalizeCustomerKey=value=>String(value??'').normalize('NFD')
 .replace(/\p{M}/gu,'').toLocaleUpperCase('it-IT')
 .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
// Keep tariff identities exact (NFC, case/whitespace), not the fuzzy search key.
const canonical=value=>String(value??'').normalize('NFC').trim().replace(/\s+/gu,' ').toLocaleUpperCase('it-IT');
const keyOf=(name,city)=>JSON.stringify([canonical(name),canonical(city)]);
const alphabet=(a,b)=>a.name.localeCompare(b.name,'it')||String(a.city||'').localeCompare(String(b.city||''),'it');
const useDate=t=>{const x=Date.parse(t?.createdAt??'');if(Number.isFinite(x))return x;const d=Date.parse(String(t?.date??'')+'T00:00:00Z');return Number.isFinite(d)?d:0;};
export function combinedTripCustomerChoices({personal=[],trips=[],shared=[]}={}){
 const result=new Map();
 const add=(row,source,nameKey='name',cityKey='city')=>{
  if(!row||typeof row!=='object')return null;
  const name=String(row[nameKey]??'').trim(),city=String(row[cityKey]??'').trim();
  if(!name)return null;
  const key=keyOf(name,city),address=source==='trip'?'':String(row.address??'').trim();
  let saved=result.get(key);
  if(!saved){saved={name,city,address:'',fromCompany:false,usageCount:0,lastUsed:0,addressKeys:new Set()};result.set(key,saved);}
  if(source==='shared'){saved.fromCompany=true;saved.name=name;saved.city=city;}
  if(address){saved.addressKeys.add(normalizedStreetKey(address)||canonical(address));if(!saved.address)saved.address=address;}
  return saved;
 };
 for(const entry of personal)add(entry,'personal');
 for(const trip of trips){
  const first=add(trip,'trip','client','city'),second=add(trip,'trip','secondClient','secondCity');
  const extra=(Array.isArray(trip.extraPickups)?trip.extraPickups:[]).map(row=>add(row,'trip','client','city'));
  for(const entry of new Set([first,second,...extra].filter(Boolean))){entry.usageCount++;entry.lastUsed=Math.max(entry.lastUsed,useDate(trip));}
 }
 for(const entry of shared)add(entry,'shared');
 return [...result.values()].map(({addressKeys,...row})=>({...row,addressConflict:addressKeys.size>1,address:addressKeys.size>1?'':row.address})).sort(alphabet);
}
const cap=limit=>Math.max(0,Math.min(50,Number.isFinite(limit)?Math.trunc(limit):12));
const nameRank=(row,needle,compact=false)=>{
 const name=normalizeCustomerKey(row?.name);if(!name||!needle)return null;
 if(name.startsWith(needle))return name===needle?0:1;
 if(compact&&needle.length>=2&&name.replaceAll(' ','').startsWith(needle.replaceAll(' ','')))return 1;
 const terms=needle.split(' ').filter(Boolean);
 if(needle.length>1&&name.split(' ').some((word,index,words)=>terms.every((term,offset)=>words[index+offset]?.startsWith(term))))return 2;
 return null;
};
/** Strict legacy name search. One letter means the initial, not substring. */
export function filterTripCustomerChoices(choices,query='',limit=12){
 const needle=normalizeCustomerKey(query);if(!needle)return [];
 return (Array.isArray(choices)?choices:[]).flatMap(row=>{const rank=nameRank(row,needle);return rank==null?[]:[{row,rank:rank===2?1:0}];})
  .sort((a,b)=>a.rank-b.rank||alphabet(a.row,b.row)).slice(0,cap(limit)).map(x=>x.row);
}
const count=r=>Number.isSafeInteger(r?.usageCount)&&r.usageCount>0?r.usageCount:0;
const recent=r=>Number.isFinite(r?.lastUsed)?r.lastUsed:0;
const historyRank=(a,b)=>count(b)-count(a)||recent(b)-recent(a)||alphabet(a,b);
function nameCityRank(row,needle){
 const terms=needle.split(' '),city=normalizeCustomerKey(row?.city);
 for(let i=1;i<terms.length;i++){
  const n=terms.slice(0,i).join(' '),c=terms.slice(i).join(' ');if(c.length<2||nameRank(row,n,true)==null)continue;
  if(city.startsWith(c)||city.split(' ').some((w,j,ws)=>c.split(' ').every((t,k)=>ws[j+k]?.startsWith(t))))return 3;
 }
 return null;
}
function editDistance(a,b){
 const d=Array.from({length:a.length+1},(_,i)=>{const row=Array(b.length+1).fill(0);row[0]=i;return row;});
 for(let j=1;j<=b.length;j++)d[0][j]=j;
 for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++){
  d[i][j]=Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+(a[i-1]===b[j-1]?0:1));
  if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1])d[i][j]=Math.min(d[i][j],d[i-2][j-2]+1);
 }
 return d[a.length][b.length];
}
/** Operator suggestions: strict name match first, then explicit name+city.
 * Within each match grade the driver's own trip history orders results.
 * Typo fallback only when no exact result, never for a one-letter query.
 * Empty input exposes only recently registered personal trip history. */
export function suggestTripCustomerChoices(choices,query='',limit=12){
 const all=Array.isArray(choices)?choices:[],needle=normalizeCustomerKey(query),n=cap(limit);
 if(!needle)return all.filter(r=>count(r)>0).sort((a,b)=>recent(b)-recent(a)||historyRank(a,b)).slice(0,Math.min(n,5));
 const strict=all.flatMap(row=>{const rank=nameRank(row,needle,true)??nameCityRank(row,needle);return rank==null?[]:[{row,rank}];});
 strict.sort((a,b)=>a.rank-b.rank||historyRank(a.row,b.row));
 if(strict.length)return strict.slice(0,n).map(x=>x.row);
 if(needle.replaceAll(' ','').length<4||needle.length>64||needle.split(' ').length>8||needle.split(' ').some(x=>x.length<3||x.length>32))return [];
 const terms=needle.split(' '),extras=[];
 for(const row of all){const words=normalizeCustomerKey(row?.name).split(' ');let distance=0,ok=true;
  for(const term of terms){let best=Infinity;const threshold=term.length>=6?2:1;
   for(const word of words)for(const len of [term.length-1,term.length,term.length+1])if(word.length>=Math.max(3,term.length-threshold))best=Math.min(best,editDistance(term,word.slice(0,len)));
   if(best>threshold){ok=false;break;}distance+=best;
  }
  if(ok)extras.push({row,distance});
 }
 return extras.sort((a,b)=>a.distance-b.distance||historyRank(a.row,b.row)).slice(0,Math.min(n,5)).map(x=>({...x.row,matchKind:'simile'}));
}
/** Only autofill a locality when exactly one canonical known value remains. */
export function uniqueTripCity(choices=[]){
 const cities=new Map();for(const v of choices){const k=canonical(v);if(k&&!cities.has(k))cities.set(k,v);}
 return cities.size===1?[...cities.values()][0]:'';
}
