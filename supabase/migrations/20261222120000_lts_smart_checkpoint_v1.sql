-- LTS Smart Checkpoint V1.1 — CANDIDATO NON APPLICATO, flag OFF.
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
  -- Cliente e località esattamente come nel Registro (maiuscolo, spazi singoli): unico legame verificabile col viaggio.
  client text check (client = upper(regexp_replace(btrim(client),'\s+',' ','g')) and client <> ''),
  city text check (city = upper(regexp_replace(btrim(city),'\s+',' ','g')) and city <> ''),
  check ((lat is null) = (lng is null)),
  check ((client is null) = (city is null) and (client is null or kind='cliente'))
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

-- Viaggio attuale del proprietario nel Registro, o null. Sempre letto dal vivo: nessuna copia da riallineare.
create or replace function public.lts_checkpoint_trip(p_user uuid,p_trip text) returns jsonb
language sql stable security invoker set search_path='' as $$
  select t from public.lts_account_archives a cross join lateral jsonb_path_query(a.payload,'$.trips[*]') t
  where a.user_id=p_user and t->>'id'=p_trip limit 1
$$;

-- Confronto evento/viaggio: orfano (viaggio assente) · incoerente (il Registro contraddice) ·
-- non_verificato (il Registro non contiene il dato) · verificato (tutto confermato).
-- Oggi il Registro ha data, clienti e località, NON flusso, operazione, terminal o depositi: senza i campi
-- flow e operation nel viaggio nessun evento può risultare verificato. Finestra di date provvisoria.
create or replace function public.lts_checkpoint_registry(p_trip jsonb,p_event public.lts_checkpoint_events) returns text
language sql stable security invoker set search_path='' as $$
  select case
    when p_trip is null then 'orfano'
    when s.client is not null and (s.client,s.city) is distinct from (p_trip->>'client',p_trip->>'city')
      and (s.client,s.city) is distinct from (p_trip->>'secondClient',p_trip->>'secondCity') then 'incoerente'
    when p_trip->>'flow' <> p_event.flow or p_trip->>'operation' <> p_event.operation then 'incoerente'
    when s.client is not null and p_trip->>'flow' is not null and p_trip->>'operation' is not null
      and (p_event.occurred_at at time zone 'Europe/Rome')::date - (p_trip->>'date')::date between -1 and 3 then 'verificato'
    else 'non_verificato' end
  from (select 1) one left join public.lts_checkpoint_sites s on s.id=p_event.site_id
$$;

-- Evento come lo vede il suo autista: senza proprietario né ora di ricezione, con l'esito del confronto.
create or replace function public.lts_checkpoint_view(p_event public.lts_checkpoint_events) returns jsonb
language sql stable security invoker set search_path='' as $$
  select to_jsonb(p_event)-'owner_id'-'received_at'||jsonb_build_object('registry',
    public.lts_checkpoint_registry(public.lts_checkpoint_trip(p_event.owner_id,p_event.trip_id),p_event))
$$;
create or replace function public.lts_checkpoint_list(p_user uuid,p_trip text) returns jsonb
language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(public.lts_checkpoint_view(e) order by e.stop,e.occurred_at),'[]')
  from public.lts_checkpoint_events e where e.owner_id=p_user and e.trip_id=p_trip
$$;

-- Vincoli di un evento attivo, nuovo o corretto: null se valido, altrimenti il motivo del rifiuto.
create or replace function public.lts_checkpoint_problem(n public.lts_checkpoint_events) returns text
language plpgsql stable security invoker set search_path='' as $$
declare trip jsonb := public.lts_checkpoint_trip(n.owner_id,n.trip_id);
  steps constant text[] := array['arrivo','inizio_servizio','fine_servizio','partenza'];
begin
  if n.occurred_at < now()-interval '62 days' or n.occurred_at > now()+interval '1 day' then return 'time_invalid'; end if;
  if trip is null then return 'trip_missing'; end if;
  if not exists (select 1 from public.lts_checkpoint_sites where id=n.site_id and active) then return 'site_invalid'; end if;
  if public.lts_checkpoint_registry(trip,n)='incoerente' then return 'trip_mismatch'; end if;
  -- Nell'ordine (tappa, tipo) gli orari non possono tornare indietro.
  if exists (select 1 from public.lts_checkpoint_events e
      where e.owner_id=n.owner_id and e.trip_id=n.trip_id and e.id<>n.id and not e.cancelled and
        case when (e.stop,array_position(steps,e.type)) < (n.stop,array_position(steps,n.type))
          then e.occurred_at > n.occurred_at else e.occurred_at < n.occurred_at end) then return 'sequence_invalid'; end if;
  return null;
