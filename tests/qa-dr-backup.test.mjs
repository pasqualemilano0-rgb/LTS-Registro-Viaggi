/** LTS Backup & DR V1.0 — offline contracts (synthetic data, no network, no database). */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync, chmodSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as dr from '../scripts/lts-dr-backup.mjs';

const src = readFileSync(new URL('../scripts/lts-dr-backup.mjs', import.meta.url), 'utf8');
const fresh = () => mkdtempSync(join(tmpdir(), 'lts-dr-unit-'));
const KEY = Buffer.alloc(32, 7);
const opts = {root: KEY, backupId: '20261201T020000Z-daily', component: 'db/data.sql'};

test('AES-256-GCM component round-trip hides plaintext and records SHA-256', async () => {
  const dir = fresh(), file = join(dir, 'c.enc');
  const plain = Buffer.from('COPY public.lts_account_archives FROM stdin;\nCLIENTE SINTETICO\n'.repeat(500));
  const r = await dr.encryptComponent(plain, file, opts);
  assert.equal(r.plain_sha256, dr.sha256(plain));
  assert.equal(r.cipher_sha256, dr.sha256(readFileSync(file)));
  assert.equal(readFileSync(file).includes(Buffer.from('CLIENTE')), false);
  const back = await dr.decryptToBuffer(file, opts);
  assert.equal(back.buffer.equals(plain), true);
  const empty = join(dir, 'e.enc');
  await dr.encryptComponent(Buffer.alloc(0), empty, opts);
  assert.equal((await dr.decryptToBuffer(empty, opts)).buffer.length, 0);
});

test('tampering, wrong key, swapped component and truncation are rejected', async () => {
  const dir = fresh(), file = join(dir, 'c.enc');
  await dr.encryptComponent(Buffer.from('synthetic'.repeat(100)), file, opts);
  const good = readFileSync(file);
  for (const at of [good.length - 1, good.length - 20, good.indexOf(10, 8) + 3]) {
    const bad = Buffer.from(good); bad[at] ^= 1; writeFileSync(file, bad);
    await assert.rejects(dr.decryptComponent(file, null, opts), e => ['AUTH', 'CORRUPT', 'MISMATCH'].includes(e.code) || e instanceof SyntaxError);
  }
  writeFileSync(file, good);
  await assert.rejects(dr.decryptComponent(file, null, {...opts, root: Buffer.alloc(32, 8)}), {code: 'AUTH'});
  await assert.rejects(dr.decryptComponent(file, null, {...opts, component: 'db/schema-app.sql'}), {code: 'MISMATCH'});
  await assert.rejects(dr.decryptComponent(file, null, {...opts, backupId: '20261202T020000Z-daily'}), {code: 'MISMATCH'});
  writeFileSync(file, good.subarray(0, 30));
  await assert.rejects(dr.decryptComponent(file, null, opts), e => ['CORRUPT', 'AUTH'].includes(e.code));
  const out = join(dir, 'plain.sql'), bad = Buffer.from(good); bad[bad.length - 5] ^= 1; writeFileSync(file, bad);
  await assert.rejects(dr.decryptToFile(file, out, opts), {code: 'AUTH'});
  assert.equal(existsSync(out) || existsSync(out + '.part'), false, 'no unauthenticated plaintext left on disk');
});

test('manifest MAC is canonical and detects any change', () => {
  const m = {format: dr.FORMAT, backup_id: '20261201T020000Z-daily', kind: 'daily', components: [{name: 'a', cipher_sha256: 'x'}]};
  m.mac = dr.manifestMac(KEY, m);
  assert.equal(dr.manifestMac(KEY, {mac: m.mac, components: m.components, kind: 'daily', backup_id: m.backup_id, format: dr.FORMAT}), m.mac);
  assert.notEqual(dr.manifestMac(KEY, {...m, kind: 'manual'}), m.mac);
  assert.notEqual(dr.manifestMac(Buffer.alloc(32, 1), m), m.mac);
});

