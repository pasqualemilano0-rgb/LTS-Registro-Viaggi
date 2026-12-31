/** Administrator reporting UI. Aggregates are authoritative only when returned by the API. */
import {setupEquityChart} from './report-equity.mjs?v=20261226-equita-v1';
import {setupInsights} from './report-insights.mjs?v=20261111-control-center-v1';
import {setupCustomerOverview} from './customer-overview.mjs?v=20261228-admin-review-v1';
import {setupCompanyRates} from './company-rates.mjs?v=20261230-admin-multipresa-v2';
import {hasUnsubmittedTariffDraft} from './tariff-draft-guard.mjs?v=20261110-audit-v1';
import {setupDriverRecords} from './driver-records.mjs?v=20261230-admin-multipresa-v2-driver-picker-qa';
import {setupCompanyExtras} from './company-extras.mjs?v=20261111-reefer-retired-v2';
const el=id=>document.getElementById(id);
function node(tag,className='',value=''){
 const e=document.createElement(tag);
 if(className)e.className=className;
 e.textContent=String(value);
 return e;
}
function currency(cents){
 return Number.isSafeInteger(cents)&&cents>=0
  ?new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'}).format(cents/100)
  :'—';
}
function dateLabel(value){
 return /^\d{4}-\d{2}-\d{2}$/.test(value||'')?value.slice(8,10)+'/'+value.slice(5,7)+'/'+value.slice(0,4):'—';
}
function currentMonth(){
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit'}).formatToParts(new Date());
 return parts.find(p=>p.type==='year').value+'-'+parts.find(p=>p.type==='month').value;
}
function clearData(){
 for(const id of ['report-chart','report-amount-chart','report-driver-chart','report-driver-cards','report-rows'])
  el(id).replaceChildren();
 for(const id of ['report-count','report-driver-count','report-total','report-missing',
                  'report-profile-trips','report-profile-days','report-profile-average','report-profile-total'])
  el(id).textContent='—';
 el('report-profile-title').textContent='Profilo autista';
 el('report-profile-avatar').textContent='—';
 el('report-profile-status').textContent='';
 el('report-profile-note').textContent='';
 el('report-profile-note').hidden=true;
 el('report-driver-profile').hidden=true;
 el('report-driver-count-label').textContent='Autisti con viaggi';
 el('report-driver-count-note').textContent='Con attività nel mese';
 el('report-directory-count').textContent='—';
 el('report-directory-empty').hidden=true;
 el('report-register-caption').textContent='Elenco degli inserimenti del periodo selezionato.';
 el('report-next').hidden=true;
 el('report-warning').textContent='';
}
function makeBar(label,value,max,currencyValue=false){
 const row=node('div','report-bar-row');
 const title=node('span','report-bar-name',label);
 const track=document.createElement('progress');
 track.className='report-bar-progress';
 track.max=Math.max(1,max);
 track.value=Math.max(0,Math.min(max,value));
 track.setAttribute('aria-label',label+': '+(currencyValue?currency(value):String(value)+' viaggi'));
 const figure=node('strong','report-bar-value',currencyValue?currency(value):String(value));
 row.append(title,track,figure);
 return row;
}
function renderDayChart(days){
 const chart=el('report-chart');chart.replaceChildren();
 const values=Array.isArray(days)?days:[];
 if(!values.length){chart.append(node('p','empty','Nessun viaggio nel periodo.'));return;}
 const top=Math.max(1,...values.map(d=>d.count));
 for(const day of values){
  chart.append(makeBar(dateLabel(day.date),day.count,top));
 }
}
function renderDrivers(drivers){
 const target=el('report-driver-chart');target.replaceChildren();
 const filtered=(Array.isArray(drivers)?drivers:[]).filter(d=>d.trips>0).slice(0,50);
 if(!filtered.length){target.append(node('p','empty','Nessun autista con viaggi nel mese.'));return;}
 const max=Math.max(1,...filtered.map(d=>d.trips));
 for(const driver of filtered)target.append(makeBar(driver.name,driver.trips,max));
}
function renderAmountChart(days){
 const target=el('report-amount-chart');target.replaceChildren();
 const values=Array.isArray(days)?days:[];
 if(!values.length){target.append(node('p','empty','Nessun importo registrato nel periodo.'));return;}
 const max=Math.max(1,...values.map(d=>d.totalCents));
 for(const day of values)target.append(makeBar(dateLabel(day.date),day.totalCents,max,true));
}
function initials(name){
 const chunks=String(name||'').trim().split(/\s+/).filter(Boolean);
 return (chunks.length?chunks.length===1?chunks[0].slice(0,2):chunks[0][0]+chunks[chunks.length-1][0]:'—').toLocaleUpperCase('it-IT');
}
function driverDirectory(drivers,selectedId,onSelect,search=''){
 const target=el('report-driver-cards');target.replaceChildren();
 const nameQuery=String(search||'').trim().toLocaleLowerCase('it-IT');
 const all=Array.isArray(drivers)?drivers:[];
 const matched=all.filter(d=>String(d.name||'').toLocaleLowerCase('it-IT').includes(nameQuery));
 el('report-directory-count').textContent=matched.length+' di '+all.length;
 el('report-directory-empty').hidden=matched.length>0;
 for(const d of matched){
  const button=document.createElement('button');
  button.type='button';button.className='report-person-card';
  button.setAttribute('aria-pressed',String(d.id===selectedId));
  button.setAttribute('aria-label','Apri scheda di '+d.name+', '+d.trips+' viaggi nel mese');
  if(!d.active)button.classList.add('report-person-disabled');
  const avatar=node('span','report-person-avatar',initials(d.name));
  avatar.setAttribute('aria-hidden','true');
  const text=node('span','report-person-main');
  text.append(node('strong','report-person-name',d.name),
    node('span','report-person-meta',d.days+' giorni con attività'),
    node('span','report-person-value',currency(d.totalCents)));
  const end=node('span','report-person-end');
  end.append(node('strong','',d.trips),node('small','',d.trips===1?'viaggio':'viaggi'),
    node('span','report-open-indicator',d.id===selectedId?'Selezionato ✓':'Apri scheda ›'));
  if(!d.active)end.append(node('span','report-person-status','Accesso non attivo'));
  button.append(avatar,text,end);
  button.addEventListener('click',()=>onSelect(d.id));
  target.append(button);
 }
}
function driverProfile(drivers,selectedId){
 const target=el('report-driver-profile');
 const current=(Array.isArray(drivers)?drivers:[]).find(d=>d.id===selectedId);
 target.hidden=!current;
 if(!current)return null;
 el('report-profile-title').textContent=current.name;
 el('report-profile-avatar').textContent=initials(current.name);
 el('report-profile-status').textContent=current.active?'Account con accesso attivo':'Account con accesso non attivo';
 el('report-profile-trips').textContent=String(current.trips);
 el('report-profile-days').textContent=String(current.days);
 el('report-profile-average').textContent=current.trips?currency(Math.round(current.totalCents/current.trips)):'—';
 el('report-profile-total').textContent=currency(current.totalCents);
 const warning=Number.isInteger(current.missingTariffCount)?current.missingTariffCount:0;
 const note=el('report-profile-note');
 note.textContent=warning>0?
  warning+' viaggio/i con tariffe da completare: il totale è parziale.':
  'Valori relativi al mese selezionato e ai soli viaggi sincronizzati.';
 note.hidden=false;
 return current;
}
function tableRow(trip){
 const row=document.createElement('tr');
 const cell=(label,value)=>{const td=node('td','',value);td.dataset.label=label;row.append(td);return td;};
 cell('Autista',trip.driverName);
 cell('Data',dateLabel(trip.date));
 cell('Container',trip.container);
 const route=cell('Cliente e località',trip.client);
 route.append(node('small','report-muted',trip.city||''));
 const amount=cell('Importo registrato',currency(trip.totalCents));
 if(trip.missingTariff)amount.append(node('span','report-partial','Parziale · tariffa mancante'));
 const extra=document.createElement('td');
 extra.dataset.label='Altri dettagli';
 const detail=document.createElement('details');
 const summary=node('summary','','Dettagli');detail.append(summary);
 const text=node('div','report-row-details');
 const fields=[
  ['Seconda presa',trip.secondClient?(trip.secondClient+' · '+trip.secondCity):'Non presente'],
  ...(trip.extraPickups||[]).map((p,i)=>['Presa '+(i+3),p.client+' · '+p.city]),
  ['Servizi',trip.services?.length?trip.services.join(', '):'Nessuno'],
  ['Nota amministrativa',trip.adminNote||'Nessuna'],
  ['Ultima modifica',trip.updatedAt?new Date(trip.updatedAt).toLocaleString('it-IT'):'—'],
 ];
 for(const [k,v] of fields){
  const p=node('p');
  p.append(node('strong','',k+': '),document.createTextNode(String(v)));
  text.append(p);
 }
 detail.append(text);extra.append(detail);row.append(extra);
 return row;
}
function updateDriverOptions(drivers){
 const select=el('report-driver');
 const previous=select.value;
 select.replaceChildren();
 const all=node('option','','Tutti gli autisti');all.value='';select.append(all);
 for(const driver of drivers||[]){
  const option=node('option','',driver.name+(driver.active?'':' (disattivato)'));
  option.value=driver.id;select.append(option);
 }
 select.value=[...select.options].some(o=>o.value===previous)?previous:'';
}
export function setupReport(account){
 const management=el('management-panel'),report=el('report-panel');
 const views=[
  ['overview','overview-tab','Panoramica aziendale','Indicatori, andamento e anomalie dei viaggi sincronizzati.'],
  ['drivers','management-tab','Gestione autisti','Account, inviti, ripristino credenziali e autorizzazioni.'],
  ['trips','report-tab','Registro viaggi','Consulta gli inserimenti e ricerca i viaggi del periodo.'],
  ['records','records-tab','Archivi autisti','Modifica i dati sincronizzati di ogni autista.'],
  ['rates','rates-tab','Tariffe aziendali','Gestione centralizzata delle tariffe per cliente e località.'],
  ['analysis','analysis-tab','Analisi e grafici','Confronti tra autisti, clienti, località e andamento storico.'],
  ['alerts','alerts-tab','Centro anomalie','Controlla le segnalazioni generate dai viaggi sincronizzati.'],
  ['exports','exports-tab','Report PDF ed Excel','Applica i filtri ed esporta soltanto i dati autorizzati.'],
  ['payroll','payroll-tab','Documenti paghe','Cedolini, CU e documenti riservati degli autisti.'],
  ['security','security-tab','Sicurezza e accessi','Proteggi l’account amministratore e gestisci gli Authenticator.']
 ];
 const month=el('report-month'),driver=el('report-driver');
 month.value=currentMonth();
 let requestSeq=0,rows=[],page=null,loading=false,focusOnDriver=false;
 let pageDriverId=null,pendingInsightFilters=null,reportStale=false,resetInsightContext=false;
 const equity=setupEquityChart(()=>account.isVerified()&&account.getRole()==='admin'&&!el('dashboard').hidden&&!el('dashboard').inert&&!report.hidden);
 function renderEquity(){
  if(!page){equity.clear();return;}
  equity.setViewData({drivers:page.drivers,summary:page.summary,incompleteArchives:page.incompleteArchives,
   wholeMonth:!driver.value&&!pageDriverId&&page.month===month.value&&el('dashboard').dataset.reportScope!=='filtered',stale:reportStale});
 }

 const insights=setupInsights(account);
 const companyRates=setupCompanyRates(account);
 const companyExtras=setupCompanyExtras(account);
 const records=setupDriverRecords(account,{onRateTask:startRateTask});
 let rateReview=null,rateReviewSeq=0;
 const rateReviewPanel=el('company-rate-review'),rateReviewStatus=el('company-rate-review-status');
 function clearRateReview(){
  rateReviewSeq++;rateReview=null;rateReviewPanel.hidden=true;rateReviewStatus.textContent='';
  el('company-rate-review-site').textContent='';el('company-rate-review-retry').hidden=true;
 }
 function reviewActive(task){
  return rateReview===task&&account.isVerified()&&account.getRole()==='admin'&&
   !el('dashboard').hidden&&!el('dashboard').inert&&el('dashboard').dataset.view==='rates'&&account.getAccountId()===task.owner;
 }
 async function prepareRateReview(task,pending){
  const token=++rateReviewSeq;el('company-rate-review-retry').hidden=true;
  rateReviewStatus.textContent='Verifica del listino aziendale in corso…';
  let ok=false;try{ok=await pending;}catch{}
  if(token!==rateReviewSeq||!reviewActive(task))return;
  if(!ok){rateReviewStatus.textContent='Listino o catalogo non verificabili. Nessuna precompilazione effettuata.';
   el('company-rate-review-retry').hidden=false;return;}
  if(hasUnsubmittedTariffDraft(document)){
   rateReviewStatus.textContent='Hai già iniziato un’altra compilazione. Nessun campo è stato sovrascritto.';return;
  }
  const result=companyRates.prepareMissingSite({name:task.name,city:task.city});
  if(result==='existing')rateReviewStatus.textContent='La tariffa aziendale esiste già. Torna al viaggio per verificare l’importo storico.';
  else if(result==='prepared')rateReviewStatus.textContent='Cliente e località precompilati. Controlla la sede, inserisci l’importo e salva. Il viaggio storico non cambia.';
  else{rateReviewStatus.textContent='Precompilazione non disponibile. Nessun dato sostituito.';el('company-rate-review-retry').hidden=false;}
 }
 function startRateTask(target){
  if(!account.isVerified()||account.getRole()!=='admin'||el('dashboard').hidden||el('dashboard').inert||
     el('dashboard').dataset.view!=='records'||typeof target?.id!=='string'||!target.id||
     typeof target.driverId!=='string'||!target.driverId||!(['first','second'].includes(target.side)||(typeof target.side==='string'&&target.side.startsWith('extra:')&&target.side.length>6&&target.side.length<=134))||
     typeof target.name!=='string'||target.name.trim().length<2||target.name.length>500||
     typeof target.city!=='string'||target.city.trim().length<2||target.city.length>500)return false;
  const owner=account.getAccountId();if(typeof owner!=='string'||!owner)return false;
  const pending=open('rates');if(!pending||el('dashboard').dataset.view!=='rates')return false;
  const task={owner,id:target.id,driverId:target.driverId,side:target.side,name:target.name,city:target.city};
  rateReview=task;rateReviewPanel.hidden=false;
  el('company-rate-review-site').textContent=(task.side==='first'?'Prima presa':task.side==='second'?'Seconda presa':'Presa aggiuntiva')+' · '+task.name+' · '+task.city;
  void prepareRateReview(task,Promise.resolve(pending));return true;
 }
 el('company-rate-review-retry').addEventListener('click',()=>{
  const task=rateReview;if(!task||!reviewActive(task)||companyRates.isSaving())return;
  if(hasUnsubmittedTariffDraft(document)){rateReviewStatus.textContent='Salva o annulla la compilazione corrente prima di riprovare.';return;}
  void prepareRateReview(task,companyRates.load());
 });
 el('company-rate-review-return').addEventListener('click',()=>{
  const task=rateReview;if(!task||!reviewActive(task))return;
  if(companyRates.isSaving()){rateReviewStatus.textContent='Attendi la conclusione del salvataggio prima di tornare.';return;}
  open('records',null,'trip',null,{id:task.id,driverId:task.driverId});
 });

 const companyDirectory=setupCustomerOverview(account,site=>{
  open('rates');companyRates.prefillSite(site);
 });
 const driverSearch=el('report-driver-search');
 function clearReportScope(){
  pendingInsightFilters=null;resetInsightContext=true;
  delete el('dashboard').dataset.reportScope;
 }
 function applyReportContext(filters={}){
  const nextMonth=/^\d{4}-(0[1-9]|1[0-2])$/.test(filters.month||'')?filters.month:month.value;
  const nextDriver=Object.prototype.hasOwnProperty.call(filters,'driverId')?
   (typeof filters.driverId==='string'?filters.driverId:''):driver.value;
  const changed=month.value!==nextMonth||driver.value!==nextDriver;
  month.value=nextMonth;
  if(nextDriver&&![...driver.options].some(x=>x.value===nextDriver)){
   const option=node('option','','Autista selezionato');option.value=nextDriver;driver.append(option);
  }
  driver.value=nextDriver;
  pendingInsightFilters=Object.fromEntries(['fromDate','toDate','client','city','container','alertType']
   .filter(k=>typeof filters[k]==='string').map(k=>[k,filters[k].slice(0,500)]));
  if(Object.values(pendingInsightFilters).some(value=>value.trim()))el('dashboard').dataset.reportScope='filtered';
  else delete el('dashboard').dataset.reportScope;
  // Explicit Home context replaces old advanced filters, including empty values.
  resetInsightContext=true;
  return changed;
 }
 function loadCurrentInsights(drivers){
  renderEquity();
  const context={month:month.value,driverId:driver.value||null,drivers,
   ...(pendingInsightFilters||{}),resetFilters:resetInsightContext};
  pendingInsightFilters=null;resetInsightContext=false;
  return insights.load(context);
 }
 function selectDriver(id){
  // The picker can display a new value before the matching report finishes.
  // Never skip reload merely because the control already shows that value.
  if(driver.value===id&&page&&!loading&&(pageDriverId||'')===id)return;
  clearReportScope();driver.value=id;rows=[];focusOnDriver=Boolean(id);void load(false);
 }
 function tabs(view){
  delete el('dashboard').dataset.homeSection;
  const current=views.find(v=>v[0]===view)||views[1];
  const showReport=!['drivers','security','records','payroll'].includes(current[0]);
  management.hidden=showReport||['records','payroll'].includes(current[0]);
  report.hidden=!showReport;
  el('admin-records-panel').hidden=current[0]!=='records';
  el('admin-payroll-panel').hidden=current[0]!=='payroll';
  el('dashboard').dataset.view=current[0];
  document.title='LTS · '+current[2];
  // The workspace heading mirrors the active authorized view, without altering its data.
  const workspaceTitle=el('workspace-title'),workspaceDescription=el('workspace-description');
  if(workspaceTitle&&workspaceDescription){
   workspaceTitle.textContent=current[0]==='overview'?'LTS Control Center':
    current[0]==='rates'?'Clienti e tariffe':
    current[0]==='records'?'Archivi e modifiche':current[2];
   workspaceDescription.textContent=current[3];
  }
  for(const item of views){
   const button=el(item[1]),chosen=item[0]===current[0];
   button.setAttribute('aria-pressed',String(chosen));
   button.setAttribute('aria-current',chosen?'page':'false');
   button.classList.toggle('selected',chosen);
  }
  if(showReport){
   el('report-title').textContent=current[2];
   el('report-register-caption').textContent=current[0]==='trips'?
    'Viaggi sincronizzati del periodo selezionato.':'Consulta i dettagli nei filtri disponibili.';
   el('pro-title').textContent=current[0]==='alerts'?'Segnalazioni e controlli':
    current[0]==='exports'?'Report ed esportazioni':'Analisi avanzata e confronti';
  }
 }
 function reset(){
  clearRateReview();requestSeq++;rows=[];page=null;loading=false;pageDriverId=null;pendingInsightFilters=null;reportStale=false;resetInsightContext=false;delete el('dashboard').dataset.reportScope;
  clearData();equity.clear(true);insights.reset();companyDirectory.reset();companyRates.reset();companyExtras.reset();records.reset();unmountPayroll();el('report-empty').hidden=true;el('report-status').textContent='';
  el('report-error').hidden=true;el('report-next').disabled=false;
  updateDriverOptions([]);
  driverSearch.value='';
  el('report-period-title').textContent='—';
  focusOnDriver=false;tabs('drivers');
 }
 let payrollUnmount=null,payrollMounting=false;
 async function mountPayroll(){
  if(payrollUnmount||payrollMounting)return;
  payrollMounting=true;
  try{
   const module=await import('../documenti/admin-documents.mjs');
   if(el('dashboard').dataset.view==='payroll'&&account.isVerified()&&account.getRole()==='admin')
    payrollUnmount=module.mountPayrollAdmin(el('admin-payroll-panel'));
  }catch{
   const notice=el('notice');notice.textContent='Documenti paghe non disponibili. Riprova.';notice.hidden=false;
  }finally{payrollMounting=false;}
 }
 function unmountPayroll(){
  const stop=payrollUnmount;payrollUnmount=null;
  if(stop)stop();
 }
 function open(view,phone=null,recordKind='trip',filters=null,targetTrip=null){
  if(!account.isVerified()||account.getRole()!=='admin'||el('dashboard').inert)return;
  if(!views.some(v=>v[0]===view))return;
  const lastView=el('dashboard').dataset.view;
  // Never navigate away from an unsaved private-customer/trip form.
  if(lastView==='records'&&view!=='records'&&!records.canLeave())return;
  if(lastView==='rates'&&view!=='rates'&&hasUnsubmittedTariffDraft(document)&&
     !window.confirm('Ci sono modifiche alle tariffe non ancora salvate. Uscire e scartarle?'))return;
  if(view!=='rates')clearRateReview();
  let ratePending=null;
  const hasContext=filters&&typeof filters==='object'&&!Array.isArray(filters)&&['overview','trips','analysis','alerts','exports'].includes(view);
  const contextChanged=hasContext?applyReportContext(filters):false;
  const wasReport=!report.hidden,showReport=!['drivers','security','records','payroll'].includes(view);
  if(view!=='overview')companyDirectory.reset();
  if(view!=='rates'){companyRates.reset();companyExtras.reset();}
  if(view!=='records')records.reset();
  if(view!=='payroll')unmountPayroll();
  if(lastView==='rates')page=null;
  // Never retain a one-time invite or password-reset code on another page.
  if(view!=='drivers'){
   el('secret-code').value='';
   el('secret-panel').hidden=true;
  }
  if(view==='payroll'){
   requestSeq++;loading=false;rows=[];page=null;clearData();equity.clear();insights.reset();
   tabs(view);void mountPayroll();
  }else if(view==='records'){
   requestSeq++;loading=false;rows=[];page=null;equity.clear();
   tabs(view);
   if(targetTrip)records.openForTrip(targetTrip);
   else if(phone||recordKind==='customer')records.openForPhone(phone||'',recordKind);
   else void records.load();
  }else if(!showReport){
   requestSeq++;loading=false;rows=[];page=null;clearData();equity.clear();insights.reset();
   tabs(view);
  }else{
   tabs(view);
   if(view==='rates'){
    requestSeq++;loading=false;rows=[];page=null;equity.clear();
    ratePending=companyRates.load();void companyExtras.load();
   }else{
    if(view==='overview')void companyDirectory.load();
    const matchingPage=page&&page.month===month.value&&(pageDriverId||'')===(driver.value||'');
    if(contextChanged||!wasReport||(!matchingPage&&!loading)){rows=[];focusOnDriver=Boolean(driver.value);void load(false);}
    else if(hasContext){
     if(view!=='overview'&&!loading)void loadCurrentInsights(page?.drivers||[]);
    }else if(view!==lastView)void load(false,{silent:true});
   }
  }
  window.scrollTo({top:0,behavior:'instant'});
  return ratePending||true;
 }
 async function load(append=false,{silent=false}={}){
  if(report.hidden)return false;
  // A periodic refresh must not collapse pages that were explicitly expanded.
  if(silent&&(loading||rows.length>40))return false;
  silent=silent&&Boolean(page);
  if(!account.isVerified()||account.getRole()!=='admin'){
   reset();return;
  }
  const serial=++requestSeq;loading=true;
  const queryMonth=month.value,queryDriverId=driver.value||null;
  el('report-refresh').disabled=true;el('report-next').disabled=true;
  if(!append&&!silent){
   clearData();equity.clear();insights.reset({keepPending:true});el('report-empty').hidden=true;
  }
  if(!silent){
   el('report-error').hidden=true;
   el('report-status').textContent='Verifica in corso dei dati sincronizzati…';
  }
  try{
   const result=await account.companyReport({
    month:queryMonth,driverId:queryDriverId,offset:append?rows.length:0,limit:40
   });
   if(serial!==requestSeq||report.hidden||month.value!==queryMonth||(driver.value||null)!==queryDriverId)return;
   if(!result||!result.summary||!Array.isArray(result.trips)||!Array.isArray(result.drivers)||
     !Array.isArray(result.chart)||!result.pagination||result.month!==month.value)
    throw new Error('Il servizio ha restituito un report incompleto.');
   const unchanged=silent&&page&&JSON.stringify([
    page.summary,page.drivers,page.chart,page.trips,page.incompleteArchives
   ])===JSON.stringify([
    result.summary,result.drivers,result.chart,result.trips,result.incompleteArchives
   ]);
   if(unchanged){
    page={...page,reportedAt:result.reportedAt};reportStale=false;renderEquity();
    el('report-status').textContent='Dati aziendali controllati alle '+
     new Date(result.reportedAt).toLocaleString('it-IT')+
     '. Nessuna variazione nei viaggi ricevuti.';
    el('report-error').hidden=true;
    if(el('dashboard').dataset.view!=='overview'&&(!insights.peek()||resetInsightContext))void loadCurrentInsights(result.drivers);
    window.dispatchEvent(new Event('lts-admin-data-refreshed'));
    return true;
   }
   rows=append?[...rows,...result.trips]:result.trips;
   page=result;pageDriverId=queryDriverId;reportStale=false;renderEquity();
   window.dispatchEvent(new Event('lts-admin-data-refreshed'));
   el('report-error').hidden=true;
   updateDriverOptions(result.drivers);
   const summary=result.summary;
   const selected=driver.value?result.drivers.find(d=>d.id===driver.value):null;
   el('report-count').textContent=String(summary.trips);
   el('report-driver-count').textContent=String(selected?selected.days:summary.drivers);
   el('report-driver-count-label').textContent=selected?'Giorni con attività':'Autisti con viaggi';
   el('report-driver-count-note').textContent=selected?'Date con viaggi nel mese':'Con attività nel mese';
   el('report-total').textContent=currency(summary.knownTotalCents);
   el('report-missing').textContent=String(summary.missingTariffCount);
   const warnings=[];
   if(summary.missingTariffCount)warnings.push('Importi parziali: '+summary.missingTariffCount+
    (summary.missingTariffCount===1?' viaggio con tariffa mancante.':' viaggi con tariffe mancanti.'));
   if(result.incompleteArchives)warnings.push(result.incompleteArchives+' archivi non leggibili, esclusi dai totali: report incompleto.');
   el('report-warning').textContent=warnings.join(' ');
   renderDayChart(result.chart);
   renderAmountChart(result.chart);
   renderDrivers(driver.value?result.drivers.filter(item=>item.id===driver.value):result.drivers);
   driverProfile(result.drivers,driver.value);
   driverDirectory(result.drivers,driver.value,selectDriver,driverSearch.value);
   el('report-register-caption').textContent=selected?
    'Viaggi sincronizzati di '+selected.name+' nel periodo selezionato.':
    'Elenco di tutti i viaggi sincronizzati nel periodo selezionato.';
   el('report-period-title').textContent=new Intl.DateTimeFormat('it-IT',{year:'numeric',month:'long'})
    .format(new Date(Number(month.value.slice(0,4)),Number(month.value.slice(5,7))-1,1));
   el('report-rows').replaceChildren(...rows.map(tableRow));
   el('report-empty').hidden=rows.length>0;
   el('report-next').hidden=rows.length>=result.pagination.total;
   el('report-status').textContent=(result.source||'Dati sincronizzati')+
    ' Ultimo controllo: '+new Date(result.reportedAt).toLocaleString('it-IT')+'.';
   if(!append&&el('dashboard').dataset.view!=='overview')void loadCurrentInsights(result.drivers);
   if(focusOnDriver&&selected&&el('report-driver-profile').hidden===false){
    focusOnDriver=false;
    el('report-driver-profile').scrollIntoView({block:'start',behavior:'auto'});
   }
  }catch(error){
   if(serial!==requestSeq)return false;
   if(silent&&page){
    reportStale=true;renderEquity();window.dispatchEvent(new Event('lts-admin-data-refreshed'));
    el('report-error').textContent=error?.message||'Aggiornamento non riuscito.';
    el('report-error').hidden=false;
    el('report-status').textContent='Dati non aggiornati: mostrato l’ultimo report ricevuto.';
    return false;
   }
   rows=[];page=null;clearData();equity.clear();
   el('report-empty').hidden=true;
   el('report-error').textContent=error?.message||'Impossibile caricare il report.';
   el('report-error').hidden=false;
   el('report-status').textContent='Report non disponibile: nessun dato confermato.';
   el('report-period-title').textContent='—';
   focusOnDriver=false;
  }finally{
   if(serial===requestSeq){loading=false;el('report-refresh').disabled=false;el('report-next').disabled=false;}
  }
 }
 /** Refresh only the selected authorized dashboard section; do not navigate,
  * reset search fields, or lose a trip/fee form that is currently being edited. */
 function refreshActive(){
  if(!account.isVerified()||account.getRole()!=='admin'||
     el('dashboard').hidden||document.hidden||navigator.onLine===false)return false;
  const view=el('dashboard').dataset.view;
  if(view==='rates'){void companyRates.load({silent:true});return true;}
  if(view==='records')return records.refreshActive();
  if(view==='overview'){
   void companyDirectory.load({silent:true});
   if(!loading)void load(false,{silent:true});
   return true;
  }
  if(['trips','analysis','alerts','exports'].includes(view)){
   const focused=document.activeElement;
   if(focused?.matches?.('input:not([type=hidden]),select,textarea'))return false;
   if(!loading)void load(false,{silent:true});
   return true;
  }
  return false;
 }
 // Re-tapping the active tab must not reset scroll, drafts or reload its data.
 for(const [view,id] of views)el(id).addEventListener('click',()=>{
  const dash=el('dashboard');
  if(dash.dataset.view===view&&(view!=='overview'||!dash.dataset.homeSection))return;
  open(view);
 });
 for(const button of document.querySelectorAll('[data-open-private-customers]')){
  button.addEventListener('click',()=>open('records',null,'customer'));
 }
 for(const button of document.querySelectorAll('[data-open-section]')){
  button.addEventListener('click',()=>open(button.dataset.openSection));
 }
 for(const button of document.querySelectorAll('[data-open-manual]')){
  button.addEventListener('click',()=>{
   open('rates');companyRates.focusManual();
  });
 }
 for(const button of document.querySelectorAll('[data-open-maps]')){
  button.addEventListener('click',()=>{
   open('rates');companyRates.focusMaps();
  });
 }
 el('report-refresh').addEventListener('click',()=>{
  rows=[];void load(false);
  if(el('dashboard').dataset.view==='overview')void companyDirectory.load();
 });
 month.addEventListener('change',()=>{clearReportScope();rows=[];void load(false);});
 driver.addEventListener('change',()=>{clearReportScope();rows=[];focusOnDriver=Boolean(driver.value);void load(false);});
 driverSearch.addEventListener('input',()=>{
  if(page)driverDirectory(page.drivers,driver.value,selectDriver,driverSearch.value);
 });
 el('report-show-all').addEventListener('click',()=>selectDriver(''));
 el('report-reset-filters').addEventListener('click',()=>{
  clearReportScope();equity.clear(true);month.value=currentMonth();driver.value='';driverSearch.value='';rows=[];focusOnDriver=false;void load(false);
 });
 el('report-next').addEventListener('click',()=>void load(true));
 function setReportFilters(filters={}){
  if(!account.isVerified()||account.getRole()!=='admin'||el('dashboard').hidden||el('dashboard').inert)return false;
  const changed=applyReportContext(filters);
  if(changed||(filters.refresh===true&&!loading)){rows=[];focusOnDriver=Boolean(driver.value);void load(false,{silent:!changed});}
  else if(el('dashboard').dataset.view!=='overview'&&!loading)void loadCurrentInsights(page?.drivers||[]);
  if(filters.refresh===true&&el('dashboard').dataset.view==='overview')void companyDirectory.load({silent:true});
  return true;
 }

 function openCustomers(){
  open('overview');if(el('dashboard').dataset.view!=='overview')return false;
  el('dashboard').dataset.homeSection='customers';
  el('workspace-title').textContent='Clienti aziendali';
  el('workspace-description').textContent='Catalogo condiviso, sedi operative e tariffe collegate.';
  void companyDirectory.load({silent:true});
  requestAnimationFrame(()=>{el('customer-overview').scrollIntoView({block:'start',behavior:'auto'});el('customer-overview-title').setAttribute('tabindex','-1');el('customer-overview-title').focus({preventScroll:true});});
  return true;
 }
 el('customers-tab').addEventListener('click',()=>{
  const dash=el('dashboard');
  if(dash.dataset.view==='overview'&&dash.dataset.homeSection==='customers')return;
  openCustomers();
 });
 return {reset,open,refreshActive,setReportFilters,openCustomers,
  peek(){return page?{summary:page.summary,month:page.month,driverId:pageDriverId,reportedAt:page.reportedAt,stale:reportStale,
   incompleteArchives:page.incompleteArchives,trips:rows,chart:page.chart,drivers:page.drivers}:null;},
  peekCustomers(){return companyDirectory.peek();},
  async prepareRateInline(site){
   if(!account.isVerified()||account.getRole()!=='admin'||el('dashboard').hidden)return false;
   const editor=el('company-rates-editor');
   if(!editor?.closest('#smart-embed-body')||el('smart-overlay')?.hidden)return false;
   const ready=await companyRates.load();
   if(!ready||!editor.closest('#smart-embed-body')||el('smart-overlay')?.hidden)return false;
   if(site)companyRates.prefillSite(site);
   return true;
  },
  openRateForSite(site){if(!site||!account.isVerified()||account.getRole()!=='admin')return;
   open('rates');if(el('dashboard').dataset.view==='rates')companyRates.prefillSite(site);},
  openManualCustomer(){if(!account.isVerified()||account.getRole()!=='admin')return;
   open('rates');if(el('dashboard').dataset.view==='rates')companyRates.focusManual();},
  openRecordsForPhone(phone,kind='trip'){open('records',phone,kind);},
  openTripForId(row){if(typeof row?.id!=='string'||!row.id||typeof row?.driverId!=='string'||!row.driverId)return false;
   open('records',null,'trip',null,{id:row.id,driverId:row.driverId});},
  openPrivateCustomers(){open('records',null,'customer');}};
}
