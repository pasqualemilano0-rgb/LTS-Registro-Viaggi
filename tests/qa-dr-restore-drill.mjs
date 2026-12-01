#!/usr/bin/env node
/**
 * LTS Backup & DR V1.0 — end-to-end restore drill with SYNTHETIC data only.
 *
 * Builds a Supabase-like source database on an isolated local PostgreSQL from
 * tests/fixtures/dr/supabase-scaffold.sql + the migrations in this repository,
 * seeds synthetic accounts, trips, customers, tariffs, notes and documents,
 * serves synthetic Storage objects and Edge Function bodies from a loopback mock,
 * then runs real backups, failure/interruption simulations and isolated restores.
 *
 * Requires PGHOST=127.0.0.1 (never a remote server), PGUSER with CREATEDB.
 *   PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=... node tests/qa-dr-restore-drill.mjs
 * Optional: LTS_DR_EVIDENCE=<file> writes the sanitized scenario report.
 */
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {createHash, randomBytes} from 'node:crypto';
import {cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import * as dr from '../scripts/lts-dr-backup.mjs';

const repo = resolve(new URL('..', import.meta.url).pathname);
if (process.env.PGHOST !== '127.0.0.1') { console.error('Refusing: PGHOST must be 127.0.0.1 (isolated synthetic database only).'); process.exit(1); }
const PG = {host: '127.0.0.1', port: process.env.PGPORT || '5432', user: process.env.PGUSER || 'postgres', password: process.env.PGPASSWORD || ''};
const dbUrl = db => `postgresql://${encodeURIComponent(PG.user)}${PG.password ? ':' + encodeURIComponent(PG.password) : ''}@127.0.0.1:${PG.port}/${db}`;
const sha = b => createHash('sha256').update(b).digest('hex');
const md5 = b => createHash('md5').update(b).digest('hex');
const SKIP_MIGRATIONS = new Set([
  // Covered by its own isolated job (security-postgres-isolated); needs a release-flag constraint not in this repository.
  '20261130113708_lts_security_anti_clone_v1.sql',
]);

function psql(db, args, input) {
  const r = spawnSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', db, ...args], {input, encoding: 'utf8', env: {...process.env, PGHOST: PG.host, PGPORT: PG.port, PGUSER: PG.user, PGPASSWORD: PG.password}});
  if (r.status !== 0) throw new Error('psql failed: ' + (r.stderr || '').split('\n').slice(0, 4).join(' '));
  return r.stdout;
}
const q = (db, sql) => psql(db, ['-A', '-t', '-c', sql]).trim();
function recreate(db) { psql('postgres', ['-c', `drop database if exists ${db} with (force)`]); psql('postgres', ['-c', `create database ${db}`]); }

// ---------- synthetic source ----------
const ids = {admin: '00000000-0000-4000-8000-0000000000a1', d1: '00000000-0000-4000-8000-0000000000d1', d2: '00000000-0000-4000-8000-0000000000d2'};
const pdf = n => Buffer.from(`%PDF-1.4\n% LTS synthetic payroll ${n}\n${'x'.repeat(200 + n)}\n%%EOF\n`, 'latin1');
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), randomBytes(0), Buffer.alloc(120, 7)]);
const objects = [];
function seed(db) {
  recreate(db);
  psql(db, ['-f', join(repo, 'tests/fixtures/dr/supabase-scaffold.sql')]);
  const migrations = readdirSync(join(repo, 'supabase/migrations')).filter(f => f.endsWith('.sql')).sort();
  let applied = 0;
  for (const f of migrations) {
    if (SKIP_MIGRATIONS.has(f)) continue;
    psql(db, ['--single-transaction', '-f', join(repo, 'supabase/migrations', f)]);
    psql(db, ['-c', `insert into supabase_migrations.schema_migrations(version,name,statements) values ('${f.split('_')[0]}','${f.replace(/'/g, "''")}',array['-- synthetic drill'])`]);
    applied++;
  }
  const payroll = [1, 2].map(n => ({id: `d0000000-0000-4000-8000-00000000000${n}`, driver: n === 1 ? ids.d1 : ids.d2, bytes: pdf(n)}));
  for (const p of payroll) p.path = `${p.driver}/2026/${p.id}.pdf`;
  const personal = {id: 'e0000000-0000-4000-8000-000000000001', owner: ids.d1, bytes: png};
  personal.path = `${personal.owner}/${personal.id}.png`;
  objects.length = 0;
  for (const p of payroll) objects.push({bucket: 'lts-payroll-private', name: p.path, bytes: p.bytes, mime: 'application/pdf'});
  objects.push({bucket: 'lts-driver-personal-private', name: personal.path, bytes: personal.bytes, mime: 'image/png'});
  const archive = owner => JSON.stringify({profile: {firstName: 'AUTISTA', lastName: 'SINTETICO'}, trips: [
    {id: 'trip-1', date: '2026-11-10', client: 'CLIENTE SINTETICO A', city: 'NAPOLI', container: 'BILICO', note: 'Nota sintetica con accenti: perché, già'},
    {id: 'trip-2', date: '2026-11-11', client: 'CLIENTE SINTETICO B', city: 'SALERNO', container: '40HC', note: ''}],
    customers: [{name: 'CLIENTE SINTETICO A', city: 'NAPOLI'}], tariffs: [{client: 'CLIENTE SINTETICO A', city: 'NAPOLI', cents: 5000}], owner}).replace(/'/g, "''");
  const sql = `
    insert into auth.users(id,aud,role,email,phone,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data) values
     ('${ids.admin}','authenticated','authenticated','admin@example.invalid',null,crypt('Synthetic-Admin-Pass-1',gen_salt('bf',4)),now(),'{"provider":"email"}','{"role":"admin"}'),
     ('${ids.d1}','authenticated','authenticated',null,'+390000000001',crypt('Synthetic-Pass-1',gen_salt('bf',4)),null,'{"provider":"phone"}','{}'),
     ('${ids.d2}','authenticated','authenticated',null,'+390000000002',crypt('Synthetic-Pass-2',gen_salt('bf',4)),null,'{"provider":"phone"}','{}');
    insert into auth.identities(user_id,provider,provider_id,identity_data)
      select id, coalesce(raw_app_meta_data->>'provider','email'), id::text, json_build_object('sub',id)::jsonb from auth.users;
    insert into auth.mfa_factors values ('f0000000-0000-4000-8000-000000000001','${ids.admin}','totp','verified','SYNTHETICTOTPSECRET',now());
    insert into auth.sessions values ('5e550000-0000-4000-8000-000000000001','${ids.d1}','aal1',now(),now(),now(),now()+interval '1 day');
    insert into auth.refresh_tokens(token,user_id,session_id,revoked) values ('synthetic-refresh','${ids.d1}','5e550000-0000-4000-8000-000000000001',false);
    insert into auth.audit_log_entries values (gen_random_uuid(),'{"action":"login"}',now());
    insert into public.lts_account_access(user_id,role,display_name) values ('${ids.admin}','admin','ADMIN SINTETICO'),('${ids.d1}','driver','AUTISTA UNO'),('${ids.d2}','driver','AUTISTA DUE');
    insert into public.lts_account_archives(user_id,archive) values ('${ids.d1}','${archive(ids.d1)}'),('${ids.d2}','${archive(ids.d2)}');
    insert into public.lts_company_tariffs(customer,city,cents) values ('CLIENTE SINTETICO A','NAPOLI',5000),('CLIENTE SINTETICO B','SALERNO',1000);
    insert into public.lts_shared_maps_customers(name,city,address,notes) values ('CLIENTE SINTETICO A','NAPOLI','VIA ESEMPIO 1','nota operativa sintetica');
    insert into public.lts_revoked_sessions values ('5e550000-0000-4000-8000-000000000009','${ids.d2}',now());
    ${payroll.map(p => `insert into public.lts_payroll_documents(id,driver_id,uploaded_by,category,document_year,document_month,label,original_filename,object_path,file_size,sha256_hex,state,published_at)
      values ('${p.id}','${p.driver}','${ids.admin}','cedolino',2026,11,'Cedolino sintetico','sintetico.pdf','${p.path}',${p.bytes.length},'${sha(p.bytes)}','published',now());`).join('\n')}
    insert into public.lts_driver_personal_documents(id,owner_id,title,folder,original_filename,mime_type,object_path,file_size,sha256_hex)
      values ('${personal.id}','${personal.owner}','Patente sintetica','patente','patente.png','image/png','${personal.path}',${png.length},'${sha(png)}');
    ${objects.map(o => `insert into storage.objects(bucket_id,name,owner,metadata) values ('${o.bucket}','${o.name}',null,'{"size":${o.bytes.length},"eTag":"\\"${md5(o.bytes)}\\"","mimetype":"${o.mime}"}');`).join('\n')}
  `;
  psql(db, ['-f', '-'], sql);
  return {applied, payroll: payroll.length};
}

// ---------- loopback mocks: source project (Storage + Management API) and target project (Storage) ----------
const KEY = 'synthetic-service-key-for-drill', TOKEN = 'synthetic-access-token-for-drill', REF = 'syntheticdrillrefaaaa';
const functions = [{slug: 'lts-synthetic-a', version: 3, status: 'ACTIVE', verify_jwt: true}, {slug: 'lts-synthetic-b', version: 1, status: 'ACTIVE', verify_jwt: false}];
const mock = {mode: 'ok', dropped: new Set(), hang: false, target: new Map()};
const readBody = req => new Promise(r => { const p = []; req.on('data', c => p.push(c)); req.on('end', () => r(Buffer.concat(p))); });
const sourceServer = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  await readBody(req);
  if (url.pathname.startsWith('/v1/projects/')) {
    if (req.headers.authorization !== 'Bearer ' + TOKEN) { res.writeHead(401).end(); return; }
    const [, , , ref, kind, slug, tail] = url.pathname.split('/');
    if (ref !== REF) { res.writeHead(404).end(); return; }
    if (kind === 'functions' && !slug) { res.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify(functions)); return; }
    if (kind === 'functions' && tail === 'body') { res.writeHead(200).end(Buffer.from('synthetic eszip body for ' + slug)); return; }
    if (kind === 'secrets') { res.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify([{name: 'SYNTHETIC_SECRET_A', value: 'value-that-must-never-be-stored'}, {name: 'SYNTHETIC_SECRET_B', value: 'value-that-must-never-be-stored'}])); return; }
    res.writeHead(404).end(); return;
  }
  const m = /^\/storage\/v1\/object\/([^/]+)\/(.+)$/.exec(url.pathname);
  if (!m || req.headers.apikey !== KEY) { res.writeHead(m ? 401 : 404).end(); return; }
  const [bucket, name] = [decodeURIComponent(m[1]), m[2].split('/').map(decodeURIComponent).join('/')];
  const o = objects.find(x => x.bucket === bucket && x.name === name), id = bucket + '/' + name;
  if (!o) { res.writeHead(404).end(); return; }
  if (mock.hang) return; // never answers: interruption scenario
  if (mock.mode === 'drop-always' || (mock.mode === 'drop-once' && !mock.dropped.has(id))) { mock.dropped.add(id); req.socket.destroy(); return; }
  if (mock.mode === 'http-500-once' && !mock.dropped.has(id)) { mock.dropped.add(id); res.writeHead(500).end(); return; }
  if (mock.mode === 'corrupt') { const b = Buffer.from(o.bytes); b[b.length - 8] ^= 1; res.writeHead(200).end(b); return; }
  res.writeHead(200).end(o.bytes);
});
const targetServer = createServer(async (req, res) => {
  const body = await readBody(req);
  const m = /^\/storage\/v1\/object\/([^/]+)\/(.+)$/.exec(new URL(req.url, 'http://x').pathname);
  if (!m || req.headers.apikey !== KEY) { res.writeHead(m ? 401 : 404).end(); return; }
  const id = decodeURIComponent(m[1]) + '/' + m[2].split('/').map(decodeURIComponent).join('/');
  if (req.method === 'POST') {
    if (mock.target.has(id) && req.headers['x-upsert'] !== 'true') { res.writeHead(409).end('{"error":"Duplicate"}'); return; }
    mock.target.set(id, body); res.writeHead(200).end('{}'); return;
  }
  if (!mock.target.has(id)) { res.writeHead(404).end(); return; }
  res.writeHead(200).end(mock.target.get(id));
});
const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const [sourcePort, targetPort] = [await listen(sourceServer), await listen(targetServer)];

