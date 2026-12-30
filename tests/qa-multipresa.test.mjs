import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState,createTrip,tripAmounts,validateState,validateTrip,exportBackup,importBackup,tripPickupRows,MAX_PICKUPS} from '../shared/domain.mjs';
import {restoreTripEditorSnapshot,TRIP_DRAFT_VERSION} from '../shared/trip-editor-safety.mjs';
import {quickTripFromRoute} from '../shared/quick-trip.mjs';
import {filterRegisterTrips} from '../shared/register-explorer.mjs';
import {reportRows} from '../shared/pdf.mjs';
import {mergeStates} from '../shared/sync-merge.mjs';
import {exportAndroidBackup} from '../shared/android-backup-export.mjs';
import {applyAdminRecordEdit} from '../shared/admin-record-operations.mjs';
const base=emptyState();
const draft={date:'2026-12-30',container:'TEST1234567',client:'A',city:'NAPOLI',secondClient:'B',secondCity:'CASERTA',second:true,sumPickupFares:true,extraPickups:[{id:'three',client:'C',city:'SALERNO'},{id:'four',client:'D',city:'AVELLINO'}],services:[]};
const tariffs=[['A','NAPOLI',1000],['B','CASERTA',2000],['C','SALERNO',3000],['D','AVELLINO',4000]].map(([client,city,cents],i)=>({id:String(i),client,city,cents,customerId:null}));
const trip=createTrip(draft,{...base,tariffs});
const state=validateState({...base,trips:[trip]});
for(const count of [3,4,5,10,20])test(`${count} pickups, a single trip, integer amounts`,()=>{
 const input={...draft,extraPickups:Array.from({length:count-2},(_,i)=>({id:String(i),client:'C',city:'SALERNO'}))};
 const t=createTrip(input,{...base,tariffs});assert.equal(tripPickupRows(t).length,count);assert.equal(tripAmounts(t).totalCents,3000+(count-2)*3000);
});
test('one fare only and all fares modes',()=>{assert.equal(tripAmounts(trip).totalCents,10000);assert.equal(tripAmounts({...trip,sumPickupFares:false}).totalCents,1000);});
test('unknown added tariff is partial, not silently zero',()=>{const t=createTrip(draft,{...base,tariffs:tariffs.slice(0,3)});assert.equal(tripAmounts(t).totalCents,6000);assert.equal(tripAmounts(t).missingTariff,true);assert.equal(tripAmounts({...t,sumPickupFares:false}).missingTariff,false);});
test('invalid list, duplicate id, empty locality, no second, over cap',()=>{
 for(const extraPickups of [null,{},[{id:'x',client:'C',city:''}],[{id:'x',client:'C',city:'NA'},{id:'x',client:'D',city:'SA'}],Array.from({length:MAX_PICKUPS-1},(_,i)=>({id:String(i),client:'C',city:'NA'}))])assert.equal(validateTrip({...draft,extraPickups}).valid,false);
 assert.equal(validateTrip({...draft,second:false,secondClient:'',secondCity:''}).valid,false);
});
test('JSON lossless, old Android export explicitly blocked',async()=>{assert.deepEqual(importBackup(exportBackup(state)),state);await assert.rejects(exportAndroidBackup(state),/solo due prese/);});
test('removing earlier row keeps later fare snapshot by id',()=>{const v=createTrip({...draft,extraPickups:[draft.extraPickups[1]]},base,trip);assert.equal(v.extraPickups[0].fareCents,4000);assert.equal(v.extraPickups[0].id,'four');});
test('scratchpad and repeat preserve route, do not copy money',()=>{const r=restoreTripEditorSnapshot({version:TRIP_DRAFT_VERSION,draft},[]);assert.deepEqual(r.draft.extraPickups,draft.extraPickups);assert.deepEqual(quickTripFromRoute(trip,trip.date).extraPickups,draft.extraPickups);});
test('register search and PDF row include all pickups',()=>{assert.equal(filterRegisterTrips([trip],{query:'AVELLINO'}).length,1);const row=reportRows(state,trip.date.slice(0,7))[0];assert.match(row[2],/4\. AVELLINO/);assert.match(row[3],/4\. D/);});
test('merge independent note and extra route, conflict on competing extra edits',()=>{const a=structuredClone(state),b=structuredClone(state);a.trips[0].note='NOTE';b.trips[0].extraPickups[0].city='ROMA';const r=mergeStates(state,a,b);assert.equal(r.trips[0].extraPickups[0].city,'ROMA');assert.equal(r.trips[0].note,'NOTE');a.trips[0].extraPickups[0].city='BARI';assert.throws(()=>mergeStates(state,a,b),/modificato/);});
test('admin patch validates and preserves snapshots',()=>{const r=applyAdminRecordEdit(state,{action:'update',category:'trip',id:trip.id,patch:{extraPickups:[{...trip.extraPickups[0],fareCents:3300},trip.extraPickups[1]]}});assert.equal(r.state.trips[0].extraPickups[0].fareCents,3300);assert.equal(tripAmounts(r.state.trips[0]).totalCents,10300);});

test('schema upgrades on first extra pickup and cannot downgrade after removal or merge',()=>{assert.equal(state.schemaVersion,2);const removed=validateState({...state,trips:[]});assert.equal(removed.schemaVersion,2);assert.equal(mergeStates(state,removed,structuredClone(state)).schemaVersion,2);});
