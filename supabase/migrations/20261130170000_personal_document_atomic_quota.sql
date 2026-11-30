-- Make the 100-active-personal-document ceiling race-free.
-- Existing rows and Storage objects are untouched. The advisory transaction
-- lock serializes inserts/restores for one owner without blocking other owners.
create or replace function public.lts_driver_personal_documents_guard()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  active_count integer;
begin
  if tg_op = 'DELETE' then
    raise exception 'Personal documents are never hard-deleted by the application.';
  end if;

  if tg_op = 'INSERT' then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(new.owner_id::text, 128045)
    );
    -- This is an AFTER INSERT trigger, so the candidate row is already visible
    -- to its own transaction. Raising rolls back both the row and upload audit.
    select count(*) into active_count
      from public.lts_driver_personal_documents
      where owner_id = new.owner_id and deleted_at is null;
    if active_count > 100 then
      raise exception using errcode = 'P0001', message = 'LTS_PERSONAL_DOCUMENT_LIMIT';
    end if;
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

  if old.deleted_at is not null and new.deleted_at is null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(new.owner_id::text, 128045)
    );
    -- The restoring row is still deleted while this BEFORE UPDATE trigger runs.
    select count(*) into active_count
      from public.lts_driver_personal_documents
      where owner_id = new.owner_id and deleted_at is null;
    if active_count >= 100 then
      raise exception using errcode = 'P0001', message = 'LTS_PERSONAL_DOCUMENT_LIMIT';
    end if;
  end if;

  insert into public.lts_driver_personal_document_events (document_id, owner_id, event)
    values (new.id, new.owner_id,
      case when old.deleted_at is null and new.deleted_at is not null then 'trash'
           when old.deleted_at is not null and new.deleted_at is null then 'restore'
           else 'rename' end);
  return new;
end;
$$;

revoke all on function public.lts_driver_personal_documents_guard()
  from public, anon, authenticated;
grant execute on function public.lts_driver_personal_documents_guard() to service_role;