// ---------- scenarios ----------
const work = mkdtempSync(join(tmpdir(), 'lts-dr-drill-'));
const root = join(work, 'backups'), keys = join(work, 'keys');
const results = [];
async function scenario(name, fn) {
  try { const detail = await fn(); results.push({scenario: name, outcome: 'PASS', ...(detail ? {detail} : {})}); }
  catch (e) { results.push({scenario: name, outcome: 'FAIL', error: dr.safeMessage(e)}); }
}
async function expectFail(fn, code) {
  try { await fn(); } catch (e) { assert.equal(e.code, code, `expected ${code}, got ${e.code}: ${e.message}`); return code; }
  throw new Error('expected failure ' + code);
}
const SOURCE = 'lts_dr_source', TARGET = 'lts_dr_target', TARGET_BUSY = 'lts_dr_target_busy';
const seeded = seed(SOURCE);
recreate(TARGET); recreate(TARGET_BUSY);
psql(TARGET_BUSY, ['-c', 'create table public.existing_data(id int primary key); insert into public.existing_data values (1)']);
dr.generateKeyFile(join(keys, 'lts-dr.key'));
const cfRaw = join(work, 'cloudflare-raw.json');
writeFileSync(cfRaw, JSON.stringify({workers: [{name: 'synthetic-worker', schedules: ['*/15 * * * *'], bindings: [{name: 'SYNTHETIC_TOKEN', type: 'secret_text', text: 'ghp_' + 'A'.repeat(36)}]}], kv: [{title: 'SYNTHETIC_KV'}]}));
const env = {PATH: process.env.PATH, HOME: process.env.HOME, LTS_DR_KEY_FILE: join(keys, 'lts-dr.key'), LTS_DR_DB_URL: dbUrl(SOURCE),
  LTS_DR_SUPABASE_URL: `http://127.0.0.1:${sourcePort}`, LTS_DR_SERVICE_KEY: KEY, LTS_DR_PROJECT_REF: REF, LTS_DR_ACCESS_TOKEN: TOKEN,
  LTS_DR_MGMT_API: `http://127.0.0.1:${sourcePort}`, LTS_DR_TARGET_SERVICE_KEY: KEY};
