import test from 'node:test';
import assert from 'node:assert/strict';
import * as reference from '../shared/domain.mjs';
import {buildTripAmountContext,tripAmounts,linkedCustomerTripCount,saturdayAllowanceStatus} from '../amministratore/admin-pickups.mjs';
const date='2026-12-05';
const fixture=(id,second=true,flat=false,more=[])=>({id,date,createdAt:'2026-12-05T0'+id.slice(-1)+':00:00Z',client:'CLIENTE A',city:'NAPOLI',fareCents:1500,secondClient:second?'CLIENTE B':'',secondCity:second?'SALERNO':'',secondFareCents:second?2000:null,sumPickupFares:second&&!flat,extraPickups:more,services:['sabatoTrasferta','adr'],extraCents:{sabatoTrasferta:600,adr:300}});
test('Admin amount adapter matches recorded V1/V2, 400 deterministic three-trip scenarios',()=>{
 let verified=0;
 for(let i=0;i<400;i++){
  const more=Array.from({length:i%19},(_,j)=>({id:'P'+j,client:'DEMO '+j,city:'NOLA',fareCents:(i+j)%7===0?null:((i+j)%5)*1000}));
  const trips=[fixture('T1',true,i%3===0,more),fixture('T2',true,i%4===0,more.slice(0,2)),fixture('T3',false,false,[])];
  const snapshot=JSON.stringify(trips),context=buildTripAmountContext(trips);
  const ref=reference.MULTIPICKUP_SCHEMA_VERSION===2?reference.buildTripAmountContext(trips):null;
  for(let n=0;n<trips.length;n++){
   const t=trips[n],sum=t.secondCity&&t.sumPickupFares!==false;
   const pickup=1500+(sum?2000+t.extraPickups.reduce((a,p)=>a+(p.fareCents??0),0):0);
   const other=300+(n===0?600:0);
   const expected={pickupCents:pickup,extraCents:other,totalCents:pickup+other,missingTariff:Boolean(sum&&t.extraPickups.some(p=>p.fareCents==null))};
   assert.deepEqual(tripAmounts(t,context),expected);
   if(ref)assert.deepEqual(tripAmounts(t,context),reference.tripAmounts(t,ref));
   assert.equal(saturdayAllowanceStatus(t,context).status,n===0?'applied':'included');
   assert.equal(tripAmounts(t).totalCents,pickup+900);
   verified++;
  }
  assert.equal(JSON.stringify(trips),snapshot);
 }
 assert.equal(verified,1200);
});
test('linked customer matches exact city once even if two pickups mention the same site',()=>{
 const t=fixture('T1',true,false,[{id:'P3',client:'DEMO C',city:'NOLA',fareCents:0},{id:'P4',client:'DEMO C',city:'NOLA',fareCents:1000}]);
 assert.equal(linkedCustomerTripCount({trips:[t]},{name:'demo c',city:'nola'}),1);
 assert.equal(linkedCustomerTripCount({trips:[t]},{name:'demo c',city:'POMPEI'}),0);
 assert.equal(linkedCustomerTripCount({trips:[t]},{name:'demo c',city:''}),0);
});
test('invalid extra fares and excess pickups are rejected, flat mode does not double count',()=>{
 const t=fixture('T1',true,false,[{fareCents:-1}]);assert.throws(()=>tripAmounts(t),/importo non valido/);
 assert.throws(()=>tripAmounts({...t,extraPickups:Array.from({length:19},()=>({fareCents:0}))}),/Elenco/);
 assert.equal(tripAmounts({...t,sumPickupFares:false}).totalCents,2400);
});
