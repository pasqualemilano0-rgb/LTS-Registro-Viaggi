-- LTS Smart Scadenze V1.0 — OPTIONAL scheduler activation (owner only).
-- NOT a migration: run manually in the SQL editor ONLY after
--   1. migration 20261201100000_driver_document_expiry.sql is applied;
--   2. Edge function lts-document-expiry-dispatch is deployed (verify_jwt off:
--      it authenticates the x-lts-dispatch header instead);
--   3. the Edge secrets LTS_EXPIRY_DISPATCH_SECRET (>= 32 random characters),
--      LTS_PUSH_PUBLIC_KEY, LTS_PUSH_PRIVATE_JWK and LTS_PUSH_SUBJECT are set;
--   4. two Vault secrets exist, created from the dashboard (never in Git):
--      lts_expiry_dispatch_url    = the project Functions URL + /functions/v1/lts-document-expiry-dispatch
--      lts_expiry_dispatch_secret = same value as LTS_EXPIRY_DISPATCH_SECRET
-- pg_cron and pg_net are included in every Supabase plan (no extra cost).
-- Two runs a day: 07:10 and 16:10 UTC (08:10/09:10 and 17:10/18:10 in Italy).
-- The second run only retries devices that did not receive the day's digest.
-- Deactivate: supabase/activation/document-expiry-cron.down.sql
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('lts-document-expiry-dispatch', '10 7,16 * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'lts_expiry_dispatch_url'),
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-lts-dispatch', (select decrypted_secret from vault.decrypted_secrets where name = 'lts_expiry_dispatch_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000);
$job$);