const full = extra => dr.backup({root, kind: 'daily', env, cloudflareExport: cfRaw, repos: [repo], fetchOptions: {delayMs: 10, timeoutMs: 3000}, ...extra});
const completed = () => readdirSync(root).filter(n => /^\d{8}T\d{6}Z-/.test(n));
let first, second;

await scenario('backup completo (DB, Auth, Storage, Edge Functions, Cloudflare, repository)', async () => {
  first = await full({now: new Date('2026-12-01T02:00:00Z')});
  const m = dr.readManifest(join(root, first.backup_id));
  assert.deepEqual(m.categories, ['db', 'storage', 'edge', 'cloudflare', 'repos']);
  for (const c of m.components) assert.equal(statSync(join(root, first.backup_id, c.file)).mode & 0o077, 0, 'files are owner-only');
  const all = Buffer.concat(m.components.map(c => readFileSync(join(root, first.backup_id, c.file))));
  for (const needle of ['%PDF-', 'CLIENTE SINTETICO', 'Synthetic', '+390000000001', ids.d1, 'SYNTHETIC_SECRET_A', 'COPY public.'])
    assert.equal(all.includes(Buffer.from(needle)), false, 'plaintext must never appear in ciphertext: ' + needle);
  return {components: m.components.length, migrations_applied: seeded.applied, storage_objects: m.components.find(c => c.name === 'storage/objects.jsonl').meta.objects};
});
await scenario('verifica integrità SHA-256 + AES-256-GCM + HMAC manifest', async () => {
  const v = await dr.verify(join(root, first.backup_id), {env});
  assert.equal(v.ok, true, v.problems.join('; '));
  return {components: v.components};
});
await scenario('nessun valore di secret e Cloudflare sanificato nel backup', async () => {
  const out = join(work, 'inspect');
  await dr.restoreFiles(join(root, first.backup_id), out, {env});
  assert.deepEqual(JSON.parse(readFileSync(join(out, 'supabase/secret-names.json'), 'utf8')), ['SYNTHETIC_SECRET_A', 'SYNTHETIC_SECRET_B']);
  const cf = readFileSync(join(out, 'cloudflare/config.json'), 'utf8');
  assert.equal(cf.includes('ghp_'), false); assert.match(cf, /synthetic-worker/);
  const data = readFileSync(join(out, 'db/data.sql'), 'utf8');
  assert.equal(data.includes('synthetic-refresh'), false, 'refresh tokens excluded');
  assert.match(data, /COPY auth\.users/); assert.match(data, /COPY public\.lts_account_archives/);
  rmSync(out, {recursive: true, force: true});
});
await scenario('collaudo di ripristino isolato: database, Auth e Storage', async () => {
  const d = await dr.drill(join(root, first.backup_id), dbUrl(TARGET), {env});
  assert.equal(d.ok, true, d.problems.join('; '));
  assert.equal(d.documents_checked, 3); assert.equal(d.auth_users, 3);
  assert.equal(q(TARGET, "select crypt('Synthetic-Pass-1', encrypted_password)=encrypted_password from auth.users where phone='+390000000001'"), 't', 'driver password hash usable after restore');
  assert.equal(q(TARGET, "select count(*) from auth.mfa_factors"), '1');
  assert.equal(q(TARGET, "select count(*) from auth.sessions") + q(TARGET, "select count(*) from auth.refresh_tokens"), '00', 'sessions are not restored');
  assert.equal(q(TARGET, "select archive->'trips'->0->>'note' from public.lts_account_archives where user_id='" + ids.d1 + "'"), 'Nota sintetica con accenti: perché, già');
  assert.equal(q(TARGET, "select count(*) from pg_tables where schemaname='public' and rowsecurity"), q(SOURCE, "select count(*) from pg_tables where schemaname='public' and rowsecurity"));
  assert.equal(q(TARGET, "select count(*) from pg_policies"), q(SOURCE, "select count(*) from pg_policies"));
  assert.equal(q(TARGET, "select count(*) from supabase_migrations.schema_migrations"), String(seeded.applied));
  dr.register(root, {action: 'drill', outcome: 'PASS', backup_id: first.backup_id});
  return {tables: d.tables, rows: d.rows, documents_checked: d.documents_checked, auth_users: d.auth_users};
});
await scenario('ripristino Storage verso progetto non produttivo: nessuna sovrascrittura', async () => {
  const url = `http://127.0.0.1:${targetPort}`;
  await expectFail(() => dr.restoreStorage(join(root, first.backup_id), url, {env}), 'TICKET');
  const r1 = await dr.restoreStorage(join(root, first.backup_id), url, {env, ticket: 'DRILL-SYNTHETIC'});
  assert.equal(r1.uploaded, 3);
  const r2 = await dr.restoreStorage(join(root, first.backup_id), url, {env, ticket: 'DRILL-SYNTHETIC'});
  assert.deepEqual([r2.present, r2.conflicts, r2.uploaded], [3, 0, 0]);
  const k = [...mock.target.keys()][0]; mock.target.set(k, Buffer.from('different content'));
  const r3 = await dr.restoreStorage(join(root, first.backup_id), url, {env, ticket: 'DRILL-SYNTHETIC'});
  assert.equal(r3.conflicts, 1); assert.equal(r3.ok, false);
  assert.equal(mock.target.get(k).toString(), 'different content', 'existing different object never overwritten');
  return {uploaded: r1.uploaded, idempotent: true};
});
await scenario('interruzione di rete transitoria: ritentativo e backup valido', async () => {
  mock.mode = 'drop-once'; mock.dropped.clear();
  try { second = await full({now: new Date('2026-12-02T02:00:00Z')}); } finally { mock.mode = 'ok'; }
  assert.equal((await dr.verify(join(root, second.backup_id), {env})).ok, true);
  mock.mode = 'http-500-once'; mock.dropped.clear();
  try { const third = await full({now: new Date('2026-12-02T03:00:00Z'), kind: 'manual'}); assert.equal((await dr.verify(join(root, third.backup_id), {env})).ok, true); } finally { mock.mode = 'ok'; }
});
await scenario('rete assente: FAIL, nessuna copia parziale, copie precedenti intatte', async () => {
  const before = completed();
  mock.mode = 'drop-always';
  try { await expectFail(() => full({now: new Date('2026-12-03T02:00:00Z')}), 'NETWORK'); } finally { mock.mode = 'ok'; }
  assert.deepEqual(completed(), before);
  assert.equal(readdirSync(root).some(n => n.startsWith('.partial-')), false);
});
await scenario('oggetto Storage alterato alla fonte: rifiutato (MD5/ETag)', async () => {
  mock.mode = 'corrupt';
  try { await expectFail(() => full({now: new Date('2026-12-03T03:00:00Z')}), 'INTEGRITY'); } finally { mock.mode = 'ok'; }
});
await scenario('database irraggiungibile: FAIL esplicito', async () => {
  await expectFail(() => dr.backup({root, kind: 'daily', env: {...env, LTS_DR_DB_URL: dbUrl('lts_dr_missing_db')}, cloudflareExport: cfRaw, repos: [repo], now: new Date('2026-12-03T04:00:00Z')}), 'TOOL');
});
await scenario('backup completo senza tutte le fonti: rifiutato', async () => {
  await expectFail(() => dr.backup({root, kind: 'daily', env, repos: [repo]}), 'INCOMPLETE');
});
await scenario('processo interrotto (SIGKILL) durante il backup: nessun backup dichiarato', async () => {
  mock.hang = true;
  const child = spawn(process.execPath, [join(repo, 'scripts/lts-dr-backup.mjs'), 'backup', '--root', root, '--kind', 'manual', '--cloudflare-export', cfRaw, '--repo', repo], {env, stdio: 'ignore'});
  try {
    for (let i = 0; i < 200 && !readdirSync(root).some(n => n.startsWith('.partial-')); i++) await new Promise(r => setTimeout(r, 100));
    await new Promise(r => setTimeout(r, 500));
    child.kill('SIGKILL'); await new Promise(r => child.on('exit', r));
  } finally { mock.hang = false; }
  const partial = readdirSync(root).filter(n => n.startsWith('.partial-'));
  assert.equal(partial.length, 1, 'interrupted run leaves only an unmistakable partial folder');
  await expectFail(() => dr.verify(join(root, partial[0]), {env}), 'INCOMPLETE');
  assert.equal(dr.listBackups(root).some(b => b.backup_id === partial[0].slice(9)), false);
  return {partial_detected: true};
});
await scenario('byte alterato, file troncato, componente mancante: rilevati', async () => {
  const copy = n => { const d = join(work, 'tampered', n); cpSync(join(root, first.backup_id), d, {recursive: true}); return d; };
  const m = dr.readManifest(join(root, first.backup_id));
  const target = m.components.find(c => c.name === 'db/data.sql');
  const a = copy('flip'); const f = readFileSync(join(a, target.file)); f[Math.floor(f.length / 2)] ^= 1; writeFileSync(join(a, target.file), f);
  assert.match((await dr.verify(a, {env})).problems.join(), /db\/data\.sql: SHA-256 mismatch/);
  await expectFail(() => dr.restoreFiles(a, join(work, 'never'), {env}), 'VERIFY');
  const b = copy('trunc'); writeFileSync(join(b, target.file), f.subarray(0, 100));
  assert.match((await dr.verify(b, {env})).problems.join(), /size mismatch/);
  const c = copy('missing'); rmSync(join(c, target.file));
  assert.match((await dr.verify(c, {env})).problems.join(), /file missing/);
  // Even with a forged manifest hash, the GCM tag rejects the altered ciphertext.
  await expectFail(() => dr.decryptComponent(join(a, target.file), null, {root: dr.rootKey(dr.loadSecret({env}), m.kdf), backupId: m.backup_id, component: target.name}), 'AUTH');
});
await scenario('manifest manomesso, componente scambiato, chiave errata: rifiutati', async () => {
  const d = join(work, 'tampered', 'manifest'); cpSync(join(root, first.backup_id), d, {recursive: true});
  const m = JSON.parse(readFileSync(join(d, 'manifest.json'), 'utf8')); m.kind = 'pre-release'; writeFileSync(join(d, 'manifest.json'), JSON.stringify(m));
  await expectFail(() => dr.verify(d, {env}), 'TAMPERED');
  const m1 = dr.readManifest(join(root, first.backup_id)), m2 = dr.readManifest(join(root, second.backup_id));
  const c1 = m1.components.find(c => c.name === 'db/inventory.json'), c2 = m2.components.find(c => c.name === 'db/inventory.json');
  await expectFail(() => dr.decryptComponent(join(root, second.backup_id, c2.file), null, {root: dr.rootKey(dr.loadSecret({env}), m1.kdf), backupId: m1.backup_id, component: c1.name}), 'MISMATCH');
  const other = join(work, 'other.key'); dr.generateKeyFile(other);
  await expectFail(() => dr.verify(join(root, first.backup_id), {env: {...env, LTS_DR_KEY_FILE: other}}), 'WRONG_KEY');
  await expectFail(() => dr.verify(join(root, first.backup_id), {env: {PATH: env.PATH, LTS_BACKUP_PASSPHRASE: 'synthetic-passphrase-1234'}}), 'KEY_TYPE');
});
await scenario('protezioni: produzione, destinazione non vuota, remoto, chiave con i backup, repository Git', async () => {
  const b = join(root, first.backup_id);
  await expectFail(() => dr.restoreDb(b, dbUrl(SOURCE), {env}), 'PRODUCTION');
  await expectFail(() => dr.restoreDb(b, dbUrl(TARGET_BUSY), {env}), 'NOT_EMPTY');
  assert.equal(q(TARGET_BUSY, 'select count(*) from public.existing_data'), '1', 'existing data untouched');
  await expectFail(() => dr.restoreDb(b, 'postgresql://postgres@db.example.invalid:5432/postgres', {env}), 'REMOTE');
  const inside = join(root, 'lts-dr.key'); cpSync(env.LTS_DR_KEY_FILE, inside);
  await expectFail(() => full({env: {...env, LTS_DR_KEY_FILE: inside}}), 'KEY_WITH_BACKUPS');
  rmSync(inside);
  await expectFail(() => dr.backup({root: join(repo, 'tmp-never'), kind: 'daily', env}), 'ROOT_IN_GIT');
  assert.equal(existsSync(join(repo, 'tmp-never')), false);
});
await scenario('backup preventivo pre-aggiornamento con motivazione obbligatoria', async () => {
  await expectFail(() => full({kind: 'pre-release', now: new Date('2026-12-04T09:00:00Z')}), 'CONFIG');
  const r = await full({kind: 'pre-release', reason: 'TICKET-SINTETICO release', now: new Date('2026-12-04T09:00:00Z')});
  assert.equal(dr.readManifest(join(root, r.backup_id)).reason, 'TICKET-SINTETICO release');
});
await scenario('rotazione: solo proposta, nessuna cancellazione senza ticket', async () => {
  const before = completed();
  const plan = dr.retention(root, {now: new Date('2026-12-05T00:00:00Z')});
  assert.equal(plan.applied, false); assert.deepEqual(completed(), before);
  assert.throws(() => dr.retention(root, {apply: true}), /ticket/);
  assert.deepEqual(completed(), before);
  return {keep: plan.keep.length, expire: plan.expire.length};
});
await scenario('registro esiti e stato', async () => {
  const cli = spawnSync(process.execPath, [join(repo, 'scripts/lts-dr-backup.mjs'), 'verify', '--backup', join(root, first.backup_id)], {env, encoding: 'utf8'});
  assert.equal(cli.status, 0, cli.stderr);
  const bad = spawnSync(process.execPath, [join(repo, 'scripts/lts-dr-backup.mjs'), 'backup', '--root', root, '--kind', 'daily'], {env: {...env, LTS_DR_DB_URL: ''}, encoding: 'utf8'});
  assert.equal(bad.status, 1); assert.match(bad.stderr, /FAIL \[INCOMPLETE\]/);
  const reg = readFileSync(join(root, dr.REGISTER), 'utf8');
  assert.match(reg, /"action":"verify","outcome":"PASS"/); assert.match(reg, /"outcome":"FAIL"/);
  for (const secret of [KEY, TOKEN, PG.password || 'no-password-set', 'postgresql://']) assert.equal(reg.includes(secret), false, 'register is sanitized');
  const failing = dr.status(root);
  assert.equal(failing.ok, false, 'the last failed attempt must be signalled');
  assert.match(failing.problems.join(), /last backup attempt failed/);
  dr.register(root, {action: 'backup', outcome: 'PASS', backup_id: first.backup_id});
  assert.equal(dr.status(root).ok, true, 'healthy after a successful backup and a recent drill');
  return {register_lines: reg.trim().split('\n').length};
});

sourceServer.close(); targetServer.close();
rmSync(work, {recursive: true, force: true});
for (const db of [SOURCE, TARGET, TARGET_BUSY]) psql('postgres', ['-c', `drop database if exists ${db} with (force)`]);
const summary = {format: 'lts-dr-drill/1', at: new Date().toISOString(), postgres: q('postgres', 'show server_version'), data: 'synthetic',
  pass: results.filter(r => r.outcome === 'PASS').length, fail: results.filter(r => r.outcome === 'FAIL').length, results};
if (process.env.LTS_DR_EVIDENCE) writeFileSync(process.env.LTS_DR_EVIDENCE, JSON.stringify(summary, null, 1) + '\n');
for (const r of results) console.log(`${r.outcome}  ${r.scenario}${r.error ? '  — ' + r.error : ''}`);
console.log(`DR drill: ${summary.pass} PASS, ${summary.fail} FAIL`);
process.exitCode = summary.fail ? 1 : 0;
