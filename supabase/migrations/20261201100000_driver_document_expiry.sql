-- LTS Documenti Personali – Smart Scadenze V1.0 (additive, owner-only).
-- Extends «I miei documenti → Documenti personali» with document records
-- (patenti e categorie, CQC, carta tachigrafica, ADR, personalizzati), an
-- in-app notification centre, de-duplicated expiry reminders and Web Push
-- subscriptions bound to the authenticated driver.
-- Attachments are NOT a second archive: fronte/retro/PDF are the existing rows
-- of public.lts_driver_personal_documents (same private bucket, same checks).
-- Same model as 20261130120000: RLS on, NO policies, NO grants to anon or
-- authenticated; only the Edge functions (service_role) reach these tables,
-- after JWT + live session + driver role, always filtered by owner_id.
-- Nothing is hard-deleted by the application (subscriptions excepted: they are
-- revocable device credentials, not documents).
-- Rollback: supabase/rollback/20261201100000_driver_document_expiry.down.sql
-- (refuses while any record exists: no data loss).

create or replace function public.lts_driver_reminder_days_valid(p integer[])
returns boolean language sql immutable set search_path = ''
as $$
  select p is not null and cardinality(p) between 1 and 10 and 0 = any(p)
    and (select bool_and(d is not null and d between 0 and 365) and count(*) = count(distinct d) from unnest(p) d);
$$;
revoke all on function public.lts_driver_reminder_days_valid(integer[]) from public, anon, authenticated;
grant execute on function public.lts_driver_reminder_days_valid(integer[]) to service_role;

create table if not exists public.lts_driver_document_records (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete restrict,
  kind text not null check (kind in ('patente','cqc','tachigrafo','adr','personalizzato')),
  label text check (label is null or char_length(btrim(label)) between 1 and 80),
  document_number text check (document_number is null or document_number ~ '^[A-Z0-9][A-Z0-9 ./-]{0,39}$'),
  categories jsonb not null default '[]'::jsonb
    check (jsonb_typeof(categories) = 'array' and jsonb_array_length(categories) <= 15),
  issued_on date check (issued_on is null or issued_on between date '1950-01-01' and date '2100-12-31'),
  expires_on date check (expires_on is null or expires_on between date '1950-01-01' and date '2100-12-31'),
  effective_expires_on date,
  notes text check (notes is null or char_length(notes) <= 1000),
  front_document_id uuid references public.lts_driver_personal_documents(id) on delete restrict,
  back_document_id uuid references public.lts_driver_personal_documents(id) on delete restrict,
  reminder_days integer[] not null default '{90,60,30,15,7,1,0}'
    check (public.lts_driver_reminder_days_valid(reminder_days)),
  renewal_count integer not null default 0 check (renewal_count >= 0),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint record_expiry_required check (kind = 'personalizzato' or expires_on is not null),
  constraint record_custom_label check (kind <> 'personalizzato' or label is not null),
  constraint record_dates_order check (issued_on is null or expires_on is null or expires_on >= issued_on),
  constraint record_attachments_distinct check (front_document_id is null or back_document_id is null
    or front_document_id <> back_document_id),
  constraint record_back_needs_front check (back_document_id is null or front_document_id is not null)
);
create index if not exists lts_driver_document_records_owner
  on public.lts_driver_document_records (owner_id, deleted_at, effective_expires_on);
create index if not exists lts_driver_document_records_due
  on public.lts_driver_document_records (effective_expires_on) where deleted_at is null;

create table if not exists public.lts_driver_document_record_events (
  id bigint generated always as identity primary key,
  record_id uuid not null references public.lts_driver_document_records(id) on delete restrict,
  owner_id uuid not null references auth.users(id) on delete restrict,
  event text not null check (event in ('create','update','renew','trash','restore')),
  previous_expires_on date,
  new_expires_on date,
  happened_at timestamptz not null default now()
);
create index if not exists lts_driver_document_record_events_record
  on public.lts_driver_document_record_events (record_id, happened_at desc);

-- Validation that must hold whatever the caller: category codes per kind,
-- per-category expiry only on licences, same-owner active attachments,
-- 50 active records per owner (race-free), version CAS, renewal semantics.
create or replace function public.lts_driver_document_records_guard()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  item jsonb;
  codes text[] := '{}';
  code text;
  allowed text[];
  cat_expiry date;
  active_count integer;
  attachments_changed boolean;
