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
