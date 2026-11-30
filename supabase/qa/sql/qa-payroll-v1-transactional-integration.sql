-- LTS DOCUMENTI V1.0 — QA-only transactional integration of the PRODUCTION schema.
-- Target: LTS-Booking-Auth-QA ONLY. Never run on production.
-- The block ALWAYS ends with an exception, so Postgres rolls back every change
-- (legacy rename, migrations, synthetic users, documents). Success is reported
-- as SQLSTATE QAP00 "QA_PASS ..."; any failure as QAF01 or a native error.
-- Synthetic identities only (example.test, +39000000090x). No real data or PDF bytes.
do $qa$
declare
 orig text := current_user;
 n int := 0;
 a uuid := 'aaaaaaaa-0000-4000-8000-00000000000a';
 b uuid := 'bbbbbbbb-0000-4000-8000-00000000000b';
 m uuid := 'cccccccc-0000-4000-8000-00000000000c';
 d1 uuid := 'd0000000-0000-4000-8000-000000000001';
 d2 uuid := 'd0000000-0000-4000-8000-000000000002';
 d3 uuid := 'd0000000-0000-4000-8000-000000000003';
 d4 uuid := 'd0000000-0000-4000-8000-000000000004';
 d5 uuid := 'd0000000-0000-4000-8000-000000000005';
 h1 text := repeat('a',64); h3 text := repeat('c',64);
 v timestamptz; v2 timestamptz; c int; r record; fp text;
begin
 -- 0. Park the legacy QA prototype tables (0 rows) so the production DDL applies verbatim.
 for r in select cl.relname, cl.relkind from pg_class cl join pg_namespace ns on ns.oid=cl.relnamespace
   where ns.nspname='public' and cl.relkind in ('i','S')
     and cl.relname ~ '^lts_payroll_(documents|audit)(_|$)' and cl.relname !~ 'secure_qa' loop
  if r.relkind='i' then execute format('alter index public.%I rename to %I',r.relname,r.relname||'_lq');
  else execute format('alter sequence public.%I rename to %I',r.relname,r.relname||'_lq'); end if;
 end loop;
 alter table public.lts_payroll_audit rename to lts_payroll_audit_legacy_qa;
 alter table public.lts_payroll_documents rename to lts_payroll_documents_legacy_qa;
 -- Free auto-generated constraint names too, so production names are reproduced exactly.
 for r in select conrelid::regclass::text t, conname from pg_constraint
   where conrelid::regclass::text in ('lts_payroll_documents_legacy_qa','lts_payroll_audit_legacy_qa') and conname !~ '_lq$' loop
  execute format('alter table public.%I rename constraint %I to %I',r.t,r.conname,r.conname||'_lq');
 end loop;
 -- 1. Production migrations, verbatim from supabase/migrations.
 execute $m1$-- LTS · private payroll documents; REVIEW + APPLY IN STAGING FIRST.
-- Do not import payroll content into personal registry archives, Github, or browser backups.
create table if not exists public.lts_payroll_documents (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references auth.users(id),
  uploaded_by uuid not null references auth.users(id),
  published_by uuid references auth.users(id),
  category text not null check (category in ('cedolino','cu','altri')),
  document_year int not null check (document_year between 2000 and 2100),
  document_month int check (document_month between 1 and 12),
  label text not null check (char_length(label) between 1 and 160),
  original_filename text not null check (char_length(original_filename) between 1 and 180),
  object_path text not null unique,
  file_size int not null check (file_size between 1 and 8388608),
  sha256_hex text not null check (sha256_hex ~ '^[a-f0-9]{64}$'),
  state text not null default 'draft' check (state in ('draft','published','archived')),
  created_at timestamptz not null default now(),
  published_at timestamptz,
  first_accessed_at timestamptz,
  acknowledged_at timestamptz,
  archived_at timestamptz,
  constraint payroll_month_required check (category <> 'cedolino' or document_month is not null),
  constraint payroll_receipt_consistent check ((state <> 'draft' or (first_accessed_at is null and acknowledged_at is null)) and
    (acknowledged_at is null or (category='cedolino' and published_at is not null)) and
    (category <> 'cedolino' or first_accessed_at is null or acknowledged_at is not null)),
  constraint payroll_publication_consistent check (
    (state='draft' and published_at is null and archived_at is null)
    or (state='published' and published_at is not null and archived_at is null)
    or (state='archived' and archived_at is not null)
  )
);
create index if not exists lts_payroll_documents_driver_sort
  on public.lts_payroll_documents (driver_id, document_year desc, created_at desc);
