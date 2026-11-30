-- LTS documents — owner-controlled release switches (no Edge secret needed).
-- Read by lts-payroll and lts-driver-documents with service_role (SELECT only).
-- Rows are written ONLY by the database owner (SQL), never by the application.
-- Empty table = previous behaviour (environment variables, else everything off).
-- Rollback: delete the rows (instant, no redeploy) or drop the table.
create table if not exists public.lts_release_flags (
  name text primary key check (name in ('LTS_DRIVER_DOCS_ENABLED','LTS_PAYROLL_ENABLED',
    'LTS_PAYROLL_AUDIENCE','LTS_PAYROLL_DRIVER_PDF_ACCESS')),
  value text not null check (char_length(value) between 1 and 64),
  note text check (note is null or char_length(note) <= 200),
  updated_at timestamptz not null default now()
);
alter table public.lts_release_flags enable row level security;
revoke all on public.lts_release_flags from public, anon, authenticated, service_role;
grant select on public.lts_release_flags to service_role;
