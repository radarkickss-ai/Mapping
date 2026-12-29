import type { SupabaseClient } from '@supabase/supabase-js';
import {
  addStop, applyGeocode, resolvedToGeocode, changeStopStatus, createRoute, DEFAULT_SETTINGS, FINAL_STATUSES, moveStop, OfflineQueue, prioritizeStop, removeStop, stopFromAddress, updateStop,
  type DeliveryStatus, type GeocodeResult, type KeyValueStore, type LatLng, type ParsedAddress, type ProofOfDelivery, type Route, type RouteEvent, type Stop, type UserSettings,
} from '@swiftroute/core';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { Api } from './api';
import { isLocalPhoto, readLocalFile, uploadProofPhoto } from './proofs';
import { makeSender } from './sync';

export interface StoreDeps {
  api: Api;
  /** Persistente opslag (localStorage op web, AsyncStorage op iOS). */
  storage: KeyValueStore;
  getSupabase: () => SupabaseClient | null;
  isOnline: () => boolean;
  storageKey: string;
  /** Platform-specifiek lezen van een lokale foto (standaard via fetch). */
  readLocalFile?: (uri: string) => Promise<ArrayBuffer>;
}

export interface AppState {
  userId: string;
  routes: Route[];
  events: RouteEvent[];
  settings: UserSettings;
  activeRouteId?: string;
  pendingSync: number;
  lastSyncError?: string;
  busy?: string;

  setUser(userId: string): void;
  setRoutes(routes: Route[]): void;
  upsertRouteLocal(route: Route): void;
  newRoute(input?: Partial<Pick<Route, 'name' | 'mode' | 'start' | 'end' | 'startTime' | 'keepOrder'>>): Route;
  deleteRoute(id: string): void;
  setActive(id?: string): void;
  importAddresses(routeId: string, addresses: ParsedAddress[], onProgress?: (d: number, t: number) => void): Promise<{ failed: number; mock: boolean }>;
  addStopToRoute(routeId: string, a: ParsedAddress): Promise<void>;
  editStop(routeId: string, stopId: string, patch: Partial<Stop>): void;
  regeocodeStop(routeId: string, stopId: string, a: ParsedAddress): Promise<void>;
  deleteStop(routeId: string, stopId: string): void;
  reorderStop(routeId: string, stopId: string, newSeq: number): void;
  /** Onderweg eerst naar deze stop (bv. in de buurt); de rest schuift op. */
  prioritizeStop(routeId: string, stopId: string): void;
  /** Begin- en eindstop van een rit aanpassen. */
  setRouteEnds(routeId: string, ends: { start?: Route['start'] | null; end?: Route['end'] | null }): void;
  setRouteMode(routeId: string, mode: Route['mode']): void;
  /** Lijstvolgorde aan/uit en direct opnieuw plannen (aan = optimalisatie ongedaan maken). */
  setKeepOrder(routeId: string, keepOrder: boolean): Promise<void>;
  optimize(routeId: string, mode?: Route['mode']): Promise<void>;
  reoptimize(routeId: string, origin?: { lat: number; lng: number }): Promise<void>;
  setStatus(routeId: string, stopId: string, status: DeliveryStatus, proof?: Omit<ProofOfDelivery, 'capturedAt'>): Promise<void>;
  updateSettings(patch: Partial<UserSettings>): void;
  /** Instellingen van de server overnemen (zonder terug te synchroniseren). */
  setSettings(settings: UserSettings): void;
  flush(): Promise<void>;
}


/**
 * Maak de app-store. Web en iOS gebruiken exact dezelfde leverings-, herberekenings- en synchronisatielogica;
 * alleen opslag, netwerkstatus en API-basis-URL verschillen per platform.
 */
