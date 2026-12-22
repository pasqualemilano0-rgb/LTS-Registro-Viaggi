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
insert into public.lts_account_archives select u(i),jsonb_build_object('trips',(select jsonb_agg(jsonb_build_object('id','t'||i||'-'||k,'date',(now() at time zone 'Europe/Rome')::date-(case when k<3 then k else 1 end),
  'client','CLIENTE A','city','NAPOLI','secondClient','CLIENTE B','secondCity','NOLA')||case k when 3 then '{}' when 4 then '{"flow":"export","operation":"sgancio"}' else '{"flow":"import","operation":"diretto"}' end::jsonb) from generate_series(1,4) k)) from generate_series(1,26) i;
create function ev(i int,k int,p_stop int,p_type text,p_site uuid,p_at timestamptz,p_ver text default 'coerente') returns jsonb language sql as $$
 select jsonb_build_object('id',gen_random_uuid(),'trip_id','t'||i||'-'||k,'stop',p_stop,'type',p_type,'site_id',p_site,'flow','import','operation','diretto','occurred_at',p_at,'verification',p_ver,'cancelled',false) $$;
create table public.qa(k text primary key,v jsonb); grant all on public.qa to service_role;
SQL
q -f "supabase/migrations/$M.sql"
q -f "supabase/migrations/$M.sql" 2>/dev/null
q <<'SQL'
insert into public.lts_checkpoint_sites(id,label,kind,lat,lng) values (u(103),'TERMINAL FITTIZIO','terminal',40,14);
insert into public.lts_checkpoint_sites(id,label,kind,client,city) values (u(101),'SEDE A','cliente','CLIENTE A','NAPOLI'),(u(102),'SEDE B','cliente','CLIENTE B','NOLA'),(u(104),'SEDE C','cliente','CLIENTE C','ROMA');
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
  perform chk((select count(*)=9 and not bool_or(has_function_privilege(r,p.oid,'execute')) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'lts_checkpoint_%'),r||' escluso da tutte le 9 funzioni');
 end loop;
 perform chk(not has_table_privilege('service_role','public.lts_checkpoint_events','delete') and not has_function_privilege('service_role','public.lts_checkpoint_purge(timestamptz)','execute'),'nessuna cancellazione definitiva dall''applicazione');
 perform chk(not exists(select 1 from information_schema.columns where table_schema='public' and table_name in ('lts_checkpoint_events','lts_checkpoint_history') and column_name ~ 'lat|lng|lon|acc|speed|coord|device|name'),'nessuna colonna di posizione, dispositivo o nome negli eventi');
