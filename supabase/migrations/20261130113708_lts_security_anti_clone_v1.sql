-- LTS Security Anti-Clone V1.0. Repository candidate only: the release flags
-- below keep every new enforcement path disabled until the migration, Edge
-- Function and browser client have been deployed and observed together.

create table if not exists public.lts_security_installations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  public_key_jwk jsonb not null,
  public_key_thumbprint text not null,
  label text not null default 'Dispositivo LTS',
  platform text not null default 'non dichiarata',
  release_id text not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  constraint lts_security_installations_thumbprint_format
    check (public_key_thumbprint ~ '^[0-9a-f]{64}$'),
  constraint lts_security_installations_label_length
    check (char_length(label) between 1 and 80),
  constraint lts_security_installations_platform_length
    check (char_length(platform) between 1 and 80),
  constraint lts_security_installations_release_format
    check (release_id ~ '^[A-Za-z0-9._-]{1,80}$'),
  constraint lts_security_installations_jwk_shape
    check (public_key_jwk->>'kty' = 'EC' and public_key_jwk->>'crv' = 'P-256'
      and public_key_jwk->>'x' ~ '^[A-Za-z0-9_-]{43}$'
      and public_key_jwk->>'y' ~ '^[A-Za-z0-9_-]{43}$'),
  unique (owner_id, public_key_thumbprint)
);

create index if not exists lts_security_installations_owner_active_idx
  on public.lts_security_installations(owner_id, last_seen_at desc)
  where revoked_at is null;
create index if not exists lts_security_installations_session_idx
  on public.lts_security_installations(session_id)
  where revoked_at is null;

