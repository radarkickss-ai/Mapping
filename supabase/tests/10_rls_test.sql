-- Beveiligingstests: gebruikers mogen nooit elkaars gegevens zien of wijzigen.
\set ON_ERROR_STOP on
\o /dev/null
begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.nl'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.nl');

-- Trigger maakte profiel, instellingen en chauffeur aan
do $$ begin
  assert (select count(*) from public.users) = 2, 'profielen niet aangemaakt';
  assert (select count(*) from public.user_settings) = 2, 'instellingen niet aangemaakt';
  assert (select count(*) from public.drivers) = 2, 'chauffeurs niet aangemaakt';
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
insert into public.routes (id, route_name, start_location, total_distance, metrics)
  values ('10000000-0000-0000-0000-000000000001', 'Route A', 'SRID=4326;POINT(4.9041 52.3676)', 12000, '{"totalDriveSec": 3600}');
insert into public.stops (id, route_id, address, latitude, longitude, sequence_number, original_sequence, delivery_status)
  values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Damrak 1, 1012 LG Amsterdam', 52.37625, 4.89446, 1, 1, 'delivered'),
         ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'Damrak 2, 1012 LG Amsterdam', 52.3763, 4.8946, 2, 2, 'pending');
insert into public.route_events (route_id, stop_id, event_type) values ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'stop_status_changed');

-- Geografische kolom + PostGIS-query
do $$ begin
  assert (select count(*) from public.stops where location is not null) = 2, 'location niet gegenereerd';
  assert (select count(*) from public.stops_within('10000000-0000-0000-0000-000000000001', 52.3762, 4.8945, 50)) = 2, 'stops_within faalt';
  assert (select stops from public.delivery_stats('day', now() - interval '1 day')) = 2, 'delivery_stats telt verkeerd';
end $$;

-- Optimistic concurrency
do $$ declare r jsonb; begin
  r := public.apply_stop_update('20000000-0000-0000-0000-000000000002', 1, '{"delivery_status":"delivered","completed_at":"2026-12-02T08:00:00Z"}');
  assert (r ->> 'ok')::boolean, 'update met juiste versie moet slagen';
  r := public.apply_stop_update('20000000-0000-0000-0000-000000000002', 1, '{"delivery_status":"pending"}');
  assert (r ->> 'conflict')::boolean, 'verouderde versie moet een conflict geven';
  assert (r -> 'remote' ->> 'delivery_status') = 'delivered', 'conflict moet serverversie teruggeven';
end $$;

-- Een afgeronde levering kan niet per ongeluk terug naar open; wel bewust naar 'retry'
update public.stops set delivery_status = 'pending', completed_at = null where id = '20000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select delivery_status from public.stops where id = '20000000-0000-0000-0000-000000000001') = 'delivered', 'afgeleverd werd teruggezet!';
end $$;
update public.stops set delivery_status = 'retry' where id = '20000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select delivery_status from public.stops where id = '20000000-0000-0000-0000-000000000001') = 'retry', 'retry moet toegestaan zijn';
end $$;

-- Gebruiker B ziet niets van A
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
do $$ begin
  assert (select count(*) from public.routes) = 0, 'B ziet routes van A!';
  assert (select count(*) from public.stops) = 0, 'B ziet stops van A!';
  assert (select count(*) from public.route_events) = 0, 'B ziet events van A!';
  assert (select count(*) from public.users) = 1, 'B ziet andere profielen!';
  assert (select count(*) from public.user_settings) = 1, 'B ziet andere instellingen!';
  assert (select count(*) from public.geocode_cache) = 0, 'geocode_cache moet afgeschermd zijn';
end $$;

-- B kan A's data niet wijzigen of verwijderen
update public.stops set notes = 'gehackt' where route_id = '10000000-0000-0000-0000-000000000001';
delete from public.routes where id = '10000000-0000-0000-0000-000000000001';
do $$ declare r jsonb; begin
  r := public.apply_stop_update('20000000-0000-0000-0000-000000000001', null, '{"notes":"gehackt"}');
  assert (r ->> 'error') = 'not_found', 'B mag via RPC geen stop van A wijzigen';
end $$;

-- B kan geen stop in A's route stoppen (ook niet door user_id te vervalsen)
do $$ begin
  begin
    insert into public.stops (route_id, address, sequence_number, original_sequence) values ('10000000-0000-0000-0000-000000000001', 'X 1', 1, 1);
    raise exception 'insert in vreemde route had moeten falen';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.routes (route_name, user_id) values ('nep', '00000000-0000-0000-0000-00000000000a');
    raise exception 'route voor andere gebruiker had moeten falen';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Niet ingelogd: niets zichtbaar
select set_config('request.jwt.claim.sub', '', true);
do $$ begin
  assert (select count(*) from public.routes) = 0, 'anoniem ziet routes!';
end $$;

-- Terug als A: data is ongewijzigd
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
do $$ begin
  assert (select count(*) from public.routes) = 1, 'route van A is verdwenen';
  assert (select count(*) from public.stops where notes = 'gehackt') = 0, 'stop van A is gewijzigd door B';
end $$;

-- Validatie: ongeldig tijdvenster wordt geweigerd
do $$ begin
  begin
    insert into public.stops (route_id, address, sequence_number, original_sequence, time_window_start, time_window_end)
      values ('10000000-0000-0000-0000-000000000001', 'Y 1', 3, 3, '12:00', '09:00');
    raise exception 'ongeldig tijdvenster had geweigerd moeten worden';
  exception when check_violation then null;
  end;
end $$;

reset role;
rollback;
\echo 'ALLE DATABASE-BEVEILIGINGSTESTS GESLAAGD'
