/**
 * LTS Documenti Personali – Smart Scadenze V1.0 — pure date and validation rules.
 * Shared, byte-identical, by the browser (shared/), the owner-only Edge function
 * (supabase/functions/lts-driver-documents/) and the push dispatcher
 * (supabase/functions/lts-document-expiry-dispatch/). No I/O, no globals.
 * Dates are calendar days (YYYY-MM-DD) compared in UTC arithmetic, so daylight
 * saving changes never shift the remaining-days count.
 */
export const EXPIRY_TIME_ZONE='Europe/Rome';
export const KINDS=Object.freeze([
 ['patente','Patente di guida'],['cqc','CQC'],['tachigrafo','Carta tachigrafica'],
 ['adr','Certificato ADR'],['personalizzato','Documento personale']]);
export const KIND_FOLDER=Object.freeze({patente:'patente',cqc:'cqc',tachigrafo:'tachigrafo',adr:'formazione',personalizzato:'altro'});
export const LICENSE_CATEGORIES=Object.freeze(['AM','A1','A2','A','B1','B','BE','C1','C1E','C','CE','D1','D1E','D','DE']);
export const CQC_CATEGORIES=Object.freeze([['merci','Trasporto merci'],['persone','Trasporto persone']]);
export const ADR_CATEGORIES=Object.freeze([['base','Base (colli)'],['cisterne','Cisterne'],['classe1','Classe 1 – esplosivi'],['classe7','Classe 7 – radioattivi']]);
export const DEFAULT_REMINDER_DAYS=Object.freeze([90,60,30,15,7,1,0]);
export const MAX_REMINDERS=10, MAX_REMINDER_DAYS=365, MAX_RECORDS=50;
export const MIN_DATE='1950-01-01', MAX_DATE='2100-12-31';
const KIND_SET=new Set(KINDS.map(([k])=>k));
const CATEGORY_SETS={patente:new Set(LICENSE_CATEGORIES),cqc:new Set(CQC_CATEGORIES.map(([k])=>k)),
 adr:new Set(ADR_CATEGORIES.map(([k])=>k)),tachigrafo:new Set(),personalizzato:new Set()};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DAY_MS=86400000;

export function kindLabel(kind){return (KINDS.find(([k])=>k===kind)||[,'Documento'])[1];}

/** Strict calendar date: rejects 2026-02-30, padding errors and out-of-range years. */
export function parseIsoDate(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
 const time=Date.UTC(+value.slice(0,4),+value.slice(5,7)-1,+value.slice(8,10));
 if(!Number.isFinite(time)||new Date(time).toISOString().slice(0,10)!==value)return null;
 if(value<MIN_DATE||value>MAX_DATE)return null;
 return value;
}
function dayNumber(iso){return Date.UTC(+iso.slice(0,4),+iso.slice(5,7)-1,+iso.slice(8,10))/DAY_MS;}
export function addDays(iso,days){return new Date((dayNumber(iso)+days)*DAY_MS).toISOString().slice(0,10);}

/** Calendar date in the given IANA zone for an instant (default: now). */
export function todayIn(timeZone=EXPIRY_TIME_ZONE,now=Date.now()){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone,calendar:'gregory',
  numberingSystem:'latn',year:'numeric',month:'2-digit',day:'2-digit'})
  .formatToParts(new Date(now)).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
 return parts.year+'-'+parts.month+'-'+parts.day;
}
/** Local hour (0–23) in the given zone; null for an unknown zone. */
export function hourIn(timeZone,now=Date.now()){
 try{
  const value=new Intl.DateTimeFormat('en-GB',{timeZone,hour:'2-digit',hourCycle:'h23'}).format(new Date(now));
  const hour=Number(value);return Number.isInteger(hour)&&hour>=0&&hour<24?hour:null;
 }catch{return null;}
}
export function validTimeZone(value){
 if(typeof value!=='string'||value.length<1||value.length>64||!/^[A-Za-z0-9_+\-/]+$/.test(value))return false;
 return hourIn(value)!==null;
}

