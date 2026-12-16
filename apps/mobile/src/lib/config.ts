export const config = {
  apiUrl: (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/$/, ''),
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
};
/** EXPO_PUBLIC_AUTH_MODE=none: geen login; gegevens blijven op het toestel. */
export const authDisabled = process.env.EXPO_PUBLIC_AUTH_MODE === 'none';
export const isSupabaseEnabled = () => !authDisabled && !!config.supabaseUrl && !!config.supabaseAnonKey;