create table if not exists public.lts_security_nonces (
  nonce_hash text primary key,
  installation_id uuid not null references public.lts_security_installations(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  purpose text not null,
  body_hash text not null,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  constraint lts_security_nonces_hash_format check (nonce_hash ~ '^[0-9a-f]{64}$'),
  constraint lts_security_nonces_body_hash_format check (body_hash ~ '^[0-9a-f]{64}$'),
  constraint lts_security_nonces_purpose_format check (purpose ~ '^[a-z][a-z0-9-]{1,63}$'),
  constraint lts_security_nonces_expiry check (expires_at > issued_at and expires_at <= issued_at + interval '5 minutes')
);

create index if not exists lts_security_nonces_expiry_idx
  on public.lts_security_nonces(expires_at);

create table if not exists public.lts_security_events (
  id bigint generated always as identity primary key,
  owner_id uuid references auth.users(id) on delete set null,
  actor_id uuid references auth.users(id) on delete set null,
  installation_id uuid references public.lts_security_installations(id) on delete set null,
  session_id uuid,
  event_type text not null,
  severity text not null default 'info',
  request_id text,
  details jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  constraint lts_security_events_type_format check (event_type ~ '^[a-z][a-z0-9_]{1,63}$'),
  constraint lts_security_events_severity check (severity in ('info','warning','high')),
  constraint lts_security_events_request_format check (request_id is null or request_id ~ '^[A-Za-z0-9_-]{8,100}$'),
  constraint lts_security_events_details_object check (jsonb_typeof(details) = 'object' and octet_length(details::text) <= 4096)
);

create index if not exists lts_security_events_recent_idx
  on public.lts_security_events(occurred_at desc);
create index if not exists lts_security_events_owner_idx
  on public.lts_security_events(owner_id, occurred_at desc);

create table if not exists public.lts_security_authorized_releases (
  release_id text primary key,
  manifest_sha256 text not null,
  signature_base64url text,
  public_key_id text,
  status text not null default 'candidate',
  created_at timestamptz not null default now(),
  authorized_at timestamptz,
  revoked_at timestamptz,
  constraint lts_security_releases_id_format check (release_id ~ '^[A-Za-z0-9._-]{1,80}$'),
  constraint lts_security_releases_hash_format check (manifest_sha256 ~ '^[0-9a-f]{64}$'),
  constraint lts_security_releases_status check (status in ('candidate','active','revoked')),
  constraint lts_security_releases_active_signature check (
    status <> 'active' or
    (signature_base64url is not null and public_key_id is not null
      and signature_base64url ~ '^[A-Za-z0-9_-]{80,200}
      and authorized_at is not null and revoked_at is null)
  )
);

alter table public.lts_security_installations enable row level security;
alter table public.lts_security_nonces enable row level security;
alter table public.lts_security_events enable row level security;
alter table public.lts_security_authorized_releases enable row level security;

revoke all on table public.lts_security_installations from public, anon, authenticated;
revoke all on table public.lts_security_nonces from public, anon, authenticated;
revoke all on table public.lts_security_events from public, anon, authenticated;
revoke all on table public.lts_security_authorized_releases from public, anon, authenticated;
revoke all on sequence public.lts_security_events_id_seq from public, anon, authenticated;

grant select, insert, update, delete on table public.lts_security_installations to service_role;
grant select, insert, update, delete on table public.lts_security_nonces to service_role;
grant select, insert on table public.lts_security_events to service_role;
grant select on table public.lts_security_authorized_releases to service_role;
grant usage, select on sequence public.lts_security_events_id_seq to service_role;

create or replace function public.lts_security_consume_nonce(
  p_owner_id uuid,
  p_session_id uuid,
  p_installation_id uuid,
  p_nonce_hash text,
  p_purpose text,
  p_body_hash text
) returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  changed uuid;
begin
  update public.lts_security_nonces as n
     set consumed_at = clock_timestamp()
   where n.nonce_hash = p_nonce_hash
     and n.owner_id = p_owner_id
     and n.session_id = p_session_id
     and n.installation_id = p_installation_id
     and n.purpose = p_purpose
     and n.body_hash = p_body_hash
     and n.consumed_at is null
     and n.expires_at > clock_timestamp()
     and exists (
       select 1 from public.lts_security_installations as i
        where i.id = n.installation_id
          and i.owner_id = p_owner_id
          and i.session_id = p_session_id
          and i.revoked_at is null
     )
  returning n.installation_id into changed;
  if changed is null then return false; end if;
  update public.lts_security_installations
     set last_seen_at = clock_timestamp()
   where id = changed and revoked_at is null;
  return true;
end;
$$;

create or replace function public.lts_security_revoke_session(
  p_session_id uuid,
  p_actor_id uuid
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_owner uuid;
begin
  select s.user_id into target_owner
    from auth.sessions as s where s.id = p_session_id for update;
  if target_owner is null then return false; end if;
  delete from auth.sessions where id = p_session_id;
  insert into public.lts_revoked_sessions(session_id,user_id,revoked_at)
    values (p_session_id,target_owner,clock_timestamp())
    on conflict (session_id) do update set revoked_at = excluded.revoked_at;
  update public.lts_security_installations
     set revoked_at = coalesce(revoked_at,clock_timestamp()), revoked_by = p_actor_id
   where session_id = p_session_id and revoked_at is null;
  return true;
end;
$$;

create or replace function public.lts_security_admin_snapshot()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'generatedAt', clock_timestamp(),
    'installations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',i.id,'ownerId',i.owner_id,'sessionId',i.session_id,'role',a.role,
        'label',i.label,'platform',i.platform,'releaseId',i.release_id,
        'keyThumbprint',i.public_key_thumbprint,'createdAt',i.created_at,
        'lastActivityAt',i.last_seen_at,'revokedAt',i.revoked_at
      ) order by i.last_seen_at desc)
      from (select * from public.lts_security_installations order by last_seen_at desc limit 1000) i
      left join public.lts_account_access a on a.user_id=i.owner_id
    ),'[]'::jsonb),
    'sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',s.id,'ownerId',s.user_id,'role',a.role,'aal',s.aal,
        'createdAt',s.created_at,'lastActivityAt',coalesce(s.refreshed_at,s.updated_at),
        'notAfter',s.not_after,
        'installationCount',(select count(*) from public.lts_security_installations i
          where i.session_id=s.id and i.revoked_at is null)
      ) order by coalesce(s.refreshed_at,s.updated_at) desc)
      from (select * from auth.sessions order by coalesce(refreshed_at,updated_at) desc limit 1000) s
      left join public.lts_account_access a on a.user_id=s.user_id
      where (s.not_after is null or s.not_after > clock_timestamp())
        and not exists (select 1 from public.lts_revoked_sessions r where r.session_id=s.id)
    ),'[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',e.id,'ownerId',e.owner_id,'actorId',e.actor_id,
        'installationId',e.installation_id,'eventType',e.event_type,
        'severity',e.severity,'details',e.details,'occurredAt',e.occurred_at
      ) order by e.occurred_at desc)
      from (select * from public.lts_security_events order by occurred_at desc limit 200) e
    ),'[]'::jsonb),
    'authorizedReleases', coalesce((
      select jsonb_agg(jsonb_build_object(
        'releaseId',r.release_id,'manifestSha256',r.manifest_sha256,
        'publicKeyId',r.public_key_id,'status',r.status,
        'authorizedAt',r.authorized_at,'revokedAt',r.revoked_at
      ) order by r.created_at desc)
      from (select * from public.lts_security_authorized_releases order by created_at desc limit 100) r
    ),'[]'::jsonb),
    'policy', jsonb_build_object(
      'deviceBindingMode',coalesce((select value from public.lts_release_flags where name='LTS_SECURITY_DEVICE_BINDING_MODE'),'off'),
      'passkeyMode',coalesce((select value from public.lts_release_flags where name='LTS_SECURITY_PASSKEY_MODE'),'off'),
      'releaseSignatureMode',coalesce((select value from public.lts_release_flags where name='LTS_SECURITY_RELEASE_SIGNATURE_MODE'),'off')
    )
  );