begin
  if tg_op = 'DELETE' then
    raise exception 'Document records are never hard-deleted by the application.';
  end if;

  allowed := case new.kind
    when 'patente' then array['AM','A1','A2','A','B1','B','BE','C1','C1E','C','CE','D1','D1E','D','DE']
    when 'cqc' then array['merci','persone']
    when 'adr' then array['base','cisterne','classe1','classe7']
    else array[]::text[] end;
  new.effective_expires_on := new.expires_on;
  for item in select value from jsonb_array_elements(new.categories) loop
    if jsonb_typeof(item) <> 'object' or jsonb_typeof(item->'code') <> 'string' then
      raise exception 'LTS_RECORD_INVALID_CATEGORY';
    end if;
    code := item->>'code';
    if not (code = any(allowed)) or code = any(codes) then
      raise exception 'LTS_RECORD_INVALID_CATEGORY';
    end if;
    codes := codes || code;
    if item ? 'expires_on' and jsonb_typeof(item->'expires_on') <> 'null' then
      if new.kind <> 'patente' or jsonb_typeof(item->'expires_on') <> 'string'
         or (item->>'expires_on') !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'LTS_RECORD_INVALID_CATEGORY';
      end if;
      cat_expiry := (item->>'expires_on')::date;
      if cat_expiry < date '1950-01-01' or cat_expiry > date '2100-12-31'
         or (new.issued_on is not null and cat_expiry < new.issued_on) then
        raise exception 'LTS_RECORD_INVALID_CATEGORY';
      end if;
      new.effective_expires_on := least(new.effective_expires_on, cat_expiry);
    end if;
  end loop;
  if new.kind in ('patente','cqc','adr') and cardinality(codes) = 0 then
    raise exception 'LTS_RECORD_INVALID_CATEGORY';
  end if;

  if tg_op = 'INSERT' then
    attachments_changed := true;
  else
    attachments_changed := new.front_document_id is distinct from old.front_document_id
      or new.back_document_id is distinct from old.back_document_id;
  end if;
  if attachments_changed then
    if exists (
      select 1 from unnest(array[new.front_document_id, new.back_document_id]) a(doc_id)
      where a.doc_id is not null and not exists (
        select 1 from public.lts_driver_personal_documents d
        where d.id = a.doc_id and d.owner_id = new.owner_id and d.deleted_at is null)
    ) then
      raise exception using errcode = 'P0001', message = 'LTS_RECORD_ATTACHMENT_NOT_OWNED';
    end if;
  end if;

  if tg_op = 'INSERT' then
    if new.version <> 1 or new.deleted_at is not null or new.renewal_count <> 0 then
      raise exception 'A new document record starts active at version 1.';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.owner_id::text, 128046));
    select count(*) into active_count from public.lts_driver_document_records
      where owner_id = new.owner_id and deleted_at is null;
    if active_count >= 50 then
      raise exception using errcode = 'P0001', message = 'LTS_RECORD_LIMIT';
    end if;
    return new;
  end if;

  if new.id <> old.id or new.owner_id <> old.owner_id or new.kind <> old.kind
     or new.created_at <> old.created_at then
    raise exception 'Immutable document record identity.';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'Document record version must advance by exactly one.';
  end if;
  if new.renewal_count not in (old.renewal_count, old.renewal_count + 1) then
    raise exception 'Renewal counter advances by at most one.';
  end if;
  if new.renewal_count = old.renewal_count + 1 and (new.effective_expires_on is null
     or (old.effective_expires_on is not null and new.effective_expires_on <= old.effective_expires_on)) then
    raise exception using errcode = 'P0001', message = 'LTS_RECORD_RENEWAL_NOT_LATER';
  end if;
  if old.deleted_at is not null and new.deleted_at is null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.owner_id::text, 128046));
    select count(*) into active_count from public.lts_driver_document_records
      where owner_id = new.owner_id and deleted_at is null;
    if active_count >= 50 then
      raise exception using errcode = 'P0001', message = 'LTS_RECORD_LIMIT';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.lts_driver_document_records_guard() from public, anon, authenticated;

