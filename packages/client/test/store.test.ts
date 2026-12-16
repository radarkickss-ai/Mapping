import { describe, expect, it } from 'vitest';
import { batchGeocode, MemoryStore, MockGeocoder, MockRoutingProvider, parseAddressLine, planningPoints, planRoute, type Route } from '@swiftroute/core';
import { createAppStore, type Api } from '../src';

/** Nep-backend die dezelfde core-logica draait als de echte API-routes (mockproviders, in-process). */
function fakeApi(): Api & { calls: string[] } {
  const calls: string[] = [];
  const geocoder = new MockGeocoder();
  const routing = new MockRoutingProvider();
  const api = {
    calls,
    config: async () => ({ geocoder: 'mock', routing: 'mock', mockGeocoder: true, mockRouting: true, trafficAware: false, orTools: false, assistantLlm: false, configError: null }),
    geocode: async (addresses: any) => {
      calls.push('geocode');
      const { results, stats } = await batchGeocode(geocoder, addresses);
      return { results, stats, provider: 'mock', mock: true };
    },
    geocodeAll: async (addresses: any) => {
      calls.push('geocode');
      const { results, stats } = await batchGeocode(geocoder, addresses);
      return { results, stats, mock: true };
    },
    optimize: async (route: Route, options: any = {}) => {
      calls.push(options.reoptimize ? 'reoptimize' : 'optimize');
      const opts = { ...options, departure: options.departure ? new Date(options.departure) : undefined, timeLimitMs: 100 };
      const matrix = await routing.matrix(planningPoints(route, opts).points);
      const r = planRoute(route, matrix, opts);
      return { route: r.route, plannedStopIds: r.plannedStopIds, elapsedMs: r.elapsedMs, matrixCached: false, solver: 'test' };
    },
    geometry: async () => ({ coordinates: [], distanceM: 0, durationSec: 0, mock: true }),
    assistant: async () => ({ intent: 'help', answer: '', facts: {}, source: 'rules' }),
  };
  return api as unknown as Api & { calls: string[] };
}

const lines = Array.from({ length: 12 }, (_, i) => `Kerkstraat ${i + 1}, 1017 GB Amsterdam`);

async function setup(online = true, backend: any = null) {
  const api = fakeApi();
  let isOnline = online;
  const { useStore, offlineQueue } = createAppStore({ api, storage: new MemoryStore(), getSupabase: () => backend, isOnline: () => isOnline, storageKey: 't' });
  const st = useStore.getState();
  const route = st.newRoute({ name: 'Test', start: { label: 'Depot', lat: 52.37, lng: 4.9 }, startTime: '2026-12-02T07:00:00.000Z' });
  await st.importAddresses(route.id, lines.map((l) => parseAddressLine(l)));
  return { api, useStore, offlineQueue, routeId: route.id, setOnline: (v: boolean) => (isOnline = v) };
}