export function createAppStore(deps: StoreDeps) {
  const offlineQueue = new OfflineQueue(deps.storage, `${deps.storageKey}.queue`);
  const geocodeAll = deps.api.geocodeAll;
  const api = deps.api;
  const useStore = create<AppState>()(
    persist(
    (set, get) => {
        const getRoute = (id: string) => {
          const r = get().routes.find((x) => x.id === id);
          if (!r) throw new Error('Route niet gevonden');
          return r;
        };
        const save = (route: Route, sync = true) => {
          get().upsertRouteLocal(route);
          if (sync) {
            void offlineQueue.enqueue({ type: 'route.upsert', entityId: route.id, payload: { route } as unknown as Record<string, unknown> });
            void get().flush();
          }
        };
        /** Zoekgebied voor onvolledige adressen: startlocatie, anders het midden van de bestaande stops, anders de standaardstart. */
        const nearFor = (routeId: string): LatLng | undefined => {
          const r = get().routes.find((x) => x.id === routeId);
          if (r?.start) return { lat: r.start.lat, lng: r.start.lng };
          const pts = (r?.stops ?? []).filter((x) => x.lat !== undefined);
          if (pts.length) return { lat: pts.reduce((a, x) => a + x.lat!, 0) / pts.length, lng: pts.reduce((a, x) => a + x.lng!, 0) / pts.length };
          const d = get().settings.defaultStart;
          return d ? { lat: d.lat, lng: d.lng } : undefined;
        };
        /** Geocodeer alleen adressen die nog niet via autocomplete zijn gekozen. */
        const geocodeMixed = async (addresses: ParsedAddress[], near?: LatLng, onProgress?: (d: number, t: number) => void) => {
          const todo = addresses.map((a, i) => ({ a, i })).filter(({ a }) => !a.resolved);
          // Geen startlocatie? Dan de buurt van de adressen die al via autocomplete zijn gekozen.
          const known = addresses.filter((a) => a.resolved).map((a) => a.resolved!);
          if (!near && known.length) near = { lat: known.reduce((x, k) => x + k.lat, 0) / known.length, lng: known.reduce((x, k) => x + k.lng, 0) / known.length };
          const results: GeocodeResult[] = addresses.map((a) => resolvedToGeocode(a)!);
          let mock = false;
          if (todo.length) {
            const r = await geocodeAll(todo.map((t) => t.a), onProgress, near);
            todo.forEach((t, k) => (results[t.i] = r.results[k]));
            mock = r.mock;
          }
          return { results, mock };
        };
        return {
          userId: 'local-user',
          routes: [],
          events: [],
          settings: DEFAULT_SETTINGS,
          pendingSync: 0,
  
          setUser: (userId) => set({ userId }),
          // Lijstvolgorde van het toestel behouden als de server die (nog) niet kent.
          setRoutes: (routes) =>
            set((s) => ({
              routes: routes.map((r) => {
                if ('keepOrder' in r) return r;
                const local = s.routes.find((x) => x.id === r.id);
                return local?.keepOrder ? { ...r, keepOrder: true } : r;
              }),
            })),
          upsertRouteLocal: (route) => set((s) => ({ routes: s.routes.some((r) => r.id === route.id) ? s.routes.map((r) => (r.id === route.id ? route : r)) : [route, ...s.routes] })),
  
          newRoute: (input = {}) => {
            const route = createRoute({ userId: get().userId, settings: get().settings, ...input });
            save(route);
            set({ activeRouteId: route.id });
            return route;
          },
          deleteRoute: (id) => {
            set((s) => ({ routes: s.routes.filter((r) => r.id !== id), activeRouteId: s.activeRouteId === id ? undefined : s.activeRouteId }));
            void offlineQueue.enqueue({ type: 'route.delete', entityId: id, payload: {} }).then(() => get().flush());
          },
          setActive: (id) => set({ activeRouteId: id }),
  
          importAddresses: async (routeId, addresses, onProgress) => {
            set({ busy: 'Adressen opzoeken…' });
            try {
              const { results, mock } = await geocodeMixed(addresses, nearFor(routeId), onProgress);
              // Altijd de nieuwste versie van de route gebruiken: tijdens het opzoeken kunnen er al
              // andere adressen zijn toegevoegd (snel achter elkaar invoeren).
              const latest = getRoute(routeId);
              const startSeq = Math.max(0, ...latest.stops.map((s) => s.sequence));
              const startOrig = Math.max(0, ...latest.stops.map((s) => s.originalSequence));
              const stops = addresses.map((a, i) => ({
                ...applyGeocode(stopFromAddress(routeId, a, startSeq + i + 1, get().settings.defaultServiceTimeSec), results[i]),
                originalSequence: startOrig + i + 1,
              }));
              save({ ...latest, stops: [...latest.stops, ...stops], status: latest.status === 'active' ? 'active' : 'draft', metrics: latest.status === 'active' ? latest.metrics : undefined, comparison: undefined, geometry: latest.status === 'active' ? latest.geometry : undefined, version: latest.version + 1, updatedAt: new Date().toISOString() });
              return { failed: results.filter((r) => r.status === 'failed').length, mock };
            } finally {
              set({ busy: undefined });
            }
          },
          addStopToRoute: async (routeId, a) => {
            // Direct tonen (nog zonder locatie), daarna aanvullen met het opzoekresultaat.
            const { route, stop } = addStop(getRoute(routeId), a, get().settings.defaultServiceTimeSec);
            save(route);
            const { results } = await geocodeMixed([a], nearFor(routeId));
            const latest = get().routes.find((r) => r.id === routeId);
            const current = latest?.stops.find((s) => s.id === stop.id);
            if (!latest || !current) return; // intussen verwijderd
            const geocoded = applyGeocode(current, results[0]);
            save({ ...latest, stops: latest.stops.map((s) => (s.id === stop.id ? geocoded : s)) });
            // In een lopende route direct herberekenen zodat de nieuwe levering wordt ingepland.
            if (latest.status === 'active' && geocoded.geocodeStatus !== 'failed') await get().reoptimize(routeId);
          },
          editStop: (routeId, stopId, patch) => save(updateStop(getRoute(routeId), stopId, patch)),
          regeocodeStop: async (routeId, stopId, a) => {
            const { results } = await geocodeMixed([a], nearFor(routeId));
            const route = getRoute(routeId);
            const stop = route.stops.find((s) => s.id === stopId)!;
            const fresh = { ...stopFromAddress(routeId, a, stop.sequence), id: stop.id, originalSequence: stop.originalSequence, status: stop.status, version: stop.version };
            save({ ...route, stops: route.stops.map((s) => (s.id === stopId ? applyGeocode(fresh, results[0]) : s)) });
          },
          deleteStop: (routeId, stopId) => save(removeStop(getRoute(routeId), stopId)),
          reorderStop: (routeId, stopId, newSeq) => save(moveStop(getRoute(routeId), stopId, newSeq, false)),
          prioritizeStop: (routeId, stopId) => save(prioritizeStop(getRoute(routeId), stopId)),
          setRouteEnds: (routeId, ends) => {
            const r = getRoute(routeId);
            save({
              ...r,
              start: ends.start === undefined ? r.start : ends.start ?? undefined,
              end: ends.end === undefined ? r.end : ends.end ?? undefined,
              updatedAt: new Date().toISOString(),
              version: r.version + 1,
            });
          },
          setRouteMode: (routeId, mode) => save({ ...getRoute(routeId), mode, updatedAt: new Date().toISOString() }),
          setKeepOrder: async (routeId, keepOrder) => {
            const route = { ...getRoute(routeId), keepOrder, updatedAt: new Date().toISOString() };
            save(route);
            const plannable = route.stops.some((s) => s.lat !== undefined && s.geocodeStatus !== 'failed' && !FINAL_STATUSES.includes(s.status));
            if (!plannable) return;
            set({ busy: keepOrder ? 'Lijstvolgorde aanhouden…' : 'Route optimaliseren…' });
            try {
              // Rit al bezig: alleen het resterende deel; anders de hele rit.
              const started = route.status === 'active' || route.stops.some((s) => FINAL_STATUSES.includes(s.status));
              const res = await api.optimize(route, started ? { reoptimize: true, departure: new Date().toISOString() } : { departure: route.startTime });
              save({ ...res.route, keepOrder });
            } finally {
              set({ busy: undefined });
            }
          },
  
          optimize: async (routeId, mode) => {
            set({ busy: 'Route optimaliseren…' });
            try {
              const route = { ...getRoute(routeId), ...(mode ? { mode } : {}) };
              const res = await api.optimize(route, { departure: route.startTime });
              save(res.route);
            } finally {
              set({ busy: undefined });
            }
          },
          reoptimize: async (routeId, origin) => {
            set({ busy: 'Resterende route herberekenen…' });
            try {
              const res = await api.optimize(getRoute(routeId), { reoptimize: true, origin, departure: new Date().toISOString() });
              save(res.route);
            } finally {
              set({ busy: undefined });
            }
          },
  
          setStatus: async (routeId, stopId, status, proof) => {
            const res = changeStopStatus(getRoute(routeId), stopId, status, { proof, autoAdvance: get().settings.autoAdvance });
            // Statuswijzigingen gaan als kleine, conflictbestendige updates door de wachtrij.
            const changed = res.route.stops.filter((s) => {
              const before = getRoute(routeId).stops.find((b) => b.id === s.id);
              return before && (before.status !== s.status || before.sequence !== s.sequence || before.proof !== s.proof);
            });
            get().upsertRouteLocal(res.route);
            set((s) => ({ events: [...res.events, ...s.events].slice(0, 2000) }));
            for (const s of changed)
              await offlineQueue.enqueue({
                type: 'stop.update',
                entityId: s.id,
                baseVersion: s.serverVersion,
                payload: { status: s.status, completedAt: s.completedAt, attempts: s.attempts, proof: s.proof, sequence: s.sequence, updatedAt: s.updatedAt },
              });
            for (const e of res.events) await offlineQueue.enqueue({ type: 'event.insert', entityId: e.id, payload: e as unknown as Record<string, unknown> });
            await offlineQueue.enqueue({ type: 'route.patch', entityId: routeId, payload: { status: res.route.status } });
            void get().flush();
            if (res.needsReoptimization && deps.isOnline()) {
              try {
                await get().reoptimize(routeId);
              } catch {
                /* offline of serverfout: de bestaande volgorde blijft bruikbaar */
              }
            }
          },
  
          updateSettings: (patch) => {
            set((s) => ({ settings: { ...s.settings, ...patch } }));
            void offlineQueue.enqueue({ type: 'settings.upsert', entityId: 'me', payload: get().settings as unknown as Record<string, unknown> }).then(() => get().flush());
          },
          // Begin/eindstop-voorkeuren staan (nog) alleen op dit toestel: niet overschrijven door de server.
          setSettings: (settings) => set((s) => ({ settings: { ...settings, defaultEnd: settings.defaultEnd ?? s.settings.defaultEnd, endAtStart: settings.endAtStart ?? s.settings.endAtStart } })),
  
          flush: async () => {
            /** Afleverfoto's die offline zijn gemaakt alsnog uploaden en het bewijs bijwerken. */
            const uploadPendingProofs = async () => {
              const sb = deps.getSupabase();
              if (!sb) return;
              for (const route of get().routes)
                for (const stop of route.stops) {
                  const uri = stop.proof?.photoUri;
                  if (!isLocalPhoto(uri)) continue;
                  try {
                    const remote = await uploadProofPhoto(sb, stop, uri, deps.readLocalFile ?? readLocalFile);
                    const current = get().routes.find((r) => r.id === route.id);
                    if (!current) continue;
                    const proof = { ...stop.proof!, photoUri: remote };
                    get().upsertRouteLocal({ ...current, stops: current.stops.map((x) => (x.id === stop.id ? { ...x, proof } : x)) });
                    await offlineQueue.enqueue({ type: 'stop.update', entityId: stop.id, baseVersion: stop.serverVersion, payload: { proof } });
                  } catch {
                    /* volgende keer opnieuw */
                  }
                }
            };
            const sender = makeSender(deps.getSupabase());
            if (!sender) {
              // Lokale modus: niets te synchroniseren, wachtrij leegmaken.
              await offlineQueue.flush(async () => ({ ok: true }));
              set({ pendingSync: 0 });
              return;
            }
            if (!deps.isOnline()) {
              set({ pendingSync: offlineQueue.size });
              return;
            }
            await uploadPendingProofs();
            const r = await offlineQueue.flush(sender.send, sender.resolve);
            const stillLocal = get().routes.some((rt) => rt.stops.some((st) => isLocalPhoto(st.proof?.photoUri)));
            set({ pendingSync: r.remaining + (stillLocal ? 1 : 0), lastSyncError: r.failed ? 'Synchronisatie mislukt; wordt automatisch opnieuw geprobeerd.' : undefined });
          },
        };
      },
      {
        name: `${deps.storageKey}.state`,
        storage: createJSONStorage(() => ({
          getItem: (k) => deps.storage.getItem(k),
          setItem: (k, v) => deps.storage.setItem(k, v),
          removeItem: (k) => deps.storage.removeItem(k),
        })),
        partialize: (s) => ({ routes: s.routes, settings: s.settings, activeRouteId: s.activeRouteId, events: s.events.slice(0, 500), userId: s.userId }),
      },
    ),
  );
  return { useStore, offlineQueue };
}
