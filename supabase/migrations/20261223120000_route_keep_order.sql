-- Lijstvolgorde: een rit kan in de volgorde van de (papieren) rittenlijst gereden worden, zonder optimalisatie.
alter table public.routes add column if not exists keep_order boolean not null default false;
comment on column public.routes.keep_order is 'Niet optimaliseren: stops in invoervolgorde (originalSequence); alleen rijtijden en route berekenen.';
