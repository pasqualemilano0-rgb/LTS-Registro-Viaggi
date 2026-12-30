import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {combinedTripCustomerChoices,filterTripCustomerChoices,suggestTripCustomerChoices,uniqueTripCity} from '../shared/trip-customer-choices.mjs';

const rows=[
 {name:'ACETIFICIO ANDREA MILANO SRL',city:'ACERRA',address:'VIA DELLE INDUSTRIE'},
 {name:'ACETIFICIO ANDREA MILANO SRL',city:'SAN GIOVANNI A TEDUCCIO'},
 {name:'ACTION FERENTINO - CENTRO LOGISTICO',city:'FERENTINO'},
 {name:'AGRILOGISTICA SRL',city:'NOLA'},
 {name:'FERRAMENTA FELICE',city:'ACERRA'},
 {name:'FONDERIA SUD',city:'NAPOLI'},
 {name:'FRATELLI ROSSI SRL',city:'CASERTA'},
 {name:'ALFA FERRARI SRL',city:'NAPOLI'}
];

test('typing F never suggests clients starting A just because F appears inside name or city',()=>{
 const matches=filterTripCustomerChoices(rows,'F');
 assert.deepEqual(matches.map(c=>c.name),['FERRAMENTA FELICE','FONDERIA SUD','FRATELLI ROSSI SRL']);
 assert.ok(matches.every(c=>c.name.startsWith('F')));
});
test('typing a letter filters alphabetically and supports accented names',()=>{
 const names=[{name:'ÈLITE PORTI'},{name:'ECO TRASPORTI'},{name:'FERROVIE'},{name:'ÀNGELI GROUP'}];
 assert.deepEqual(filterTripCustomerChoices(names,'e').map(c=>c.name),['ECO TRASPORTI','ÈLITE PORTI']);
 assert.deepEqual(filterTripCustomerChoices(names,'a').map(c=>c.name),['ÀNGELI GROUP']);
 assert.deepEqual(filterTripCustomerChoices(names,'zz'),[]);
});
test('typing a longer term can match the beginning of any name word, but never an arbitrary substring',()=>{
 assert.deepEqual(filterTripCustomerChoices(rows,'MIL').map(c=>c.name),[
  'ACETIFICIO ANDREA MILANO SRL','ACETIFICIO ANDREA MILANO SRL']);
 assert.deepEqual(filterTripCustomerChoices(rows,'FER').map(c=>c.name),[
  'FERRAMENTA FELICE','ACTION FERENTINO - CENTRO LOGISTICO','ALFA FERRARI SRL']);
 assert.deepEqual(filterTripCustomerChoices(rows,'AR').map(c=>c.name),[]);
 assert.deepEqual(filterTripCustomerChoices(rows,'ANDREA MI').map(c=>c.name),[
  'ACETIFICIO ANDREA MILANO SRL','ACETIFICIO ANDREA MILANO SRL']);
});
test('name-first ranking, city-preserving duplicates and result cap',()=>{
 const merged=combinedTripCustomerChoices({shared:rows});
 assert.equal(merged.filter(c=>c.name==='ACETIFICIO ANDREA MILANO SRL').length,2);
 assert.equal(filterTripCustomerChoices(merged,'F',2).length,2);
 assert.equal(filterTripCustomerChoices(merged,'F',100)[0].name,'FERRAMENTA FELICE');
 assert.deepEqual(filterTripCustomerChoices(rows,''),[]);
 assert.deepEqual(filterTripCustomerChoices(null,'F'),[]);
 const ranked=filterTripCustomerChoices([...rows,{name:'FERRO NORD',city:'TORINO'}],'FER');
 assert.deepEqual(ranked.map(c=>c.name),['FERRAMENTA FELICE','FERRO NORD','ACTION FERENTINO - CENTRO LOGISTICO','ALFA FERRARI SRL']);
});
test('input suggestions call dedicated matcher; customer directory still uses full-field search',()=>{
 const app=readFileSync(new URL('../app.mjs',import.meta.url),'utf8');
 assert.match(app,/choices=suggestTripCustomerChoices\(all,query,12\)/);
 assert.doesNotMatch(app,/choices=filterSharedCustomers\(all,query\)/);
 assert.match(app,/const found=filterSharedCustomers\(directory.shared,companyCustomerSearch\)/);
});
test('one-letter strict prefix, most-used personal history before alphabetic order and exact name still first',()=>{
 const customers=[{name:'G ALFA DEMO',city:'NAPOLI'},{name:'G ZETA DEMO',city:'SALERNO'},{name:'B GIORGIO',city:'GENOVA'}];
 const trips=Array.from({length:5},(_,i)=>({id:'V'+i,client:'G ZETA DEMO',city:'SALERNO',date:'2026-12-2'+i}));
 const all=combinedTripCustomerChoices({personal:customers,trips});
 assert.deepEqual(suggestTripCustomerChoices(all,'G').map(x=>x.name),['G ZETA DEMO','G ALFA DEMO']);
 assert.equal(suggestTripCustomerChoices(all,'G ALFA')[0].name,'G ALFA DEMO');
 assert.equal(suggestTripCustomerChoices(all,'')[0].name,'G ZETA DEMO');
 assert.equal(suggestTripCustomerChoices(all,'').length,1);
});
test('second pickup counts, same customer-city in both pickups counts once per trip',()=>{
 const all=combinedTripCustomerChoices({trips:[{client:'DEMO',city:'NAPOLI',secondClient:'DEMO',secondCity:'NAPOLI',date:'2026-12-21'},{client:'ALTRO',city:'CASERTA',secondClient:'DEMO',secondCity:'SALERNO',date:'2026-12-22'}]});
 assert.equal(all.find(x=>x.name==='DEMO'&&x.city==='NAPOLI').usageCount,1);
 assert.equal(all.find(x=>x.name==='DEMO'&&x.city==='SALERNO').usageCount,1);
 assert.equal(suggestTripCustomerChoices(all,'DEMO')[0].city,'SALERNO');
});
test('third and later pickups are searchable and repeated customer-site counts once per trip',()=>{
 const all=combinedTripCustomerChoices({trips:[{client:'DEMO',city:'NAPOLI',secondClient:'ALTRO',secondCity:'CASERTA',extraPickups:[{id:'p3',client:'TERZO DEMO',city:'SALERNO'},{id:'p4',client:'DEMO',city:'NAPOLI'},{id:'p5',client:'TERZO DEMO',city:'SALERNO'}],date:'2026-12-30'}]});
 assert.equal(all.find(x=>x.name==='DEMO').usageCount,1);
 assert.equal(all.find(x=>x.name==='TERZO DEMO').usageCount,1);
 assert.equal(suggestTripCustomerChoices(all,'TERZ')[0].city,'SALERNO');
});
test('name + city filters multi-site, single city alone cannot suggest unrelated clients; abbreviations',()=>{
 const all=combinedTripCustomerChoices({shared:[{name:'G. R. S. DEMO',city:'NAPOLI'},{name:'GAMMA DEMO',city:'NAPOLI'},{name:'GAMMA DEMO',city:'CASERTA'},{name:'ALFA DEMO',city:'NAPOLI'}]});
 assert.equal(suggestTripCustomerChoices(all,'GRS')[0].name,'G. R. S. DEMO');
 assert.deepEqual(suggestTripCustomerChoices(all,'GAMMA CAS').map(x=>x.city),['CASERTA']);
 assert.deepEqual(suggestTripCustomerChoices(all,'NAP'),[]);
});
test('typo fallback only when no exact name matches, no fuzzy suggestions for short input',()=>{
 const a=[{name:'GAMMA DEMO',city:'NAPOLI'},{name:'GAMMALOG DEMO',city:'CASERTA'}];
 assert.equal(suggestTripCustomerChoices(a,'GMAMA')[0].matchKind,'simile');
 assert.equal(suggestTripCustomerChoices(a,'GAMMA')[0].matchKind,undefined);
 assert.deepEqual(suggestTripCustomerChoices(a,'GAZ'),[]);
});
test('tariff identity not collapsed by fuzzy key; same city different street is explicitly ambiguous',()=>{
 const all=combinedTripCustomerChoices({personal:[{name:'ACME S.R.L.',city:'NAPOLI',address:'VIA ROMA 1'}],shared:[{name:'ACME S.R.L.',city:'NAPOLI',address:'VIA ROMA 2'},{name:'ACME SRL',city:'NAPOLI',address:'VIA ROMA 3'}]});
 assert.equal(all.length,2);
 const ambiguous=all.find(x=>x.name==='ACME S.R.L.');assert.equal(ambiguous.addressConflict,true);assert.equal(ambiguous.address,'');
 assert.equal(ambiguous.fromCompany,true);
});
test('autofill locality only for unique canonical choice',()=>{
 assert.equal(uniqueTripCity(['Napoli','NAPOLI']),'Napoli');
 assert.equal(uniqueTripCity(['NAPOLI','CASERTA']),'');
 assert.equal(uniqueTripCity([]),'');
});
test('fuzzy fallback bounded and tolerant of empty records',()=>{
 assert.deepEqual(suggestTripCustomerChoices([null,{name:'CLIENTE DEMO'}],'X'.repeat(500)),[]);
 assert.deepEqual(suggestTripCustomerChoices([null],'CLIENTE NAPOLI'),[]);
});
test('new helper exports are imported with the release version, so WebKit cannot reuse the previous module after an update',()=>{
 const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
 const release=read('sw.js').match(/CACHE = PREFIX \+ '([^']+)'/)[1],url='shared/trip-customer-choices.mjs?v=';
 const version=read('app.mjs').split(url)[1].split("'")[0];
 assert.match(version,/^\d{8}-[a-z0-9-]+$/);assert.ok(release>=version);
 for(const page of ['index.html','shell.html','viaggi/index.html'])assert.ok(read(page).includes(url+version),page);
});
