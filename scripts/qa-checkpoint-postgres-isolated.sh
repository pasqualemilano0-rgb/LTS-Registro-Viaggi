#!/usr/bin/env bash
# Smart Checkpoint: contratto SQL su PostgreSQL locale e usa-e-getta, solo dati sintetici.
set -euo pipefail
test "${PGHOST:-}" = 127.0.0.1
test "${PGDATABASE:-}" = lts_checkpoint_test
test "${PGUSER:-}" = postgres
cd "$(dirname "$0")/.."
q(){ psql -X -q -v ON_ERROR_STOP=1 "$@"; }
M=20261222120000_lts_smart_checkpoint_v1
q <<'SQL'
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create table auth.users(id uuid primary key);
create table public.lts_account_archives(user_id uuid primary key,payload jsonb);
grant select on public.lts_account_archives to service_role;
create function u(i int) returns uuid language sql immutable as $$ select (lpad(i::text,8,'0')||'-0000-4000-8000-000000000000')::uuid $$;
insert into auth.users select u(i) from generate_series(1,26) i;
insert into public.lts_account_archives select u(i),jsonb_build_object('trips',(select jsonb_agg(jsonb_build_object('id','t'||i||'-'||k)) from generate_series(1,4) k)) from generate_series(1,26) i;
create function ev(i int,k int,p_stop int,p_type text,p_site uuid,p_at timestamptz,p_ver text default 'coerente') returns jsonb language sql as $$
 select jsonb_build_object('id',gen_random_uuid(),'trip_id','t'||i||'-'||k,'stop',p_stop,'type',p_type,'site_id',p_site,'flow','import','operation','diretto','occurred_at',p_at,'verification',p_ver,'cancelled',false) $$;
create table public.qa(k text primary key,v jsonb); grant all on public.qa to service_role;
SQL
q -f "supabase/migrations/$M.sql"
q -f "supabase/migrations/$M.sql" 2>/dev/null
q <<'SQL'
insert into public.lts_checkpoint_sites(id,label,kind,lat,lng) values (u(101),'TERMINAL FITTIZIO','terminal',40,14),(u(102),'CLIENTE FITTIZIO','cliente',null,null);
create function public.chk(ok boolean,m text) returns void language plpgsql as $$ begin if ok is not true then raise exception 'KO: %',m; end if; raise notice 'OK: %',m; end $$;
-- 1. OFF: nessuna scrittura, neppure con service_role
do $$ begin
 perform chk(not (select enabled from public.lts_checkpoint_switch),'interruttore spento alla nascita');
 set local role service_role;
 begin perform public.lts_checkpoint_save(u(1),ev(1,1,1,'arrivo',u(101),now()),0); reset role; perform chk(false,'OFF: scrittura rifiutata');
 exception when insufficient_privilege then reset role; perform chk(true,'OFF: scrittura rifiutata'); end;
 begin set local role service_role; update public.lts_checkpoint_switch set enabled=true; reset role; perform chk(false,'service_role non accende');
 exception when insufficient_privilege then reset role; perform chk(true,'service_role non può accendere l''interruttore'); end;
 perform chk((select count(*) from public.lts_checkpoint_events)=0,'OFF: zero eventi');
end $$;
-- 2. RLS e permessi
do $$ declare r text; t text; begin
 foreach r in array array['anon','authenticated'] loop
  foreach t in array array['lts_checkpoint_switch','lts_checkpoint_sites','lts_checkpoint_events','lts_checkpoint_history'] loop
   perform chk(not has_table_privilege(r,'public.'||t,'select,insert,update,delete') and (select relrowsecurity from pg_class where oid=('public.'||t)::regclass),r||' escluso da '||t);
  end loop;
  perform chk(not has_function_privilege(r,'public.lts_checkpoint_save(uuid,jsonb,int)','execute') and not has_function_privilege(r,'public.lts_checkpoint_aggregates()','execute'),r||' escluso dalle funzioni');
 end loop;
 perform chk(not has_table_privilege('service_role','public.lts_checkpoint_events','delete') and not has_function_privilege('service_role','public.lts_checkpoint_purge(timestamptz)','execute'),'nessuna cancellazione definitiva dall''applicazione');
 perform chk(not exists(select 1 from information_schema.columns where table_schema='public' and table_name in ('lts_checkpoint_events','lts_checkpoint_history') and column_name ~ 'lat|lng|lon|acc|speed|coord|device|name'),'nessuna colonna di posizione, dispositivo o nome negli eventi');
