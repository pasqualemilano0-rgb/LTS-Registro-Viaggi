import {calculateEquity,parseEquityGoal} from './report-equity-model.mjs?v=20261226-equita-v1';
const el=id=>document.getElementById(id);
const money=cents=>Number.isSafeInteger(cents)&&cents>=0?new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'}).format(cents/100):'—';
const signed=cents=>cents===null?'—':(cents<0?'−':cents>0?'+':'')+money(Math.abs(cents));
function node(tag,cls='',text=''){
 const e=document.createElement(tag);if(cls)e.className=cls;e.textContent=String(text);return e;
}
const SVG='http://www.w3.org/2000/svg';
function svg(tag,attrs){
 const e=document.createElementNS(SVG,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));return e;
}
function graphBar(row,ref,max){
 const image=svg('svg',{viewBox:'0 0 300 18',preserveAspectRatio:'none',role:'img','aria-label':row.valueCents===null?'Importo non disponibile':money(row.valueCents)+(row.comparable&&ref!==null?', riferimento '+money(ref):', non confrontabile')});
 image.append(svg('rect',{x:0,y:4,width:300,height:10,rx:4,class:'eq-track'}));
 if(row.valueCents!==null)image.append(svg('rect',{x:0,y:4,width:Math.max(0,Math.min(300,300*row.valueCents/max)),height:10,rx:4,class:!row.comparable||row.deltaCents===null?'eq-unknown':row.deltaCents<0?'eq-below':'eq-at'}));
 if(ref!==null)image.append(svg('line',{x1:Math.min(300,300*ref/max),x2:Math.min(300,300*ref/max),y1:0,y2:18,class:'eq-reference'}));
 return image;
}
function reasonLabel(row){
 if(row.reason==='partial')return row.missingTariffCount+' tariffe da verificare';
 if(row.reason==='inactive')return 'Accesso non attivo';
 if(row.reason==='no-activity')return 'Nessuna attività registrata';
 if(row.reason==='incomplete')return 'Report incompleto';
 return row.days+' giorni con viaggi';
}
export function setupEquityChart(isAuthorized){
 let context=null,metric='month',chart='trips';
 const clearMetrics=()=>{for(const id of ['eq-count','eq-ref','eq-below','eq-spread'])el(id).textContent='—';el('eq-rows').replaceChildren();};
 function showChart(next){
  chart=next;
  el('report-driver-chart').hidden=next!=='trips';
  el('equity-panel').hidden=next!=='equity';
  el('driver-chart-trips').setAttribute('aria-pressed',String(next==='trips'));
  el('driver-chart-equity').setAttribute('aria-pressed',String(next==='equity'));
  el('report-driver-title').textContent=next==='equity'?'Equilibrio guadagni':'Viaggi per autista';
  if(next==='equity')render();
 }
 function render(){
  clearMetrics();
  if(!isAuthorized()||!context){el('eq-status').textContent='Nessun report mensile confermato.';return;}
  const useGoal=el('eq-reference').value==='goal'&&metric==='month';
  el('eq-goal-wrap').hidden=!useGoal;el('eq-reference').disabled=metric==='daily';
  const m=calculateEquity({...context,metric,useGoal,goalCents:parseEquityGoal(el('eq-goal').value)});
  const reasons={scope:'Seleziona Tutti gli autisti e azzera eventuali filtri avanzati per il confronto mensile.',
   stale:'Dati non aggiornati: aggiorna il report prima del confronto.',incomplete:'Report non coerente o incompleto: confronto sospeso.',
   archives:'Alcuni archivi non sono leggibili: confronto sospeso fino a un report completo.',
   'no-comparable':'Nessun autista confrontabile con dati completi e attività registrata.',
   'invalid-goal':'Inserisci un obiettivo mensile valido (in euro, fino a due decimali).'};
  el('eq-status').textContent=reasons[m.reason]||'Confronto dei soli importi sincronizzati. Giorni diversi possono spiegare lo scostamento.';
  el('eq-count').textContent=m.rows.length?m.comparableCount+'/'+m.totalDrivers:'—';
  el('eq-reference-label').textContent=metric==='daily'?'Media del gruppo €/giorno':useGoal?'Obiettivo mensile':'Media del gruppo';
  el('eq-ref').textContent=money(m.referenceCents);
  el('eq-below').textContent=m.belowCount===null?'—':String(m.belowCount);
  el('eq-spread').textContent=money(m.spreadCents);
  el('eq-value-label').textContent=metric==='daily'?'Media/giorno':'Registrato';
  el('eq-secondary-label').textContent=metric==='daily'?'Totale registrato':'Media/giorno';
  if(!m.rows.length)return;
  const max=m.rows.reduce((n,r)=>Math.max(n,r.valueCents??0),Math.max(1,m.referenceCents??0))*1.13;
  for(const d of m.rows){
   const row=node('div','eq-row');
   const person=node('div','eq-person');person.append(node('strong','',d.name),node('small','',reasonLabel(d)));
   const bar=node('div','eq-bar');bar.append(graphBar(d,m.referenceCents,max));
   const value=node('div','eq-number'+(!d.comparable?' eq-muted':''),money(d.valueCents));
   if(d.missingTariffCount>0&&metric==='month')value.append(node('small','','Parziale'));
   const gap=node('div','eq-number '+(d.deltaCents===null?'eq-muted':d.deltaCents<0?'eq-negative':'eq-positive'),d.deltaCents===null?'Non confrontabile':signed(d.deltaCents));
   gap.dataset.label='Scostamento';
   const extra=node('div','eq-number eq-secondary',money(metric==='daily'?d.totalCents:d.dailyCents));extra.dataset.label=metric==='daily'?'Totale registrato':'Media/giorno';
   row.append(person,bar,value,gap,extra);el('eq-rows').append(row);
  }
 }
 function selectMetric(next){metric=next;el('eq-month').setAttribute('aria-pressed',String(next==='month'));el('eq-daily').setAttribute('aria-pressed',String(next==='daily'));render();}
 el('driver-chart-trips').addEventListener('click',()=>showChart('trips'));
 el('driver-chart-equity').addEventListener('click',()=>showChart('equity'));
 el('eq-month').addEventListener('click',()=>selectMetric('month'));
 el('eq-daily').addEventListener('click',()=>selectMetric('daily'));
 el('eq-reference').addEventListener('change',render);
 el('eq-goal').addEventListener('input',render);
 return {setViewData(value){if(!isAuthorized()){context=null;clearMetrics();return;}context=value;if(chart==='equity')render();},
  clear(reset=false){context=null;clearMetrics();el('eq-status').textContent='Nessun report mensile confermato.';if(reset){metric='month';el('eq-reference').value='mean';el('eq-goal').value='';selectMetric('month');showChart('trips');}}};
}
