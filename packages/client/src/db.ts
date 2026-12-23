import { DEFAULT_SETTINGS, type Route, type Stop, type UserSettings } from '@swiftroute/core';

/** Omzetting tussen het domeinmodel en de databaserijen (snake_case, PostGIS). */
const point = (p?: { lat: number; lng: number }) => (p ? `SRID=4326;POINT(${p.lng} ${p.lat})` : null);

export function routeToRow(r: Route) {
  return {
    id: r.id,
    route_name: r.name,
    optimization_mode: r.mode,
    start_location: point(r.start),
    start_label: r.start?.label ?? null,
    end_location: point(r.end),
    end_label: r.end?.label ?? null,
    start_time: r.startTime,
    total_distance: r.metrics?.totalDistanceM ?? null,
    estimated_duration: r.metrics?.totalDurationSec ?? null,
    status: r.status,
    vehicle: r.vehicle,
    breaks: r.breaks,
    metrics: r.metrics ?? null,
    comparison: r.comparison ?? null,
    warnings: r.warnings,
    geometry: r.geometry ?? null,
    routing_provider: r.routingProvider ?? null,
    keep_order: r.keepOrder ?? false,
    version: r.version,
  };
}

export function stopToRow(s: Stop) {
  return {
    id: s.id,
    route_id: s.routeId,
    address: s.rawAddress,
    street: s.street ?? null,
    house_number: s.houseNumber ?? null,
    house_number_addition: s.houseNumberAddition ?? null,
    postal_code: s.postalCode ?? null,
    city: s.city ?? null,
    country: s.country,
    formatted_address: s.formattedAddress ?? null,
    latitude: s.lat ?? null,
    longitude: s.lng ?? null,
    geocode_status: s.geocodeStatus,
    geocode_confidence: s.geocodeConfidence ?? null,
    geocode_provider: s.geocodeProvider ?? null,
    sequence_number: s.sequence,
    original_sequence: s.originalSequence,
    delivery_status: s.status,
    time_window_start: s.timeWindowStart ?? null,
    time_window_end: s.timeWindowEnd ?? null,
    service_time_sec: s.serviceTimeSec,
    locked: s.locked,
    estimated_arrival: s.eta ?? null,
    completed_at: s.completedAt ?? null,
    attempts: s.attempts,
    notes: s.notes ?? null,
    proof: s.proof ?? null,
    version: s.version,
  };
}

type Row = Record<string, any>;

/** Lees een PostGIS EWKB-hex punt (zoals PostgREST geography teruggeeft), little/big endian. */
export function parseEwkbPoint(hex: string): { lat: number; lng: number } | undefined {
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length < 42) return undefined;
  const bytes = new Uint8Array(hex.match(/../g)!.map((b) => parseInt(b, 16)));
  const view = new DataView(bytes.buffer);
  const le = bytes[0] === 1;
  const type = view.getUint32(1, le);
  if ((type & 0xff) !== 1) return undefined; // geen POINT
  const offset = type & 0x20000000 ? 9 : 5; // met SRID
  return { lng: view.getFloat64(offset, le), lat: view.getFloat64(offset + 8, le) };
}

function parsePoint(v: unknown): { lat: number; lng: number } | undefined {
  if (typeof v === 'string') return parseEwkbPoint(v);
  if (v && typeof v === 'object' && Array.isArray((v as any).coordinates)) {
    const [lng, lat] = (v as any).coordinates;
    return { lat, lng };
  }
  return undefined;
}

