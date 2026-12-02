'use client';
import type { GeocodeResult, ParsedAddress, Route } from '@swiftroute/core';
import { supabase } from './supabase';

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const sb = supabase();
  if (sb) {
    const { data } = await sb.auth.getSession();
    if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;
  }
  let res: Response;
  try {
    res = await fetch(path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError('Geen internetverbinding. Deze actie vereist internet.', 0);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(json.error ?? `Serverfout (${res.status})`, res.status);
  return json as T;
}

export interface ServerConfig {
  geocoder: string;
  routing: string;
  mockGeocoder: boolean;
  mockRouting: boolean;
  trafficAware: boolean;
  orTools: boolean;
  assistantLlm: boolean;
  configError: string | null;
}

export const api = {
  config: () => call<ServerConfig>('/api/config'),
  geocode: (addresses: ParsedAddress[]) =>
    call<{ results: GeocodeResult[]; stats: { total: number; cacheHits: number; apiCalls: number; failed: number }; provider: string; mock: boolean }>('/api/geocode', { addresses }),
  optimize: (route: Route, options: { reoptimize?: boolean; origin?: { lat: number; lng: number }; departure?: string; geometry?: boolean } = {}) =>
    call<{ route: Route; plannedStopIds: string[]; elapsedMs: number; matrixCached: boolean; solver: string }>('/api/optimize', { route, options }),
  geometry: (points: { lat: number; lng: number }[], steps = true) =>
    call<{ coordinates: [number, number][]; distanceM: number; durationSec: number; steps?: { instruction: string; distanceM: number; durationSec: number; location: [number, number] }[]; mock: boolean }>('/api/geometry', { points, steps }),
  assistant: (question: string, route?: Route) =>
    call<{ intent: string; answer: string; facts: Record<string, unknown>; actions?: { type: 'reoptimize' | 'set_mode'; mode?: Route['mode']; label: string }[]; source: string }>('/api/assistant', { question, route }),
};

/** Geocodeer in batches van max. 250 (API-limiet) met voortgang. */
export async function geocodeAll(addresses: ParsedAddress[], onProgress?: (done: number, total: number) => void) {
  const out: GeocodeResult[] = [];
  let mock = false;
  const stats = { total: 0, cacheHits: 0, apiCalls: 0, failed: 0 };
  for (let i = 0; i < addresses.length; i += 250) {
    const r = await api.geocode(addresses.slice(i, i + 250));
    out.push(...r.results);
    mock = mock || r.mock;
    for (const k of Object.keys(stats) as (keyof typeof stats)[]) stats[k] += r.stats[k];
    onProgress?.(Math.min(addresses.length, i + 250), addresses.length);
  }
  return { results: out, mock, stats };
}
