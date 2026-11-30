-- QA ONLY (LTS-Booking-Auth-QA). Never apply to production.
-- Infrastructure for the in-QA authenticated test runner (lts-qa-collaudo-runner):
-- pg_net lets the database owner start a run; each run needs a single-use,
-- short-lived token whose SHA-256 is stored here (the token itself is never stored).
create extension if not exists pg_net;
create table if not exists public.lts_qa_runner_tokens (
  token_sha256 text primary key check (token_sha256 ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '15 minutes',
  used_at timestamptz
);
alter table public.lts_qa_runner_tokens enable row level security;
revoke all on public.lts_qa_runner_tokens from public, anon, authenticated, service_role;
grant select, update on public.lts_qa_runner_tokens to service_role;
