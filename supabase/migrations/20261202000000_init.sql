-- SwiftRoute AI — initieel databaseschema
-- PostgreSQL + PostGIS, met Row Level Security: gebruikers zien uitsluitend hun eigen gegevens.

create extension if not exists postgis with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.delivery_status as enum ('pending', 'en_route', 'delivered', 'not_home', 'refused', 'wrong_address', 'retry');
create type public.optimization_mode as enum ('fastest', 'shortest', 'smart');
create type public.route_status as enum ('draft', 'optimized', 'active', 'completed', 'archived');
create type public.geocode_status as enum ('pending', 'ok', 'ambiguous', 'failed');
create type public.navigation_app as enum ('internal', 'google', 'apple', 'waze');
create type public.vehicle_type as enum ('car', 'van', 'bike', 'ebike', 'scooter', 'truck');

-- ---------------------------------------------------------------------------
-- USERS — profiel, gekoppeld aan Supabase Auth
-- ---------------------------------------------------------------------------
create table public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  name text,
  email text not null,
  created_at timestamptz not null default now()
);

-- Profiel + instellingen automatisch aanmaken bij registratie.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.users (id, name, email)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)), new.email);
  insert into public.user_settings (user_id) values (new.id);
  insert into public.drivers (user_id) values (new.id);
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- DRIVERS — voorbereid op meerdere chauffeurs per account
-- ---------------------------------------------------------------------------
create table public.drivers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  vehicle_type public.vehicle_type not null default 'van',
  preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index drivers_user_id_idx on public.drivers (user_id);

-- ---------------------------------------------------------------------------
-- USER_SETTINGS
-- ---------------------------------------------------------------------------
create table public.user_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.users (id) on delete cascade,
  preferred_navigation public.navigation_app not null default 'internal',
  default_optimization_mode public.optimization_mode not null default 'smart',
  default_start_location extensions.geography(point, 4326),
  default_start_label text,
  default_service_time_sec integer not null default 90 check (default_service_time_sec between 0 and 3600),
  voice_guidance boolean not null default true,
  auto_advance boolean not null default true,
  language text not null default 'nl' check (language in ('nl', 'en')),
  vehicle jsonb not null default '{"type":"van"}'::jsonb,
  breaks jsonb not null default '[{"afterMinutes":270,"durationMinutes":30}]'::jsonb,
  updated_at timestamptz not null default now()
);

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- ROUTES
-- ---------------------------------------------------------------------------
create table public.routes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.users (id) on delete cascade,
  driver_id uuid references public.drivers (id) on delete set null,
  route_name text not null check (char_length(route_name) between 1 and 200),
  optimization_mode public.optimization_mode not null default 'smart',
  start_location extensions.geography(point, 4326),
  start_label text,
  end_location extensions.geography(point, 4326),
  end_label text,
  start_time timestamptz not null default now(),
  total_distance integer, -- meters
  estimated_duration integer, -- seconden
  status public.route_status not null default 'draft',
  vehicle jsonb not null default '{"type":"van"}'::jsonb,
  breaks jsonb not null default '[]'::jsonb,
  metrics jsonb,
  comparison jsonb,
  warnings jsonb not null default '[]'::jsonb,
  geometry jsonb,
  routing_provider text,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index routes_user_created_idx on public.routes (user_id, created_at desc);
create index routes_user_status_idx on public.routes (user_id, status);