$$;

revoke all on function public.lts_security_consume_nonce(uuid,uuid,uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.lts_security_revoke_session(uuid,uuid) from public, anon, authenticated;
revoke all on function public.lts_security_admin_snapshot() from public, anon, authenticated;
grant execute on function public.lts_security_consume_nonce(uuid,uuid,uuid,text,text,text) to service_role;
grant execute on function public.lts_security_revoke_session(uuid,uuid) to service_role;
grant execute on function public.lts_security_admin_snapshot() to service_role;

insert into public.lts_release_flags(name,value,note)
values
 ('LTS_SECURITY_DEVICE_BINDING_MODE','off','Anti-Clone V1: off -> shadow -> enforce; coordinated release only.'),
 ('LTS_SECURITY_PASSKEY_MODE','off','Passkeys are experimental and optional; never require them from drivers during transition.'),
 ('LTS_SECURITY_RELEASE_SIGNATURE_MODE','off','Activate only after an offline signing key and public trust anchor are provisioned.')
on conflict (name) do nothing;
 and public_key_id ~ '^[A-Za-z0-9._-]{1,80}
      and authorized_at is not null and revoked_at is null)
  )
);

alter table public.lts_security_installations enable row level security;
alter table public.lts_security_nonces enable row level security;
alter table public.lts_security_events enable row level security;
alter table public.lts_security_authorized_releases enable row level security;

revoke all on table public.lts_security_installations from public, anon, authenticated;
revoke all on table public.lts_security_nonces from public, anon, authenticated;
revoke all on table public.lts_security_events from public, anon, authenticated;
revoke all on table public.lts_security_authorized_releases from public, anon, authenticated;
revoke all on sequence public.lts_security_events_id_seq from public, anon, authenticated;

grant select, insert, update, delete on table public.lts_security_installations to service_role;
grant select, insert, update, delete on table public.lts_security_nonces to service_role;
grant select, insert on table public.lts_security_events to service_role;
grant select on table public.lts_security_authorized_releases to service_role;
grant usage, select on sequence public.lts_security_events_id_seq to service_role;

create or replace function public.lts_security_consume_nonce(
  p_owner_id uuid,
  p_session_id uuid,
  p_installation_id uuid,
  p_nonce_hash text,
  p_purpose text,
  p_body_hash text
) returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  changed uuid;
begin
  update public.lts_security_nonces as n
     set consumed_at = clock_timestamp()
   where n.nonce_hash = p_nonce_hash
     and n.owner_id = p_owner_id
     and n.session_id = p_session_id
     and n.installation_id = p_installation_id
     and n.purpose = p_purpose
     and n.body_hash = p_body_hash
     and n.consumed_at is null
     and n.expires_at > clock_timestamp()
     and exists (
       select 1 from public.lts_security_installations as i
        where i.id = n.installation_id
          and i.owner_id = p_owner_id
          and i.session_id = p_session_id
          and i.revoked_at is null
     )
  returning n.installation_id into changed;
  if changed is null then return false; end if;
  update public.lts_security_installations
     set last_seen_at = clock_timestamp()
   where id = changed and revoked_at is null;
  return true;
