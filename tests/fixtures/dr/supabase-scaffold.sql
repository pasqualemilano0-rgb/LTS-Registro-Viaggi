-- LTS DR drill — minimal, SYNTHETIC stand-in for the Supabase-managed parts of a
-- project (roles, auth, storage, realtime) plus the base tables created before the
-- migrations kept in this repository. Isolated local PostgreSQL only.
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','service_role','authenticator','supabase_admin','supabase_auth_admin','supabase_storage_admin','dashboard_user'] loop
    if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if;
  end loop;
end $$;
alter role service_role bypassrls;
create extension if not exists pgcrypto;

create schema auth;
create table auth.users(
  id uuid primary key, aud text, role text, email text unique, phone text unique,
  encrypted_password text, email_confirmed_at timestamptz, phone_confirmed_at timestamptz,
  raw_app_meta_data jsonb, raw_user_meta_data jsonb, is_anonymous boolean not null default false,
  banned_until timestamptz, deleted_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table auth.identities(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null, provider_id text not null, identity_data jsonb not null, created_at timestamptz default now(), unique(provider_id, provider));
create table auth.mfa_factors(id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
  factor_type text not null, status text not null, secret text, created_at timestamptz default now());
create table auth.sessions(id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, aal text,
  created_at timestamptz, refreshed_at timestamptz, updated_at timestamptz, not_after timestamptz);
create table auth.refresh_tokens(id bigserial primary key, token text unique, user_id text, session_id uuid references auth.sessions(id) on delete cascade, revoked boolean);
create table auth.mfa_amr_claims(id uuid primary key, session_id uuid not null references auth.sessions(id) on delete cascade, authentication_method text);
create table auth.one_time_tokens(id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, token_hash text);
create table auth.flow_state(id uuid primary key, auth_code text);
create table auth.mfa_challenges(id uuid primary key, factor_id uuid references auth.mfa_factors(id) on delete cascade);
create table auth.audit_log_entries(id uuid primary key, payload json, created_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

create schema storage;
create table storage.buckets(id text primary key, name text not null unique, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now());
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id),
  name text, owner uuid, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now(), unique(bucket_id, name));
alter table storage.objects enable row level security;

create schema realtime;
create table realtime.messages(id bigserial primary key, topic text, extension text, payload jsonb, event text, private boolean);
alter table realtime.messages enable row level security;
create function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic', true) $$;
create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void
  language sql as $$ insert into realtime.messages(topic, extension, payload, event, private) values (topic, 'broadcast', payload, event, private) $$;

create schema supabase_migrations;
create table supabase_migrations.schema_migrations(version text primary key, statements text[], name text);

-- Base tables that pre-date the migrations kept in this repository (synthetic shape).
create table public.lts_account_access(user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('admin','driver')), enabled boolean not null default true, removed_at timestamptz,
  display_name text, created_at timestamptz not null default now());
create table public.lts_account_archives(user_id uuid primary key references auth.users(id) on delete cascade,
  archive jsonb not null, revision bigint not null default 1, updated_at timestamptz not null default now());
comment on table public.lts_account_archives is 'Private per-account LTS registries (synthetic drill copy).';
create table public.lts_company_tariffs(id uuid primary key default gen_random_uuid(), customer text not null, city text not null,
  cents integer not null check (cents >= 0), revision bigint not null default 1, updated_at timestamptz not null default now());
create table public.lts_shared_maps_customers(id uuid primary key default gen_random_uuid(), name text not null, city text,
  address text, maps_url text, notes text, created_at timestamptz not null default now());
create table public.lts_pending_drivers(id uuid primary key default gen_random_uuid(), phone_hash text, created_at timestamptz default now());
create table public.lts_driver_invites(id uuid primary key default gen_random_uuid(), token_hash text, used_at timestamptz);
create table public.lts_driver_credential_resets(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id), created_at timestamptz default now());
create table public.lts_revoked_sessions(session_id uuid primary key, user_id uuid, revoked_at timestamptz);
do $$ declare t text; begin
  foreach t in array array['lts_account_access','lts_account_archives','lts_company_tariffs','lts_shared_maps_customers','lts_pending_drivers','lts_driver_invites','lts_driver_credential_resets','lts_revoked_sessions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
create policy lts_access_self_read on public.lts_account_access for select to authenticated using (user_id = (select auth.uid()));