-- Audit (AFTER, so the FK to the new row holds). A renewal closes the previous
-- reminder cycle: its notices are marked read and the new expiry starts fresh.
create or replace function public.lts_driver_document_records_audit()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.lts_driver_document_record_events
    (record_id, owner_id, event, previous_expires_on, new_expires_on)
  values (new.id, new.owner_id,
    case when tg_op = 'INSERT' then 'create'
         when new.renewal_count = old.renewal_count + 1 then 'renew'
         when old.deleted_at is null and new.deleted_at is not null then 'trash'
         when old.deleted_at is not null and new.deleted_at is null then 'restore'
         else 'update' end,
    case when tg_op = 'INSERT' then null else old.effective_expires_on end,
    new.effective_expires_on);
  if tg_op = 'UPDATE' then
    if new.effective_expires_on is distinct from old.effective_expires_on or new.deleted_at is not null then
      update public.lts_driver_expiry_notifications
        set read_at = coalesce(read_at, now())
        where record_id = new.id and read_at is null and expires_on is distinct from
          case when new.deleted_at is null then new.effective_expires_on end;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.lts_driver_document_records_audit() from public, anon, authenticated;

drop trigger if exists lts_driver_document_records_guard on public.lts_driver_document_records;
create trigger lts_driver_document_records_guard
  before insert or update or delete on public.lts_driver_document_records
  for each row execute function public.lts_driver_document_records_guard();

create table if not exists public.lts_driver_expiry_notifications (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  record_id uuid not null references public.lts_driver_document_records(id) on delete restrict,
  expires_on date not null,
  threshold integer not null check (threshold between 0 and 365),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  pushed_at timestamptz,
  -- One notice per document, expiry date and reminder step: the database,
  -- not the scheduler, prevents duplicates (also under concurrent runs).
  constraint lts_driver_expiry_notifications_once unique (record_id, expires_on, threshold)
);
create index if not exists lts_driver_expiry_notifications_owner
  on public.lts_driver_expiry_notifications (owner_id, created_at desc);
create index if not exists lts_driver_expiry_notifications_pending
  on public.lts_driver_expiry_notifications (created_at) where pushed_at is null and read_at is null;

drop trigger if exists lts_driver_document_records_audit on public.lts_driver_document_records;
create trigger lts_driver_document_records_audit
  after insert or update on public.lts_driver_document_records
  for each row execute function public.lts_driver_document_records_audit();

-- The ONLY writer of notices. Creates, per active record, the single reminder
-- step due on p_today (smallest offset >= days left; expired => 0), never a
-- larger step once a smaller one exists, never twice. p_owner limits the run
-- to one driver (used after an in-app change); null = every driver (scheduler).
create or replace function public.lts_driver_expiry_generate(p_today date, p_owner uuid default null)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  inserted integer;
begin
  if p_today is null or p_today < date '2020-01-01' or p_today > date '2100-12-31' then
    raise exception 'LTS_EXPIRY_INVALID_DAY';
  end if;
  with due as (
    select r.id, r.owner_id, r.effective_expires_on as expires_on,
      (select min(d) from unnest(r.reminder_days) d where d >= (r.effective_expires_on - p_today)) as threshold
    from public.lts_driver_document_records r
    where r.deleted_at is null and r.effective_expires_on is not null
      and (p_owner is null or r.owner_id = p_owner)
  ), created as (
    insert into public.lts_driver_expiry_notifications (owner_id, record_id, expires_on, threshold)
    select due.owner_id, due.id, due.expires_on, due.threshold from due
    where due.threshold is not null and not exists (
      select 1 from public.lts_driver_expiry_notifications n
      where n.record_id = due.id and n.expires_on = due.expires_on and n.threshold <= due.threshold)
    on conflict on constraint lts_driver_expiry_notifications_once do nothing
    returning 1
  )
  select count(*) into inserted from created;
  return inserted;
end;
$$;
revoke all on function public.lts_driver_expiry_generate(date, uuid) from public, anon, authenticated;
grant execute on function public.lts_driver_expiry_generate(date, uuid) to service_role;