end $$;
grant all on function public.chk(boolean,text) to service_role;
update public.lts_checkpoint_switch set enabled=true;
-- 3. Idempotenza, duplicati, conflitti, correzione, annullamento, isolamento
do $$ declare e jsonb; e2 jsonb; p jsonb; r jsonb; t timestamptz:=now()-interval '20 hours'; begin
 set local role service_role;
 e:=ev(1,1,1,'arrivo',u(101),t);
 r:=public.lts_checkpoint_save(u(1),e,0); perform chk(r->>'status'='saved' and r->'event'->>'version'='1' and r->'event'->>'registry'='verificato' and not r->'event' ? 'owner_id','registrazione confermata dal viaggio');
 r:=public.lts_checkpoint_save(u(1),e,0); perform chk(r->>'status'='saved' and r->'event'->>'version'='1','stesso UUID: nessun duplicato');
 r:=public.lts_checkpoint_save(u(1),e||jsonb_build_object('id',gen_random_uuid()),0); perform chk(r->>'status'='duplicate' and r->'event'->>'id'=e->>'id','secondo dispositivo: evento esistente');
 r:=public.lts_checkpoint_save(u(2),e,1); perform chk(r->>'status'='not_found' and not r ? 'event','altro account: evento invisibile');
 r:=public.lts_checkpoint_save(u(2),e||'{"cancelled":true}',1); perform chk(r->>'status'='not_found','altro account: annullamento rifiutato');
 perform chk(public.lts_checkpoint_list(u(2),'t1-1')='[]' and jsonb_array_length(public.lts_checkpoint_list(u(1),'t1-1'))=1,'elenco limitato al proprietario');
 r:=public.lts_checkpoint_save(u(2),e||jsonb_build_object('id',gen_random_uuid()),0); perform chk(r->>'status'='trip_missing','viaggio di un altro autista rifiutato');
 e2:=e||jsonb_build_object('occurred_at',t+interval '1 hour');
 r:=public.lts_checkpoint_save(u(1),e2,1); perform chk(r->'event'->>'version'='2' and r->'event'->>'verification'='manuale','correzione: versione 2, non più coerente');
 r:=public.lts_checkpoint_save(u(1),e2,1); perform chk(r->>'status'='saved' and r->'event'->>'version'='2','correzione ripetuta: idempotente');
 r:=public.lts_checkpoint_save(u(1),e||jsonb_build_object('occurred_at',t+interval '2 hours'),1); perform chk(r->>'status'='conflict','versione superata: conflitto');
 -- 3b. Coerenza con viaggio, struttura e tappa
 r:=public.lts_checkpoint_save(u(1),ev(1,1,1,'partenza',u(104),t+interval '3 hours'),0); perform chk(r->>'status'='trip_mismatch','cliente estraneo al viaggio rifiutato');
 r:=public.lts_checkpoint_save(u(1),ev(1,1,1,'partenza',u(102),t+interval '3 hours'),0); perform chk(r->>'status'='trip_mismatch','una tappa ha una sola struttura');
 r:=public.lts_checkpoint_save(u(1),ev(1,1,1,'partenza',u(101),t+interval '3 hours')||'{"flow":"export"}',0); perform chk(r->>'status'='trip_mismatch','flusso contrario al viaggio rifiutato');
 r:=public.lts_checkpoint_save(u(1),ev(1,1,1,'partenza',u(101),t+interval '3 hours')||'{"operation":"sgancio"}',0); perform chk(r->>'status'='trip_mismatch','operazione contraria al viaggio rifiutata');
 r:=public.lts_checkpoint_save(u(1),ev(1,3,1,'arrivo',u(101),t),0); perform chk(r->>'status'='saved' and r->'event'->>'registry'='non_verificato','Registro di oggi, senza flusso e operazione: non verificato');
 r:=public.lts_checkpoint_save(u(1),ev(1,2,1,'arrivo',u(103),t),0); perform chk(r->'event'->>'registry'='non_verificato','terminal assente dal Registro: non verificato');
 r:=public.lts_checkpoint_save(u(1),ev(1,2,2,'arrivo',u(101),t-interval '9 days'),0); perform chk(r->>'status'='sequence_invalid','seconda tappa prima della prima rifiutata');
 r:=public.lts_checkpoint_save(u(2),ev(2,1,1,'arrivo',u(101),t-interval '9 days'),0); perform chk(r->'event'->>'registry'='non_verificato','data lontana dal viaggio: non verificato');
 r:=public.lts_checkpoint_save(u(1),ev(1,1,1,'arrivo',u(999),t),0); perform chk(r->>'status'='duplicate','slot già occupato');
 r:=public.lts_checkpoint_save(u(3),ev(3,1,1,'arrivo',u(999),t),0); perform chk(r->>'status'='site_invalid','struttura sconosciuta');
 r:=public.lts_checkpoint_save(u(3),ev(3,1,1,'arrivo',u(101),now()-interval '90 days'),0); perform chk(r->>'status'='time_invalid','data fuori intervallo');
 -- 3c. Sequenza
 r:=public.lts_checkpoint_save(u(1),ev(1,1,1,'partenza',u(101),t),0); perform chk(r->>'status'='sequence_invalid','partenza prima dell''arrivo rifiutata');
 p:=ev(1,1,1,'partenza',u(101),t+interval '3 hours');
 r:=public.lts_checkpoint_save(u(1),p,0); perform chk(r->>'status'='saved','partenza dopo l''arrivo');
 r:=public.lts_checkpoint_save(u(1),ev(1,1,1,'inizio_servizio',u(101),t+interval '4 hours'),0); perform chk(r->>'status'='sequence_invalid','servizio dopo la partenza rifiutato');
 r:=public.lts_checkpoint_save(u(1),ev(1,1,2,'arrivo',u(102),t+interval '2 hours'),0); perform chk(r->>'status'='sequence_invalid','nuova tappa prima della partenza rifiutata');
 r:=public.lts_checkpoint_save(u(1),e2||jsonb_build_object('occurred_at',t+interval '5 hours'),2); perform chk(r->>'status'='sequence_invalid','correzione che rompe la sequenza rifiutata');
 r:=public.lts_checkpoint_save(u(1),e2||jsonb_build_object('site_id',u(104)),2); perform chk(r->>'status'='trip_mismatch','correzione verso cliente estraneo rifiutata');
 -- 3d. Annullamento
 r:=public.lts_checkpoint_save(u(1),e2||jsonb_build_object('cancelled',true,'occurred_at',t+interval '9 hours'),2); perform chk(r->'event'->>'cancelled'='true' and (r->'event'->>'occurred_at')::timestamptz=t+interval '1 hour','annullamento: nessun altro dato cambia');
 r:=public.lts_checkpoint_save(u(1),e2,3); perform chk(r->>'status'='conflict','annullamento definitivo');
 r:=public.lts_checkpoint_save(u(1),e||jsonb_build_object('id',gen_random_uuid()),0); perform chk(r->>'status'='saved','nuovo arrivo dopo annullamento');
 r:=public.lts_checkpoint_save(u(1),ev(1,1,2,'arrivo',u(102),t+interval '4 hours')||'{"cancelled":true}',0); perform chk(r->>'status'='discarded','annullato prima dell''invio: nulla conservato');
 r:=public.lts_checkpoint_save(u(1),ev(1,1,2,'arrivo',u(102),now()+interval '1 hour'),0); perform chk(r->'event'->>'clock_review'='true','orologio avanti: da rivedere');
 reset role;
 perform chk((select count(*) from public.lts_checkpoint_history)=2,'storico delle versioni');
 -- 3e. Viaggio cancellato
 update public.lts_account_archives set payload=jsonb_set(payload,'{trips}',(payload->'trips')-0) where user_id=u(1);
 set local role service_role;
 perform chk((select bool_and(x->>'registry'='orfano') from jsonb_array_elements(public.lts_checkpoint_list(u(1),'t1-1')) x),'viaggio cancellato: eventi orfani');
 r:=public.lts_checkpoint_save(u(1),p||jsonb_build_object('occurred_at',t+interval '4 hours'),1); perform chk(r->>'status'='trip_missing','orfano: correzione rifiutata');
 r:=public.lts_checkpoint_save(u(1),p||'{"cancelled":true}',1); perform chk(r->'event'->>'cancelled'='true','orfano: annullamento sempre possibile');
 reset role;
