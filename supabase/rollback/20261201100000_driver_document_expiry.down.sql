-- Rollback of 20261201100000_driver_document_expiry.sql (Smart Scadenze V1.0).
-- SAFE BY DESIGN: refuses while any document record exists, so no expiry,
-- number, note or renewal history can be lost. Attachments are rows of the
-- pre-existing personal archive and are never touched here.
-- Stop the scheduler first: supabase/activation/document-expiry-cron.down.sql
-- Device push subscriptions are revocable credentials and are dropped.
do $$
begin
  if exists (select 1 from public.lts_driver_document_records) then
    raise exception 'Rollback refused: document records exist. Back them up and decide explicitly.';
  end if;
end
$$;
drop function if exists public.lts_driver_push_finish(uuid, date, uuid, text);
drop function if exists public.lts_driver_push_claim(uuid, date, uuid);
drop function if exists public.lts_driver_expiry_generate(date, uuid);
drop table if exists public.lts_driver_push_receipts;
drop table if exists public.lts_driver_push_subscriptions;
drop table if exists public.lts_driver_expiry_notifications;
drop table if exists public.lts_driver_document_record_events;
drop table if exists public.lts_driver_document_records;
drop function if exists public.lts_driver_document_records_audit();
drop function if exists public.lts_driver_document_records_guard();
drop function if exists public.lts_driver_reminder_days_valid(integer[]);
