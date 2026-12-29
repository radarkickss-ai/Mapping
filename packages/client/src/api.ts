import type { AddressSuggestion, GeocodeResult, LatLng, NavStep, ParsedAddress, Route } from '@swiftroute/core';

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export interface ServerConfig {
  geocoder: string;
  routing: string;
  mockGeocoder: boolean;
  mockRouting: boolean;
  trafficAware: boolean;
  navTraffic?: boolean;
  orTools: boolean;
  assistantLlm: boolean;
  photoScan?: boolean;
  configError: string | null;
}

export interface AssistantReply {
  intent: string;
  answer: string;
  facts: Record<string, unknown>;
  actions?: { type: 'reoptimize' | 'set_mode'; mode?: Route['mode']; label: string }[];
  source: string;
}

export interface OptimizeReply {
  route: Route;
  plannedStopIds: string[];
  elapsedMs: number;
  matrixCached: boolean;
  solver: string;
}

export interface GeocodeReply {
  results: GeocodeResult[];
  stats: { total: number; cacheHits: number; apiCalls: number; failed: number; errors: number };
  provider: string;
  mock: boolean;
}

export interface GeometryReply {
  coordinates: [number, number][];
  distanceM: number;
  durationSec: number;
  steps?: NavStep[];
  mock: boolean;
  trafficAware?: boolean;
  trafficDelaySec?: number;
  speedLimits?: { from: number; to: number; kmh: number }[];
}

export type Api = ReturnType<typeof createApi>;

/**
 * Client voor de SwiftRoute-backend (Next.js API-routes). Web gebruikt een relatieve basis-URL,
 * de iPhone-app de publieke URL van de deployment. Het Supabase-toegangstoken gaat mee als Bearer.
 */
export function createApi(opts: { baseUrl: string; getAccessToken: () => Promise<string | null | undefined> }) {
  const call = async <T>(path: string, body?: unknown, extra?: Record<string, string>): Promise<T> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', ...extra };
    const token = await opts.getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    let res: Response;
    try {
      res = await fetch(`${opts.baseUrl}${path}`, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
    } catch {
      throw new ApiError('Geen internetverbinding. Deze actie vereist internet.', 0);
    }
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new ApiError(json.error ?? `Serverfout (${res.status})`, res.status);
    return json as T;
  };

  const api = {
    config: () => call<ServerConfig>('/api/config'),
    geocode: (addresses: ParsedAddress[], near?: LatLng) => call<GeocodeReply>('/api/geocode', { addresses: addresses.map(({ resolved: _r, needsReview: _n, ...a }) => a), near }),
    /** Autocomplete-suggesties; `near` sorteert op nabijheid. */
    suggest: (q: string, near?: LatLng) =>
      call<{ suggestions: AddressSuggestion[]; supported: boolean }>(`/api/suggest?q=${encodeURIComponent(q)}${near ? `&lat=${near.lat}&lng=${near.lng}` : ''}`),
    place: (id: string) => call<{ result: GeocodeResult }>(`/api/place?id=${encodeURIComponent(id)}`),
    optimize: (route: Route, options: { reoptimize?: boolean; origin?: { lat: number; lng: number }; departure?: string; geometry?: boolean } = {}) =>
      call<OptimizeReply>('/api/optimize', { route, options }),
    geometry: (points: { lat: number; lng: number }[], steps = true, prefer?: 'fastest' | 'shortest' | 'balanced', heading?: number) =>
      call<GeometryReply>('/api/geometry', { points, steps, prefer, heading }),
    assistant: (question: string, route?: Route) => call<AssistantReply>('/api/assistant', { question, route }),
    /** Foto's (base64, zonder data:-prefix) van een rittenlijst uitlezen. */
    scan: (images: { mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string }[], code?: string) =>
      call<{ addresses: ParsedAddress[]; unreadable: string[] }>('/api/scan', { images }, code ? { 'X-Scan-Code': code } : undefined),

    /** Geocodeer in batches van max. 250 (API-limiet) met voortgang. */
    geocodeAll: async (addresses: ParsedAddress[], onProgress?: (done: number, total: number) => void, near?: LatLng) => {
      const results: GeocodeResult[] = [];
      let mock = false;
      const stats = { total: 0, cacheHits: 0, apiCalls: 0, failed: 0, errors: 0 };
      for (let i = 0; i < addresses.length; i += 250) {
        const r = await api.geocode(addresses.slice(i, i + 250), near);
        results.push(...r.results);
        mock = mock || r.mock;
        for (const k of Object.keys(stats) as (keyof typeof stats)[]) stats[k] += r.stats[k] ?? 0;
        onProgress?.(Math.min(addresses.length, i + 250), addresses.length);
      }
      return { results, mock, stats };
    },
  };
  return api;
}
