-- LTS «I miei documenti» — archivio PERSONALE dell'autista (owner-only).
-- Separato dai documenti aziendali (lts_payroll_*): l'amministratore NON ha
-- alcun percorso applicativo verso questi file. Solo la Edge Function
-- lts-driver-documents (service_role) vi accede, dopo JWT + sessione viva +
-- ruolo driver; ogni query è vincolata a owner_id = utente autenticato.
-- Reversibile: supabase/rollback/20261130120000_driver_personal_documents.down.sql
-- (rifiuta il rollback se esistono documenti: nessuna perdita di dati).
create table if not exists public.lts_driver_personal_documents (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete restrict,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  folder text not null default 'altro'
    check (folder in ('patente','cqc','tachigrafo','identita','sanitari','formazione','altro')),
  original_filename text not null check (char_length(original_filename) between 1 and 180),
  mime_type text not null check (mime_type in ('application/pdf','image/jpeg','image/png')),
  object_path text not null unique,
  file_size int not null check (file_size between 64 and 8388608),
  sha256_hex text not null check (sha256_hex ~ '^[a-f0-9]{64}$'),
  version int not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint personal_object_path_bound check (object_path = owner_id::text || '/' || id::text ||
    case mime_type when 'application/pdf' then '.pdf' when 'image/jpeg' then '.jpg' else '.png' end)
);
create unique index if not exists lts_driver_personal_documents_active_unique
  on public.lts_driver_personal_documents (owner_id, sha256_hex) where deleted_at is null;
create index if not exists lts_driver_personal_documents_owner_sort
  on public.lts_driver_personal_documents (owner_id, deleted_at, updated_at desc);

create table if not exists public.lts_driver_personal_document_events (
  id bigint generated always as identity primary key,
  document_id uuid not null references public.lts_driver_personal_documents(id) on delete restrict,
  owner_id uuid not null references auth.users(id) on delete restrict,
  event text not null check (event in ('upload','rename','trash','restore','download')),
  happened_at timestamptz not null default now()
);
create index if not exists lts_driver_personal_document_events_doc
  on public.lts_driver_personal_document_events (document_id, happened_at desc);

-- Identity, bytes and owner are immutable; every change advances version by
-- exactly one (compare-and-swap across devices) and is audited atomically.
-- Hard DELETE is refused: removal is a recoverable move to the trash.
create or replace function public.lts_driver_personal_documents_guard()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Personal documents are never hard-deleted by the application.';
  end if;
  if tg_op = 'INSERT' then
    if new.version <> 1 or new.deleted_at is not null then
      raise exception 'A new personal document starts active at version 1.';
    end if;
    insert into public.lts_driver_personal_document_events (document_id, owner_id, event)
      values (new.id, new.owner_id, 'upload');
    return new;
  end if;
  if new.id <> old.id or new.owner_id <> old.owner_id or new.object_path <> old.object_path
     or new.sha256_hex <> old.sha256_hex or new.file_size <> old.file_size
     or new.mime_type <> old.mime_type or new.original_filename <> old.original_filename
     or new.created_at <> old.created_at then
    raise exception 'Immutable personal document identity.';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'Personal document version must advance by exactly one.';
  end if;
  insert into public.lts_driver_personal_document_events (document_id, owner_id, event)
    values (new.id, new.owner_id,
      case when old.deleted_at is null and new.deleted_at is not null then 'trash'
           when old.deleted_at is not null and new.deleted_at is null then 'restore'
           else 'rename' end);
  return new;
end;
$$;
revoke all on function public.lts_driver_personal_documents_guard() from public, anon, authenticated;
drop trigger if exists lts_driver_personal_documents_guard_insert on public.lts_driver_personal_documents;
create trigger lts_driver_personal_documents_guard_insert
  after insert on public.lts_driver_personal_documents
  for each row execute function public.lts_driver_personal_documents_guard();
drop trigger if exists lts_driver_personal_documents_guard_change on public.lts_driver_personal_documents;
create trigger lts_driver_personal_documents_guard_change
  before update or delete on public.lts_driver_personal_documents
  for each row execute function public.lts_driver_personal_documents_guard();

alter table public.lts_driver_personal_documents enable row level security;
alter table public.lts_driver_personal_document_events enable row level security;
-- Deliberately NO policies and NO client grants (Data API cannot reach them).
revoke all on public.lts_driver_personal_documents from public, anon, authenticated, service_role;
revoke all on public.lts_driver_personal_document_events from public, anon, authenticated, service_role;
revoke all on sequence public.lts_driver_personal_document_events_id_seq from public, anon, authenticated, service_role;
-- The Edge backend may read, create and update; it may NOT delete.
grant select, insert, update on public.lts_driver_personal_documents to service_role;
grant select, insert on public.lts_driver_personal_document_events to service_role;
grant usage on sequence public.lts_driver_personal_document_events_id_seq to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lts-driver-personal-private', 'lts-driver-personal-private', false, 8388608,
        array['application/pdf','image/jpeg','image/png'])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
-- Never create storage.objects policies for anon/authenticated on this bucket.