describe('app-store (gedeeld door web en iOS)', () => {
  it('import → optimaliseren → afvinken → volgende bestemming', async () => {
    const { useStore, routeId } = await setup();
    await useStore.getState().optimize(routeId);
    let route = useStore.getState().routes.find((r) => r.id === routeId)!;
    expect(route.status).toBe('optimized');
    expect(route.metrics?.stopCount).toBe(12);
    const first = [...route.stops].sort((a, b) => a.sequence - b.sequence)[0];
    await useStore.getState().setStatus(routeId, first.id, 'delivered', { note: 'bij buren' });
    route = useStore.getState().routes.find((r) => r.id === routeId)!;
    expect(route.stops.find((s) => s.id === first.id)).toMatchObject({ status: 'delivered', proof: { note: 'bij buren' } });
    expect(route.stops.filter((s) => s.status === 'en_route')).toHaveLength(1);
    expect(route.status).toBe('active');
  });

  it('niet-thuis buiten de volgorde triggert een herberekening van de resterende route', async () => {
    const { useStore, routeId, api } = await setup();
    await useStore.getState().optimize(routeId);
    const ordered = [...useStore.getState().routes[0].stops].sort((a, b) => a.sequence - b.sequence);
    await useStore.getState().setStatus(routeId, ordered[5].id, 'not_home');
    expect(api.calls).toContain('reoptimize');
    const route = useStore.getState().routes[0];
    expect(route.stops.find((s) => s.id === ordered[5].id)!.status).toBe('not_home');
  });

  it('offline: afvinken werkt lokaal, geen herberekening, wijzigingen blijven in de wachtrij', async () => {
    // Nep-Supabase die elke schrijfactie registreert; offline mag er niets verstuurd worden.
    const writes: string[] = [];
    const ok = { error: null, data: { ok: true } };
    const chain: any = { upsert: async () => (writes.push('upsert'), ok), update: () => ({ eq: async () => (writes.push('update'), ok) }), delete: () => chain, eq: () => chain, not: async () => ok, then: (r: any) => r(ok) };
    const sb = { from: () => chain, rpc: async () => (writes.push('rpc'), ok) };
    const { useStore, routeId, api, setOnline, offlineQueue } = await setup(true, sb);
    await useStore.getState().optimize(routeId);
    await useStore.getState().flush();
    setOnline(false);
    const writesBefore = writes.length;
    const ordered = [...useStore.getState().routes[0].stops].sort((a, b) => a.sequence - b.sequence);
    const before = api.calls.length;
    await useStore.getState().setStatus(routeId, ordered[4].id, 'refused');
    expect(api.calls.length).toBe(before);
    expect(useStore.getState().routes[0].stops.find((s) => s.id === ordered[4].id)!.status).toBe('refused');
    expect(useStore.getState().pendingSync).toBeGreaterThan(0);
    expect(writes.length).toBe(writesBefore);
    // Verbinding terug → wachtrij wordt verstuurd
    setOnline(true);
    await useStore.getState().flush();
    expect(useStore.getState().pendingSync).toBe(0);
    expect(offlineQueue.size).toBe(0);
    expect(writes).toContain('rpc');
  });

  it('instellingen worden naar user_settings gesynchroniseerd met de user_id van de sessie', async () => {
    const upserts: any[] = [];
    const ok = { error: null, data: { ok: true } };
    const chain: any = { upsert: async (row: any, opts?: any) => (upserts.push({ row, opts }), ok), update: () => ({ eq: async () => ok }), delete: () => chain, eq: () => chain, not: async () => ok, then: (r: any) => r(ok) };
    const sb = { from: () => chain, rpc: async () => ok, auth: { getSession: async () => ({ data: { session: { user: { id: 'user-123' } } } }) } };
    const { useStore } = await setup(true, sb);
    useStore.getState().updateSettings({ preferredNavigation: 'google', defaultServiceTimeSec: 120 });
    await new Promise((r) => setTimeout(r, 20));
    await useStore.getState().flush();
    const settingsUpsert = upserts.find((u) => u.opts?.onConflict === 'user_id');
    expect(settingsUpsert?.row).toMatchObject({ user_id: 'user-123', preferred_navigation: 'google', default_service_time_sec: 120 });
    expect(useStore.getState().pendingSync).toBe(0);
  });

  it('offline gemaakte afleverfoto wordt bij herstel geüpload en het bewijs bijgewerkt', async () => {
    const uploads: string[] = [];
    const rpcs: any[] = [];
    const ok = { error: null, data: { ok: true } };
    const chain: any = { upsert: async () => ok, update: () => ({ eq: async () => ok }), delete: () => chain, eq: () => chain, not: async () => ok, then: (r: any) => r(ok) };
    const sb = {
      from: () => chain,
      rpc: async (_n: string, args: any) => (rpcs.push(args), ok),
      auth: { getSession: async () => ({ data: { session: { user: { id: 'u9' } } } }) },
      storage: { from: () => ({ upload: async (path: string) => (uploads.push(path), { error: null }) }) },
    };
    const api = fakeApi();
    let online = false;
    const { useStore } = createAppStore({ api, storage: new MemoryStore(), getSupabase: () => sb as any, isOnline: () => online, storageKey: 'p', readLocalFile: async () => new ArrayBuffer(8) });
    const route = useStore.getState().newRoute({ name: 'P', start: { label: 'D', lat: 52.37, lng: 4.9 } });
    await useStore.getState().importAddresses(route.id, [parseAddressLine('Kerkstraat 1, 1017 GB Amsterdam')]);
    const stop = useStore.getState().routes[0].stops[0];
    await useStore.getState().setStatus(route.id, stop.id, 'delivered', { photoUri: 'file:///docs/proofs/x.jpg' });
    expect(uploads).toHaveLength(0);
    expect(useStore.getState().pendingSync).toBeGreaterThan(0);
    online = true;
    await useStore.getState().flush();
    expect(uploads[0]).toMatch(new RegExp(`^u9/${stop.id}-\\d+\\.jpg$`));
    const proof = useStore.getState().routes[0].stops[0].proof!;
    expect(proof.photoUri).toBe(`storage://proofs/${uploads[0]}`);
    expect(rpcs.some((a) => a.p_patch?.proof?.photoUri === proof.photoUri)).toBe(true);
    expect(useStore.getState().pendingSync).toBe(0);
  });

  it('gekozen suggesties worden niet opnieuw opgezocht; losse adressen zoeken in hun buurt', async () => {
    const api = fakeApi();
    const nears: unknown[] = [];
    const orig = api.geocodeAll;
    (api as any).geocodeAll = async (a: any, p: any, near: any) => (nears.push(near), orig(a, p, near));
    const { useStore } = createAppStore({ api, storage: new MemoryStore(), getSupabase: () => null, isOnline: () => true, storageKey: 'ac' });
    const route = useStore.getState().newRoute({ name: 'AC' });
    const picked = { ...parseAddressLine('Damrak 1, 1012 LG Amsterdam'), resolved: { lat: 52.3771, lng: 4.898, formattedAddress: 'Damrak 1, 1012LG Amsterdam', provider: 'pdok' } };
    await useStore.getState().importAddresses(route.id, [picked, parseAddressLine('Kerkstraat 10')]);
    const stops = useStore.getState().routes[0].stops;
    expect(stops[0]).toMatchObject({ lat: 52.3771, lng: 4.898, geocodeStatus: 'ok', geocodeConfidence: 1 });
    expect(api.calls.filter((c) => c === 'geocode')).toHaveLength(1); // alleen het losse adres
    expect(nears[0]).toEqual({ lat: 52.3771, lng: 4.898 });
  });

  it('snel achter elkaar adressen toevoegen: er gaat niets verloren', async () => {
    const api = fakeApi();
    const orig = api.geocodeAll;
    let n = 0;
    // het eerste adres is het traagst, zodat de verzoeken door elkaar heen lopen
    (api as any).geocodeAll = async (...args: any[]) => { const delay = [60, 10, 30, 0][n++ % 4]; await new Promise((r) => setTimeout(r, delay)); return (orig as any)(...args); };
    const { useStore } = createAppStore({ api, storage: new MemoryStore(), getSupabase: () => null, isOnline: () => true, storageKey: 'fast' });
    const route = useStore.getState().newRoute({ name: 'F', start: { label: 'D', lat: 52.37, lng: 4.9 } });
    const lines = ['Damrak 1, 1012 LG Amsterdam', 'Kalverstraat 92, 1012 PH Amsterdam', 'Prinsengracht 263, 1016 GV Amsterdam', 'Overtoom 23, 1054 HA Amsterdam'];
    await Promise.all(lines.map((l) => useStore.getState().addStopToRoute(route.id, parseAddressLine(l))));
    const stops = [...useStore.getState().routes[0].stops].sort((a, b) => a.sequence - b.sequence);
    expect(stops.map((s) => s.street)).toEqual(['Damrak', 'Kalverstraat', 'Prinsengracht', 'Overtoom']);
    expect(stops.every((s) => s.geocodeStatus === 'ok')).toBe(true);
    // en een lijst plakken terwijl er nog een los adres wordt opgezocht
    await Promise.all([
      useStore.getState().addStopToRoute(route.id, parseAddressLine('Rokin 1, 1012 KK Amsterdam')),
      useStore.getState().importAddresses(route.id, [parseAddressLine('Spuistraat 4, 1012 TS Amsterdam'), parseAddressLine('Rozengracht 2, 1016 NB Amsterdam')]),
    ]);
    expect(useStore.getState().routes[0].stops).toHaveLength(7);
    expect(new Set(useStore.getState().routes[0].stops.map((s) => s.sequence)).size).toBe(7);
  });

  it('een nieuwe levering in een lopende route wordt gegeocodeerd en ingepland', async () => {
    const { useStore, routeId, api } = await setup();
    await useStore.getState().optimize(routeId);
    const first = [...useStore.getState().routes[0].stops].sort((a, b) => a.sequence - b.sequence)[0];
    await useStore.getState().setStatus(routeId, first.id, 'delivered');
    await useStore.getState().addStopToRoute(routeId, parseAddressLine('Damrak 1, 1012 LG Amsterdam'));
    const route = useStore.getState().routes[0];
    expect(route.stops).toHaveLength(13);
    expect(api.calls[api.calls.length - 1]).toBe('reoptimize');
    const added = route.stops.find((s) => s.rawAddress.startsWith('Damrak'))!;
    expect(added.eta).toBeTruthy();
    expect(route.stops.find((s) => s.id === first.id)!.status).toBe('delivered');
  });
});