create index if not exists lts_payroll_documents_status
  on public.lts_payroll_documents (state, created_at desc);

create table if not exists public.lts_payroll_audit (
  id bigint generated always as identity primary key,
  document_id uuid not null references public.lts_payroll_documents(id),
  actor_id uuid not null references auth.users(id),
  event text not null check (event in ('upload','publish','archive','download','first_access','acknowledge')),
  happened_at timestamptz not null default now()
);
create index if not exists lts_payroll_audit_document
  on public.lts_payroll_audit (document_id, happened_at desc);

-- INSERT/UPDATE and their audit record share the SAME database transaction.
-- Runs with the caller (service_role); no direct anon/authenticated function access.
create or replace function public.lts_payroll_write_audit()
returns trigger language plpgsql security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.lts_payroll_audit (document_id, actor_id, event)
      values (new.id, new.uploaded_by, 'upload');
  elsif tg_op = 'UPDATE' and old.state = 'draft' and new.state = 'published' then
    if new.published_by is null then
      raise exception 'A publishing administrator is required.';
    end if;
    insert into public.lts_payroll_audit (document_id, actor_id, event)
      values (new.id, new.published_by, 'publish');
  end if;
  if tg_op = 'UPDATE' then
    if old.first_accessed_at is null and new.first_accessed_at is not null then
      insert into public.lts_payroll_audit (document_id, actor_id, event)
        values (new.id, new.driver_id, 'first_access');
    end if;
    if old.acknowledged_at is null and new.acknowledged_at is not null then
      insert into public.lts_payroll_audit (document_id, actor_id, event)
        values (new.id, new.driver_id, 'acknowledge');
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.lts_payroll_write_audit() from public, anon, authenticated;
drop trigger if exists lts_payroll_write_audit_trg on public.lts_payroll_documents;
create trigger lts_payroll_write_audit_trg
after insert or update of state, first_accessed_at, acknowledged_at on public.lts_payroll_documents
for each row execute function public.lts_payroll_write_audit();

-- Cedolino receipt records availability BEFORE PDF access. It is not a view,
-- a signature or proof of payment. First PDF access requires the receipt.
-- Server-only RPCs; driver_id is supplied exclusively after verified JWT and role checks.
-- Database timestamps are idempotent and do not rely on the device clock.
create or replace function public.lts_payroll_mark_first_access(p_document_id uuid,p_driver_id uuid)
returns timestamptz language plpgsql security invoker
set search_path=''
as $$
declare v_at timestamptz;
begin
 update public.lts_payroll_documents
 set first_accessed_at=coalesce(first_accessed_at,now())
 where id=p_document_id and driver_id=p_driver_id and state='published'
   and (category <> 'cedolino' or acknowledged_at is not null)
 returning first_accessed_at into v_at;
 return v_at;
end;
$$;
create or replace function public.lts_payroll_acknowledge(p_document_id uuid,p_driver_id uuid)
returns timestamptz language plpgsql security invoker
set search_path=''
as $$
declare v_at timestamptz;
begin
 update public.lts_payroll_documents
 set acknowledged_at=coalesce(acknowledged_at,now())
 where id=p_document_id and driver_id=p_driver_id and category='cedolino'
   and state='published'
 returning acknowledged_at into v_at;
 return v_at;
end;
$$;
revoke all on function public.lts_payroll_mark_first_access(uuid,uuid) from public,anon,authenticated;
revoke all on function public.lts_payroll_acknowledge(uuid,uuid) from public,anon,authenticated;
grant execute on function public.lts_payroll_mark_first_access(uuid,uuid) to service_role;
grant execute on function public.lts_payroll_acknowledge(uuid,uuid) to service_role;

alter table public.lts_payroll_documents enable row level security;
alter table public.lts_payroll_audit enable row level security;
-- Deliberately NO anon or authenticated policies: ONLY trusted Edge backend with
-- service_role, independent JWT + live-session + account role + admin-MFA checks.
revoke all on public.lts_payroll_documents from anon, authenticated;
revoke all on public.lts_payroll_audit from anon, authenticated;
revoke all on sequence public.lts_payroll_audit_id_seq from anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lts-payroll-private','lts-payroll-private',false,8388608,array['application/pdf'])
on conflict (id) do update set public=false,
 file_size_limit=excluded.file_size_limit, allowed_mime_types=excluded.allowed_mime_types;
