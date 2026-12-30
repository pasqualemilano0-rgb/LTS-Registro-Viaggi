import test from 'node:test';
import assert from 'node:assert/strict';
import {sctVoyageIdentity,resolveSctIdentity,exactSctSearch,isSctFeedRecent,evaluateSct,evaluateSctType} from '../porti/rules.mjs';
const a={vessel:'NAVE DEMO',voyage:'QA01',eta:'30/12/2026 06:00',closing:'30/12/2026 16:00',status:'PENDING',acceptance_dry:'CARGO ACCEPTED',acceptance_reef:'CARGO ACCEPTED'};
const b={...a,voyage:'QA02'};
const now=new Date('2026-12-28T15:40:00Z');
const feed={acquired_at:now.toISOString(),rows:[a]};
test('exact only, no fuzzy autoselection',()=>{
 assert.equal(exactSctSearch([a,b],'QA01'),0);assert.equal(exactSctSearch([a,b],'NAVE DEMO'),null);
 assert.equal(exactSctSearch([a],'NAVE'),null);assert.equal(exactSctSearch([a],'QA0'),null);
 assert.equal(exactSctSearch([a],' nave demo '),0);
});
test('same explicit vessel and voyage after reorder, ETA changes retained',()=>{
 const key=sctVoyageIdentity(a),changed={...a,eta:'31/12/2026 06:00'};
 assert.deepEqual(resolveSctIdentity([b,changed],key),{kind:'match',row:changed,index:1});
 assert.equal(resolveSctIdentity([b],key).kind,'not-found');
 assert.equal(resolveSctIdentity([changed,a],key).kind,'ambiguous');
 assert.equal(resolveSctIdentity([{...a,vessel:'NAVE DEMO II'}],key).kind,'not-found');
});
test('missing voyage and normalized punctuation never inferred',()=>{
 assert.equal(sctVoyageIdentity({...a,voyage:''}),null);
 assert.equal(exactSctSearch([{...a,voyage:''}],'NAVE DEMO'),null);
 assert.equal(resolveSctIdentity([{...a,voyage:'QA-01'}],sctVoyageIdentity(a)).kind,'not-found');
});
test('fallback and failed refresh cannot yield green',()=>{
 for(const info of [{refresh_failed:true},{mode:'github_verified_fallback'}]){
  assert.equal(isSctFeedRecent({...feed,...info},now),false);
  assert.equal(evaluateSct(a,{...feed,...info},now).kind,'unknown');
 }
});
test('dry/reefer, closed cutoff, staleness retain original safety',()=>{
 assert.equal(evaluateSct(a,feed,now).kind,'good');
 assert.equal(evaluateSct({...a,closing:'28/12/2026 16:00'},feed,now).kind,'bad');
 assert.equal(evaluateSct({...a,acceptance_reef:'CARGO NOT ACCEPTED'},feed,now).kind,'warn');
 assert.equal(evaluateSctType({...a,acceptance_reef:'CARGO NOT ACCEPTED'},feed,'reefer',now).kind,'bad');
 assert.equal(evaluateSct(a,feed,new Date('2026-12-28T17:20:00Z')).kind,'unknown');
});