end;
$$;

create or replace function public.lts_security_revoke_session(
  p_session_id uuid,
  p_actor_id uuid
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_owner uuid;
begin
  select s.user_id into target_owner
    from auth.sessions as s where s.id = p_session_id for update;
  if target_owner is null then return false; end if;
  delete from auth.sessions where id = p_session_id;
  insert into public.lts_revoked_sessions(session_id,user_id,revoked_at)
    values (p_session_id,target_owner,clock_timestamp())
    on conflict (session_id) do update set revoked_at = excluded.revoked_at;
  update public.lts_security_installations
     set revoked_at = coalesce(revoked_at,clock_timestamp()), revoked_by = p_actor_id
   where session_id = p_session_id and revoked_at is null;
  return true;
end;
$$;

create or replace function public.lts_security_admin_snapshot()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'generatedAt', clock_timestamp(),
    'installations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',i.id,'ownerId',i.owner_id,'sessionId',i.session_id,'role',a.role,
        'label',i.label,'platform',i.platform,'releaseId',i.release_id,
        'keyThumbprint',i.public_key_thumbprint,'createdAt',i.created_at,
        'lastActivityAt',i.last_seen_at,'revokedAt',i.revoked_at
      ) order by i.last_seen_at desc)
      from (select * from public.lts_security_installations order by last_seen_at desc limit 1000) i
      left join public.lts_account_access a on a.user_id=i.owner_id
    ),'[]'::jsonb),
    'sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',s.id,'ownerId',s.user_id,'role',a.role,'aal',s.aal,
        'createdAt',s.created_at,'lastActivityAt',coalesce(s.refreshed_at,s.updated_at),
        'notAfter',s.not_after,
        'installationCount',(select count(*) from public.lts_security_installations i
          where i.session_id=s.id and i.revoked_at is null)
      ) order by coalesce(s.refreshed_at,s.updated_at) desc)
      from (select * from auth.sessions order by coalesce(refreshed_at,updated_at) desc limit 1000) s
      left join public.lts_account_access a on a.user_id=s.user_id
      where (s.not_after is null or s.not_after > clock_timestamp())
        and not exists (select 1 from public.lts_revoked_sessions r where r.session_id=s.id)
    ),'[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',e.id,'ownerId',e.owner_id,'actorId',e.actor_id,
        'installationId',e.installation_id,'eventType',e.event_type,
        'severity',e.severity,'details',e.details,'occurredAt',e.occurred_at
      ) order by e.occurred_at desc)
      from (select * from public.lts_security_events order by occurred_at desc limit 200) e
    ),'[]'::jsonb),
    'authorizedReleases', coalesce((
      select jsonb_agg(jsonb_build_object(
        'releaseId',r.release_id,'manifestSha256',r.manifest_sha256,
        'publicKeyId',r.public_key_id,'status',r.status,
        'authorizedAt',r.authorized_at,'revokedAt',r.revoked_at
      ) order by r.created_at desc)
      from (select * from public.lts_security_authorized_releases order by created_at desc limit 100) r
    ),'[]'::jsonb),
    'policy', jsonb_build_object(
      'deviceBindingMode',coalesce((select value from public.lts_release_flags where name='LTS_SECURITY_DEVICE_BINDING_MODE'),'off'),
      'passkeyMode',coalesce((select value from public.lts_release_flags where name='LTS_SECURITY_PASSKEY_MODE'),'off'),
      'releaseSignatureMode',coalesce((select value from public.lts_release_flags where name='LTS_SECURITY_RELEASE_SIGNATURE_MODE'),'off')
    )
  );
$$;

revoke all on function public.lts_security_consume_nonce(uuid,uuid,uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.lts_security_revoke_session(uuid,uuid) from public, anon, authenticated;
revoke all on function public.lts_security_admin_snapshot() from public, anon, authenticated;
grant execute on function public.lts_security_consume_nonce(uuid,uuid,uuid,text,text,text) to service_role;
grant execute on function public.lts_security_revoke_session(uuid,uuid) to service_role;
grant execute on function public.lts_security_admin_snapshot() to service_role;

insert into public.lts_release_flags(name,value,note)
values
 ('LTS_SECURITY_DEVICE_BINDING_MODE','off','Anti-Clone V1: off -> shadow -> enforce; coordinated release only.'),
 ('LTS_SECURITY_PASSKEY_MODE','off','Passkeys are experimental and optional; never require them from drivers during transition.'),
 ('LTS_SECURITY_RELEASE_SIGNATURE_MODE','off','Activate only after an offline signing key and public trust anchor are provisioned.')
on conflict (name) do nothing;

      and authorized_at is not null and revoked_at is null)
  )
);

