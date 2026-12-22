-- LTS Smart Checkpoint V1.0 — CANDIDATO NON APPLICATO, flag OFF.
-- Eventi logistici puntuali dell'autista. Nessuna colonna per la posizione della persona:
-- lat/lng esistono solo per le strutture. Client senza alcun permesso (RLS senza policy);
-- accesso solo tramite Edge Function lts-checkpoint, sempre vincolato a owner_id.
-- Rollback: supabase/rollback/20261222120000_lts_smart_checkpoint_v1.down.sql
-- Interruttore server: una sola riga, modificabile solo dal titolare del database (SQL).
-- Tabella dedicata: lts_release_flags e i suoi vincoli, condivisi con altre funzioni, non si toccano.
create table if not exists public.lts_checkpoint_switch (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
insert into public.lts_checkpoint_switch default values on conflict do nothing;

create table if not exists public.lts_checkpoint_sites (
  id uuid primary key default gen_random_uuid(),
  label text not null unique check (char_length(btrim(label)) between 2 and 120),
  kind text not null check (kind in ('deposito','porto','terminal','cliente')),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  radius_m int not null default 300 check (radius_m between 50 and 2000),
  active boolean not null default true,
  check ((lat is null) = (lng is null))
);
create table if not exists public.lts_checkpoint_events (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  trip_id text not null check (char_length(trip_id) between 1 and 200),
  stop smallint not null check (stop between 1 and 20),
  site_id uuid not null references public.lts_checkpoint_sites(id),
  type text not null check (type in ('arrivo','inizio_servizio','fine_servizio','partenza')),
  flow text not null check (flow in ('import','export')),
  operation text not null check (operation in ('diretto','sgancio','aggancio')),
  occurred_at timestamptz not null,
  verification text not null check (verification in ('coerente','da_verificare','manuale')),
  cancelled boolean not null default false,
  clock_review boolean not null default false,
  received_at timestamptz not null default now(),
  version int not null default 1 check (version >= 1)
);
create unique index if not exists lts_checkpoint_events_slot
  on public.lts_checkpoint_events (owner_id,trip_id,stop,type) where not cancelled;
create table if not exists public.lts_checkpoint_history (
  event_id uuid not null references public.lts_checkpoint_events(id) on delete cascade,
  version int not null,
  site_id uuid not null,
  occurred_at timestamptz not null,
  verification text not null,
  replaced_at timestamptz not null default now(),
  primary key (event_id,version)
);

-- Seconda barriera: a interruttore spento il database rifiuta la scrittura anche a service_role.
create or replace function public.lts_checkpoint_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if not exists (select 1 from public.lts_checkpoint_switch where enabled) then
    raise exception 'Checkpoint disabled' using errcode='42501';
  end if;
  return new;
end $$;
drop trigger if exists lts_checkpoint_guard on public.lts_checkpoint_events;
create trigger lts_checkpoint_guard before insert or update on public.lts_checkpoint_events
  for each row execute function public.lts_checkpoint_guard();

-- Scrittura atomica e idempotente (UUID del client, versione attesa). p_user viene dalla sessione verificata.
create or replace function public.lts_checkpoint_save(p_user uuid,p_event jsonb,p_base int) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  n public.lts_checkpoint_events%rowtype;
  c public.lts_checkpoint_events%rowtype;
begin
  n := jsonb_populate_record(null::public.lts_checkpoint_events,
    p_event - array['owner_id','version','received_at','clock_review']);
  if n.occurred_at < now()-interval '62 days' or n.occurred_at > now()+interval '1 day' then
    return jsonb_build_object('status','time_invalid');
  end if;
  n.clock_review := n.occurred_at > now()+interval '5 minutes';
  select * into c from public.lts_checkpoint_events where id=n.id for update;
  if not found then
    if p_base <> 0 then return jsonb_build_object('status','not_found'); end if;
    if not exists (select 1 from public.lts_account_archives a
        cross join lateral jsonb_array_elements(a.payload->'trips') t
        where a.user_id=p_user and t->>'id'=n.trip_id) then
      return jsonb_build_object('status','trip_missing');
    end if;
    if not exists (select 1 from public.lts_checkpoint_sites where id=n.site_id and active) then
      return jsonb_build_object('status','site_invalid');
    end if;
    n.owner_id := p_user; n.version := 1; n.received_at := now();
    begin
      insert into public.lts_checkpoint_events select n.* returning * into c;
      return jsonb_build_object('status','saved','event',to_jsonb(c)-'owner_id'-'received_at');
    exception when unique_violation then
      select * into c from public.lts_checkpoint_events where id=n.id;
      if not found then
        select * into c from public.lts_checkpoint_events
          where owner_id=p_user and trip_id=n.trip_id and stop=n.stop and type=n.type and not cancelled;
        if not found then return jsonb_build_object('status','retry'); end if;
        return jsonb_build_object('status','duplicate','event',to_jsonb(c)-'owner_id'-'received_at');
      end if;
    end;
  end if;
  if c.owner_id <> p_user then return jsonb_build_object('status','not_found'); end if;
  -- Un orario o una sede corretti a mano non restano mai «coerenti»; la verifica non si può promuovere.
  if (n.occurred_at,n.site_id) is distinct from (c.occurred_at,c.site_id) then n.verification := 'manuale';
  else n.verification := c.verification; end if;
  if (n.trip_id,n.stop,n.type,n.flow,n.operation,n.occurred_at,n.site_id,n.cancelled)
     is not distinct from (c.trip_id,c.stop,c.type,c.flow,c.operation,c.occurred_at,c.site_id,c.cancelled) then
    return jsonb_build_object('status','saved','event',to_jsonb(c)-'owner_id'-'received_at');
  end if;
  if c.version <> p_base or c.cancelled
     or (n.trip_id,n.stop,n.type,n.flow,n.operation) is distinct from (c.trip_id,c.stop,c.type,c.flow,c.operation) then
    return jsonb_build_object('status','conflict','event',to_jsonb(c)-'owner_id'-'received_at');
  end if;
  if n.site_id <> c.site_id and not exists (select 1 from public.lts_checkpoint_sites where id=n.site_id and active) then
    return jsonb_build_object('status','site_invalid');
  end if;
  insert into public.lts_checkpoint_history(event_id,version,site_id,occurred_at,verification)
    values (c.id,c.version,c.site_id,c.occurred_at,c.verification);
  update public.lts_checkpoint_events set site_id=n.site_id,occurred_at=n.occurred_at,verification=n.verification,
    cancelled=n.cancelled,clock_review=n.clock_review,version=c.version+1 where id=c.id returning * into c;
  return jsonb_build_object('status','saved','event',to_jsonb(c)-'owner_id'-'received_at');
end $$;

-- Solo statistiche per Smart Planning: eventi confermati, almeno 10 misure di 5 autisti diversi,
-- nessun autista oltre metà del campione. Nessun nome, identificativo, viaggio, data o coordinata.
create or replace function public.lts_checkpoint_aggregates()
returns table(measure text,site text,site_kind text,from_site text,flow text,operation text,band text,
  n bigint,median_min numeric,p80_min numeric,p90_min numeric)
language sql stable security invoker set search_path='' as $$
  with visits as (
    select owner_id,trip_id,stop,site_id,flow,operation,
      max(occurred_at) filter (where type='arrivo') a,max(occurred_at) filter (where type='inizio_servizio') i,
      max(occurred_at) filter (where type='fine_servizio') f,max(occurred_at) filter (where type='partenza') p
    from public.lts_checkpoint_events
    where not cancelled and not clock_review and verification='coerente'
    group by owner_id,trip_id,stop,site_id,flow,operation
  ), measures as (
    select 'permanenza' measure,owner_id,site_id,null::uuid from_id,flow,operation,a t0,p t1 from visits
      where (i is null or i between a and p) and (f is null or f between coalesce(i,a) and p)
    union all select 'attesa',owner_id,site_id,null,flow,operation,a,i from visits
    union all select 'servizio',owner_id,site_id,null,flow,operation,i,f from visits
    union all select 'tratta_trascorsa',w.owner_id,w.site_id,v.site_id,w.flow,w.operation,v.p,w.a
      from visits v join visits w on w.owner_id=v.owner_id and w.trip_id=v.trip_id and w.stop=v.stop+1
  ), timed as (
    select *,extract(epoch from t1-t0)/60 m,case
      when extract(hour from t0 at time zone 'Europe/Rome')<6 then 'notte'
      when extract(hour from t0 at time zone 'Europe/Rome')<12 then 'mattina'
      when extract(hour from t0 at time zone 'Europe/Rome')<18 then 'pomeriggio' else 'sera' end band
    from measures where t1>t0
  ), shares as (
    select *,count(*) over (partition by measure,site_id,from_id,flow,operation,band,owner_id) own from timed
  )
  select x.measure,s.label,s.kind,o.label,x.flow,x.operation,x.band,count(*),
    round(percentile_cont(0.5) within group (order by x.m)::numeric),
    round(percentile_cont(0.8) within group (order by x.m)::numeric),
    round(percentile_cont(0.9) within group (order by x.m)::numeric)
  from shares x join public.lts_checkpoint_sites s on s.id=x.site_id left join public.lts_checkpoint_sites o on o.id=x.from_id
  group by x.measure,s.label,s.kind,o.label,x.flow,x.operation,x.band
  having count(*)>=10 and count(distinct x.owner_id)>=5 and max(x.own)*2<=count(*)
  order by 1,2,4,5,6,7
$$;

-- Conservazione: eseguibile solo dal titolare del database, mai dall'applicazione. Nessun Cron.
create or replace function public.lts_checkpoint_purge(p_before timestamptz) returns bigint
language sql security invoker set search_path='' as $$
  with gone as (delete from public.lts_checkpoint_events where occurred_at<p_before returning 1) select count(*) from gone
$$;

alter table public.lts_checkpoint_switch enable row level security;
alter table public.lts_checkpoint_sites enable row level security;
alter table public.lts_checkpoint_events enable row level security;
alter table public.lts_checkpoint_history enable row level security;
revoke all on public.lts_checkpoint_switch,public.lts_checkpoint_sites,public.lts_checkpoint_events,public.lts_checkpoint_history
  from public,anon,authenticated,service_role;
grant select on public.lts_checkpoint_switch,public.lts_checkpoint_sites to service_role;
grant select,insert,update on public.lts_checkpoint_events to service_role;
grant insert on public.lts_checkpoint_history to service_role;
revoke all on function public.lts_checkpoint_guard(),public.lts_checkpoint_save(uuid,jsonb,int),
  public.lts_checkpoint_aggregates(),public.lts_checkpoint_purge(timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.lts_checkpoint_save(uuid,jsonb,int),public.lts_checkpoint_aggregates() to service_role;