end $$;
truncate public.lts_checkpoint_events cascade;
update public.lts_account_archives a set payload=jsonb_set(b.payload,'{trips}',(select jsonb_agg(jsonb_set(x,'{id}',to_jsonb(replace(x->>'id','t2-','t1-')))) from jsonb_array_elements(b.payload->'trips') x))
 from public.lts_account_archives b where a.user_id=u(1) and b.user_id=u(2);
-- 4. 25 profili sintetici: coda 30', servizio 60', permanenza 90'+i, tratta 120'
do $$ declare i int; k int; b timestamptz; r jsonb; begin
 for i in 1..25 loop for k in 1..2 loop
  b:=(date_trunc('day',now() at time zone 'Europe/Rome')-k*interval '1 day'+interval '8 hours') at time zone 'Europe/Rome';
  perform public.lts_checkpoint_save(u(i),ev(i,k,1,'partenza',u(101),b+interval '90 min'+i*interval '1 min'),0);
  perform public.lts_checkpoint_save(u(i),ev(i,k,1,'arrivo',u(101),b),0);
  perform public.lts_checkpoint_save(u(i),ev(i,k,1,'inizio_servizio',u(101),b+interval '30 min'),0);
  perform public.lts_checkpoint_save(u(i),ev(i,k,1,'fine_servizio',u(101),b+interval '90 min'),0);
  r:=public.lts_checkpoint_save(u(i),ev(i,k,2,'arrivo',u(102),b+interval '210 min'+i*interval '1 min'),0);
  if r->>'status'<>'saved' then raise exception 'KO profilo % %',i,r; end if;
 end loop;
 -- Registro di oggi: 25 visite complete ma non verificabili, mai nelle statistiche
 perform public.lts_checkpoint_save(u(i),ev(i,3,1,'arrivo',u(101),b+interval '14 hours'),0);
 perform public.lts_checkpoint_save(u(i),ev(i,3,1,'partenza',u(101),b+interval '15 hours'),0);
 end loop;
