#!/usr/bin/env bash
# Synthetic, isolated CI database only. Never point at a remote server.
set -euo pipefail
test "${PGHOST:-}" = 127.0.0.1
test "${PGDATABASE:-}" = lts_anti_clone_test
test "${PGUSER:-}" = postgres
export PGCONNECT_TIMEOUT=5
q(){ psql -X -v ON_ERROR_STOP=1 "$@"; }
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
q <<'SQL'
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create table auth.users(id uuid primary key);
create table auth.sessions(id uuid primary key,user_id uuid,aal text,created_at timestamptz,refreshed_at timestamptz,updated_at timestamptz,not_after timestamptz);
create table public.lts_account_access(user_id uuid primary key, role text);
create table public.lts_revoked_sessions(session_id uuid primary key,user_id uuid,revoked_at timestamptz);
create table public.lts_release_flags(name text primary key,value text,note text,updated_at timestamptz);
grant select on public.lts_release_flags to service_role;
insert into auth.users values ('11111111-1111-4111-8111-111111111111');
SQL
q -f supabase/migrations/20261130113708_lts_security_anti_clone_v1.sql
q -c "update public.lts_release_flags set value='enforce' where name='LTS_SECURITY_DEVICE_BINDING_MODE'"
register(){
  local key="$1"
  q <<SQL
begin;
set local role service_role;
insert into public.lts_security_installations(owner_id,session_id,public_key_jwk,public_key_thumbprint,release_id)
values ('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
jsonb_build_object('kty','EC','crv','P-256','x',repeat('A',43),'y',repeat('B',43)),repeat('$key',64),'synthetic');
select pg_sleep(2);
commit;
SQL
}
register a >"$work/a" 2>&1 & first=$!
register b >"$work/b" 2>&1 & second=$!
set +e
wait "$first"; ra=$?
wait "$second"; rb=$?
set -e
if ! { [[ $ra -eq 0 && $rb -ne 0 ]] || [[ $rb -eq 0 && $ra -ne 0 ]]; }; then
  cat "$work/a" "$work/b"; exit 1
fi
grep -q 'Session already bound to another installation' "$work/a" "$work/b"
q <<'SQL'
do $$ begin
  if (select count(*) from public.lts_security_installations where revoked_at is null) <> 1 then
    raise exception 'Expected exactly one active installation';
  end if;
end $$;
set role service_role;
update public.lts_security_installations set session_id=session_id;
reset role;
do $$ begin
  begin
    insert into public.lts_security_authorized_releases(release_id,manifest_sha256,status,authorized_at)
    values ('unsigned',repeat('a',64),'active',now());
    raise exception 'Unsigned release accepted';
  exception when check_violation then null;
  end;
  if has_table_privilege('authenticated','public.lts_security_installations','SELECT') or
     has_function_privilege('anon','public.lts_security_guard_installation_binding()','EXECUTE') then
    raise exception 'Unexpected client privilege';
  end if;
end $$;
update public.lts_security_installations set revoked_at=now();
SQL
register c
q -f supabase/rollback/20261130113708_lts_security_anti_clone_v1.down.sql
q <<'SQL'
do $$ begin
  if exists(select 1 from public.lts_release_flags where value <> 'off') then raise exception 'Rollback flags not off'; end if;
  if (select count(*) from public.lts_security_installations) <> 2 then raise exception 'Rollback lost installations'; end if;
  if has_function_privilege('service_role','public.lts_security_consume_nonce(uuid,uuid,uuid,text,text,text)','EXECUTE') then raise exception 'Rollback left nonce RPC exposed'; end if;
end $$;
SQL
echo 'PostgreSQL concurrent binding, re-registration, release constraints, privilege and rollback checks passed.'