end $$;

-- Scrittura atomica e idempotente (UUID del client, versione attesa). p_user viene dalla sessione verificata.
create or replace function public.lts_checkpoint_save(p_user uuid,p_event jsonb,p_base int) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  n public.lts_checkpoint_events%rowtype;
  c public.lts_checkpoint_events%rowtype;
  problem text;
begin
  n := jsonb_populate_record(null::public.lts_checkpoint_events,
    p_event - array['owner_id','version','received_at','clock_review']);
  n.owner_id := p_user; n.version := 1; n.received_at := now();
  n.clock_review := n.occurred_at > now()+interval '5 minutes';
  -- Due dispositivi sullo stesso viaggio: uno alla volta, altrimenti la sequenza non è controllabile.
  perform pg_advisory_xact_lock(hashtextextended(p_user::text||n.trip_id,0));
  select * into c from public.lts_checkpoint_events where id=n.id for update;
  if not found then
    -- Annullato prima di arrivare al server: non c'è nulla da conservare.
    if n.cancelled then return jsonb_build_object('status','discarded'); end if;
    if p_base <> 0 then return jsonb_build_object('status','not_found'); end if;
    select * into c from public.lts_checkpoint_events
      where owner_id=p_user and trip_id=n.trip_id and stop=n.stop and type=n.type and not cancelled;
    if found then return jsonb_build_object('status','duplicate','event',public.lts_checkpoint_view(c)); end if;
    problem := public.lts_checkpoint_problem(n);
    -- Una tappa ha una sola struttura, un solo flusso e una sola operazione.
    if problem is null and exists (select 1 from public.lts_checkpoint_events where owner_id=p_user and trip_id=n.trip_id and stop=n.stop and not cancelled)
      and not exists (select 1 from public.lts_checkpoint_events where owner_id=p_user and trip_id=n.trip_id and stop=n.stop and not cancelled
        and (site_id,flow,operation)=(n.site_id,n.flow,n.operation)) then problem := 'trip_mismatch'; end if;
    if problem is not null then return jsonb_build_object('status',problem); end if;
    begin
      insert into public.lts_checkpoint_events select n.* returning * into c;
    exception when unique_violation then return jsonb_build_object('status','retry');
    end;
    return jsonb_build_object('status','saved','event',public.lts_checkpoint_view(c));
  end if;
  if c.owner_id <> p_user then return jsonb_build_object('status','not_found'); end if;
  -- L'annullamento non cambia altro ed è sempre possibile, anche a viaggio cancellato.
  if n.cancelled then n.occurred_at := c.occurred_at; n.site_id := c.site_id; n.clock_review := c.clock_review; end if;
  -- Un orario o una sede corretti a mano non restano mai «coerenti»; la verifica non si può promuovere.
  if (n.occurred_at,n.site_id) is distinct from (c.occurred_at,c.site_id) then n.verification := 'manuale';
  else n.verification := c.verification; end if;
  if (n.trip_id,n.stop,n.type,n.flow,n.operation,n.occurred_at,n.site_id,n.cancelled)
     is not distinct from (c.trip_id,c.stop,c.type,c.flow,c.operation,c.occurred_at,c.site_id,c.cancelled) then
    return jsonb_build_object('status','saved','event',public.lts_checkpoint_view(c));
  end if;
  if c.version <> p_base or c.cancelled
     or (n.trip_id,n.stop,n.type,n.flow,n.operation) is distinct from (c.trip_id,c.stop,c.type,c.flow,c.operation) then
    return jsonb_build_object('status','conflict','event',public.lts_checkpoint_view(c));
  end if;
  if not n.cancelled then
    problem := public.lts_checkpoint_problem(n);
    if problem is not null then return jsonb_build_object('status',problem); end if;
  end if;
  insert into public.lts_checkpoint_history(event_id,version,site_id,occurred_at,verification)
    values (c.id,c.version,c.site_id,c.occurred_at,c.verification);
  update public.lts_checkpoint_events set site_id=n.site_id,occurred_at=n.occurred_at,verification=n.verification,
    cancelled=n.cancelled,clock_review=n.clock_review,version=c.version+1 where id=c.id returning * into c;
  return jsonb_build_object('status','saved','event',public.lts_checkpoint_view(c));
