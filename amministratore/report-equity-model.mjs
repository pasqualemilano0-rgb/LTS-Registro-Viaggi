/** Comparazione di soli importi sincronizzati. Nessuna autorizzazione, richiesta,
 * persistenza o assegnazione: l'API admin resta autoritativa. */
const nonnegative=x=>Number.isSafeInteger(x)&&x>=0;
const sumSafe=xs=>{let total=0;for(const x of xs){if(!nonnegative(x)||!Number.isSafeInteger(total+x))return null;total+=x;}return total;};
export function parseEquityGoal(raw){
 if(typeof raw!=='string'||!/^\d{1,5}(?:[.,]\d{1,2})?$/.test(raw))return null;
 const [whole,fraction='']=raw.replace(',','.').split('.');
 return Number(whole)*100+Number(fraction.padEnd(2,'0'));
}
const unavailable=reason=>({reason,rows:[],comparableCount:0,referenceCents:null,belowCount:null,spreadCents:null,totalDrivers:0});
export function calculateEquity({drivers,summary,incompleteArchives,wholeMonth=true,stale=false,metric='month',goalCents=null,useGoal=false}={}){
 if(!wholeMonth)return unavailable('scope');
 if(stale)return unavailable('stale');
 if(!Array.isArray(drivers)||!summary||!nonnegative(incompleteArchives)||!['month','daily'].includes(metric))return unavailable('incomplete');
 const ids=new Set();
 for(const x of drivers){
  if(!x||typeof x.id!=='string'||!x.id||ids.has(x.id)||typeof x.name!=='string'||typeof x.active!=='boolean'||!nonnegative(x.trips)||!nonnegative(x.days)||x.days>x.trips||!nonnegative(x.totalCents)||!nonnegative(x.missingTariffCount)||x.missingTariffCount>x.trips)return unavailable('incomplete');
  ids.add(x.id);
  if((x.trips===0&&(x.days!==0||x.totalCents!==0))||(x.trips>0&&x.days===0))return unavailable('incomplete');
 }
 if(sumSafe(drivers.map(d=>d.trips))!==summary.trips||
    sumSafe(drivers.map(d=>d.totalCents))!==summary.knownTotalCents||
    sumSafe(drivers.map(d=>d.missingTariffCount))!==summary.missingTariffCount)return unavailable('incomplete');
 const rows=drivers.map(d=>{
  const hasActivity=d.trips>0&&d.days>0;
  const reason=!d.active?'inactive':!hasActivity?'no-activity':d.missingTariffCount>0?'partial':incompleteArchives>0?'incomplete':null;
  const daily=hasActivity&&d.missingTariffCount===0?Math.round(d.totalCents/d.days):null;
  return {id:d.id,name:d.name,active:d.active,trips:d.trips,days:d.days,
   totalCents:hasActivity?d.totalCents:null,missingTariffCount:d.missingTariffCount,
   dailyCents:daily,comparable:reason===null,reason,
   valueCents:hasActivity?(metric==='month'?d.totalCents:daily):null};
 });
 const complete=rows.filter(r=>r.comparable);
 const vals=complete.map(r=>r.valueCents);
 const total=sumSafe(vals);
 if(total===null)return unavailable('incomplete');
 const requested=metric==='month'&&useGoal;
 const reference=complete.length?(requested?(nonnegative(goalCents)?goalCents:null):Math.round(total/complete.length)):null;
 const reason=incompleteArchives>0?'archives':!complete.length?'no-comparable':reference===null?'invalid-goal':null;
 const sorted=rows.map(r=>({...r,deltaCents:r.comparable&&reference!==null?r.valueCents-reference:null})).sort((a,b)=>{
  if(a.comparable!==b.comparable)return a.comparable?-1:1;
  return (b.valueCents??-1)-(a.valueCents??-1)||a.name.localeCompare(b.name,'it');
 });
 return {reason,rows:sorted,comparableCount:complete.length,totalDrivers:rows.length,referenceCents:reference,
  belowCount:reference===null?null:sorted.filter(r=>r.deltaCents!==null&&r.deltaCents<0).length,
  spreadCents:vals.length?vals.reduce((m,v)=>Math.max(m,v),0)-vals.reduce((m,v)=>Math.min(m,v),Infinity):null,
  metric,referenceType:requested?'goal':'mean'};
}
