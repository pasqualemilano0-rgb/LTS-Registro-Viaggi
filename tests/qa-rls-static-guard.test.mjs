import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Static, offline guard over supabase/migrations (no database, no secrets).
// New tables must be deny-by-default; any client-facing grant/policy must be reviewed and listed here.
const DIR = new URL('../supabase/migrations/', import.meta.url);
const ALLOWED_CLIENT_GRANTS = [
  'grant usage on schema lts_internal to authenticated',
  'grant execute on function lts_internal.may_receive_realtime(text) to authenticated',
];
const ALLOWED_POLICIES = ['lts_private_change_hints_receive'];

const strip = s => s.replace(/--.*$/gm, '');
const norm = s => s.replace(/\s+/g, ' ').trim().toLowerCase();

function audit(sql) {
  const tables = [...sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z0-9_]+)"?\s*\(/gi)].map(m => m[1]);
  const rls = new Set([...sql.matchAll(/alter\s+table\s+(?:only\s+)?(?:if\s+exists\s+)?(?:public\.)?"?([a-z0-9_]+)"?\s+enable\s+row\s+level\s+security/gi)].map(m => m[1]));
  const withoutRls = tables.filter(t => !rls.has(t));
  const definerNoPath = [];
  for (const m of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z0-9_.]+)([\s\S]*?)\bas\s+\$/gi)) {
    if (/security\s+definer/i.test(m[2]) && !/set\s+search_path/i.test(m[2])) definerNoPath.push(m[1]);
  }
  const grants = [...sql.matchAll(/grant\s+[^;]*?\bto\s+[^;]*\b(?:anon|authenticated|public)\b[^;]*/gi)]
    .map(m => norm(m[0])).filter(g => !/^revoke/.test(g));
  const policies = [...sql.matchAll(/create\s+policy\s+"?([a-z0-9_]+)"?/gi)].map(m => m[1]);
  return { tables, withoutRls, definerNoPath, grants, policies };
}

const all = strip(fs.readdirSync(DIR).filter(f => f.endsWith('.sql')).sort()
  .map(f => fs.readFileSync(new URL(f, DIR), 'utf8')).join('\n;\n'));
const result = audit(all);

test('guard is not vacuous: it detects violations in a synthetic migration', () => {
  const bad = audit(`create table public.t(id int);
    create function public.f() returns int language sql security definer as $$ select 1 $$;
    grant select on public.t to anon;
    create policy open_all on public.t for select using (true);`);
  assert.deepEqual(bad.withoutRls, ['t']);
  assert.deepEqual(bad.definerNoPath, ['f']);
  assert.equal(bad.grants.length, 1);
  assert.deepEqual(bad.policies, ['open_all']);
  assert.ok(result.tables.length > 0);
});

test('every public table in migrations enables row level security', () => {
  assert.deepEqual(result.withoutRls, []);
});

test('SECURITY DEFINER functions pin search_path', () => {
  assert.deepEqual(result.definerNoPath, []);
});

test('grants to anon/authenticated/public are limited to the reviewed allowlist', () => {
  assert.deepEqual(result.grants.filter(g => !ALLOWED_CLIENT_GRANTS.includes(g)), []);
});

test('policies are limited to the reviewed allowlist', () => {
  assert.deepEqual(result.policies.filter(p => !ALLOWED_POLICIES.includes(p)), []);
});