test('keys stay separate from backups and repositories, with owner-only permissions', () => {
  const dir = fresh(), key = join(dir, 'keys', 'lts-dr.key');
  dr.generateKeyFile(key);
  assert.equal(Buffer.from(readFileSync(key, 'utf8').trim(), 'base64').length, 32);
  assert.throws(() => dr.generateKeyFile(key), /EEXIST/);
  assert.equal(dr.loadSecret({env: {LTS_DR_KEY_FILE: key}, root: join(dir, 'backups')}).type, 'key');
  assert.throws(() => dr.loadSecret({env: {LTS_DR_KEY_FILE: key}, root: join(dir, 'keys')}), {code: 'KEY_WITH_BACKUPS'});
  chmodSync(key, 0o644);
  assert.throws(() => dr.loadSecret({env: {LTS_DR_KEY_FILE: key}}), {code: 'KEY_PERMISSIONS'});
  assert.throws(() => dr.generateKeyFile(new URL('../scripts/never.key', import.meta.url).pathname), {code: 'KEY_IN_GIT'});
  assert.throws(() => dr.loadSecret({env: {LTS_BACKUP_PASSPHRASE: 'short'}}), {code: 'KEY_MISSING'});
  const pass = dr.loadSecret({env: {LTS_BACKUP_PASSPHRASE: 'synthetic-passphrase-1234'}});
  const kdf = dr.newKdf(pass);
  assert.equal(kdf.alg, 'scrypt');
  assert.equal(dr.rootKey(pass, kdf).equals(dr.rootKey(pass, kdf)), true);
  assert.throws(() => dr.rootKey(pass, {alg: 'raw'}), {code: 'KEY_TYPE'});
  assert.throws(() => dr.assertBackupRoot(new URL('../docs', import.meta.url).pathname), {code: 'ROOT_IN_GIT'});
});

test('a full backup requires every source category and pre-release a reason', async () => {
  const env = {LTS_DR_DB_URL: 'postgresql://u@127.0.0.1/db'};
  assert.throws(() => dr.plan({env}), /missing: storage, edge, cloudflare, repos/);
  assert.deepEqual(Object.keys(dr.plan({env, profile: 'custom'})).filter(k => dr.plan({env, profile: 'custom'})[k]), ['db']);
  assert.throws(() => dr.plan({env: {}, profile: 'custom'}), {code: 'INCOMPLETE'});
  assert.throws(() => dr.newBackupId('weekly'), /daily, pre-release or manual/);
  assert.equal(dr.newBackupId('daily', new Date('2026-12-01T02:03:04.567Z')), '20261201T020304Z-daily');
  await assert.rejects(dr.backup({root: join(fresh(), 'b'), kind: 'pre-release', env: {}}), {code: 'CONFIG'});
});

test('GFS retention keeps 7 daily + 4 weekly, never touches pre-release/manual, and only proposes', () => {
  const backups = [];
  for (let d = 0; d < 40; d++) {
    const t = new Date(Date.UTC(2026, 10, 30) - d * 864e5).toISOString();
    backups.push({backup_id: 'b' + d, kind: 'daily', created_at: t});
  }
  backups.push({backup_id: 'pre', kind: 'pre-release', created_at: '2026-07-01T00:00:00.000Z'});
  backups.push({backup_id: 'man', kind: 'manual', created_at: '2026-11-29T00:00:00.000Z'});
  const p = dr.retentionPlan(backups, {now: new Date('2026-12-01T00:00:00Z')});
  const kept = p.keep.map(k => k.backup_id);
  for (let d = 0; d < 7; d++) assert.ok(kept.includes('b' + d), 'daily ' + d);
  assert.equal(p.keep.filter(k => k.why.includes('weekly')).length, 4);
  assert.ok(kept.length >= 7 && kept.length <= 11);
  assert.equal(p.expire.length, 40 - kept.length);
  assert.equal(p.expire.includes('pre') || p.expire.includes('man'), false);
  assert.deepEqual(p.review, ['pre']);
  // Two backups on the same day: only the latest counts for that day.
  const same = dr.retentionPlan([{backup_id: 'x1', kind: 'daily', created_at: '2026-12-01T01:00:00Z'}, {backup_id: 'x2', kind: 'daily', created_at: '2026-12-01T05:00:00Z'}]);
  assert.deepEqual(same.keep.map(k => k.backup_id), ['x2']);
  assert.deepEqual(same.expire, ['x1']);
  assert.throws(() => dr.retention(fresh(), {apply: true}), {code: 'TICKET'});
});

