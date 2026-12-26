import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateEquity,parseEquityGoal} from '../amministratore/report-equity-model.mjs';
const d=(id,cents,trips,days,extra={})=>({id,name:'Autista '+id,active:true,trips,days,totalCents:cents,missingTariffCount:0,...extra});
const rows=[d('a',93000,20,19),d('b',61000,15,12),d('c',48000,10,10,{missingTariffCount:2}),d('d',0,0,0),d('e',90000,18,17,{active:false})];
const input=(drivers=rows,args={})=>({drivers,summary:{trips:drivers.reduce((s,d)=>s+d.trips,0),knownTotalCents:drivers.reduce((s,d)=>s+d.totalCents,0),missingTariffCount:drivers.reduce((s,d)=>s+d.missingTariffCount,0)},incompleteArchives:0,...args});
test('equità mensile usa solo attivi con viaggi e tariffa completa; nessun zero inventato',()=>{
 const original=JSON.stringify(rows),r=calculateEquity(input());assert.equal(JSON.stringify(rows),original);
 assert.equal(r.referenceCents,77000);assert.equal(r.belowCount,1);assert.equal(r.spreadCents,32000);assert.equal(r.totalDrivers,5);assert.equal(r.comparableCount,2);
 assert.deepEqual(r.rows.filter(x=>x.comparable).map(x=>[x.id,x.deltaCents]),[['a',16000],['b',-16000]]);
 assert.equal(r.rows.find(x=>x.id==='c').reason,'partial');
 assert.equal(r.rows.find(x=>x.id==='d').totalCents,null);
 assert.equal(r.rows.find(x=>x.id==='e').deltaCents,null);
});
test('confronto giornaliero usa date con viaggi, non calendario o assenze presunte',()=>{
 const r=calculateEquity(input(rows,{metric:'daily',useGoal:true,goalCents:99000}));
 assert.equal(r.referenceType,'mean');assert.equal(r.referenceCents,4989);
 assert.deepEqual(r.rows.filter(x=>x.comparable).map(x=>[x.id,x.valueCents]),[['b',5083],['a',4895]]);
 assert.equal(r.rows.find(x=>x.id==='c').dailyCents,null);
});
test('importi incompleti visibili e non confrontabili; archivio illeggibile sospende riferimento',()=>{
 const r=calculateEquity(input(rows,{incompleteArchives:1}));
 assert.equal(r.reason,'archives');assert.equal(r.referenceCents,null);assert.equal(r.belowCount,null);assert(r.rows.every(x=>x.deltaCents===null));assert.equal(r.rows.length,5);
});
test('filtri individuali e temporanei oppure dati stale non espongono righe confronto',()=>{
 assert.deepEqual(calculateEquity(input(rows,{wholeMonth:false})).rows,[]);
 assert.equal(calculateEquity(input(rows,{stale:true})).reason,'stale');
 assert.deepEqual(calculateEquity(input(rows,{stale:true})).rows,[]);
});
test('aggregati incoerenti, id duplicati e campi sconosciuti sospendono il confronto',()=>{
 const a=input();a.summary.knownTotalCents++;
 assert.equal(calculateEquity(a).reason,'incomplete');
 assert.equal(calculateEquity(input([rows[0],rows[0]])).reason,'incomplete');
 const bad={...rows[0]};delete bad.missingTariffCount;
 assert.equal(calculateEquity(input([bad])).reason,'incomplete');
 assert.equal(calculateEquity(input([d('z',1000,1,0)])).reason,'incomplete');
});
test('obiettivo esatto in centesimi e non persiste/ricalcola tariffe',()=>{
 for(const [text,output] of [['900',90000],['900,55',90055],['0.01',1],['0',0],['900.5',90050],['',null],['1e3',null],['-5',null],['0.005',null],['100000',null]])assert.equal(parseEquityGoal(text),output,text);
 assert.equal(calculateEquity(input(rows,{useGoal:true,goalCents:90000})).referenceCents,90000);
 const bad=calculateEquity(input(rows,{useGoal:true,goalCents:null}));assert.equal(bad.reason,'invalid-goal');assert.equal(bad.referenceCents,null);assert.equal(bad.belowCount,null);
});
test('nessun dato / soli parziali: no confronto, nessuna somma fittizia',()=>{
 assert.equal(calculateEquity(input([])).reason,'no-comparable');
 const partial=calculateEquity(input([rows[2]]));assert.equal(partial.referenceCents,null);assert.equal(partial.rows[0].totalCents,48000);assert.equal(partial.rows[0].deltaCents,null);
});
