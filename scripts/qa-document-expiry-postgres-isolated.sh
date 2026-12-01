#!/usr/bin/env bash
# LTS Documenti Personali – Smart Scadenze V1.0: real PostgreSQL contract test.
# Synthetic, isolated database only (created and dropped here). Never point at
# a remote server: PGHOST must be loopback. No Supabase project is contacted.
set -euo pipefail
test "${PGHOST:-}" = 127.0.0.1
test "${PGUSER:-}" = postgres
export PGCONNECT_TIMEOUT=5
DB=lts_doc_expiry_test
cd "$(dirname "$0")/.."
psql -X -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null
trap 'psql -X -d postgres -c "drop database if exists '"$DB"'" >/dev/null 2>&1 || true' EXIT
q(){ psql -X -q -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
q <<'SQL'
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role bypassrls; end if;
end $$;
create schema auth;
create table auth.users(id uuid primary key);
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
grant usage on schema public, auth to service_role;
insert into auth.users values ('aaaaaaaa-0000-4000-8000-00000000000a'),('bbbbbbbb-0000-4000-8000-00000000000b');
SQL
q -f supabase/migrations/20261130120000_driver_personal_documents.sql
q -f supabase/migrations/20261130170000_personal_document_atomic_quota.sql
q -f supabase/migrations/20261201100000_driver_document_expiry.sql
# Re-applying must be harmless (idempotent DDL).
q -f supabase/migrations/20261201100000_driver_document_expiry.sql
q <<'SQL'
-- Synthetic files: A owns two active files and one trashed; B owns one.
insert into public.lts_driver_personal_documents(id,owner_id,title,folder,original_filename,mime_type,object_path,file_size,sha256_hex)
select id::uuid,owner::uuid,'File','patente','f.pdf','application/pdf',owner||'/'||id||'.pdf',100,repeat(h,64)
from (values ('a1000000-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-00000000000a','1'),
             ('a2000000-0000-4000-8000-000000000002','aaaaaaaa-0000-4000-8000-00000000000a','2'),
             ('a3000000-0000-4000-8000-000000000003','aaaaaaaa-0000-4000-8000-00000000000a','3'),
             ('b1000000-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-00000000000b','4')) v(id,owner,h);
set role service_role;
update public.lts_driver_personal_documents set deleted_at=now(),version=2 where id='a3000000-0000-4000-8000-000000000003';
do $$
declare
  a constant uuid := 'aaaaaaaa-0000-4000-8000-00000000000a';
  b constant uuid := 'bbbbbbbb-0000-4000-8000-00000000000b';
  r1 constant uuid := 'c1000000-0000-4000-8000-000000000001';
  n integer;
  eff date;
begin
  -- Licence with per-category expiry: effective = earliest (CE).
  insert into public.lts_driver_document_records(id,owner_id,kind,document_number,categories,issued_on,expires_on,front_document_id,back_document_id)
  values (r1,a,'patente','U1234567X',
    '[{"code":"B","expires_on":null},{"code":"CE","expires_on":"2027-01-15"}]',
    '2020-01-01','2030-01-01','a1000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000002');
  select effective_expires_on into eff from public.lts_driver_document_records where id=r1;
  if eff <> date '2027-01-15' then raise exception 'effective expiry %', eff; end if;
  if (select event from public.lts_driver_document_record_events where record_id=r1) <> 'create' then raise exception 'create audit missing'; end if;

  -- Attachment of another driver or in the trash is refused (no IDOR).
  begin
    insert into public.lts_driver_document_records(id,owner_id,kind,expires_on,front_document_id)
    values (gen_random_uuid(),a,'tachigrafo','2028-01-01','b1000000-0000-4000-8000-000000000001');
    raise exception 'foreign attachment accepted';
  exception when raise_exception then if sqlerrm <> 'LTS_RECORD_ATTACHMENT_NOT_OWNED' then raise; end if; end;
  begin
    insert into public.lts_driver_document_records(id,owner_id,kind,expires_on,front_document_id)
    values (gen_random_uuid(),a,'tachigrafo','2028-01-01','a3000000-0000-4000-8000-000000000003');
    raise exception 'trashed attachment accepted';
  exception when raise_exception then if sqlerrm <> 'LTS_RECORD_ATTACHMENT_NOT_OWNED' then raise; end if; end;
  -- Category rules per kind.
  begin
    insert into public.lts_driver_document_records(id,owner_id,kind,expires_on,categories)
    values (gen_random_uuid(),a,'cqc','2028-01-01','[{"code":"CE"}]');
    raise exception 'licence category accepted on CQC';
  exception when raise_exception then if sqlerrm <> 'LTS_RECORD_INVALID_CATEGORY' then raise; end if; end;
  begin
    insert into public.lts_driver_document_records(id,owner_id,kind,expires_on,categories)
    values (gen_random_uuid(),a,'patente','2028-01-01','[{"code":"C"},{"code":"C"}]');
    raise exception 'duplicate category accepted';
  exception when raise_exception then if sqlerrm <> 'LTS_RECORD_INVALID_CATEGORY' then raise; end if; end;
  begin
    insert into public.lts_driver_document_records(id,owner_id,kind,expires_on)
    values (gen_random_uuid(),a,'personalizzato',null);
    raise exception 'custom record without label accepted';
  exception when check_violation then null; end;
  begin
    insert into public.lts_driver_document_records(id,owner_id,kind,expires_on,reminder_days)
    values (gen_random_uuid(),a,'tachigrafo','2028-01-01','{30,7}');
    raise exception 'reminders without 0 accepted';
  exception when check_violation then null; end;
  begin
    insert into public.lts_driver_document_records(id,owner_id,kind,issued_on,expires_on)
    values (gen_random_uuid(),a,'tachigrafo','2028-01-02','2028-01-01');
    raise exception 'expiry before issue accepted';
  exception when check_violation then null; end;

  -- Notices: only the current step, never twice, never a larger step later.
  n := public.lts_driver_expiry_generate('2026-12-01');      -- 45 days left -> 60
  if n <> 1 then raise exception 'expected 1 notice, got %', n; end if;
  n := public.lts_driver_expiry_generate('2026-12-01');
  if n <> 0 then raise exception 'duplicate notice'; end if;
  n := public.lts_driver_expiry_generate('2026-12-02');      -- still 60 step
  if n <> 0 then raise exception 'same step regenerated'; end if;
  n := public.lts_driver_expiry_generate('2026-12-20');      -- 26 days -> 30
  if n <> 1 then raise exception 'step 30 missing'; end if;
  n := public.lts_driver_expiry_generate('2027-01-14');      -- 1 day -> 1 (15 and 7 were skipped by downtime: no flood)
  if n <> 1 then raise exception 'step 1 missing'; end if;
  n := public.lts_driver_expiry_generate('2027-03-01');      -- expired -> 0 once
  if n <> 1 then raise exception 'expiry notice missing'; end if;
  n := public.lts_driver_expiry_generate('2027-04-01');
  if n <> 0 then raise exception 'expired notice repeated'; end if;
  if (select array_agg(threshold order by threshold desc) from public.lts_driver_expiry_notifications where record_id=r1)
     <> array[60,30,1,0] then raise exception 'unexpected steps'; end if;
  -- Owner-scoped run touches only that owner.
  n := public.lts_driver_expiry_generate('2027-04-01', b);
  if n <> 0 then raise exception 'owner filter leaked'; end if;

  -- CAS: version must advance by exactly one.
  begin
    update public.lts_driver_document_records set notes='x',version=version+2 where id=r1;
    raise exception 'version jump accepted';
  exception when raise_exception then if sqlerrm not like 'Document record version%' then raise; end if; end;
  -- Renewal must move the effective expiry forward.
  begin
    update public.lts_driver_document_records set renewal_count=1,version=2,
      categories='[{"code":"B","expires_on":null},{"code":"CE","expires_on":"2026-12-31"}]' where id=r1;
    raise exception 'backward renewal accepted';
  exception when raise_exception then if sqlerrm <> 'LTS_RECORD_RENEWAL_NOT_LATER' then raise; end if; end;
  update public.lts_driver_document_records set renewal_count=1,version=2,issued_on='2027-03-01',expires_on='2037-03-01',
    categories='[{"code":"B","expires_on":null},{"code":"CE","expires_on":"2032-03-01"}]' where id=r1;
  if (select event from public.lts_driver_document_record_events where record_id=r1 order by id desc limit 1) <> 'renew'
    then raise exception 'renew audit missing'; end if;
  if exists (select 1 from public.lts_driver_expiry_notifications where record_id=r1 and read_at is null)
    then raise exception 'old cycle not closed by renewal'; end if;
  -- New cycle starts fresh for the new expiry.
  n := public.lts_driver_expiry_generate('2032-01-15');
  if n <> 1 or not exists (select 1 from public.lts_driver_expiry_notifications
     where record_id=r1 and expires_on='2032-03-01' and threshold=60) then raise exception 'new cycle missing'; end if;

  -- Immutable identity, no hard delete.
  begin
    update public.lts_driver_document_records set owner_id=b,version=4 where id=r1;
    raise exception 'owner change accepted';
  exception when raise_exception then if sqlerrm <> 'Immutable document record identity.' then raise; end if; end;
  begin
    delete from public.lts_driver_document_records where id=r1;
    raise exception 'delete allowed';
  exception when insufficient_privilege then null; end;
  -- Trash closes notices and stops generation; restore is audited.
  update public.lts_driver_document_records set deleted_at=now(),version=3 where id=r1;
  if exists (select 1 from public.lts_driver_expiry_notifications where record_id=r1 and read_at is null)
    then raise exception 'trash left open notices'; end if;
  if public.lts_driver_expiry_generate('2032-02-20') <> 0 then raise exception 'trashed record notified'; end if;
  update public.lts_driver_document_records set deleted_at=null,version=4 where id=r1;
  if (select event from public.lts_driver_document_record_events where record_id=r1 order by id desc limit 1) <> 'restore'
    then raise exception 'restore audit missing'; end if;

  -- Notices: service_role may set read/pushed timestamps only.
  begin
    insert into public.lts_driver_expiry_notifications(owner_id,record_id,expires_on,threshold) values (a,r1,'2040-01-01',5);
    raise exception 'direct notice insert allowed';
  exception when insufficient_privilege then null; end;
  begin
    update public.lts_driver_expiry_notifications set threshold=5;
    raise exception 'threshold update allowed';
  exception when insufficient_privilege then null; end;
end $$;

-- Push receipts: one claim per device and day, lease and 3-attempt cap.
insert into public.lts_driver_push_subscriptions(id,owner_id,endpoint_hash,endpoint,p256dh,auth)
values ('d1000000-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-00000000000a',repeat('a',64),
  'https://fcm.googleapis.com/fcm/send/synthetic','B'||repeat('A',86),repeat('A',22));
do $$
declare s constant uuid := 'd1000000-0000-4000-8000-000000000001';
begin
  if not public.lts_driver_push_claim(s,'2026-12-01','e1000000-0000-4000-8000-000000000001') then raise exception 'first claim refused'; end if;
  if public.lts_driver_push_claim(s,'2026-12-01','e2000000-0000-4000-8000-000000000002') then raise exception 'concurrent claim accepted'; end if;
  if public.lts_driver_push_finish(s,'2026-12-01','e2000000-0000-4000-8000-000000000002','sent') then raise exception 'foreign claim finished'; end if;
  if not public.lts_driver_push_finish(s,'2026-12-01','e1000000-0000-4000-8000-000000000001','retry') then raise exception 'finish refused'; end if;
  if not public.lts_driver_push_claim(s,'2026-12-01','e3000000-0000-4000-8000-000000000003') then raise exception 'retry claim refused'; end if;
  perform public.lts_driver_push_finish(s,'2026-12-01','e3000000-0000-4000-8000-000000000003','retry');
  if not public.lts_driver_push_claim(s,'2026-12-01','e4000000-0000-4000-8000-000000000004') then raise exception 'third attempt refused'; end if;
  perform public.lts_driver_push_finish(s,'2026-12-01','e4000000-0000-4000-8000-000000000004','retry');
  if public.lts_driver_push_claim(s,'2026-12-01','e5000000-0000-4000-8000-000000000005') then raise exception 'fourth attempt accepted'; end if;
  if not public.lts_driver_push_claim(s,'2026-12-02','e6000000-0000-4000-8000-000000000006') then raise exception 'next day refused'; end if;
  perform public.lts_driver_push_finish(s,'2026-12-02','e6000000-0000-4000-8000-000000000006','sent');
  if public.lts_driver_push_claim(s,'2026-12-02','e7000000-0000-4000-8000-000000000007') then raise exception 'sent digest re-claimed'; end if;
end $$;
reset role;

-- Concurrency: two sessions racing for the 50th (last) active record slot.
do $$ begin
  for i in 1..49 loop
    insert into public.lts_driver_document_records(id,owner_id,kind,expires_on)
    values (gen_random_uuid(),'bbbbbbbb-0000-4000-8000-00000000000b','tachigrafo','2030-01-01');
  end loop;
end $$;

-- Clients have no path at all.
do $$
declare t text;
begin
  foreach t in array array['lts_driver_document_records','lts_driver_document_record_events',
    'lts_driver_expiry_notifications','lts_driver_push_subscriptions','lts_driver_push_receipts'] loop
    if has_table_privilege('anon','public.'||t,'SELECT') or has_table_privilege('authenticated','public.'||t,'SELECT')
       or has_table_privilege('authenticated','public.'||t,'INSERT') or has_table_privilege('authenticated','public.'||t,'UPDATE') then
      raise exception 'client privilege on %', t;
    end if;
    if not (select relrowsecurity from pg_class where oid=('public.'||t)::regclass) then raise exception 'RLS off on %', t; end if;
    if exists (select 1 from pg_policies where tablename=t) then raise exception 'unexpected policy on %', t; end if;
  end loop;
  if has_function_privilege('authenticated','public.lts_driver_expiry_generate(date,uuid)','EXECUTE')
     or has_function_privilege('anon','public.lts_driver_push_claim(uuid,date,uuid)','EXECUTE')
     or has_function_privilege('authenticated','public.lts_driver_push_finish(uuid,date,uuid,text)','EXECUTE') then
    raise exception 'client can call expiry RPC';
  end if;
end $$;
SQL
insert_one(){
  q <<'SQL'
begin;
set local role service_role;
insert into public.lts_driver_document_records(id,owner_id,kind,expires_on)
values (gen_random_uuid(),'bbbbbbbb-0000-4000-8000-00000000000b','tachigrafo','2030-01-01');
select pg_sleep(1) \gset
commit;
SQL
}
work=$(mktemp -d)
insert_one >"$work/a" 2>&1 & first=$!
insert_one >"$work/b" 2>&1 & second=$!
set +e; wait "$first"; ra=$?; wait "$second"; rb=$?; set -e
if ! { [[ $ra -eq 0 && $rb -ne 0 ]] || [[ $rb -eq 0 && $ra -ne 0 ]]; }; then cat "$work/a" "$work/b"; exit 1; fi
grep -q LTS_RECORD_LIMIT "$work/a" "$work/b"
test "$(q -Atc "select count(*) from public.lts_driver_document_records where owner_id='bbbbbbbb-0000-4000-8000-00000000000b' and deleted_at is null")" = 50
rm -f -- "$work/a" "$work/b"; rmdir -- "$work"

# Rollback refuses while records exist (no data loss).
if q -f supabase/rollback/20261201100000_driver_document_expiry.down.sql >/dev/null 2>&1; then
  echo 'Rollback dropped tables holding records'; exit 1
fi
test "$(q -Atc 'select count(*) from public.lts_driver_document_records')" -gt 0
echo 'PostgreSQL document expiry: validation, ownership, dedup, renewal, CAS, receipts, quota, privileges and rollback guard passed.'