-- Never create SELECT/INSERT/UPDATE/DELETE storage.objects policies for anon/authenticated.
-- Edge function uses its private service_role client to access the bucket.
$m1$;
 execute $m2$-- Candidate production migration: NOT applied to production.
-- Receipt and document bytes remain immutable; revoke preserves all history.
create or replace function public.lts_payroll_revoke(p_document_id uuid,p_actor_id uuid)
returns timestamptz language plpgsql security invoker set search_path=''
as $$
declare v_at timestamptz;
begin
 if not exists(select 1 from public.lts_account_access where user_id=p_actor_id
  and role='admin' and enabled=true and removed_at is null) then
  return null;
 end if;
 update public.lts_payroll_documents set state='archived',archived_at=now()
 where id=p_document_id and state='published'
 returning archived_at into v_at;
 if v_at is not null then
  insert into public.lts_payroll_audit(document_id,actor_id,event)
   values(p_document_id,p_actor_id,'archive');
 end if;
 return v_at;
end;
$$;
revoke all on function public.lts_payroll_revoke(uuid,uuid) from public,anon,authenticated;
grant execute on function public.lts_payroll_revoke(uuid,uuid) to service_role;
$m2$;
 execute $m3$-- LTS documenti fase 2: production test audience, initially EMPTY.
-- Never add real drivers without authorization. Keep LTS_PAYROLL_ENABLED OFF.
-- At most two testers with driver role and one enrolled admin MFA tester.
-- No public Data API access: service-role Edge can only SELECT.
create table if not exists public.lts_payroll_test_allowlist (
 slot text primary key check (slot in ('driver_a','driver_b','admin')),
 user_id uuid not null unique references auth.users(id) on delete cascade,
 role text not null check (role in ('driver','admin')),
 enabled boolean not null default false,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 constraint payroll_test_slot_role check (
  (slot in ('driver_a','driver_b') and role='driver')
  or (slot='admin' and role='admin')
 ),
 constraint payroll_test_max_duration check (
  expires_at > created_at and expires_at <= created_at + interval '7 days'
 )
);
comment on table public.lts_payroll_test_allowlist is
 'Manual, temporary LTS payroll test audience. Zero rows = zero API access even if the feature flag is accidentally enabled. Never store passwords, tokens or PDF data.';
alter table public.lts_payroll_test_allowlist enable row level security;
revoke all on public.lts_payroll_test_allowlist from public,anon,authenticated,service_role;
grant select on public.lts_payroll_test_allowlist to service_role;
-- No policies; no application INSERT/UPDATE/DELETE, no automatic testers.
$m3$;
 execute $m4$-- Production Phase 2 follow-up: the Edge service_role may only READ test seats.
-- Privileged SQL owner assigns test users after separate authorization.
-- No user rows are inserted, edited, enabled or removed by this migration.
revoke all on public.lts_payroll_test_allowlist from public, anon, authenticated, service_role;
grant select on public.lts_payroll_test_allowlist to service_role;
$m4$;

 -- 2. Structural fingerprint must equal the production V5 database (read 2026-11-30).
 select string_agg(s.fk||'='||s.fv,',' order by s.fk) into fp from (
  select 'cols' fk, md5(string_agg(table_name||'.'||column_name||':'||data_type||':'||is_nullable||':'||coalesce(column_default,''),'|' order by table_name,column_name)) fv from information_schema.columns where table_schema='public' and table_name in ('lts_payroll_documents','lts_payroll_audit','lts_payroll_test_allowlist')
  union all select 'cons', md5(string_agg(conrelid::regclass||':'||conname||':'||pg_get_constraintdef(oid),'|' order by conrelid::regclass::text,conname)) from pg_constraint where conrelid::regclass::text in ('lts_payroll_documents','lts_payroll_audit','lts_payroll_test_allowlist')
  union all select 'fns', md5(string_agg(proname||':'||md5(prosrc)||':'||prosecdef,'|' order by proname)) from pg_proc p join pg_namespace n2 on n2.oid=p.pronamespace where n2.nspname='public' and proname in ('lts_payroll_write_audit','lts_payroll_mark_first_access','lts_payroll_acknowledge','lts_payroll_revoke')
  union all select 'idx', md5(string_agg(indexname||':'||indexdef,'|' order by indexname)) from pg_indexes where schemaname='public' and tablename in ('lts_payroll_documents','lts_payroll_audit','lts_payroll_test_allowlist')
 ) s;
 if fp is distinct from 'cols=64b90c07ebf5cb31578b4f1a658ea267,cons=2d51d3b406516d1a2d7501adf59f5510,fns=1a6690af86830e0cd850af3dab6a9e7e,idx=778e9d9b17d1d52ccfff5f1a10eeef7e' then
  raise exception using errcode='QAF01', message='FAIL schema fingerprint differs from production: '||fp; end if;
 n:=n+1;
 -- 3. New V1.0 migration (duplicate guard).
 execute $m5$-- LTS DOCUMENTI V1.0 — race-safe duplicate guard. APPLY TO QA FIRST; production