end $$;
create view agg as select * from public.lts_checkpoint_aggregates();
do $$ declare r record; begin
 set local role service_role;
 perform chk((select count(*) from public.lts_checkpoint_aggregates())=4,'quattro misure aggregate, non verificati esclusi');
 select * into r from public.lts_checkpoint_aggregates() where measure='permanenza'; perform chk((r.n,r.median_min,r.p80_min,r.p90_min,r.band)=(50,103,110,113,'mattina'),'permanenza: n, mediana, P80, P90 '||r);
 select * into r from public.lts_checkpoint_aggregates() where measure='attesa'; perform chk(r.median_min=30,'coda');
 select * into r from public.lts_checkpoint_aggregates() where measure='servizio'; perform chk(r.median_min=60,'servizio');
 select * into r from public.lts_checkpoint_aggregates() where measure='tratta_trascorsa'; perform chk(r.median_min=120 and r.from_site='SEDE A' and r.site='SEDE B','tratta trascorsa');
 perform chk(not exists(select 1 from public.lts_checkpoint_aggregates() a where to_jsonb(a)::text ~ '-0000-4000-|"t\d'),'aggregati senza identificativi');
 reset role;
end $$;
create function n(m text default 'permanenza') returns bigint language sql as $$ select coalesce((select n from agg where measure=m),0) $$;
create function trips_edit(i int,f text,v jsonb) returns void language sql as $$ update public.lts_account_archives set payload=jsonb_set(payload,array['trips','0',f],v) where user_id=u(i) $$;
-- 4b. Il viaggio cambia dopo la registrazione: esce dalle statistiche senza toccare gli eventi
begin; select trips_edit(1,'client','"CLIENTE C"'); select chk(n()=49,'cliente del viaggio cambiato: visita esclusa'); rollback;
begin; select trips_edit(1,'flow','"export"'); select chk(n()=49 and n('tratta_trascorsa')=49,'flusso del viaggio cambiato: escluso'); rollback;
begin; select trips_edit(1,'date','"2020-01-01"'); select chk(n()=49,'data del viaggio cambiata: esclusa'); rollback;
begin; update public.lts_account_archives set payload='{}' where user_id=u(1); select chk(n()=48,'viaggi cancellati: orfani esclusi'); rollback;
begin; delete from public.lts_account_archives where user_id=u(1); select chk(n()=48,'archivio assente: orfani esclusi'); rollback;
-- 4c. Doppioni e incoerenze, anche se scritti aggirando la funzione
create function visit(k text,p_stop int,p_site int,p_from interval,p_to interval) returns void language sql as $$
 insert into public.lts_checkpoint_events(id,owner_id,trip_id,stop,site_id,type,flow,operation,occurred_at,verification)
 select gen_random_uuid(),u(1),k,p_stop,u(p_site),t,'import','diretto',(select min(occurred_at) from public.lts_checkpoint_events where owner_id=u(1) and trip_id='t1-1')+case t when 'arrivo' then p_from else p_to end,'coerente' from unnest(array['arrivo','partenza']) t $$;
begin; select trips_edit(1,'x','1'); update public.lts_account_archives set payload=jsonb_set(payload,'{trips}',payload->'trips'||jsonb_set(payload->'trips'->0,'{id}','"copia"')) where user_id=u(1);
 select visit('copia',1,101,'10 min','80 min'); select chk(n()=49,'viaggio duplicato nello stesso orario: escluse entrambe le visite'); rollback;
begin; select visit('t1-1',3,101,'6 hours','7 hours'); select chk(n()=49,'stessa struttura in due tappe: ambigua, esclusa'); rollback;
begin; update public.lts_checkpoint_events set site_id=u(102) where owner_id=u(1) and trip_id='t1-1' and stop=1 and type='inizio_servizio'; select chk(n()=49,'tappa con due strutture: esclusa'); rollback;
begin; update public.lts_checkpoint_events set cancelled=true where owner_id=u(1) and trip_id='t1-1' and type='arrivo'; select chk(n()=49 and n('servizio')=50 and n('tratta_trascorsa')=49,'arrivo annullato: esclusa solo la misura senza estremo'); rollback;
begin; update public.lts_checkpoint_events set verification='manuale' where owner_id=u(1) and trip_id='t1-1' and type='partenza'; select chk(n()=49,'evento corretto a mano escluso'); rollback;
begin; update public.lts_checkpoint_events set clock_review=true where owner_id=u(1) and trip_id='t1-1' and type='inizio_servizio'; select chk(n()=49,'orologio dubbio: visita esclusa'); rollback;
-- 4d. Soglie, più giorni e ora legale
begin; delete from public.lts_checkpoint_events where owner_id>u(5) or owner_id=u(5) and trip_id='t5-1';
select chk((select count(*) from agg)=0,'sotto soglia (9 misure): nessun aggregato'); rollback;
begin; delete from public.lts_checkpoint_events where owner_id>u(5) or trip_id not like '%-1' or stop=2;
 update public.lts_account_archives set payload=jsonb_set(payload,'{trips}',payload->'trips'||(select jsonb_agg(jsonb_set(payload->'trips'->0,'{id}',to_jsonb('x'||g))) from generate_series(1,7) g)) where user_id=u(1);
 select visit('x'||g,1,101,g*interval '5 min'-interval '1 hour',g*interval '5 min'-interval '56 min') from generate_series(1,7) g;
 select chk((select count(*) from public.lts_checkpoint_events where owner_id=u(1) and type='partenza')=8 and (select count(*) from public.lts_checkpoint_events where type='partenza')=12,'campione: 12 misure di 5 autisti, 8 dello stesso');
 select chk(n()=0,'autista oltre metà del campione: nessun aggregato'); rollback;
