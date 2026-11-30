-- Rollback of the atomic quota guard only. No table row or Storage object is
-- deleted. This restores the guard from migration 20261130120000 verbatim.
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

revoke all on function public.lts_driver_personal_documents_guard()
  from public, anon, authenticated;
grant execute on function public.lts_driver_personal_documents_guard() to service_role;

