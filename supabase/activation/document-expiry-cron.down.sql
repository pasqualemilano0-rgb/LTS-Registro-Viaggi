-- Stops the Smart Scadenze scheduler. Instant, no data change: the in-app
-- notification centre keeps working (notices are generated when the driver
-- opens «Documenti personali»); only closed-app push reminders stop.
select cron.unschedule('lts-document-expiry-dispatch')
where exists (select 1 from cron.job where jobname = 'lts-document-expiry-dispatch');
