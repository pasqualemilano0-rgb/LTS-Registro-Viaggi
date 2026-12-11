import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {adminIdleExpired,ADMIN_IDLE_LIMIT_MS} from '../shared/admin-idle.mjs';
test('idle rule expires only after the limit and fails closed on invalid input',()=>{
 const t=1_000_000;
 assert.equal(adminIdleExpired({lastActivityAt:t,now:t+ADMIN_IDLE_LIMIT_MS-1}),false);
 assert.equal(adminIdleExpired({lastActivityAt:t,now:t+ADMIN_IDLE_LIMIT_MS}),true);
 assert.equal(adminIdleExpired({lastActivityAt:t,now:t-5}),false);
 for(const bad of [undefined,NaN,Infinity])assert.equal(adminIdleExpired({lastActivityAt:bad,now:t}),true);
 assert.equal(adminIdleExpired({lastActivityAt:t,now:t+10,limitMs:0}),true);
});
test('dashboard logs out and locks on idle, tracking real input only',()=>{
 const admin=readFileSync(new URL('../amministratore/admin.mjs',import.meta.url),'utf8');
 assert.match(admin,/adminIdleExpired\(\{lastActivityAt:lastAdminActivityAt\}\)[\s\S]{0,120}account\.logout\(\)[\s\S]{0,80}lock\('Sessione chiusa per inattività/);
 for(const e of ['pointerdown','keydown','touchstart','wheel'])assert.match(admin,new RegExp("'"+e+"'"));
});

test('expiry is checked before input and foreground actions; new login resets the timer',()=>{
 const admin=readFileSync(new URL('../amministratore/admin.mjs',import.meta.url),'utf8');
 const docs=readFileSync(new URL('../documenti/admin-documents.mjs',import.meta.url),'utf8');
 assert.match(admin,/if\(enforceAdminIdle\(\)\)\{event\.stopImmediatePropagation\(\);return;\}\s*lastAdminActivityAt=Date\.now\(\)/);
 assert.match(admin,/function resumeWhenSafe\(\)\{\s*if\(!document\.hidden&&enforceAdminIdle\(\)\)return;/);
 assert.match(admin,/function showDashboard\(status=\{\}\)\{[\s\S]{0,260}lastAdminActivityAt=Date\.now\(\)/);
 assert.match(docs,/function protect\(\)\{\s*accessGeneration\+\+;checkSequence\+\+;clearUploadDraft\(\)/);
 assert.match(docs,/uploadGeneration!==accessGeneration/);
});

test('clearing the upload draft re-applies the form defaults that reset() would blank',()=>{
 const docs=readFileSync(new URL('../documenti/admin-documents.mjs',import.meta.url),'utf8');
 const body=docs.slice(docs.indexOf('function clearUploadDraft(){'),docs.indexOf('function protect(){'));
 assert.match(body,/reset\?\.\(\);[\s\S]*\$\('year'\)\.value=String\(new Date\(\)\.getFullYear\(\)\)/);
 assert.match(body,/\$\('month-wrap'\)\.hidden=false;\s*\$\('month'\)\.required=true/);
});