/** Whole days from `today` to `expiresOn`: 0 = expires today, negative = expired. */
export function daysUntil(expiresOn,today){
 if(!parseIsoDate(expiresOn)||!parseIsoDate(today))return null;
 return dayNumber(expiresOn)-dayNumber(today);
}

/**
 * Validity colour: rosso = scaduto o entro 30 giorni, arancione = entro 90 giorni
 * (primo preavviso), verde = oltre 90 giorni, nessuna = documento senza scadenza.
 */
export function validityStatus(days){
 if(days===null||days===undefined)return {level:'none',label:'Senza scadenza'};
 if(days<0)return {level:'red',label:'Scaduto da '+(-days)+(days===-1?' giorno':' giorni')};
 if(days===0)return {level:'red',label:'Scade oggi'};
 if(days<=30)return {level:'red',label:'Scade tra '+days+(days===1?' giorno':' giorni')};
 if(days<=90)return {level:'orange',label:'Scade tra '+days+' giorni'};
 return {level:'green',label:'Valido · '+days+' giorni residui'};
}

/** Sanitised reminder offsets: integers 0–365, unique, descending; 0 (alla scadenza) is always kept. */
export function normalizeReminderDays(value){
 if(value===undefined||value===null)return [...DEFAULT_REMINDER_DAYS];
 if(!Array.isArray(value)||value.length>MAX_REMINDERS)throw invalid('Preavvisi non validi: massimo '+MAX_REMINDERS+'.');
 const out=new Set([0]);
 for(const day of value){
  if(!Number.isSafeInteger(day)||day<0||day>MAX_REMINDER_DAYS)throw invalid('Ogni preavviso deve essere fra 0 e 365 giorni.');
  out.add(day);
 }
 if(out.size>MAX_REMINDERS)throw invalid('Preavvisi non validi: massimo '+MAX_REMINDERS+'.');
 return [...out].sort((a,b)=>b-a);
}

/**
 * The single reminder step that applies today: the smallest offset >= days left.
 * Past days collapse into the current step (no backlog flood after downtime);
 * an expired document maps to 0 ("alla scadenza") exactly once per expiry date.
 */
export function currentThreshold(days,reminderDays=DEFAULT_REMINDER_DAYS){
 if(!Number.isInteger(days))return null;
 const steps=normalizeReminderDays([...reminderDays]);
 const eligible=steps.filter(step=>step>=days);
 return eligible.length?Math.min(...eligible):null;
}

/** Earliest of the document expiry and its per-category expiries (licence field 11). */
export function effectiveExpiry(record){
 const dates=[record?.expires_on,...(Array.isArray(record?.categories)?record.categories.map(c=>c?.expires_on):[])]
  .filter(d=>parseIsoDate(d));
 return dates.length?dates.sort()[0]:null;
}

export function summarize(records,today){
 const counts={red:0,orange:0,green:0,none:0,expired:0,total:0};
 let next=null;
 for(const record of Array.isArray(records)?records:[]){
  const expiry=record?.effective_expires_on??effectiveExpiry(record);
  const days=expiry?daysUntil(expiry,today):null;
  const {level}=validityStatus(days);
  counts[level]++;counts.total++;
  if(days!==null&&days<0)counts.expired++;
  if(days!==null&&(next===null||days<next.days))next={kind:record.kind,days,expires_on:expiry};
 }
 const level=counts.red?'red':counts.orange?'orange':counts.green?'green':'none';
 return {counts,next,level};
}