alter table public.lts_security_installations enable row level security;
alter table public.lts_security_nonces enable row level security;
alter table public.lts_security_events enable row level security;
alter table public.lts_security_authorized_releases enable row level security;

revoke all on table public.lts_security_installations from public, anon, authenticated;
revoke all on table public.lts_security_nonces from public, anon, authenticated;
revoke all on table public.lts_security_events from public, anon, authenticated;
revoke all on table public.lts_security_authorized_releases from public, anon, authenticated;
revoke all on sequence public.lts_security_events_id_seq from public, anon, authenticated;

grant select, insert, update, delete on table public.lts_security_installations to service_role;
grant select, insert, update, delete on table public.lts_security_nonces to service_role;
grant select, insert on table public.lts_security_events to service_role;
grant select on table public.lts_security_authorized_releases to service_role;
grant usage, select on sequence public.lts_security_events_id_seq to service_role;

create or replace function public.lts_security_consume_nonce(
  p_owner_id uuid,
  p_session_id uuid,
  p_installation_id uuid,
  p_nonce_hash text,
  p_purpose text,
  p_body_hash text
) returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  changed uuid;
begin
  update public.lts_security_nonces as n
     set consumed_at = clock_timestamp()
   where n.nonce_hash = p_nonce_hash
     and n.owner_id = p_owner_id
     and n.session_id = p_session_id
     and n.installation_id = p_installation_id
     and n.purpose = p_purpose
     and n.body_hash = p_body_hash
     and n.consumed_at is null
     and n.expires_at > clock_timestamp()
     and exists (
       select 1 from public.lts_security_installations as i
        where i.id = n.installation_id
          and i.owner_id = p_owner_id
          and i.session_id = p_session_id
          and i.revoked_at is null
     )
  returning n.installation_id into changed;
  if changed is null then return false; end if;
  update public.lts_security_installations
     set last_seen_at = clock_timestamp()
   where id = changed and revoked_at is null;
  return true;
end;
$$;

create or replace function public.lts_security_revoke_session(
  p_session_id uuid,
  p_actor_id uuid
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_owner uuid;
begin
  select s.user_id into target_owner
    from auth.sessions as s where s.id = p_session_id for update;
  if target_owner is null then return false; end if;
  delete from auth.sessions where id = p_session_id;
  insert into public.lts_revoked_sessions(session_id,user_id,revoked_at)
    values (p_session_id,target_owner,clock_timestamp())
    on conflict (session_id) do update set revoked_at = excluded.revoked_at;
  update public.lts_security_installations
     set revoked_at = coalesce(revoked_at,clock_timestamp()), revoked_by = p_actor_id
   where session_id = p_session_id and revoked_at is null;
  return true;
end;
$$;

create or replace function public.lts_security_admin_snapshot()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'generatedAt', clock_timestamp(),
    'installations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',i.id,'ownerId',i.owner_id,'sessionId',i.session_id,'role',a.role,
        'label',i.label,'platform',i.platform,'releaseId',i.release_id,
        'keyThumbprint',i.public_key_thumbprint,'createdAt',i.created_at,
        'lastActivityAt',i.last_seen_at,'revokedAt',i.revoked_at
      ) order by i.last_seen_at desc)
      from (select * from public.lts_security_installations order by last_seen_at desc limit 1000) i
      left join public.lts_account_access a on a.user_id=i.owner_id
    ),'[]'::jsonb),
    'sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',s.id,'ownerId',s.user_id,'role',a.role,'aal',s.aal,
        'createdAt',s.created_at,'lastActivityAt',coalesce(s.refreshed_at,s.updated_at),
        'notAfter',s.not_after,
        'installationCount',(select count(*) from public.lts_security_installations i
          where i.session_id=s.id and i.revoked_at is null)
      ) order by coalesce(s.refreshed_at,s.updated_at) desc)
      from (select * from auth.sessions order by coalesce(refreshed_at,updated_at) desc limit 1000) s
      left join public.lts_account_access a on a.user_id=s.user_id
      where (s.not_after is null or s.not_after > clock_timestamp())
        and not exists (select 1 from public.lts_revoked_sessions r where r.session_id=s.id)
    ),'[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',e.id,'ownerId',e.owner_id,'actorId',e.actor_id,
        'installationId',e.installation_id,'eventType',e.event_type,
        'severity',e.severity,'details',e.details,'occurredAt',e.occurred_at
      ) order by e.occurred_at desc)
      from (select * from public.lts_security_events order by occurred_at desc limit 200) e
    ),'[]'::jsonb),
    'authorizedReleases', coalesce((
      select jsonb_agg(jsonb_build_object(
        'releaseId',r.release_id,'manifestSha256',r.manifest_sha256,
        'publicKeyId',r.public_key_id,'status',r.status,
        'authorizedAt',r.authorized_at,'revokedAt',r.revoked_at
      ) order by r.created_at desc)
      from (select * from public.lts_security_authorized_releases order by created_at desc limit 100) r
    ),'[]'::jsonb),
    'policy', jsonb_build_object(
      'deviceBindingMode',coalesce((select value from public.lts_release_flags where name='LTS_SECURITY_DEVICE_BINDING_MODE'),'off'),
      'passkeyMode',coalesce((select value from public.lts_release_flags where name='LTS_SECURITY_PASSKEY_MODE'),'off'),
      'releaseSignatureMode',coalesce((select value from public.lts_release_flags where name='LTS_SECURITY_RELEASE_SIGNATURE_MODE'),'off')
    )
  );
