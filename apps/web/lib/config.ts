/** Publieke client-configuratie. Alleen NEXT_PUBLIC_-variabelen; nooit geheime sleutels. */
export const publicConfig = {
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
  supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
  tileUrl: process.env.NEXT_PUBLIC_MAP_TILE_URL ?? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
  tileAttribution: process.env.NEXT_PUBLIC_MAP_ATTRIBUTION ?? '&copy; OpenStreetMap-bijdragers &copy; CARTO',
};

export const isSupabaseEnabled = () => !!publicConfig.supabaseUrl && !!publicConfig.supabaseAnonKey;
