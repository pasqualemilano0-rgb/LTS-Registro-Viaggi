/** Smart Scadenze: una data per gruppo di categorie, nessuna ripetizione. Puro, senza rete. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as R from '../documenti/expiry-rules.mjs';
import * as X from '../shared/document-expiry.mjs';

test('i gruppi coprono ogni categoria di patente esattamente una volta',()=>{
 const all=R.LICENSE_GROUPS.flatMap(g=>g.codes);
 assert.deepEqual([...all].sort(),[...X.LICENSE_CATEGORIES].sort());
 assert.equal(new Set(all).size,all.length);
 assert.equal(R.groupOf('CE').id,'c');assert.equal(R.groupOf('BE').id,'ab');assert.equal(R.groupOf('DE').id,'d');
});

test('record vecchi con la stessa data ripetuta: nessuna data di gruppo, nessuna eccezione',()=>{
 const cats=['A1','A','B','BE','C','CE'].map(code=>({code,expires_on:'2030-06-05'}));
 const {groups,overrides}=R.licenseDatesFromRecord(cats,'2030-06-05');
 assert.deepEqual(groups,{ab:null,c:null,d:null});
 assert.equal(overrides.size,0);
 const saved=R.licenseCategoriesToSave(cats.map(c=>c.code),groups,overrides,'2030-06-05');
 assert.ok(saved.every(c=>c.expires_on===null),'segue la scadenza del documento');
 assert.equal(X.effectiveExpiry({expires_on:'2030-06-05',categories:saved}),X.effectiveExpiry({expires_on:'2030-06-05',categories:cats}));
});

test('un gruppo con una data diversa si inserisce una volta sola',()=>{
 const saved=R.licenseCategoriesToSave(['B','BE','C','CE'],{ab:null,c:'2027-01-20',d:null},new Map(),'2033-03-14');
 assert.deepEqual(saved,[{code:'B',expires_on:null},{code:'BE',expires_on:null},{code:'C',expires_on:'2027-01-20'},{code:'CE',expires_on:'2027-01-20'}]);
 const back=R.licenseDatesFromRecord(saved,'2033-03-14');
 assert.deepEqual(back.groups,{ab:null,c:'2027-01-20',d:null});
 assert.equal(back.overrides.size,0);
 const valid=X.validateRecordInput({kind:'patente',expires_on:'2033-03-14',categories:saved},'2026-12-02');
 assert.equal(X.effectiveExpiry(valid),'2027-01-20');
});

test('eccezione per singola categoria conservata, il resto del gruppo segue',()=>{
 const cats=[{code:'C',expires_on:'2027-01-20'},{code:'CE',expires_on:'2027-01-20'},{code:'C1',expires_on:'2026-12-31'}];
 const {groups,overrides}=R.licenseDatesFromRecord(cats,'2030-06-05');
 assert.equal(groups.c,'2027-01-20');
 assert.deepEqual([...overrides],[['C1','2026-12-31']]);
 assert.deepEqual(R.licenseCategoriesToSave(['C1','C','CE'],groups,overrides,'2030-06-05'),
  [{code:'C1',expires_on:'2026-12-31'},{code:'C',expires_on:'2027-01-20'},{code:'CE',expires_on:'2027-01-20'}]);
});

test('una data uguale alla scadenza del documento non viene ripetuta',()=>{
 assert.deepEqual(R.licenseCategoriesToSave(['B'],{ab:'2030-06-05'},new Map([['B','2030-06-05']]),'2030-06-05'),[{code:'B',expires_on:null}]);
});

test('scadenza mostrata: patente eredita dal documento, CQC/ADR restano senza data propria',()=>{
 assert.equal(R.categoryExpiry('patente',{code:'B',expires_on:null},'2030-06-05'),'2030-06-05');
 assert.equal(R.categoryExpiry('patente',{code:'C',expires_on:'2027-01-20'},'2030-06-05'),'2027-01-20');
 assert.equal(R.categoryExpiry('cqc',{code:'merci',expires_on:null},'2027-11-23'),null);
});

test('regole e preavvisi suggeriti per ogni tipo di documento',()=>{
 for(const [kind] of X.KINDS)assert.equal(typeof R.KIND_RULES[kind],'string',kind);
 assert.match(R.KIND_RULES.cqc,/35 ore/);assert.match(R.KIND_RULES.cqc,/scadenza è una sola/);
 assert.match(R.KIND_RULES.tachigrafo,/15 giorni lavorativi/);
 assert.match(R.KIND_RULES.adr,/una sola scadenza/);
 for(const days of Object.values(R.KIND_EXTRA_REMINDERS))
  assert.deepEqual(X.normalizeReminderDays([...X.DEFAULT_REMINDER_DAYS,...days]).slice(0,days.length),[...days].sort((a,b)=>b-a));
});

test('editor: nessuna data per singola categoria obbligatoria, niente HTML dai dati',()=>{
 const ui=readFileSync(new URL('../documenti/personal-expiry.mjs',import.meta.url),'utf8');
 assert.match(ui,/import \* as R from '\.\/expiry-rules\.mjs'/);
 assert.match(ui,/R\.licenseCategoriesToSave\(/);
 assert.match(ui,/Stessa scadenza della patente/);
 assert.doesNotMatch(ui,/catState/);
 assert.doesNotMatch(ui,/innerHTML|outerHTML|insertAdjacentHTML/);
});