$$;

revoke all on function public.lts_security_consume_nonce(uuid,uuid,uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.lts_security_revoke_session(uuid,uuid) from public, anon, authenticated;
revoke all on function public.lts_security_admin_snapshot() from public, anon, authenticated;
grant execute on function public.lts_security_consume_nonce(uuid,uuid,uuid,text,text,text) to service_role;
grant execute on function public.lts_security_revoke_session(uuid,uuid) to service_role;
grant execute on function public.lts_security_admin_snapshot() to service_role;

insert into public.lts_release_flags(name,value,note)
values
 ('LTS_SECURITY_DEVICE_BINDING_MODE','off','Anti-Clone V1: off -> shadow -> enforce; coordinated release only.'),
 ('LTS_SECURITY_PASSKEY_MODE','off','Passkeys are experimental and optional; never require them from drivers during transition.'),
 ('LTS_SECURITY_RELEASE_SIGNATURE_MODE','off','Activate only after an offline signing key and public trust anchor are provisioned.')
on conflict (name) do nothing;

-- Serialize registration by account inside the database transaction. The Edge
-- preflight is advisory only: concurrent requests must not bind two keys in
-- enforce mode. Existing shadow rows are retained; resolve duplicates before
-- enforce. Restrict the trigger to binding columns, not heartbeat/revocation.
create or replace function public.lts_security_guard_installation_binding()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  binding_mode text;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('lts-security-binding:' || new.owner_id::text, 0)
  );
  select value into binding_mode from public.lts_release_flags
   where name = 'LTS_SECURITY_DEVICE_BINDING_MODE';
  if binding_mode is distinct from 'shadow' and binding_mode is distinct from 'enforce' then
    raise exception 'Device registration disabled' using errcode = '23514';
  end if;
  if binding_mode = 'enforce' and exists (
    select 1 from public.lts_security_installations as i
     where i.owner_id = new.owner_id
       and i.session_id = new.session_id
       and i.revoked_at is null
       and i.id is distinct from new.id
  ) then
    raise exception 'Session already bound to another installation' using errcode = '23505';
  end if;
  return new;
end;
$$;

revoke all on function public.lts_security_guard_installation_binding() from public, anon, authenticated;
grant execute on function public.lts_security_guard_installation_binding() to service_role;

drop trigger if exists lts_security_guard_installation_binding on public.lts_security_installations;
create trigger lts_security_guard_installation_binding
  before insert or update of owner_id, session_id, public_key_jwk, public_key_thumbprint
  on public.lts_security_installations
  for each row execute function public.lts_security_guard_installation_binding();
