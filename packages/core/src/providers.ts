import { GoogleGeocoder, MockGeocoder, NominatimGeocoder, PdokGeocoder, type FetchLike, type Geocoder } from './geocoding';
import { GoogleRoutesProvider, GraphHopperProvider, MockRoutingProvider, OsrmProvider, TomTomTrafficProvider, type RoutingProvider } from './routing';

/**
 * Server-side configuratie van externe diensten. API-sleutels komen UITSLUITEND uit
 * server-omgevingsvariabelen en worden nooit naar de client gestuurd.
 */
export interface ProviderConfig {
  geocoder?: 'pdok' | 'nominatim' | 'google' | 'mock';
  routing?: 'osrm' | 'google' | 'graphhopper' | 'mock';
  googleApiKey?: string;
  graphhopperApiKey?: string;
  graphhopperUrl?: string;
  osrmUrl?: string;
  osrmMaxTableSize?: number;
  nominatimUrl?: string;
  nominatimUserAgent?: string;
  /** Optioneel: live verkeer voor de navigatierit (TomTom). */
  tomtomApiKey?: string;
}

export function providerConfigFromEnv(env: Record<string, string | undefined>): ProviderConfig {
  return {
    geocoder: (env.GEOCODER_PROVIDER as ProviderConfig['geocoder']) ?? 'mock',
    routing: (env.ROUTING_PROVIDER as ProviderConfig['routing']) ?? 'mock',
    googleApiKey: env.GOOGLE_MAPS_API_KEY,
    graphhopperApiKey: env.GRAPHHOPPER_API_KEY,
    graphhopperUrl: env.GRAPHHOPPER_URL,
    osrmUrl: env.OSRM_URL,
    osrmMaxTableSize: env.OSRM_MAX_TABLE_SIZE ? Number(env.OSRM_MAX_TABLE_SIZE) : undefined,
    nominatimUrl: env.NOMINATIM_URL,
    nominatimUserAgent: env.NOMINATIM_USER_AGENT,
    tomtomApiKey: env.TOMTOM_API_KEY,
  };
}

export function createGeocoder(cfg: ProviderConfig, fetchFn?: FetchLike): Geocoder {
  switch (cfg.geocoder) {
    case 'pdok':
      return new PdokGeocoder(fetchFn);
    case 'nominatim':
      return new NominatimGeocoder(fetchFn, cfg.nominatimUrl, cfg.nominatimUserAgent);
    case 'google':
      if (!cfg.googleApiKey) throw new Error('GOOGLE_MAPS_API_KEY ontbreekt voor GEOCODER_PROVIDER=google');
      return new GoogleGeocoder(cfg.googleApiKey, fetchFn);
    default:
      return new MockGeocoder();
  }
}

export function createRoutingProvider(cfg: ProviderConfig, fetchFn?: FetchLike): RoutingProvider {
  switch (cfg.routing) {
    case 'osrm':
      return new OsrmProvider(cfg.osrmUrl, fetchFn, cfg.osrmMaxTableSize ?? 100);
    case 'google':
      if (!cfg.googleApiKey) throw new Error('GOOGLE_MAPS_API_KEY ontbreekt voor ROUTING_PROVIDER=google');
      return new GoogleRoutesProvider(cfg.googleApiKey, fetchFn);
    case 'graphhopper':
      if (!cfg.graphhopperApiKey) throw new Error('GRAPHHOPPER_API_KEY ontbreekt voor ROUTING_PROVIDER=graphhopper');
      return new GraphHopperProvider(cfg.graphhopperApiKey, fetchFn, cfg.graphhopperUrl);
    default:
      return new MockRoutingProvider();
  }
}

/** Provider voor de navigatierit: met TOMTOM_API_KEY live verkeer, anders de gewone routeprovider. */
export function createNavRoutingProvider(cfg: ProviderConfig, base: RoutingProvider, fetchFn?: FetchLike): RoutingProvider {
  if (cfg.tomtomApiKey && !base.isMock && !base.trafficAware) return new TomTomTrafficProvider(cfg.tomtomApiKey, base, fetchFn);
  return base;
}