-- only after explicit authorization (see docs/lts-documenti-v1-release.md).
-- Mirrors the Edge pre-check: the same PDF bytes cannot be active twice for the
-- same driver and year. Archived (revoked) documents are excluded, so history is
-- preserved and no existing row is modified, published or deleted.
-- Pre-check on production 2026-11-30: 0 conflicting active rows.
create unique index if not exists lts_payroll_documents_active_unique_pdf
  on public.lts_payroll_documents (driver_id, document_year, sha256_hex)
  where state <> 'archived';
$m5$;
 n:=n+1;
 -- 4. Synthetic identities (rolled back).
 insert into auth.users(id,aud,role,email,instance_id) values
  (a,'authenticated','authenticated','qa-v1-driver-a@example.test','00000000-0000-0000-0000-000000000000'),
  (b,'authenticated','authenticated','qa-v1-driver-b@example.test','00000000-0000-0000-0000-000000000000'),
  (m,'authenticated','authenticated','qa-v1-admin@example.test','00000000-0000-0000-0000-000000000000');
 insert into public.lts_account_access(user_id,phone_e164,role) values
  (a,'+390000000901','driver'),(b,'+390000000902','driver'),(m,'+390000000903','admin');
 insert into public.lts_pending_drivers(phone_e164,first_name,last_name,auth_user_id) values
  ('+390000000901','Milano','Pasquale',a),('+390000000902','Synthetic','Driver',b);
 -- 5. Allowlist: 7-day cap, slot/role binding, expiry and the renewal pattern.
 insert into public.lts_payroll_test_allowlist(slot,user_id,role,enabled,expires_at) values
  ('driver_a',a,'driver',true,now()+interval '7 days'),('driver_b',b,'driver',true,now()+interval '1 day');
 begin
  insert into public.lts_payroll_test_allowlist(slot,user_id,role,enabled,expires_at) values ('admin',m,'admin',true,now()+interval '8 days');
  raise exception using errcode='QAF01', message='FAIL allowlist accepted more than 7 days';
 exception when check_violation then n:=n+1; end;
 begin
  insert into public.lts_payroll_test_allowlist(slot,user_id,role,enabled,expires_at) values ('admin',b,'driver',true,now()+interval '1 day');
  raise exception using errcode='QAF01', message='FAIL allowlist accepted slot/role mismatch';
 exception when check_violation then n:=n+1; end;
 begin
  update public.lts_payroll_test_allowlist set expires_at=created_at+interval '8 days' where slot='driver_a';
  raise exception using errcode='QAF01', message='FAIL expiry extended beyond created_at+7d';
 exception when check_violation then n:=n+1; end;
 -- Documented renewal: reset created_at together with expires_at (max 7 days).
 update public.lts_payroll_test_allowlist set created_at=now(),expires_at=now()+interval '7 days' where slot='driver_a';
 get diagnostics c=row_count; if c<>1 then raise exception using errcode='QAF01', message='FAIL renewal'; end if; n:=n+1;
 -- Simulate driver_b expired (as driver_a in production on 2026-11-26).
 update public.lts_payroll_test_allowlist set created_at=now()-interval '3 days',expires_at=now()-interval '1 day' where slot='driver_b';
 -- 6. Edge service_role: may only READ seats.
 perform set_config('role','service_role',true);
 select count(*) into c from public.lts_payroll_test_allowlist where enabled and expires_at>now();
 if c<>1 then raise exception using errcode='QAF01', message='FAIL active seats '||c; end if; n:=n+1;
 select count(*) into c from public.lts_payroll_test_allowlist where user_id=b and enabled and expires_at>now();
 if c<>0 then raise exception using errcode='QAF01', message='FAIL expired seat still active'; end if; n:=n+1;
 begin
  update public.lts_payroll_test_allowlist set expires_at=now()+interval '1 day' where slot='driver_b';
  raise exception using errcode='QAF01', message='FAIL service_role can modify seats';
 exception when insufficient_privilege then n:=n+1; end;
 begin
  delete from public.lts_payroll_test_allowlist;
  raise exception using errcode='QAF01', message='FAIL service_role can delete seats';
 exception when insufficient_privilege then n:=n+1; end;
 -- 7. Document lifecycle exactly as the Edge backend performs it (service_role).
 insert into public.lts_payroll_documents(id,driver_id,uploaded_by,category,document_year,document_month,label,original_filename,object_path,file_size,sha256_hex)
  values (d1,a,m,'cedolino',2026,11,'QA cedolino','qa.pdf',a||'/2026/'||d1||'.pdf',1000,h1),
         (d2,a,m,'cedolino',2026,10,'QA bozza','qa2.pdf',a||'/2026/'||d2||'.pdf',1000,repeat('b',64)),
         (d3,a,m,'cu',2026,null,'QA CU','qa3.pdf',a||'/2026/'||d3||'.pdf',1000,h3);
 select count(*) into c from public.lts_payroll_audit where event='upload' and document_id in (d1,d2,d3);
 if c<>3 then raise exception using errcode='QAF01', message='FAIL upload audit '||c; end if; n:=n+1;
 begin
  update public.lts_payroll_documents set state='published',published_at=now() where id=d2;
  raise exception using errcode='QAF01', message='FAIL publish without administrator';
 exception when raise_exception then n:=n+1; end;
 update public.lts_payroll_documents set state='published',published_by=m,published_at=now() where id in (d1,d3) and state='draft';
 select count(*) into c from public.lts_payroll_audit where event='publish';
 if c<>2 then raise exception using errcode='QAF01', message='FAIL publish audit '||c; end if; n:=n+1;
 if public.lts_payroll_acknowledge(d2,a) is not null then raise exception using errcode='QAF01', message='FAIL ack on draft'; end if; n:=n+1;
 if public.lts_payroll_mark_first_access(d1,a) is not null then raise exception using errcode='QAF01', message='FAIL first access before ack'; end if; n:=n+1;
 if public.lts_payroll_acknowledge(d1,b) is not null then raise exception using errcode='QAF01', message='FAIL cross-driver ack (BOLA)'; end if; n:=n+1;
 if public.lts_payroll_mark_first_access(d1,b) is not null then raise exception using errcode='QAF01', message='FAIL cross-driver access (BOLA)'; end if; n:=n+1;
 v:=public.lts_payroll_acknowledge(d1,a); v2:=public.lts_payroll_acknowledge(d1,a);
 if v is null or v<>v2 then raise exception using errcode='QAF01', message='FAIL ack idempotency'; end if; n:=n+1;
 v:=public.lts_payroll_mark_first_access(d1,a); v2:=public.lts_payroll_mark_first_access(d1,a);
 if v is null or v<>v2 then raise exception using errcode='QAF01', message='FAIL first access idempotency'; end if; n:=n+1;
 select count(*) into c from public.lts_payroll_audit where document_id=d1 and event in ('acknowledge','first_access');
 if c<>2 then raise exception using errcode='QAF01', message='FAIL receipt audit count '||c; end if; n:=n+1;
 if public.lts_payroll_acknowledge(d3,a) is not null then raise exception using errcode='QAF01', message='FAIL ack on non-cedolino'; end if; n:=n+1;
 if public.lts_payroll_mark_first_access(d3,a) is null then raise exception using errcode='QAF01', message='FAIL CU first access'; end if; n:=n+1;
 begin
  update public.lts_payroll_documents set acknowledged_at=now() where id=d2;
  raise exception using errcode='QAF01', message='FAIL receipt on draft accepted';
 exception when check_violation then n:=n+1; end;
 -- 8. Revoke / archive: admin only, once, history preserved, no further receipts.
 if public.lts_payroll_revoke(d1,a) is not null then raise exception using errcode='QAF01', message='FAIL driver revoke'; end if; n:=n+1;
 if public.lts_payroll_revoke(d1,m) is null then raise exception using errcode='QAF01', message='FAIL admin revoke'; end if; n:=n+1;
 if public.lts_payroll_revoke(d1,m) is not null then raise exception using errcode='QAF01', message='FAIL double revoke'; end if; n:=n+1;
 if public.lts_payroll_mark_first_access(d1,a) is not null or public.lts_payroll_acknowledge(d1,a) is not null then
  raise exception using errcode='QAF01', message='FAIL receipt after revoke'; end if; n:=n+1;
 select count(*) into c from public.lts_payroll_documents where id=d1 and state='archived' and acknowledged_at is not null;
 if c<>1 then raise exception using errcode='QAF01', message='FAIL archived history'; end if; n:=n+1;
 -- 9. Duplicate guard and Storage key uniqueness.
 begin
  insert into public.lts_payroll_documents(id,driver_id,uploaded_by,category,document_year,label,original_filename,object_path,file_size,sha256_hex)
   values (d4,a,m,'cu',2026,'dup','d.pdf',a||'/2026/'||d4||'.pdf',1000,h3);
  raise exception using errcode='QAF01', message='FAIL active duplicate accepted';
 exception when unique_violation then n:=n+1; end;
 insert into public.lts_payroll_documents(id,driver_id,uploaded_by,category,document_year,document_month,label,original_filename,object_path,file_size,sha256_hex)
  values (d4,a,m,'cedolino',2026,11,'reupload after revoke','r.pdf',a||'/2026/'||d4||'.pdf',1000,h1);
 n:=n+1;
 begin
  insert into public.lts_payroll_documents(id,driver_id,uploaded_by,category,document_year,label,original_filename,object_path,file_size,sha256_hex)
   values (d5,a,m,'altri',2026,'path','p.pdf',a||'/2026/'||d4||'.pdf',1000,repeat('e',64));
  raise exception using errcode='QAF01', message='FAIL duplicate object_path accepted';
 exception when unique_violation then n:=n+1; end;
 perform set_config('role',orig,true);
 -- 10. Client roles: no table, function or private bucket access (RLS + grants).
 for r in select unnest(array['authenticated','anon']) as rl loop
  perform set_config('request.jwt.claims',json_build_object('sub',a,'role',r.rl)::text,true);
  perform set_config('role',r.rl,true);
  begin perform 1 from public.lts_payroll_documents; raise exception using errcode='QAF01', message='FAIL '||r.rl||' reads documents';
  exception when insufficient_privilege then n:=n+1; end;
  begin perform 1 from public.lts_payroll_audit; raise exception using errcode='QAF01', message='FAIL '||r.rl||' reads audit';
  exception when insufficient_privilege then n:=n+1; end;
  begin perform 1 from public.lts_payroll_test_allowlist; raise exception using errcode='QAF01', message='FAIL '||r.rl||' reads allowlist';
  exception when insufficient_privilege then n:=n+1; end;
  begin perform public.lts_payroll_acknowledge(d4,a); raise exception using errcode='QAF01', message='FAIL '||r.rl||' calls acknowledge';
  exception when insufficient_privilege then n:=n+1; end;
  begin perform public.lts_payroll_revoke(d4,m); raise exception using errcode='QAF01', message='FAIL '||r.rl||' calls revoke';
  exception when insufficient_privilege then n:=n+1; end;
  begin
   select count(*) into c from storage.objects where bucket_id='lts-payroll-private';
   if c<>0 then raise exception using errcode='QAF01', message='FAIL '||r.rl||' lists private bucket'; end if;
   n:=n+1;
  exception when insufficient_privilege then n:=n+1; end;
  perform set_config('role',orig,true);
 end loop;
 select public into strict r from storage.buckets where id='lts-payroll-private';
 if r.public then raise exception using errcode='QAF01', message='FAIL bucket public'; end if; n:=n+1;
 raise exception using errcode='QAP00', message=format('QA_PASS checks=%s schema_matches_production=yes rolled_back=yes',n);
end
$qa$;
