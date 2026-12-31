/** Admin-only Multipresa read model. Keep the legacy driver and server domain
 * independent; derive amounts from recorded snapshots, never from current tariffs. */
import {buildTripAmountContext as baseContext,tripAmounts as baseAmounts,normalizeText,MAX_CENTS} from '../shared/domain.mjs';
export {SERVICES,ACTIVE_SERVICES,formatMoney,toCents,saturdayAllowanceStatus} from '../shared/domain.mjs';

// The public domain already supports extra pickups; the private legacy domain
// does not. Strip them for the baseline then add the exact recorded extra fares
// once, regardless of which compatible domain is loaded.
function legacyView(trip){return Array.isArray(trip.extraPickups)&&trip.extraPickups.length?{...trip,extraPickups:[]}:trip;}
function addPickups(base,trip){
 if(!trip.secondCity||trip.sumPickupFares===false||!Array.isArray(trip.extraPickups)||!trip.extraPickups.length)return {...base};
 if(trip.extraPickups.length>18)throw Error('Elenco prese non valido.');
 let added=0,missing=Boolean(base.missingTariff);
 for(const pickup of trip.extraPickups){
  const n=pickup?.fareCents;
  if(n===null||n===undefined){missing=true;continue;}
  if(!Number.isSafeInteger(n)||n<0||n>MAX_CENTS)throw Error('Trasferta presa: importo non valido.');
  added+=n;
 }
 const pickupCents=base.pickupCents+added,totalCents=base.totalCents+added;
 if(!Number.isSafeInteger(totalCents))throw Error('Totale troppo elevato.');
 return {...base,pickupCents,totalCents,missingTariff:missing};
}
export function buildTripAmountContext(stateOrTrips){
 const trips=Array.isArray(stateOrTrips)?stateOrTrips:stateOrTrips.trips;
 const context=baseContext(trips.map(legacyView));
 for(const trip of trips){
  const id=String(trip.id);
  context.amountsByTripId.set(id,addPickups(context.amountsByTripId.get(id),trip));
 }
 return context;
}
export function tripAmounts(trip,context=null){
 const recorded=context?.amountsByTripId.get(String(trip.id));
 return recorded?{...recorded}:addPickups(baseAmounts(legacyView(trip)),trip);
}
/** Link exactly the customer's name and locality, across every pickup. */
export function linkedCustomerTripCount(state,customer){
 if(!customer||!normalizeText(customer.name)||!normalizeText(customer.city))return 0;
 const name=normalizeText(customer.name),city=normalizeText(customer.city);
 return (Array.isArray(state?.trips)?state.trips:[]).filter(t=>
  (normalizeText(t.client)===name&&normalizeText(t.city)===city)||
  (normalizeText(t.secondClient)===name&&normalizeText(t.secondCity)===city)||
  (Array.isArray(t.extraPickups)&&t.extraPickups.some(p=>normalizeText(p.client)===name&&normalizeText(p.city)===city))).length;
}
