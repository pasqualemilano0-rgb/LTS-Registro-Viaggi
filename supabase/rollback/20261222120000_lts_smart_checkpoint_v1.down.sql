-- Rollback di 20261222120000_lts_smart_checkpoint_v1.sql: rifiuta se esistono eventi.
do $$ begin
  if exists (select 1 from public.lts_checkpoint_events) then
    raise exception 'Rollback refused: checkpoint events exist. Decide retention explicitly.';
  end if;
end $$;
drop function if exists public.lts_checkpoint_purge(timestamptz);
drop function if exists public.lts_checkpoint_aggregates();
drop function if exists public.lts_checkpoint_save(uuid,jsonb,int);
drop function if exists public.lts_checkpoint_list(uuid,text);
drop function if exists public.lts_checkpoint_problem(public.lts_checkpoint_events);
drop function if exists public.lts_checkpoint_view(public.lts_checkpoint_events);
drop function if exists public.lts_checkpoint_registry(jsonb,public.lts_checkpoint_events);
drop function if exists public.lts_checkpoint_trip(uuid,text);
drop table if exists public.lts_checkpoint_history;
drop table if exists public.lts_checkpoint_events;
drop function if exists public.lts_checkpoint_guard();
drop table if exists public.lts_checkpoint_sites;
drop table if exists public.lts_checkpoint_switch;
