import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const migration=read('supabase/migrations/20261130170000_personal_document_atomic_quota.sql');
const rollback=read('supabase/rollback/20261130170000_personal_document_atomic_quota.down.sql');
const personal=read('supabase/functions/lts-driver-documents/index.ts');
const payroll=read('supabase/functions/lts-payroll/index.ts');

test('personal-document quota serializes concurrent inserts and restores per owner',()=>{
 assert.match(migration,/pg_advisory_xact_lock\([\s\S]*hashtextextended\(new\.owner_id::text, 128045\)/);
 assert.match(migration,/tg_op = 'INSERT'[\s\S]*active_count > 100/);
 assert.match(migration,/old\.deleted_at is not null and new\.deleted_at is null[\s\S]*active_count >= 100/);
 assert.match(migration,/errcode = 'P0001', message = 'LTS_PERSONAL_DOCUMENT_LIMIT'/);
 assert.match(migration,/security invoker set search_path = ''/);
 assert.match(migration,/revoke all on function public\.lts_driver_personal_documents_guard\(\)[\s\S]*from public, anon, authenticated/);
 assert.doesNotMatch(migration,/delete from|truncate /i);
});

test('atomic-quota rollback is non-destructive and restores the prior guard',()=>{
 assert.match(rollback,/No table row or Storage object is[\s\S]*deleted/);
 assert.match(rollback,/create or replace function public\.lts_driver_personal_documents_guard\(\)/);
 assert.doesNotMatch(rollback,/drop table|delete from|truncate /i);
 assert.doesNotMatch(rollback,/pg_advisory_xact_lock/);
});

test('both document APIs use the existing persistent limiter for uploads and downloads',()=>{
 for(const [name,source] of [['personal',personal],['payroll',payroll]]){
  assert.match(source,/db\.rpc\('lts_auth_take_attempt'/,name);
  assert.match(source,/p_subject_hash:digest,p_max_attempts:max,p_window_seconds:900/,name);
  assert.match(source,/if\(error\)fail\(503\);[\s\S]*if\(data!==true\)fail\(429/,name);
  assert.match(source,/await takeRateLimit\(api\.db,'[^']+-upload'/,name);
  assert.match(source,/await takeRateLimit\(api\.db,'[^']+-download'/,name);
 }
});

test('personal API maps atomic database quota failures without leaking internals',()=>{
 assert.match(personal,/writeErr\?\.code==='P0001'&&writeErr\?\.message==='LTS_PERSONAL_DOCUMENT_LIMIT'/);
 assert.match(personal,/error\?\.code==='P0001'&&error\?\.message==='LTS_PERSONAL_DOCUMENT_LIMIT'/);
});

// Production lts_auth_take_attempt returns false for p_max_attempts > 100.
test('document rate limits stay within the PostgreSQL RPC contract',()=>{
 for(const [name,source] of [['personal',personal],['payroll',payroll]]){
  const calls=[...source.matchAll(/await takeRateLimit\(api\.db,'[^']+',actor\.userId,\s*(\d+)\)/g)];
  assert.equal(calls.length,2,name);
  for(const call of calls) assert.ok(Number(call[1])>=1&&Number(call[1])<=100,name+': '+call[0]);
 }
});
