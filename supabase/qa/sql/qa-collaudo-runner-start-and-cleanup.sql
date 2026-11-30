-- QA ONLY (LTS-Booking-Auth-QA). How the in-QA authenticated test runner is started and cleaned.
-- 1) Start one phase ('company' or 'personal'). <ANON_JWT> = the QA project's PUBLIC legacy anon key
--    (Dashboard → API); it only passes the gateway. The single-use token is generated here and only
--    its SHA-256 is stored.
-- with t as (select encode(extensions.gen_random_bytes(32),'hex') tok),
-- ins as (insert into public.lts_qa_runner_tokens(token_sha256) select encode(extensions.digest(tok,'sha256'),'hex') from t returning 1)
-- select net.http_post(url:='https://sywxretbfgwxwhvdcknq.supabase.co/functions/v1/lts-qa-collaudo-runner',
--   body:='{"phase":"company"}'::jsonb,
--   headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer <ANON_JWT>','x-lts-qa-run',(select tok from t)),
--   timeout_milliseconds:=140000);
-- 2) Read the report (names + HTTP status codes only):
-- select (r->>'ok')||' '||(r->>'name')||' ['||(r->>'detail')||']' from net._http_response,
--   jsonb_array_elements((content::jsonb)->'results') r where id = <request_id>;
-- 3) Cleanup of synthetic data (Storage objects are already removed by the runner):
do $c$
declare ids uuid[];
begin
 select array_agg(id) into ids from auth.users where email like 'qa-run-%@example.test';
 if ids is null then return; end if;
 -- The hard-delete guard is suspended only inside this transaction, only for synthetic rows.
 alter table public.lts_driver_personal_documents disable trigger lts_driver_personal_documents_guard_change;
 delete from public.lts_driver_personal_document_events where owner_id = any(ids);
 delete from public.lts_driver_personal_documents where owner_id = any(ids);
 alter table public.lts_driver_personal_documents enable trigger lts_driver_personal_documents_guard_change;
 delete from public.lts_payroll_audit_secure_qa where actor_id = any(ids)
   or document_id in (select id from public.lts_payroll_documents_secure_qa where driver_id = any(ids));
 delete from public.lts_payroll_documents_secure_qa where driver_id = any(ids);
 delete from public.lts_payroll_audit where actor_id = any(ids)
   or document_id in (select id from public.lts_payroll_documents where driver_id = any(ids));
 delete from public.lts_payroll_documents where driver_id = any(ids);
 delete from public.lts_account_access where user_id = any(ids);
 delete from auth.users where id = any(ids);
 delete from public.lts_qa_runner_tokens where used_at is not null or expires_at < now();
end
$c$;