end $$;

-- Solo statistiche per Smart Planning. Una visita entra se il viaggio esiste ancora e la conferma per intero, se la tappa è
-- univoca e se nessun'altra visita dello stesso autista si sovrappone (doppioni: escluse entrambe).
-- Minimo 10 misure di 5 autisti, nessuno oltre metà. Nessun nome, identificativo, viaggio, data o coordinata.
create or replace function public.lts_checkpoint_aggregates()
returns table(measure text,site text,site_kind text,from_site text,flow text,operation text,band text,
  n bigint,median_min numeric,p80_min numeric,p90_min numeric)
language sql stable security invoker set search_path='' as $$
  with trips as materialized (
    select a.user_id owner_id,t->>'id' trip_id,t trip
    from public.lts_account_archives a cross join lateral jsonb_path_query(a.payload,'$.trips[*]') t
    where a.user_id in (select owner_id from public.lts_checkpoint_events)
  ), visits as materialized (
    select e.owner_id,e.trip_id,e.stop,min(e.site_id::text)::uuid site_id,min(e.flow) flow,min(e.operation) operation,
      tstzrange(min(e.occurred_at),max(e.occurred_at),'[]') span,
      bool_and(not e.clock_review and public.lts_checkpoint_registry(t.trip,e)='verificato')
        and count(distinct (e.site_id,e.flow,e.operation))=1 valid,
      max(e.occurred_at) filter (where e.type='arrivo' and e.verification='coerente') a,
      max(e.occurred_at) filter (where e.type='inizio_servizio' and e.verification='coerente') i,
      max(e.occurred_at) filter (where e.type='fine_servizio' and e.verification='coerente') f,
      max(e.occurred_at) filter (where e.type='partenza' and e.verification='coerente') p
    from public.lts_checkpoint_events e left join trips t on t.owner_id=e.owner_id and t.trip_id=e.trip_id
    where not e.cancelled group by e.owner_id,e.trip_id,e.stop
  ), clean as (
    select v.* from visits v where v.valid and not exists (select 1 from visits o
      where o.owner_id=v.owner_id and (o.trip_id,o.stop)<>(v.trip_id,v.stop)
        and (o.span && v.span or (o.trip_id=v.trip_id and o.site_id=v.site_id)))
  ), measures as (
    select 'permanenza' measure,owner_id,site_id,null::uuid from_id,flow,operation,a t0,p t1 from clean
    union all select 'attesa',owner_id,site_id,null,flow,operation,a,i from clean
    union all select 'servizio',owner_id,site_id,null,flow,operation,i,f from clean
    union all select 'tratta_trascorsa',w.owner_id,w.site_id,v.site_id,w.flow,w.operation,v.p,w.a
      from clean v join clean w on w.owner_id=v.owner_id and w.trip_id=v.trip_id and w.stop=v.stop+1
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
revoke all on function public.lts_checkpoint_guard(),public.lts_checkpoint_purge(timestamptz),public.lts_checkpoint_trip(uuid,text),
  public.lts_checkpoint_registry(jsonb,public.lts_checkpoint_events),public.lts_checkpoint_view(public.lts_checkpoint_events),
  public.lts_checkpoint_problem(public.lts_checkpoint_events),public.lts_checkpoint_list(uuid,text),
  public.lts_checkpoint_save(uuid,jsonb,int),public.lts_checkpoint_aggregates() from public,anon,authenticated,service_role;
grant execute on function public.lts_checkpoint_trip(uuid,text),public.lts_checkpoint_registry(jsonb,public.lts_checkpoint_events),
  public.lts_checkpoint_view(public.lts_checkpoint_events),public.lts_checkpoint_problem(public.lts_checkpoint_events),
  public.lts_checkpoint_list(uuid,text),public.lts_checkpoint_save(uuid,jsonb,int),public.lts_checkpoint_aggregates() to service_role;
