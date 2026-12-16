/** Publieke client-configuratie. Alleen NEXT_PUBLIC_-variabelen; nooit geheime sleutels. */
export const publicConfig = {
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
  supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
  // OpenStreetMap-tegels werken zonder sleutel. Voor veel gebruikers: een eigen tegelprovider (MapTiler, Stadia) instellen.
  tileUrl: process.env.NEXT_PUBLIC_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  tileAttribution: process.env.NEXT_PUBLIC_MAP_ATTRIBUTION || '&copy; OpenStreetMap-bijdragers',
  /** Lichte tegels donker weergeven (nachtstand zoals Waze/Google Maps). */
  tileDark: (process.env.NEXT_PUBLIC_MAP_DARK ?? 'true') !== 'false',
};

/** NEXT_PUBLIC_AUTH_MODE=none: geen login; gegevens blijven op het toestel (persoonlijk gebruik). */
export const authDisabled = process.env.NEXT_PUBLIC_AUTH_MODE === 'none';

export const isSupabaseEnabled = () => !authDisabled && !!publicConfig.supabaseUrl && !!publicConfig.supabaseAnonKey;
