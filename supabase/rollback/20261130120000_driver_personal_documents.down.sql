-- Rollback of 20261130120000_driver_personal_documents.sql.
-- SAFE BY DESIGN: refuses to run if any personal document or Storage object
-- exists, so no driver document can be lost. Export first with
-- scripts/payroll-backup.mjs (personal section) and obtain the owner's consent.
-- The (empty) private bucket is intentionally kept: Supabase forbids direct
-- deletion from storage tables; remove it from the dashboard if desired.
do $$
begin
  if exists (select 1 from public.lts_driver_personal_documents)
     or exists (select 1 from storage.objects where bucket_id = 'lts-driver-personal-private') then
    raise exception 'Rollback refused: personal documents exist. Back them up and decide explicitly.';
  end if;
end
$$;
drop trigger if exists lts_driver_personal_documents_guard_change on public.lts_driver_personal_documents;
drop trigger if exists lts_driver_personal_documents_guard_insert on public.lts_driver_personal_documents;
drop table if exists public.lts_driver_personal_document_events;
drop table if exists public.lts_driver_personal_documents;
drop function if exists public.lts_driver_personal_documents_guard();
