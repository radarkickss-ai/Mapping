-- Beveiligingsaanscherping op basis van de Supabase security advisor.

-- 1. Vaste search_path voor triggerfuncties (voorkomt search_path-kaping).
alter function public.touch_updated_at() set search_path = public;
alter function public.protect_final_status() set search_path = public;

-- 2. handle_new_user() is alleen bedoeld als trigger op auth.users en mag niet via de API
--    (/rest/v1/rpc/handle_new_user) aangeroepen worden.
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- 3. geocode_cache heeft bewust geen RLS-policies: alleen de service role (server) leest/schrijft.
comment on table public.geocode_cache is 'Gedeelde geocode-cache; bewust zonder RLS-policies: alleen toegankelijk voor de service role.';
