import 'server-only';
import {
  createGeocoder, createNavRoutingProvider, createRoutingProvider, MatrixCache, MemoryGeocodeCache, providerConfigFromEnv,
  type CacheEntry, type GeocodeCacheStore, type Geocoder, type RoutingProvider,
} from '@swiftroute/core';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Server-side singletons. API-sleutels worden hier uit process.env gelezen en verlaten de server nooit.
 */
const g = globalThis as unknown as {
  __sr?: { geocoder: Geocoder; routing: RoutingProvider; navRouting: RoutingProvider; geoCache: GeocodeCacheStore; matrixCache: MatrixCache; admin?: SupabaseClient | null; configError?: string };
};

function adminClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Twee lagen: geheugen (snel) + gedeelde Supabase-tabel (blijft bewaard tussen deploys). */
class TieredGeocodeCache implements GeocodeCacheStore {
  constructor(private memory: MemoryGeocodeCache, private db: SupabaseClient | null) {}
  async get(key: string): Promise<CacheEntry | undefined> {
    const m = await this.memory.get(key);
    if (m || !this.db) return m;
    const { data } = await this.db.from('geocode_cache').select('result, stored_at').eq('key', key).maybeSingle();
    if (!data) return undefined;
    const entry = { result: data.result, storedAt: new Date(data.stored_at).getTime() } as CacheEntry;
    await this.memory.set(key, entry);
    return entry;
  }
  async set(key: string, entry: CacheEntry): Promise<void> {
    await this.memory.set(key, entry);
    if (this.db)
      await this.db.from('geocode_cache').upsert({ key, provider: entry.result.provider, result: entry.result, stored_at: new Date(entry.storedAt).toISOString() });
  }
}

export function services() {
  if (!g.__sr) {
    const cfg = providerConfigFromEnv(process.env);
    let geocoder: Geocoder, routing: RoutingProvider, configError: string | undefined;
    try {
      geocoder = createGeocoder(cfg);
    } catch (e) {
      configError = (e as Error).message;
      geocoder = createGeocoder({ geocoder: 'mock' });
    }
    try {
      routing = createRoutingProvider(cfg);
    } catch (e) {
      configError = (e as Error).message;
      routing = createRoutingProvider({ routing: 'mock' });
    }
    const admin = adminClient();
    g.__sr = { geocoder, routing, navRouting: createNavRoutingProvider(cfg, routing), geoCache: new TieredGeocodeCache(new MemoryGeocodeCache(), admin), matrixCache: new MatrixCache(), admin, configError };
  }
  return g.__sr;
}
