/**
 * LTS Smart Scadenze – regole italiane di durata e rinnovo (solo browser, puro).
 * Serve a non far inserire la stessa data più volte: le categorie seguono la
 * scadenza del documento e, per la patente, si indica al massimo una data per
 * gruppo (AM–BE, C, D) come accade nella colonna 11 del retro.
 * Il server riceve lo stesso formato di sempre: {code, expires_on|null}, dove
 * null significa «segue la scadenza del documento» (effectiveExpiry invariata).
 * Fonti: art. 126 C.d.S.; Circ. MIT 29/10/2019 prot. 33471 (scadenza al
 * compleanno per AM–BE); D.Lgs. 286/2005 (CQC); Reg. UE 165/2014 (carta
 * tachigrafica); ADR 8.2.2.8 (certificato di formazione).
 * I testi sono indicativi: fa fede la data stampata sul documento.
 */

export const LICENSE_GROUPS=Object.freeze([
 Object.freeze({id:'ab',label:'Moto e auto',codes:Object.freeze(['AM','A1','A2','A','B1','B','BE']),
  rule:'10 anni fino a 50 anni d’età, poi 5 anni; 3 anni dai 70 e 2 anni dagli 80. Scade nel giorno del compleanno.'}),
 Object.freeze({id:'c',label:'Autocarri',codes:Object.freeze(['C1','C1E','C','CE']),
  rule:'5 anni fino a 65 anni d’età, poi 2 anni con visita in commissione medica locale.'}),
 Object.freeze({id:'d',label:'Autobus',codes:Object.freeze(['D1','D1E','D','DE']),
  rule:'5 anni; 3 anni dai 70 anni d’età.'})
]);

/** Regola e consiglio di rinnovo per tipo di documento (mostrati nell’editor). */
export const KIND_RULES=Object.freeze({
 patente:'Inserisci la scadenza del fronte (campo 4b): tutte le categorie la seguono. Indica una data diversa solo se sul retro (colonna 11) un gruppo di categorie scade in un altro giorno. Il rinnovo richiede la visita medica e vale per tutte le categorie.',
 cqc:'Vale 5 anni, indipendentemente dalla patente. Si rinnova con il corso di formazione periodica di 35 ore, da concludere prima della scadenza. Con merci e persone la scadenza è una sola: il rinnovo di una rinnova anche l’altra.',
 tachigrafo:'Vale 5 anni. Chiedi la nuova carta alla Camera di commercio almeno 15 giorni lavorativi prima della scadenza.',
 adr:'Il certificato ha una sola scadenza per tutte le specializzazioni (base, cisterne, classi). Vale 5 anni: con il corso di aggiornamento nei 12 mesi prima della scadenza la nuova validità parte dalla vecchia scadenza.',
 personalizzato:''
});

/** Preavvisi in più suggeriti alla creazione, per avere il tempo di rinnovare. */
export const KIND_EXTRA_REMINDERS=Object.freeze({cqc:Object.freeze([180]),adr:Object.freeze([365])});

export function groupOf(code){return LICENSE_GROUPS.find(g=>g.codes.includes(code))||null;}

const isDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * Da un record salvato allo stato dell’editor:
 *  groups: {ab|c|d: data del gruppo o null (= uguale al documento)}
 *  overrides: Map codice → data, solo per le categorie che differiscono dal loro gruppo.
 * Accetta anche i record vecchi con la stessa data ripetuta su ogni categoria.
 */
export function licenseDatesFromRecord(categories,expiresOn){
 const groups={},overrides=new Map();
 const list=Array.isArray(categories)?categories:[];
 for(const group of LICENSE_GROUPS){
  const own=list.filter(c=>group.codes.includes(c?.code));
  if(!own.length){groups[group.id]=null;continue;}
  const effective=own.map(c=>isDate(c.expires_on)?c.expires_on:(expiresOn||null));
  const counts=new Map();
  for(const d of effective)counts.set(d,(counts.get(d)||0)+1);
  // Data più frequente del gruppo; a parità vince quella del documento.
  let best=null,bestCount=-1;
  for(const [d,n] of counts)if(n>bestCount||(n===bestCount&&d===(expiresOn||null))){best=d;bestCount=n;}
  groups[group.id]=best&&best!==expiresOn?best:null;
  own.forEach((c,i)=>{if(effective[i]!==best&&effective[i])overrides.set(c.code,effective[i]);});
 }
 return {groups,overrides};
}

/**
 * Dallo stato dell’editor alle categorie da salvare: una categoria che segue la
 * scadenza del documento viene salvata senza data (null), così non va ripetuta.
 */
export function licenseCategoriesToSave(codes,groups,overrides,expiresOn){
 return [...codes].map(code=>{
  const group=groupOf(code);
  const date=(overrides&&overrides.get(code))||(group&&groups?.[group.id])||null;
  return {code,expires_on:date&&date!==expiresOn?date:null};
 });
}

/** Scadenza mostrata per una categoria: la sua, o quella del documento. */
export function categoryExpiry(kind,category,expiresOn){
 if(isDate(category?.expires_on))return category.expires_on;
 return kind==='patente'&&isDate(expiresOn)?expiresOn:null;
}
