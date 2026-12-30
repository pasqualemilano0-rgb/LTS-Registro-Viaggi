import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState,createTrip,validateState} from '../shared/domain.mjs';
import {mergeStates,mergeLinkedStates,SyncConflictError,resolveMergeStates} from '../shared/sync-merge.mjs';
import {describeBackupConflict} from '../shared/backup-conflict-details.mjs';
import {restoreTripEditorSnapshot,TRIP_DRAFT_VERSION} from '../shared/trip-editor-safety.mjs';
const state=()=>({...emptyState(),profile:{firstName:'QA',lastName:'TEST'},customers:[],tariffs:[]});
const customer=(phone='',id='c1')=>({id,name:'ACME QA',city:'NAPOLI',address:'',vat:'',phone});
const journey=(s)=>createTrip({id:'t1',date:'2026-12-22',container:'ABCD1234567',client:'ACME QA',city:'NAPOLI',services:[],note:'',adminNote:''},s);
const tripState=(s,t)=>validateState({...s,trips:[t]});
const route=t=>[t.client,t.city,t.fareCents];
const second=t=>[t.secondClient,t.secondCity,t.secondFareCents,t.sumPickupFares];

test('backup: preserve phone when only backup/on-device customer has it',()=>{
 const local={...state(),customers:[customer('081000111')]},remote={...state(),customers:[customer()]};
 assert.equal(mergeLinkedStates(local,remote).customers[0].phone,'081000111');
 assert.equal(mergeLinkedStates(remote,local).customers[0].phone,'081000111');
});
test('backup: conflicting phones require explicit choice and visible comparison',()=>{
 const local={...state(),customers:[customer('081000111')]},remote={...state(),customers:[customer('081000222')]};
 const key='customers[ACME QA].phone';
 assert.throws(()=>mergeLinkedStates(local,remote),e=>e instanceof SyncConflictError&&e.paths.includes(key));
 const d=describeBackupConflict(key,remote,local);
 assert.deepEqual([d.title,d.current,d.backup,d.allowBoth],['ACME QA · Telefono','081000222','081000111',false]);
 for(const [choice,expected] of [['local','081000111'],['remote','081000222']])
  assert.equal(mergeLinkedStates(local,remote,{choices:{[key]:choice}}).customers[0].phone,expected);
});
test('explicit same-name collision resolution retains nonempty phone',()=>{
 const b=state(), l={...b,customers:[customer('081000111','local')]}, r={...b,customers:[customer('','remote')]};
 assert.equal(resolveMergeStates(b,l,r,{prefer:'remote'}).customers[0].phone,'081000111');
});
test('backup: administrative notes are distinguishable, explicit selection preserves them',()=>{
 const s=state(),t=journey(s), current=tripState(s,{...t,adminNote:'NOTA A'}), imported=tripState(s,{...t,adminNote:'NOTA B'});
 assert.throws(()=>mergeLinkedStates(imported,current),SyncConflictError);
 const d=describeBackupConflict('trips[t1]',current,imported);
 assert.match(d.current,/Note amministrazione: NOTA A/);assert.match(d.backup,/Note amministrazione: NOTA B/);
 assert.equal(mergeLinkedStates(imported,current,{choices:{'trips[t1]':'local'}}).trips[0].adminNote,'NOTA B');
});
test('backup: second fare and single/double pickup modes are visible in conflict preview',()=>{
 const s=state(),t={...journey(s),secondClient:'BETA QA',secondCity:'ROMA',secondFareCents:3000,sumPickupFares:true};
 const current=tripState(s,t),incoming=tripState(s,{...t,sumPickupFares:false,secondFareCents:2000});
 const d=describeBackupConflict('trips[t1]',current,incoming);
 assert.match(d.current,/due tariffe/);assert.match(d.backup,/tariffa unica/);assert.notEqual(d.current,d.backup);
});
test('concurrent route edits: no hybrid client/city/fare; both explicit choices remain coherent',()=>{
 const s=state(),t={...journey(s),fareCents:5000};
 const b=tripState(s,t),l=tripState(s,{...t,client:'BETA QA',fareCents:5000,note:'LOCALE'}),r=tripState(s,{...t,city:'SALERNO',fareCents:7000,adminNote:'ONLINE'});
 assert.throws(()=>mergeStates(b,l,r),e=>e instanceof SyncConflictError&&['client','city','fareCents'].every(k=>e.paths.includes('trips[t1].'+k)));
 for(const [prefer,selected] of [['local',l],['remote',r]]){
  const merged=resolveMergeStates(b,l,r,{prefer}).trips[0];
  assert.deepEqual(route(merged),route(selected.trips[0]));
  assert.equal(merged.note,'LOCALE');assert.equal(merged.adminNote,'ONLINE');
 }
});
test('second pickup fields merge as a unit, independent first pickup/note still merge',()=>{
 const s=state(),t={...journey(s),fareCents:5000,secondClient:'BETA QA',secondCity:'ROMA',secondFareCents:3000,sumPickupFares:true};
 const b=tripState(s,t),l=tripState(s,{...t,secondClient:'GAMMA QA',secondFareCents:3000}),r=tripState(s,{...t,secondCity:'MILANO',secondFareCents:6000,sumPickupFares:false});
 assert.throws(()=>mergeStates(b,l,r),SyncConflictError);
 for(const [prefer,selected] of [['local',l],['remote',r]])assert.deepEqual(second(resolveMergeStates(b,l,r,{prefer}).trips[0]),second(selected.trips[0]));
 const local=tripState(s,{...t,city:'CASERTA',fareCents:5500,note:'NOTA'}),remote=tripState(s,{...t,secondCity:'MILANO',secondFareCents:6000});
 const merged=mergeStates(b,local,remote).trips[0];
 assert.deepEqual(route(merged),route(local.trips[0]));assert.deepEqual(second(merged),second(remote.trips[0]));assert.equal(merged.note,'NOTA');
});
test('identical pickup changes, deletion and price-only edits keep three-way semantics',()=>{
 const s=state(),t={...journey(s),fareCents:5000},b=tripState(s,t);
 const l=tripState(s,{...t,city:'CASERTA',fareCents:6000,note:'A'}),r=tripState(s,{...t,city:'CASERTA',fareCents:6000,adminNote:'B'});
 const merged=mergeStates(b,l,r).trips[0];
 assert.deepEqual(route(merged),route(l.trips[0]));assert.equal(merged.note,'A');assert.equal(merged.adminNote,'B');
 assert.equal(mergeStates(b,{...b,trips:[]},b).trips.length,0);
 const price=tripState(s,{...t,fareCents:5500}); assert.deepEqual(route(mergeStates(b,b,price).trips[0]),route(price.trips[0]));
});
test('scratchpad origin restored only for existing edit and exact boolean true',()=>{
 const t=journey(state()),snapshot={version:TRIP_DRAFT_VERSION,draft:t,editingId:t.id,editingBaseline:'base',editFromRegister:true};
 assert.equal(restoreTripEditorSnapshot(snapshot,[t]).editFromRegister,true);
 for(const source of [{...snapshot,editFromRegister:'true'},{...snapshot,editFromRegister:false},{...snapshot,editFromRegister:undefined},{...snapshot,editingId:null}])
  assert.equal(restoreTripEditorSnapshot(source,[t]).editFromRegister,false);
 assert.equal(restoreTripEditorSnapshot(snapshot,[]).editFromRegister,false);
});