function invalid(message){return {status:400,message};}
function cleanText(value,max,{multiline=false,field='Testo'}={}){
 if(value===undefined||value===null||value==='')return null;
 if(typeof value!=='string')throw invalid(field+' non valido.');
 const text=(multiline?value.replace(/\r\n?/g,'\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g,' ')
  :value.replace(/[\u0000-\u001f\u007f]/g,' ')).trim();
 if(text.length>max)throw invalid(field+': massimo '+max+' caratteri.');
 return text||null;
}
function optionalDate(value,field){
 if(value===undefined||value===null||value==='')return null;
 const date=parseIsoDate(value);
 if(!date)throw invalid(field+' non valida.');
 return date;
}
function optionalId(value){
 if(value===undefined||value===null||value==='')return null;
 if(typeof value!=='string'||!UUID.test(value))throw invalid('Allegato non valido.');
 return value.toLowerCase();
}

/**
 * Validates a whole record coming from the browser. Returns the exact columns
 * to write, or throws {status:400,message}. `today` bounds the issue date.
 */
export function validateRecordInput(input,today){
 if(!input||typeof input!=='object'||Array.isArray(input))throw invalid('Dati documento non validi.');
 const kind=input.kind;
 if(!KIND_SET.has(kind))throw invalid('Tipo di documento non valido.');
 const label=cleanText(input.label,80,{field:'Nome'});
 if(kind==='personalizzato'&&!label)throw invalid('Indica il nome del documento personalizzato.');
 let number=cleanText(input.document_number,40,{field:'Numero documento'});
 if(number){
  number=number.toUpperCase().replace(/\s+/g,' ');
  if(!/^[A-Z0-9][A-Z0-9 ./-]{0,39}$/.test(number))throw invalid('Numero documento: usa solo lettere, cifre, spazi, punto, trattino o barra.');
 }
 const issued=optionalDate(input.issued_on,'Data di rilascio');
 const expires=optionalDate(input.expires_on,'Data di scadenza');
 if(kind!=='personalizzato'&&!expires)throw invalid('Indica la data di scadenza.');
 if(issued&&today&&issued>addDays(today,1))throw invalid('La data di rilascio non può essere futura.');
 if(issued&&expires&&expires<issued)throw invalid('La scadenza precede la data di rilascio.');
 const allowed=CATEGORY_SETS[kind];
 const raw=input.categories===undefined||input.categories===null?[]:input.categories;
 if(!Array.isArray(raw)||raw.length>LICENSE_CATEGORIES.length)throw invalid('Categorie non valide.');
 const seen=new Set(),categories=[];
 for(const item of raw){
  const code=typeof item==='string'?item:item?.code;
  if(typeof code!=='string'||!allowed.has(code)||seen.has(code))throw invalid('Categoria non valida per questo documento.');
  seen.add(code);
  const catExpiry=kind==='patente'&&typeof item==='object'?optionalDate(item.expires_on,'Scadenza categoria '+code):null;
  if(catExpiry&&issued&&catExpiry<issued)throw invalid('La scadenza della categoria '+code+' precede il rilascio.');
  categories.push(kind==='patente'?{code,expires_on:catExpiry}:{code,expires_on:null});
 }
 if(['patente','cqc','adr'].includes(kind)&&!categories.length)throw invalid('Seleziona almeno una categoria.');
 const order=kind==='patente'?LICENSE_CATEGORIES:[...allowed];
 categories.sort((a,b)=>order.indexOf(a.code)-order.indexOf(b.code));
 const front=optionalId(input.front_document_id),back=optionalId(input.back_document_id);
 if(front&&back&&front===back)throw invalid('Fronte e retro devono essere file diversi.');
 if(back&&!front)throw invalid('Carica prima il fronte (o un PDF unico).');
 return {kind,label,document_number:number,categories,issued_on:issued,expires_on:expires,
  notes:cleanText(input.notes,1000,{multiline:true,field:'Note'}),
  front_document_id:front,back_document_id:back,
  reminder_days:normalizeReminderDays(input.reminder_days)};
}

/**
 * A renewal must move the effective expiry forward: otherwise it is an edit,
 * and the notification cycle would not restart.
 */
export function validateRenewal(previous,next){
 const before=effectiveExpiry(previous),after=effectiveExpiry(next);
 if(!after)throw invalid('Il rinnovo richiede una nuova data di scadenza.');
 if(before&&after<=before)throw invalid('La nuova scadenza deve essere successiva a quella attuale ('+before+').');
 return {previous_expires_on:before,new_expires_on:after};
}

/** Fixed, non-identifying push text: never document type, number, name or date. */
export function expiryPushPayload(localDate){
 if(!parseIsoDate(localDate))throw TypeError('Invalid push date');
 return JSON.stringify({kind:'doc_expiry',date:localDate});
}