create table if not exists public.lts_driver_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  endpoint_hash text not null unique check (endpoint_hash ~ '^[a-f0-9]{64}$'),
  endpoint text not null check (char_length(endpoint) between 20 and 1024 and endpoint like 'https://%'),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  time_zone text not null default 'Europe/Rome' check (time_zone ~ '^[A-Za-z0-9_+/-]{1,64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_sent_at timestamptz
);
create index if not exists lts_driver_push_subscriptions_owner
  on public.lts_driver_push_subscriptions (owner_id);

-- One digest per device and local day. Claim/lease makes concurrent
-- schedulers send at most once; at most 3 attempts per day.
create table if not exists public.lts_driver_push_receipts (
  subscription_id uuid not null references public.lts_driver_push_subscriptions(id) on delete cascade,
  local_date date not null,
  state text not null check (state in ('sending','sent','retry','failed','gone')),
  claim_token uuid not null,
  lease_until timestamptz not null,
  attempts integer not null default 1 check (attempts between 1 and 3),
  updated_at timestamptz not null default now(),
  primary key (subscription_id, local_date)
);

create or replace function public.lts_driver_push_claim(p_subscription uuid, p_local_date date, p_claim uuid)
returns boolean language sql security invoker set search_path = ''
as $$
  with claimed as (
    insert into public.lts_driver_push_receipts as r
      (subscription_id, local_date, state, claim_token, lease_until)
    values (p_subscription, p_local_date, 'sending', p_claim, now() + interval '2 minutes')
    on conflict (subscription_id, local_date) do update
      set state = 'sending', claim_token = excluded.claim_token, lease_until = excluded.lease_until,
          attempts = r.attempts + 1, updated_at = now()
      where r.attempts < 3 and (r.state = 'retry' or (r.state = 'sending' and r.lease_until <= now()))
    returning 1
  )
  select exists (select 1 from claimed);
$$;
create or replace function public.lts_driver_push_finish(p_subscription uuid, p_local_date date, p_claim uuid, p_state text)
returns boolean language sql security invoker set search_path = ''
as $$
  with done as (
    update public.lts_driver_push_receipts
      set state = p_state, lease_until = now(), updated_at = now()
      where subscription_id = p_subscription and local_date = p_local_date
        and claim_token = p_claim and state = 'sending'
        and p_state in ('sent','retry','failed','gone')
    returning 1
  )
  select exists (select 1 from done);
$$;
revoke all on function public.lts_driver_push_claim(uuid, date, uuid) from public, anon, authenticated;
revoke all on function public.lts_driver_push_finish(uuid, date, uuid, text) from public, anon, authenticated;
grant execute on function public.lts_driver_push_claim(uuid, date, uuid) to service_role;
grant execute on function public.lts_driver_push_finish(uuid, date, uuid, text) to service_role;

alter table public.lts_driver_document_records enable row level security;
alter table public.lts_driver_document_record_events enable row level security;
alter table public.lts_driver_expiry_notifications enable row level security;
alter table public.lts_driver_push_subscriptions enable row level security;
alter table public.lts_driver_push_receipts enable row level security;
-- Deliberately NO policies and NO client grants (Data API cannot reach them).
revoke all on public.lts_driver_document_records from public, anon, authenticated, service_role;
revoke all on public.lts_driver_document_record_events from public, anon, authenticated, service_role;
revoke all on public.lts_driver_expiry_notifications from public, anon, authenticated, service_role;
revoke all on public.lts_driver_push_subscriptions from public, anon, authenticated, service_role;
revoke all on public.lts_driver_push_receipts from public, anon, authenticated, service_role;
revoke all on sequence public.lts_driver_document_record_events_id_seq from public, anon, authenticated, service_role;
-- Edge backend: records read/create/update (never delete); audit read-only
-- (written by trigger); notices read + only read_at/pushed_at updatable
-- (created exclusively by lts_driver_expiry_generate); device subscriptions
-- fully managed (revocable credentials); receipts via the claim functions.
grant select, insert, update on public.lts_driver_document_records to service_role;
grant select on public.lts_driver_document_record_events to service_role;
grant select on public.lts_driver_expiry_notifications to service_role;
grant update (read_at, pushed_at) on public.lts_driver_expiry_notifications to service_role;
grant select, insert, update, delete on public.lts_driver_push_subscriptions to service_role;
grant select, insert, update on public.lts_driver_push_receipts to service_role;
grant execute on function public.lts_driver_document_records_guard() to service_role;