test('inventory comparison detects missing rows, changed content, RLS and policy drift', () => {
  const expected = {excluded_data: ['auth.sessions'], tables: [
    {schema: 'public', table: 'a', rows: 2, md5: 'x', rls: true, policies: 1},
    {schema: 'auth', table: 'users', rows: 3, md5: 'y', rls: false, policies: 0},
    {schema: 'auth', table: 'sessions', rows: 5, md5: 'z', rls: false, policies: 0}]};
  const same = [{schema: 'public', table: 'a', rows: 2, md5: 'x', rls: true, policies: 1}, {schema: 'auth', table: 'users', rows: 3, md5: 'y', rls: false, policies: 0}, {schema: 'auth', table: 'sessions', rows: 0, md5: 'e', rls: false, policies: 0}];
  assert.deepEqual(dr.compareInventory(expected, same), {ok: true, tables: 3, rows: 5, problems: []});
  const drift = structuredClone(same); drift[0].rows = 1; drift[1].md5 = 'q'; drift[0].rls = false; drift[2].rows = 1;
  const r = dr.compareInventory(expected, drift);
  assert.equal(r.ok, false);
  assert.match(r.problems.join('|'), /public\.a: rows 1 != 2/);
  assert.match(r.problems.join('|'), /auth\.users: content checksum differs/);
  assert.match(r.problems.join('|'), /RLS flag differs/);
  assert.match(r.problems.join('|'), /excluded table not empty/);
  assert.match(dr.compareInventory(expected, same.slice(1)).problems.join(), /public\.a: table missing/);
});

test('restore targets: backup source and remote databases are refused before connecting', async () => {
  const manifest = {source: {db_host_sha256: dr.sha256(Buffer.from('db.prodexample.supabase.co'))}};
  await assert.rejects(dr.assertIsolatedTarget('postgresql://postgres@db.prodexample.supabase.co:5432/postgres', manifest), {code: 'PRODUCTION'});
  await assert.rejects(dr.assertIsolatedTarget('postgresql://postgres@DB.PRODEXAMPLE.SUPABASE.CO:5432/postgres', manifest, {allowRemote: true, ticket: 'T'}), {code: 'PRODUCTION'});
  await assert.rejects(dr.assertIsolatedTarget('postgresql://postgres@db.other.supabase.co:5432/postgres', manifest), {code: 'REMOTE'});
  await assert.rejects(dr.assertIsolatedTarget('postgresql://postgres@db.other.supabase.co:5432/postgres', manifest, {allowRemote: true}), {code: 'REMOTE'});
  assert.throws(() => dr.pgEnv('mysql://x@127.0.0.1/db'), {code: 'CONFIG'});
  const {env, host} = dr.pgEnv('postgresql://user:p%40ss@db.other.supabase.co:6543/postgres', {});
  assert.deepEqual([host, env.PGPORT, env.PGPASSWORD, env.PGSSLMODE, env.PGUSER], ['db.other.supabase.co', '6543', 'p@ss', 'require', 'user']);
  assert.equal(dr.pgEnv('postgresql://postgres@127.0.0.1/db', {}).env.PGSSLMODE, 'prefer');
});

test('network reads retry transient failures only, with a bounded number of attempts', async () => {
  let calls = 0;
  const flaky = async () => { calls++; if (calls < 3) throw new TypeError('socket hang up'); return new Response('ok'); };
  assert.equal((await dr.getWithRetry('http://127.0.0.1/x', {}, {fetchImpl: flaky, delayMs: 1})).toString(), 'ok');
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(dr.getWithRetry('http://127.0.0.1/x', {}, {fetchImpl: async () => { calls++; return new Response('', {status: 403}); }, delayMs: 1}), {code: 'HTTP'});
  assert.equal(calls, 1, '4xx is not retried');
  calls = 0;
  await assert.rejects(dr.getWithRetry('http://127.0.0.1/x', {}, {fetchImpl: async () => { calls++; return new Response('', {status: 503}); }, delayMs: 1, attempts: 3}), {code: 'HTTP'});
  assert.equal(calls, 3);
});