begin; delete from public.lts_checkpoint_events;
 update public.lts_account_archives set payload=jsonb_set(jsonb_set(payload,'{trips,0,date}','"2026-10-25"'),'{trips,1,date}','"2026-10-18"');
 insert into public.lts_checkpoint_events(id,owner_id,trip_id,stop,site_id,type,flow,operation,occurred_at,verification)
 select gen_random_uuid(),u(i),'t'||i||'-'||k,1,u(101),t,'import','diretto',case t when 'arrivo' then timestamptz '2026-10-24 23:30+00' else '2026-10-26 02:30+00' end-(k-1)*interval '7 days','coerente'
 from generate_series(1,10) i,generate_series(1,2) k,unnest(array['arrivo','partenza']) t;
 select chk(median_min=1620 and n=20,'più giorni a cavallo dell''ora legale: 27 ore effettive') from agg; rollback;
-- 5. Quote: 25 autisti, 60 giorni, 16 eventi al giorno = 24.000 eventi
begin; delete from public.lts_checkpoint_events;
 update public.lts_account_archives a set payload=jsonb_build_object('trips',(select jsonb_agg((a.payload->'trips'->0)||jsonb_build_object('id','q'||g,'date','2026-10-01'::date+g/2,'note',repeat('x',300))) from generate_series(0,239) g));
 insert into public.lts_checkpoint_events(id,owner_id,trip_id,stop,site_id,type,flow,operation,occurred_at,verification)
 select gen_random_uuid(),u(i),'q'||g,p,u(100+p),t,'import','diretto',('2026-10-01'::date+g/2+interval '5 hours'+(g%2)*interval '9 hours'+p*interval '3 hours'+o*interval '30 min') at time zone 'UTC','coerente'
 from generate_series(1,25) i,generate_series(0,119) g,generate_series(1,2) p,unnest(array['arrivo','inizio_servizio','fine_servizio','partenza']) with ordinality x(t,o);
 analyze public.lts_checkpoint_events;
 select chk(count(*)=24000,'volume di prova') from public.lts_checkpoint_events;
 do $q$ declare t0 timestamptz:=clock_timestamp(); c bigint; begin select sum(n) into c from agg;
  raise notice 'MISURA: aggregati su 24.000 eventi in % ms (% misure); % byte per evento, indici compresi',round(extract(epoch from clock_timestamp()-t0)*1000),c,pg_total_relation_size('public.lts_checkpoint_events')/24000; perform chk(c>0,'aggregati sul volume'); end $q$; rollback;
update public.lts_checkpoint_switch set enabled=false;
do $$ begin
 begin update public.lts_checkpoint_events set version=version; perform chk(false,'spegnimento'); exception when insufficient_privilege then perform chk(true,'spegnimento immediato: scritture bloccate'); end;
end $$;
SQL
if q -f "supabase/rollback/$M.down.sql" 2>/dev/null; then echo 'KO: rollback con dati'; exit 1; else echo 'OK: rollback rifiutato con eventi presenti'; fi
q -c "select chk(public.lts_checkpoint_purge(now()+interval '2 days')>0,'conservazione: cancellazione del titolare, anche a funzione spenta')" -c "select chk((select count(*) from public.lts_checkpoint_history)=0,'storico cancellato')" >/dev/null
q -c 'drop view agg cascade'
q -f "supabase/rollback/$M.down.sql"; q -c "select chk(to_regclass('public.lts_checkpoint_events') is null and to_regclass('public.lts_account_archives') is not null,'rollback pulito')" >/dev/null
echo 'PASS checkpoint PostgreSQL'