export function rowToStop(r: Row): Stop {
  return {
    id: r.id,
    routeId: r.route_id,
    rawAddress: r.address,
    street: r.street ?? undefined,
    houseNumber: r.house_number ?? undefined,
    houseNumberAddition: r.house_number_addition ?? undefined,
    postalCode: r.postal_code ?? undefined,
    city: r.city ?? undefined,
    country: r.country,
    formattedAddress: r.formatted_address ?? undefined,
    lat: r.latitude ?? undefined,
    lng: r.longitude ?? undefined,
    geocodeStatus: r.geocode_status,
    geocodeConfidence: r.geocode_confidence ?? undefined,
    geocodeProvider: r.geocode_provider ?? undefined,
    sequence: r.sequence_number,
    originalSequence: r.original_sequence,
    status: r.delivery_status,
    timeWindowStart: r.time_window_start?.slice(0, 5) ?? undefined,
    timeWindowEnd: r.time_window_end?.slice(0, 5) ?? undefined,
    serviceTimeSec: r.service_time_sec,
    locked: r.locked,
    eta: r.estimated_arrival ?? undefined,
    completedAt: r.completed_at ?? undefined,
    attempts: r.attempts,
    notes: r.notes ?? undefined,
    proof: r.proof ?? undefined,
    updatedAt: r.updated_at,
    version: r.version,
    serverVersion: r.version,
  };
}

export function rowToRoute(r: Row, stops: Row[]): Route {
  const start = parsePoint(r.start_location);
  const end = parsePoint(r.end_location);
  return {
    id: r.id,
    userId: r.user_id,
    name: r.route_name,
    mode: r.optimization_mode,
    ...(typeof r.keep_order === 'boolean' ? { keepOrder: r.keep_order } : {}),
    status: r.status,
    start: start ? { ...start, label: r.start_label ?? 'Start' } : undefined,
    end: end ? { ...end, label: r.end_label ?? 'Eind' } : undefined,
    startTime: r.start_time,
    vehicle: r.vehicle,
    breaks: r.breaks,
    stops: stops.map(rowToStop),
    metrics: r.metrics ?? undefined,
    comparison: r.comparison ?? undefined,
    warnings: r.warnings ?? [],
    geometry: r.geometry ?? undefined,
    routingProvider: r.routing_provider ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    version: r.version,
  };
}

/** Domein-patch (camelCase) → RPC-patch voor apply_stop_update. */
export function stopPatchToRpc(p: Partial<Stop>) {
  const out: Record<string, unknown> = {};
  if (p.status !== undefined) out.delivery_status = p.status;
  if ('completedAt' in p) out.completed_at = p.completedAt ?? null;
  if ('notes' in p) out.notes = p.notes ?? null;
  if ('proof' in p) out.proof = p.proof ?? null;
  if (p.attempts !== undefined) out.attempts = p.attempts;
  if (p.sequence !== undefined) out.sequence_number = p.sequence;
  if ('eta' in p) out.estimated_arrival = p.eta ?? null;
  if (p.locked !== undefined) out.locked = p.locked;
  return out;
}

/** Instellingen ↔ user_settings-rij. */
export function settingsToRow(s: UserSettings, userId: string) {
  return {
    user_id: userId,
    preferred_navigation: s.preferredNavigation,
    default_optimization_mode: s.defaultOptimizationMode,
    default_start_location: point(s.defaultStart),
    default_start_label: s.defaultStart?.label ?? null,
    default_service_time_sec: s.defaultServiceTimeSec,
    voice_guidance: s.voiceGuidance,
    auto_advance: s.autoAdvance,
    language: s.language,
    vehicle: s.vehicle,
    breaks: s.breaks,
  };
}

export function rowToSettings(r: Row): UserSettings {
  const start = parsePoint(r.default_start_location);
  return {
    ...DEFAULT_SETTINGS,
    preferredNavigation: r.preferred_navigation ?? DEFAULT_SETTINGS.preferredNavigation,
    defaultOptimizationMode: r.default_optimization_mode ?? DEFAULT_SETTINGS.defaultOptimizationMode,
    defaultStart: start ? { ...start, label: r.default_start_label ?? 'Start' } : undefined,
    defaultServiceTimeSec: r.default_service_time_sec ?? DEFAULT_SETTINGS.defaultServiceTimeSec,
    voiceGuidance: r.voice_guidance ?? DEFAULT_SETTINGS.voiceGuidance,
    autoAdvance: r.auto_advance ?? DEFAULT_SETTINGS.autoAdvance,
    language: r.language === 'en' ? 'en' : 'nl',
    vehicle: r.vehicle ?? DEFAULT_SETTINGS.vehicle,
    breaks: Array.isArray(r.breaks) ? r.breaks : DEFAULT_SETTINGS.breaks,
  };
}