-- ---------------------------------------------------------------------------
-- STOPS
-- ---------------------------------------------------------------------------
create table public.stops (
  id uuid primary key default gen_random_uuid(),
  route_id uuid not null references public.routes (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.users (id) on delete cascade,
  address text not null check (char_length(address) between 1 and 500),
  street text,
  house_number text,
  house_number_addition text,
  postal_code text,
  city text,
  country text not null default 'NL',
  formatted_address text,
  latitude double precision check (latitude between -90 and 90),
  longitude double precision check (longitude between -180 and 180),
  location extensions.geography(point, 4326) generated always as (
    case when latitude is not null and longitude is not null
      then extensions.st_setsrid(extensions.st_makepoint(longitude, latitude), 4326)::extensions.geography end
  ) stored,
  geocode_status public.geocode_status not null default 'pending',
  geocode_confidence real,
  geocode_provider text,
  sequence_number integer not null check (sequence_number > 0),
  original_sequence integer not null check (original_sequence > 0),
  delivery_status public.delivery_status not null default 'pending',
  time_window_start time,
  time_window_end time,
  service_time_sec integer not null default 90 check (service_time_sec between 0 and 7200),
  locked boolean not null default false,
  estimated_arrival timestamptz,
  completed_at timestamptz,
  attempts integer not null default 0,
  notes text check (char_length(notes) <= 2000),
  proof jsonb,
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint stops_time_window_valid check (time_window_start is null or time_window_end is null or time_window_end > time_window_start)
);
create index stops_route_seq_idx on public.stops (route_id, sequence_number);
create index stops_user_status_idx on public.stops (user_id, delivery_status);
create index stops_location_gix on public.stops using gist (location);

-- Een stop moet bij een route van dezelfde gebruiker horen.
create or replace function public.check_stop_owner() returns trigger
language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from public.routes r where r.id = new.route_id and r.user_id = new.user_id) then
    raise exception 'Route % hoort niet bij deze gebruiker', new.route_id using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger stops_owner_check before insert or update of route_id, user_id on public.stops
  for each row execute function public.check_stop_owner();

-- ---------------------------------------------------------------------------
-- ROUTE_EVENTS — audit-log van alles wat er op een route gebeurt
-- ---------------------------------------------------------------------------
create table public.route_events (
  id uuid primary key default gen_random_uuid(),
  route_id uuid not null references public.routes (id) on delete cascade,
  stop_id uuid references public.stops (id) on delete set null,
  user_id uuid not null default auth.uid() references public.users (id) on delete cascade,
  event_type text not null,
  timestamp timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);
create index route_events_route_ts_idx on public.route_events (route_id, timestamp desc);
create index route_events_user_ts_idx on public.route_events (user_id, timestamp desc);

-- ---------------------------------------------------------------------------
-- GEOCODE_CACHE — gedeelde cache; alleen de server (service role) schrijft/leest.
-- Respecteer de voorwaarden van de geocoder (bijv. Google: max. 30 dagen).
-- ---------------------------------------------------------------------------
create table public.geocode_cache (
  key text primary key,
  provider text not null,
  result jsonb not null,
  stored_at timestamptz not null default now()
);
create index geocode_cache_stored_idx on public.geocode_cache (stored_at);

-- ---------------------------------------------------------------------------
-- updated_at + versie automatisch bijhouden
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
-- Een afgeronde levering wordt nooit stilzwijgend teruggezet naar "open" (bijv. door een verouderde
-- volledige route-synchronisatie van een ander apparaat). Terugdraaien kan bewust via status 'retry'.
create or replace function public.protect_final_status() returns trigger
language plpgsql as $$
begin
  if old.delivery_status in ('delivered', 'not_home', 'refused', 'wrong_address')
     and new.delivery_status in ('pending', 'en_route') then
    new.delivery_status := old.delivery_status;
    new.completed_at := old.completed_at;
    new.attempts := greatest(old.attempts, new.attempts);
    new.proof := coalesce(new.proof, old.proof);
  end if;
  return new;
end;
$$;
create trigger stops_protect_final before update on public.stops for each row execute function public.protect_final_status();