test('register and status: sanitized entries and signalling of stale or failed backups', () => {
  const root = fresh();
  dr.register(root, {action: 'backup', outcome: 'FAIL', error: 'connect to postgresql://u:secretpw@db.abcdefghijklmnopqrst.supabase.co failed for admin@example.com'});
  const line = readFileSync(join(root, dr.REGISTER), 'utf8');
  assert.doesNotMatch(line, /secretpw|example\.com|abcdefghijklmnopqrst/);
  let s = dr.status(root, {now: new Date()});
  assert.equal(s.ok, false);
  assert.match(s.problems.join(), /no successful backup/);
  dr.register(root, {action: 'backup', outcome: 'PASS'});
  dr.register(root, {action: 'drill', outcome: 'PASS'});
  assert.equal(dr.status(root).ok, true);
  s = dr.status(root, {now: new Date(Date.now() + 27 * 36e5)});
  assert.match(s.problems.join(), /older than 26h/);
  s = dr.status(root, {now: new Date(Date.now() + 36 * 864e5), maxBackupAgeHours: 1e6});
  assert.match(s.problems.join(), /restore drill older than 35 days/);
  assert.equal(dr.safeMessage(new Error('token ' + ['ey' + 'JhbGciOiJIUzI1NiJ9', 'ey' + 'JzdWIiOiIxMjM0In0', 'abcdefghijk'].join('.'))).includes('eyJ'), false);
});

test('CLI arguments and exit codes are explicit', async () => {
  assert.deepEqual(dr.parseArgs(['backup', '--root', '/r', '--kind', 'daily', '--repo', 'a', '--repo', 'b']).opts, {repos: ['a', 'b'], root: '/r', kind: 'daily'});
  assert.throws(() => dr.parseArgs(['backup', '--root']), /Missing value/);
  assert.throws(() => dr.parseArgs(['backup', 'stray']), /Unexpected/);
  const errors = []; const orig = console.error; console.error = m => errors.push(m);
  try { assert.equal(await dr.main(['nonsense']), 1); } finally { console.error = orig; }
  assert.match(errors.join(), /FAIL \[USAGE\]/);
});

test('tool source: read-only towards sources, no embedded secrets, no deletion of completed copies', () => {
  assert.doesNotMatch(src, /sb_secret_[A-Za-z0-9]{6}|eyJhbGci[A-Za-z0-9]{6}|ghp_[A-Za-z0-9]{10}/);
  const posts = src.match(/method:'(POST|PUT|PATCH|DELETE)'/g) ?? [];
  assert.deepEqual(posts, ["method:'POST'"], 'the only write is restore-storage into a ticketed non-production target');
  assert.match(src, /restoreStorage[\s\S]*if\(!ticket\)/);
  for (const m of src.matchAll(/rmSync\(([^,)]+)/g)) assert.ok(['work', 'tmp', 'out', 'tmp'].includes(m[1].trim()), 'rmSync only on temporary folders: ' + m[1]);
  assert.match(src, /'x-upsert':upsert\?'true':'false'/);
  assert.match(src, /EXCLUDED_DATA=\['auth\.sessions','auth\.refresh_tokens'/);
  assert.doesNotMatch(src, /strix/i);
});

test('CI runs the isolated synthetic drill and no automation is scheduled or activated', () => {
  const ci = readFileSync(new URL('../.github/workflows/ci-continuity-candidate.yml', import.meta.url), 'utf8');
  const start = ci.indexOf('\n  backup-restore-drill-isolated:');
  assert.ok(start > 0);
  const next = ci.slice(start + 5).search(/\n  [a-z][a-z-]+:\n/);
  const job = ci.slice(start, next > 0 ? start + 5 + next : undefined);
  assert.match(job, /PGHOST: 127\.0\.0\.1/);
  assert.match(job, /node tests\/qa-dr-restore-drill\.mjs/);
  assert.match(job, /node --test tests\/qa-dr-backup\.test\.mjs/);
  assert.doesNotMatch(job, /\$\{\{\s*secrets\./, 'drill uses no repository secrets');
  assert.match(job, /retention-days: 1/);
  for (const wf of ['ci-continuity-candidate.yml', 'qa-company-report-release.yml'])
    assert.doesNotMatch(readFileSync(new URL('../.github/workflows/' + wf, import.meta.url), 'utf8'), /lts-dr-backup\.mjs backup/, 'no backup automation is activated in public workflows');
  const drill = readFileSync(new URL('./qa-dr-restore-drill.mjs', import.meta.url), 'utf8');
  assert.match(drill, /PGHOST !== '127\.0\.0\.1'/);
  const doc = readFileSync(new URL('../docs/security/backup-disaster-recovery.md', import.meta.url), 'utf8');
  for (const need of ['AES-256-GCM', 'SHA-256', '7 giorni', '4 settimane', 'PASS', 'FAIL', 'BLOCKED', 'Rollback', 'Ripristino', 'non attiv']) assert.ok(doc.includes(need), 'doc mentions ' + need);
});
