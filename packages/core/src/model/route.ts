import { formatAddress } from '../address/parser';
import type { GeocodeResult } from '../geocoding';
import type { DeliveryStatus, OptimizationMode, ParsedAddress, Place, ProofOfDelivery, Route, RouteEvent, Stop, UserSettings } from '../types';
import { DEFAULT_SETTINGS, FINAL_STATUSES } from '../types';
import { nowIso, uuid } from '../util';

export function createRoute(input: { userId: string; name?: string; mode?: OptimizationMode; start?: Place; end?: Place; startTime?: string; keepOrder?: boolean; settings?: UserSettings }): Route {
  const settings = input.settings ?? DEFAULT_SETTINGS;
  const now = nowIso();
  const date = new Date();
  return {
    id: uuid(),
    userId: input.userId,
    name: input.name ?? `Route ${date.toLocaleDateString('nl-NL', { day: 'numeric', month: 'long' })}`,
    mode: input.mode ?? settings.defaultOptimizationMode,
    status: 'draft',
    start: input.start ?? settings.defaultStart,
    end: input.end ?? (settings.endAtStart ? (input.start ?? settings.defaultStart) : settings.defaultEnd),
    startTime: input.startTime ?? now,
    vehicle: settings.vehicle,
    breaks: settings.breaks,
    stops: [],
    warnings: [],
    keepOrder: input.keepOrder ?? false,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
}

export function stopFromAddress(routeId: string, a: ParsedAddress, seq: number, serviceTimeSec = DEFAULT_SETTINGS.defaultServiceTimeSec): Stop {
  return {
    id: uuid(),
    routeId,
    rawAddress: a.raw,
    street: a.street,
    houseNumber: a.houseNumber,
    houseNumberAddition: a.houseNumberAddition,
    postalCode: a.postalCode,
    city: a.city,
    country: a.country,
    formattedAddress: formatAddress(a) || a.raw,
    geocodeStatus: 'pending',
    sequence: seq,
    originalSequence: seq,
    status: 'pending',
    timeWindowStart: a.timeWindowStart,
    timeWindowEnd: a.timeWindowEnd,
    serviceTimeSec,
    locked: false,
    notes: a.notes,
    attempts: 0,
    updatedAt: nowIso(),
    version: 1,
  };
}

/** Een via autocomplete gekozen adres als geocode-resultaat (geen extra opzoekactie nodig). */
export function resolvedToGeocode(a: ParsedAddress): GeocodeResult | undefined {
  if (!a.resolved) return undefined;
  return { ...a.resolved, street: a.street, houseNumber: a.houseNumber, postalCode: a.postalCode, city: a.city, confidence: 1, status: 'ok' };
}

export function applyGeocode(stop: Stop, g: GeocodeResult): Stop {
  if (g.status === 'failed') return { ...stop, geocodeStatus: 'failed', geocodeError: g.error, geocodeProvider: g.provider, updatedAt: nowIso(), version: stop.version + 1 };
  return {
    ...stop,
    lat: g.lat,
    lng: g.lng,
    formattedAddress: g.formattedAddress || stop.formattedAddress,
    street: stop.street ?? g.street,
    postalCode: stop.postalCode ?? g.postalCode,
    city: stop.city ?? g.city,
    geocodeStatus: g.status,
    geocodeError: undefined,
    geocodeConfidence: g.confidence,
    geocodeProvider: g.provider,
    updatedAt: nowIso(),
    version: stop.version + 1,
  };
}

export function orderedStops(route: Route): Stop[] {
  return [...route.stops].sort((a, b) => a.sequence - b.sequence);
}

/** Eerstvolgende bestemming: de stop die 'onderweg' is, anders de eerste openstaande stop. */
export function nextStop(route: Route): Stop | undefined {
  const ordered = orderedStops(route);
  return ordered.find((s) => s.status === 'en_route') ?? ordered.find((s) => !FINAL_STATUSES.includes(s.status) && s.geocodeStatus !== 'failed');
}

export function remainingStops(route: Route): Stop[] {
  return orderedStops(route).filter((s) => !FINAL_STATUSES.includes(s.status));
}

export interface StatusChangeResult {
  route: Route;
  events: RouteEvent[];
  /** Moet de resterende route opnieuw berekend worden? */
  needsReoptimization: boolean;
  next?: Stop;
}

/**
 * Wijzig de status van een stop en verwerk de gevolgen:
 *  - tijdstip en pogingen bijwerken, afleverbewijs opslaan
 *  - de volgende bestemming op 'onderweg' zetten (als autoAdvance)
 *  - bepalen of herberekening nodig is
 */
export function changeStopStatus(
  route: Route,
  stopId: string,
  status: DeliveryStatus,
  opts: { proof?: Omit<ProofOfDelivery, 'capturedAt'>; autoAdvance?: boolean; at?: string } = {},
): StatusChangeResult {
  const at = opts.at ?? nowIso();
  const events: RouteEvent[] = [];
  const target = route.stops.find((s) => s.id === stopId);
  if (!target) throw new Error(`Stop ${stopId} bestaat niet in deze route.`);
  const prevStatus = target.status;
  let stops = route.stops.map((s) => {
    if (s.id !== stopId) return s;
    const final = FINAL_STATUSES.includes(status);
    return {
      ...s,
      status,
      completedAt: final ? at : undefined,
      attempts: final ? s.attempts + 1 : s.attempts,
      proof: opts.proof ? { ...opts.proof, capturedAt: at } : s.proof,
      updatedAt: at,
      version: s.version + 1,
    };
  });
  events.push({ id: uuid(), routeId: route.id, stopId, type: 'stop_status_changed', timestamp: at, metadata: { from: prevStatus, to: status } });

  // Een 'opnieuw proberen'-stop gaat achteraan de openstaande stops.
  if (status === 'retry') {
    const maxSeq = Math.max(...stops.map((s) => s.sequence));
    stops = stops.map((s) => (s.id === stopId ? { ...s, sequence: maxSeq + 1, locked: false } : s));
  }

  let updated: Route = { ...route, stops, updatedAt: at, version: route.version + 1 };
  let next: Stop | undefined;
  const becameFinal = FINAL_STATUSES.includes(status) || status === 'retry';
  if (becameFinal && (opts.autoAdvance ?? true)) {
    const hasEnRoute = updated.stops.some((s) => s.status === 'en_route');
    next = nextStop(updated);
    if (next && !hasEnRoute) {
      const nid = next.id;
      updated = { ...updated, stops: updated.stops.map((s) => (s.id === nid ? { ...s, status: 'en_route' as const, updatedAt: at, version: s.version + 1 } : s)) };
      next = updated.stops.find((s) => s.id === nid);
      events.push({ id: uuid(), routeId: route.id, stopId: nid, type: 'stop_status_changed', timestamp: at, metadata: { from: 'pending', to: 'en_route', auto: true } });
    }
  }
  if (status === 'en_route') {
    // Maar één stop tegelijk onderweg.
    updated = { ...updated, stops: updated.stops.map((s) => (s.id !== stopId && s.status === 'en_route' ? { ...s, status: 'pending' as const, version: s.version + 1 } : s)) };
  }
  const remaining = remainingStops(updated);
  if (remaining.length === 0) updated = { ...updated, status: 'completed' };
  else if (updated.status === 'optimized' || updated.status === 'draft') updated = { ...updated, status: 'active' };
  // Mislukte/overgeslagen leveringen veranderen de resterende route; bij een normale aflevering
  // in de geplande volgorde blijft de planning geldig.
  const needsReoptimization = status === 'retry' || (status !== 'delivered' && FINAL_STATUSES.includes(status) && target.sequence !== Math.min(...route.stops.filter((s) => !FINAL_STATUSES.includes(s.status)).map((s) => s.sequence)));
  return { route: updated, events, needsReoptimization, next };
}

export function addStop(route: Route, a: ParsedAddress, serviceTimeSec?: number): { route: Route; stop: Stop; event: RouteEvent } {
  const seq = Math.max(0, ...route.stops.map((s) => s.sequence)) + 1;
  const origSeq = Math.max(0, ...route.stops.map((s) => s.originalSequence)) + 1;
  const stop = { ...stopFromAddress(route.id, a, seq, serviceTimeSec), originalSequence: origSeq };
  const at = nowIso();
  return {
    route: { ...route, stops: [...route.stops, stop], updatedAt: at, version: route.version + 1 },
    stop,
    event: { id: uuid(), routeId: route.id, stopId: stop.id, type: 'stop_added', timestamp: at },
  };
}

export function removeStop(route: Route, stopId: string): Route {
  const stops = orderedStops(route).filter((s) => s.id !== stopId).map((s, i) => ({ ...s, sequence: i + 1 }));
  return { ...route, stops, updatedAt: nowIso(), version: route.version + 1 };
}

export function updateStop(route: Route, stopId: string, patch: Partial<Stop>): Route {
  return {
    ...route,
    stops: route.stops.map((s) => (s.id === stopId ? { ...s, ...patch, id: s.id, updatedAt: nowIso(), version: s.version + 1 } : s)),
    updatedAt: nowIso(),
    version: route.version + 1,
  };
}

/** Handmatige volgorde: verplaats een stop naar een nieuwe positie en zet hem vast. */
export function moveStop(route: Route, stopId: string, newSequence: number, lock = true): Route {
  const ordered = orderedStops(route);
  const idx = ordered.findIndex((s) => s.id === stopId);
  if (idx < 0) return route;
  const [s] = ordered.splice(idx, 1);
  ordered.splice(Math.max(0, Math.min(ordered.length, newSequence - 1)), 0, { ...s, locked: lock || s.locked });
  return { ...route, stops: ordered.map((x, i) => ({ ...x, sequence: i + 1 })), updatedAt: nowIso(), version: route.version + 1 };
}

/**
 * Onderweg eerst naar een andere stop (bv. een stop in de buurt): die stop wordt de volgende,
 * de stop waar je naartoe reed schuift één plek op. Afgeronde stops blijven staan.
 */
export function prioritizeStop(route: Route, stopId: string): Route {
  const ordered = orderedStops(route);
  const target = ordered.find((s) => s.id === stopId);
  const firstOpen = ordered.find((s) => !FINAL_STATUSES.includes(s.status));
  if (!target || !firstOpen || FINAL_STATUSES.includes(target.status)) return route;
  const moved = moveStop(route, stopId, firstOpen.sequence, false);
  const now = nowIso();
  return {
    ...moved,
    stops: moved.stops.map((s) =>
      s.id === stopId ? { ...s, status: 'en_route' as const, updatedAt: now } : s.status === 'en_route' ? { ...s, status: 'pending' as const, updatedAt: now } : s,
    ),
  };
}