create trigger routes_touch before update on public.routes for each row execute function public.touch_updated_at();
create trigger stops_touch before update on public.stops for each row execute function public.touch_updated_at();
create trigger settings_touch before update on public.user_settings for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Optimistic concurrency voor offline synchronisatie.
-- Geeft {ok:true} of {ok:false, conflict:true, remote:{...}} terug.
-- SECURITY INVOKER: RLS blijft van kracht.
-- ---------------------------------------------------------------------------
create or replace function public.apply_stop_update(p_id uuid, p_base_version integer, p_patch jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  cur public.stops;
begin
  select * into cur from public.stops where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'conflict', false, 'error', 'not_found');
  end if;
  if p_base_version is not null and cur.version <> p_base_version then
    return jsonb_build_object('ok', false, 'conflict', true, 'remote', to_jsonb(cur));
  end if;
  update public.stops set
    delivery_status = coalesce((p_patch ->> 'delivery_status')::public.delivery_status, delivery_status),
    completed_at = case when p_patch ? 'completed_at' then (p_patch ->> 'completed_at')::timestamptz else completed_at end,
    notes = case when p_patch ? 'notes' then p_patch ->> 'notes' else notes end,
    proof = case when p_patch ? 'proof' then p_patch -> 'proof' else proof end,
    attempts = coalesce((p_patch ->> 'attempts')::integer, attempts),
    sequence_number = coalesce((p_patch ->> 'sequence_number')::integer, sequence_number),
    estimated_arrival = case when p_patch ? 'estimated_arrival' then (p_patch ->> 'estimated_arrival')::timestamptz else estimated_arrival end,
    locked = coalesce((p_patch ->> 'locked')::boolean, locked),
    version = cur.version + 1
  where id = p_id;
  return jsonb_build_object('ok', true, 'version', cur.version + 1);
end;
$$;

-- ---------------------------------------------------------------------------
-- Statistieken per periode (dag/week/maand) — draait met RLS van de aanroeper.
-- ---------------------------------------------------------------------------
create or replace function public.delivery_stats(p_granularity text default 'day', p_from timestamptz default now() - interval '90 days')
returns table (period timestamptz, routes bigint, stops bigint, delivered bigint, failed bigint, distance_m bigint, drive_sec bigint)
language sql stable security invoker set search_path = public as $$
  with per_route as (
    select r.id, r.start_time, coalesce(r.total_distance, 0)::bigint as distance_m,
           coalesce((r.metrics ->> 'totalDriveSec')::bigint, 0) as drive_sec,
           count(s.id) as stops,
           count(s.id) filter (where s.delivery_status = 'delivered') as delivered,
           count(s.id) filter (where s.delivery_status in ('not_home', 'refused', 'wrong_address')) as failed
    from public.routes r
    left join public.stops s on s.route_id = r.id
    where r.start_time >= p_from
    group by r.id
  )
  select date_trunc(p_granularity, start_time), count(*), sum(stops)::bigint, sum(delivered)::bigint, sum(failed)::bigint,
         sum(distance_m)::bigint, sum(drive_sec)::bigint
  from per_route
  group by 1
  order by 1;
$$;

-- Stops binnen een straal (m) van een punt — PostGIS, gebruikt de geografische index.
create or replace function public.stops_within(p_route uuid, p_lat double precision, p_lng double precision, p_radius_m double precision)
returns setof public.stops language sql stable security invoker set search_path = public, extensions as $$
  select * from public.stops
  where route_id = p_route
    and location is not null
    and st_dwithin(location, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography, p_radius_m)
  order by sequence_number;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.users enable row level security;
alter table public.drivers enable row level security;
alter table public.user_settings enable row level security;
alter table public.routes enable row level security;
alter table public.stops enable row level security;
alter table public.route_events enable row level security;
alter table public.geocode_cache enable row level security; -- geen policies: alleen service role

create policy "users: eigen profiel lezen" on public.users for select using (id = auth.uid());
create policy "users: eigen profiel wijzigen" on public.users for update using (id = auth.uid()) with check (id = auth.uid());

create policy "drivers: eigen" on public.drivers for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "settings: eigen" on public.user_settings for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "routes: eigen" on public.routes for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "stops: eigen" on public.stops for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "events: eigen lezen" on public.route_events for select using (user_id = auth.uid());
create policy "events: eigen toevoegen" on public.route_events for insert with check (user_id = auth.uid());

-- Realtime: synchronisatie tussen telefoon en webdashboard.
alter publication supabase_realtime add table public.routes, public.stops;

-- Storage-bucket voor afleverfoto's en handtekeningen (privé, per gebruiker een map).
insert into storage.buckets (id, name, public) values ('proofs', 'proofs', false) on conflict do nothing;
create policy "proofs: eigen map lezen" on storage.objects for select
  using (bucket_id = 'proofs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "proofs: eigen map schrijven" on storage.objects for insert
  with check (bucket_id = 'proofs' and (storage.foldername(name))[1] = auth.uid()::text);
