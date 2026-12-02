'use client';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isSupabaseEnabled, publicConfig } from './config';

let client: SupabaseClient | null = null;

/** Browserclient (anon key + RLS). Geeft null in lokale modus. */
export function supabase(): SupabaseClient | null {
  if (!isSupabaseEnabled()) return null;
  if (!client) client = createClient(publicConfig.supabaseUrl, publicConfig.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });
  return client;
}
