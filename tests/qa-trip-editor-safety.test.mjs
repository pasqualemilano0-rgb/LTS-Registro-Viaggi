import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {tripDraftHasWork,tripDraftHasContent,possibleTripDuplicate,restoreTripEditorSnapshot,TRIP_DRAFT_VERSION} from '../shared/trip-editor-safety.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const base={date:'2026-11-09',container:'',client:'',city:'',secondClient:'',secondCity:'',
 services:[],note:'',second:false,noteOpen:false,servicesOpen:false};

test('only meaningful edits trigger unsaved-work protections',()=>{
 assert.equal(tripDraftHasWork(base,null,'2026-11-09'),false);
 assert.equal(tripDraftHasWork({...base,noteOpen:true},null,'2026-11-09'),false);
 assert.equal(tripDraftHasWork({...base,client:' ACME '},null,'2026-11-09'),true);
 assert.equal(tripDraftHasWork({...base,date:'2026-11-08'},null,'2026-11-09'),true);
 assert.equal(tripDraftHasWork(base,'editing-1','2026-11-09'),true);
 assert.equal(tripDraftHasWork({...base,services:['preOrario']},null,'2026-11-09'),true);
 assert.equal(tripDraftHasWork({...base,second:true},null,'2026-11-09'),true);
 // After a successful save, same-day convenience must not cause a false prompt.
 assert.equal(tripDraftHasWork({...base,date:'2026-11-08'},null,'2026-11-08'),false);
});
test('warn on a same-day same-client same-route container, not legitimate different trips',()=>{
 const saved={id:'old-1',date:'2026-11-09',container:'MSDU1234567',client:'AZIENDA BETA',city:'NAPOLI'};
 const form={...base,date:saved.date,container:'MSDU123456.7',client:' azienda beta ',city:'napoli'};
 assert.equal(possibleTripDuplicate([saved],form).id,'old-1');
 assert.equal(possibleTripDuplicate([saved],form,'old-1'),null);
 assert.equal(possibleTripDuplicate([saved],{...form,date:'2026-11-10'}),null);
 assert.equal(possibleTripDuplicate([saved],{...form,city:'CASERTA'}),null);
 assert.equal(possibleTripDuplicate([saved],{...form,container:'MSDU1234568'}),null);
});
test('recover only whitelisted data; never inherit identity, prices or timestamps',()=>{
 const entry={version:TRIP_DRAFT_VERSION,draft:{...base,client:'TEST',note:'a'.repeat(2050),
  services:['preOrario','unknown','preOrario'],fareCents:99999,id:'unsafe',createdAt:'yesterday'},
  editingId:null,editingBaseline:null};
 const restored=restoreTripEditorSnapshot(entry,[]);
 assert.equal(restored.draft.note.length,2000);
 assert.deepEqual(restored.draft.services,['preOrario']);
 assert.equal(Object.hasOwn(restored.draft,'fareCents'),false);
 assert.equal(Object.hasOwn(restored.draft,'id'),false);
 assert.equal(restored.editingId,null);
 assert.equal(restoreTripEditorSnapshot({...entry,version:17},[]),null);
 assert.equal(restoreTripEditorSnapshot({...entry,draft:null},[]),null);
});
test('deleted edit is recovered as a new draft, existing edit keeps conflict fingerprint',()=>{
 const editing={version:TRIP_DRAFT_VERSION,draft:{...base,client:'TEST'},editingId:'trip-1',editingBaseline:'original'};
 const deleted=restoreTripEditorSnapshot(editing,[]);
 assert.equal(deleted.removedEdit,true);
 assert.equal(deleted.editingId,null);
 assert.equal(deleted.draft.client,'TEST');
 const existing=restoreTripEditorSnapshot(editing,[{id:'trip-1'}]);
 assert.equal(existing.removedEdit,false);
 assert.equal(existing.editingId,'trip-1');
 assert.equal(existing.editingBaseline,'original');
});
test('driver wiring: account-scoped IndexedDB scratchpad, visible sync and guarded navigation',()=>{
 const store=read('client-store.mjs'),app=read('app.mjs'),worker=read('sw.js');
 assert.match(store,/TRIP_EDITOR_DRAFT_PREFIX='trip-editor-v1:'/);
 assert.match(store,/accountOwner!==owner/);
 assert.match(store,/!account[.]isVerified\(\)/);
 assert.match(store,/transaction=db[.]transaction\('meta'/);
 assert.match(store,/export function readTripEditorDraft\(\)/);
 assert.match(store,/export function clearTripEditorDraft\(\)/);
 assert.match(app,/await recoverEditorScratchpad\(\)/);
 assert.match(app,/await store[.]clearTripEditorDraft\(\)/);
 assert.match(app,/function navigate\(next,\{keepDraft=false,fromHistory=false\}=\{\}\)/);
 assert.match(app,/if\(next!==tab&&tab==='insert'&&!keepDraft&&tripDraftHasWork\(draft,editingId,draftBaselineDate\)\)/);
 assert.match(app,/await saveEditorScratchpad\(\);navigate\(next,\{keepDraft:true\}\)/);
 assert.match(app,/if\(warnings[.]length\)confirmAction/);
 assert.match(app,/possibleTripDuplicate\(state[.]trips,draft,editingId\)/);
 assert.match(app,/missingEstimateTariffs/);
 assert.doesNotMatch(app,/trip-quick-route|Percorso abituale|Ripeti ultimo percorso/);
 assert.match(app,/class:'trip-repeat-action'/);
 assert.match(app,/on:\{click:\(\)=>repeatRoute\(trip\)\}/);
 assert.match(app,/class:'trip-estimate-breakdown'/);
 assert.match(app,/Prima presa/);
 assert.match(app,/Seconda presa/);
 assert.match(app,/err[.]pendingState&&attemptedTrip/);
 assert.match(app,/Viaggio salvato sul dispositivo/);
 assert.match(worker,/shared\/trip-editor-safety[.]mjs/);
 assert.doesNotMatch(app,/localStorage[.]setItem\('trip-editor-v1:/);
});

test('administrative-only draft remains meaningful and survives recovery',()=>{
 const draft={...base,adminNote:'Addebitare 2 ore',note:''};
 assert.equal(tripDraftHasWork(draft,null,base.date),true);
 const restored=restoreTripEditorSnapshot({version:TRIP_DRAFT_VERSION,draft},[]);
 assert.equal(restored.draft.adminNote,'Addebitare 2 ore');
 assert.equal(restored.draft.note,'');
});
test('administrative notes are distinct and visible in the trip card and editor',()=>{
 const app=read('app.mjs'),css=read('app.css');
 assert.ok(app.includes('noteOpen:focusNote||Boolean(trip.note||trip.adminNote)'));
 assert.ok(app.includes("if(firstKey==='note'||firstKey==='adminNote')"));
 assert.ok(app.includes("class:'trip-note-summary trip-admin-note-summary'"));
 assert.ok(app.includes("el('span',{class:'trip-note-text'},trip.adminNote)"));
 assert.ok(app.includes("'Inclusa nel PDF mensile'"));
 assert.ok(css.includes('white-space:pre-wrap;overflow-wrap:anywhere'));
});
test('unconfirmed administrative note prevents success and draft deletion',()=>{
 const app=read('app.mjs');
 const start=app.indexOf('const persisted=await persist(next);');
 const end=app.indexOf('await store.clearTripEditorDraft()',start);
 assert.ok(start>=0&&end>start);
 const guard=app.slice(start,end);
 assert.ok(guard.includes("(savedTrip.adminNote??'')!==(trip.adminNote??'')"));
 assert.ok(guard.includes('editingId=trip.id;editingBaseline=tripEditVersion(savedTrip||null)'));
 assert.ok(guard.includes('keepEditorScratchpad();'));
 assert.ok(guard.includes('throw new Error('));
});

test('date-only legacy drafts are not meaningful durable trip content',()=>{
 assert.equal(tripDraftHasContent({...base,date:'2026-11-08'}),false);
 assert.equal(tripDraftHasContent({...base,date:'2026-11-08',noteOpen:true}),false);
 for(const patch of [{container:'QA1234567'},{client:'QA'},{city:'NAPOLI'},{note:'note'},{adminNote:'note'},{services:['preOrario']},{second:true},{extraPickups:[{id:'p',client:'QA'}]}])
  assert.equal(tripDraftHasContent({...base,...patch}),true,JSON.stringify(patch));
 assert.equal(tripDraftHasContent(base,'edit'),true);
 assert.equal(tripDraftHasWork({...base,date:'2026-11-08'},null,base.date),true,'date preference still guarded while in the editor');
});
test('discard suspends autosave and resets only after durable deletion; recovery filters date-only snapshots',()=>{
 const app=read('app.mjs');
 assert.match(app,/if\(discardingEditorDraft\|\|!store\.usingAccount\(\)/);
 assert.match(app,/if\(!tripDraftHasContent\(recovered\.draft,recovered\.editingId\)&&!recovered\.removedEdit\)\{[\s\S]*?await store\.clearTripEditorDraft\(\);[\s\S]*?return;/);
 assert.match(app,/discardingEditorDraft=true;\s*try\{\s*await store\.clearTripEditorDraft\(\);[\s\S]*?draft=newDraft\(\);[\s\S]*?render\(\);\s*\}finally\{discardingEditorDraft=false;\}/);
 assert.match(app,/function collect\(\)\{if\(editorIsStale\(\)\)return;/);
});

test('actual editor cancel waits for deletion, rejects late autosave, and preserves work on error',async()=>{
 const app=read('app.mjs');
 const source=app.slice(app.indexOf("let editingId = null;"),app.indexOf("let busy = false;"));
 const date=base.date;
 const newDraft=()=>({...base,date});
 let stored=null,release,fail=false,writes=0,renders=0;
 const store={usingAccount:()=>true,saveTripEditorDraft:async value=>{stored=value;writes++;},
  clearTripEditorDraft:()=>new Promise((resolve,reject)=>{release=()=>{if(fail)reject(Error('disk error'));else{stored=null;resolve();}}})};
 const make=new Function('newDraft','store','accountAccess','tripDraftHasContent','TRIP_DRAFT_VERSION','document','render',source+
  ';return {set:value=>{draft=value;},save:saveEditorScratchpad,discard:discardEditorScratchpad,get:()=>draft};');
 const editor=make(newDraft,store,{isVerified:()=>true},tripDraftHasContent,TRIP_DRAFT_VERSION,{querySelector:()=>null},()=>renders++);
 editor.set({...base,container:'TEST1234567'});
 await editor.save();
 const pending=editor.discard();
 await editor.save();
 assert.equal(writes,1,'no autosave during delete');
 release();await pending;
 assert.equal(stored,null);
 assert.equal(editor.get().container,'');assert.equal(renders,1);
 editor.set({...base,client:'DEMO'});
 await editor.save();
 fail=true;const denied=editor.discard();release();
 await assert.rejects(denied,/disk error/);
 assert.equal(editor.get().client,'DEMO');assert.equal(stored.draft.client,'DEMO');
 await editor.save();assert.equal(writes,3,'autosave resumes after failure');
});