end $$;
grant all on function public.chk(boolean,text) to service_role;
update public.lts_checkpoint_switch set enabled=true;
-- 3. Idempotenza, duplicati, conflitti, correzione, annullamento, isolamento
do $$ declare e jsonb; e2 jsonb; r jsonb; begin
 set local role service_role;
 e:=ev(1,1,1,'arrivo',u(101),now()-interval '3 hours');
 r:=public.lts_checkpoint_save(u(1),e,0); perform chk(r->>'status'='saved' and r->'event'->>'version'='1' and not r->'event' ? 'owner_id','registrazione');
 r:=public.lts_checkpoint_save(u(1),e,0); perform chk(r->>'status'='saved' and r->'event'->>'version'='1','stesso UUID: nessun duplicato');
 r:=public.lts_checkpoint_save(u(1),e||jsonb_build_object('id',gen_random_uuid()),0); perform chk(r->>'status'='duplicate' and r->'event'->>'id'=e->>'id','secondo dispositivo: evento esistente');
 r:=public.lts_checkpoint_save(u(2),e,1); perform chk(r->>'status'='not_found' and not r ? 'event','altro account: evento invisibile');
 r:=public.lts_checkpoint_save(u(2),e||jsonb_build_object('id',gen_random_uuid()),0); perform chk(r->>'status'='trip_missing','viaggio di un altro autista rifiutato');
 e2:=e||jsonb_build_object('occurred_at',now()-interval '2 hours');
 r:=public.lts_checkpoint_save(u(1),e2,1); perform chk(r->'event'->>'version'='2' and r->'event'->>'verification'='manuale','correzione: versione 2, non più coerente');
 r:=public.lts_checkpoint_save(u(1),e2,1); perform chk(r->>'status'='saved' and r->'event'->>'version'='2','correzione ripetuta: idempotente');
 r:=public.lts_checkpoint_save(u(1),e||jsonb_build_object('occurred_at',now()-interval '1 hour'),1); perform chk(r->>'status'='conflict','versione superata: conflitto');
 r:=public.lts_checkpoint_save(u(1),e2||'{"cancelled":true}',2); perform chk(r->'event'->>'cancelled'='true','annullamento');
 r:=public.lts_checkpoint_save(u(1),e2,3); perform chk(r->>'status'='conflict','annullamento definitivo');
 r:=public.lts_checkpoint_save(u(1),e||jsonb_build_object('id',gen_random_uuid()),0); perform chk(r->>'status'='saved','nuovo arrivo dopo annullamento');
 r:=public.lts_checkpoint_save(u(1),ev(1,1,1,'partenza',u(101),now()+interval '1 hour'),0); perform chk(r->'event'->>'clock_review'='true','orologio avanti: da rivedere');
 r:=public.lts_checkpoint_save(u(1),ev(1,1,2,'arrivo',u(101),now()-interval '90 days'),0); perform chk(r->>'status'='time_invalid','data fuori intervallo');
 r:=public.lts_checkpoint_save(u(1),ev(1,1,2,'arrivo',u(999),now()),0); perform chk(r->>'status'='site_invalid','struttura sconosciuta');
 reset role;
 perform chk((select count(*) from public.lts_checkpoint_history)=2,'storico delle versioni');
end $$;
truncate public.lts_checkpoint_events cascade;
-- 4. 25 profili sintetici: coda 30', servizio 60', permanenza 90'+i, tratta 120'
do $$ declare i int; k int; b timestamptz; begin
 for i in 1..25 loop for k in 1..2 loop
  b:=(date_trunc('day',now() at time zone 'Europe/Rome')-k*interval '1 day'+interval '8 hours') at time zone 'Europe/Rome';
  perform public.lts_checkpoint_save(u(i),ev(i,k,1,'partenza',u(101),b+interval '90 min'+i*interval '1 min'),0);
  perform public.lts_checkpoint_save(u(i),ev(i,k,1,'arrivo',u(101),b),0);
  perform public.lts_checkpoint_save(u(i),ev(i,k,1,'inizio_servizio',u(101),b+interval '30 min'),0);
  perform public.lts_checkpoint_save(u(i),ev(i,k,1,'fine_servizio',u(101),b+interval '90 min'),0);
  perform public.lts_checkpoint_save(u(i),ev(i,k,2,'arrivo',u(102),b+interval '210 min'+i*interval '1 min'),0);
 end loop; end loop;
 for k in 3..4 loop -- rumore da escludere: manuali, dubbi
  perform public.lts_checkpoint_save(u(1),ev(1,k,1,'arrivo',u(101),b,'manuale'),0);
  perform public.lts_checkpoint_save(u(1),ev(1,k,1,'partenza',u(101),b+interval '20 hours','da_verificare'),0);
 end loop;
end $$;
do $$ declare r record; begin
 set local role service_role;
 perform chk((select count(*) from public.lts_checkpoint_aggregates())=4,'quattro misure aggregate');
 select * into r from public.lts_checkpoint_aggregates() where measure='permanenza'; perform chk((r.n,r.median_min,r.p80_min,r.p90_min,r.band)=(50,103,110,113,'mattina'),'permanenza: n, mediana, P80, P90 '||r);
 select * into r from public.lts_checkpoint_aggregates() where measure='attesa'; perform chk(r.median_min=30,'coda');
 select * into r from public.lts_checkpoint_aggregates() where measure='servizio'; perform chk(r.median_min=60,'servizio');
 select * into r from public.lts_checkpoint_aggregates() where measure='tratta_trascorsa'; perform chk(r.median_min=120 and r.from_site='TERMINAL FITTIZIO' and r.site='CLIENTE FITTIZIO','tratta trascorsa');
 perform chk(not exists(select 1 from public.lts_checkpoint_aggregates() a where to_jsonb(a)::text ~ '-0000-4000-|"t\d'),'aggregati senza identificativi');
 reset role;
end $$;
delete from public.lts_checkpoint_events where owner_id not in (select u(i) from generate_series(1,4) i) and trip_id<>'t5-1';
select chk((select count(*) from public.lts_checkpoint_aggregates())=0,'sotto soglia (9 misure): nessun aggregato');
insert into public.lts_checkpoint_events(id,owner_id,trip_id,stop,site_id,type,flow,operation,occurred_at,verification)
 select gen_random_uuid(),u(1),'x'||n,1,u(101),t,'import','diretto',(select min(occurred_at) from public.lts_checkpoint_events)+(case t when 'arrivo' then 0 else 60 end)*interval '1 min','coerente' from generate_series(1,20) n,unnest(array['arrivo','partenza']) t;
select chk(not exists(select 1 from public.lts_checkpoint_aggregates() where measure='permanenza'),'un autista oltre metà del campione: nessun aggregato');
delete from public.lts_checkpoint_events;
insert into public.lts_checkpoint_events(id,owner_id,trip_id,stop,site_id,type,flow,operation,occurred_at,verification)
 select gen_random_uuid(),u(i),'dst'||k,1,u(101),t,'import','diretto',case t when 'arrivo' then timestamptz '2026-10-24 23:30+00' else '2026-10-26 02:30+00' end,'coerente'
 from generate_series(1,5) i,generate_series(1,2) k,unnest(array['arrivo','partenza']) t;
select chk((select median_min from public.lts_checkpoint_aggregates())=1620,'più giorni e ora legale: 27 ore effettive');
update public.lts_checkpoint_switch set enabled=false;
do $$ begin
 begin update public.lts_checkpoint_events set version=version; perform chk(false,'spegnimento'); exception when insufficient_privilege then perform chk(true,'spegnimento immediato: scritture bloccate'); end;
end $$;
SQL
if q -f "supabase/rollback/$M.down.sql" 2>/dev/null; then echo 'KO: rollback con dati'; exit 1; else echo 'OK: rollback rifiutato con eventi presenti'; fi
q -c "select chk(public.lts_checkpoint_purge(now()+interval '2 days')>0,'conservazione: cancellazione del titolare, anche a funzione spenta')" -c "select chk((select count(*) from public.lts_checkpoint_history)=0,'storico cancellato')" >/dev/null
q -f "supabase/rollback/$M.down.sql"; q -c "select chk(to_regclass('public.lts_checkpoint_events') is null and to_regclass('public.lts_account_archives') is not null,'rollback pulito')" >/dev/null
echo 'PASS checkpoint PostgreSQL'
