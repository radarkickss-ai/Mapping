import { describe, expect, it } from 'vitest';
import {
  aggregateStats, answerQuestion, changeStopStatus, classifyIntent, detectDeviation, findClusters, hasArrived, MemoryStore, navigationUrl,
  createRoute, DEFAULT_SETTINGS, nextStop, OfflineQueue, planRoute, prioritizeStop, resolveStopConflict, routeProgress, type Mutation, type SyncOutcome,
} from '../src';
import { buildRoute, mockMatrixFor } from './fixtures';

async function optimized(n: number) {
  const base = await buildRoute(n);
  return planRoute(base, await mockMatrixFor(base), { timeLimitMs: 150 }).route;
}

describe('leveringen afvinken', () => {
  it('AFGELEVERD: status, tijdstip, bewijs en volgende bestemming', async () => {
    let route = await optimized(5);
    const first = nextStop(route)!;
    const res = changeStopStatus(route, first.id, 'delivered', { proof: { note: 'Bij de buren', photoUri: 'file://x.jpg' }, at: '2026-12-02T08:00:00.000Z' });
    route = res.route;
    const done = route.stops.find((s) => s.id === first.id)!;
    expect(done).toMatchObject({ status: 'delivered', completedAt: '2026-12-02T08:00:00.000Z', attempts: 1 });
    expect(done.proof).toMatchObject({ note: 'Bij de buren', capturedAt: '2026-12-02T08:00:00.000Z' });
    expect(res.next?.status).toBe('en_route');
    expect(res.next?.sequence).toBe(2);
    expect(res.needsReoptimization).toBe(false);
    expect(route.status).toBe('active');
    expect(res.events.map((e) => e.type)).toEqual(['stop_status_changed', 'stop_status_changed']);
  });

  it('niet-thuis buiten de volgorde vraagt om herberekening; laatste stop rondt de route af', async () => {
    let route = await optimized(3);
    const ordered = [...route.stops].sort((a, b) => a.sequence - b.sequence);
    expect(changeStopStatus(route, ordered[2].id, 'not_home').needsReoptimization).toBe(true);
    for (const s of ordered) route = changeStopStatus(route, s.id, 'delivered').route;
    expect(route.status).toBe('completed');
  });

  it('maar één stop tegelijk onderweg', async () => {
    let route = await optimized(4);
    const [a, b] = [...route.stops].sort((x, y) => x.sequence - y.sequence);
    route = changeStopStatus(route, a.id, 'en_route').route;
    route = changeStopStatus(route, b.id, 'en_route').route;
    expect(route.stops.filter((s) => s.status === 'en_route').map((s) => s.id)).toEqual([b.id]);
  });
});

describe('dashboard', () => {
  it('berekent voortgang en verwachte eindtijd', async () => {
    let route = await optimized(10);
    const ordered = [...route.stops].sort((a, b) => a.sequence - b.sequence);
    route = changeStopStatus(route, ordered[0].id, 'delivered', { at: '2026-12-02T07:05:00Z' }).route;
    route = changeStopStatus(route, ordered[1].id, 'delivered', { at: '2026-12-02T07:10:00Z' }).route;
    route = changeStopStatus(route, ordered[2].id, 'refused', { at: '2026-12-02T07:15:00Z' }).route;
    const p = routeProgress(route, new Date('2026-12-02T07:15:00Z'));
    expect(p).toMatchObject({ total: 10, delivered: 2, failed: 1, open: 7, progressPct: 30, avgSecPerDelivery: 300 });
    expect(p.remainingDistanceM).toBeLessThan(route.metrics!.totalDistanceM);
    expect(p.remainingSec).toBeGreaterThan(0);
  });

  it('dag-, week- en maandstatistieken', async () => {
    const r1 = await optimized(4);
    const r2 = { ...(await optimized(6)), startTime: '2026-12-09T07:00:00Z' };
    expect(aggregateStats([r1, r2], 'day')).toHaveLength(2);
    expect(aggregateStats([r1, r2], 'week').map((s) => s.period)).toEqual(['2026-W49', '2026-W50']);
    const month = aggregateStats([r1, r2], 'month');
    expect(month).toHaveLength(1);
    expect(month[0]).toMatchObject({ routes: 2, stops: 10 });
  });
});

describe('offline synchronisatie', () => {
  const upd = (id: string, payload: Record<string, unknown>): Omit<Mutation, 'id' | 'createdAt' | 'attempts'> => ({ type: 'stop.update', entityId: id, payload });

  it('bewaart wijzigingen, voegt samen en verstuurt bij herstel van de verbinding', async () => {
    const store = new MemoryStore();
    const q = new OfflineQueue(store);
    await q.enqueue(upd('s1', { status: 'en_route' }));
    await q.enqueue(upd('s1', { status: 'delivered' }));
    await q.enqueue(upd('s2', { notes: 'x' }));
    expect(q.size).toBe(2);
    // persistent: nieuwe instantie leest de wachtrij terug
    const q2 = new OfflineQueue(store);
    expect(await q2.pending()).toHaveLength(2);
    // offline: eerste poging faalt, volgorde blijft behouden
    let online = false;
    const sent: Mutation[] = [];
    const send = async (m: Mutation): Promise<SyncOutcome> => {
      if (!online) return { ok: false, retryable: true, error: 'offline' };
      sent.push(m);
      return { ok: true };
    };
    expect(await q2.flush(send)).toMatchObject({ sent: 0, failed: 1, remaining: 2 });
    online = true;
    expect(await q2.flush(send)).toMatchObject({ sent: 2, remaining: 0 });
    expect(sent[0].payload).toEqual({ status: 'delivered' });
  });

  it('lost conflicten op: afgeleverd wint van open, notities worden samengevoegd', async () => {
    expect(resolveStopConflict({ status: 'delivered', updatedAt: '1' }, { status: 'pending', updatedAt: '2' }).winner).toBe('local');
    expect(resolveStopConflict({ status: 'pending', updatedAt: '9' }, { status: 'delivered', updatedAt: '1' }).winner).toBe('remote');
    expect(resolveStopConflict({ status: 'not_home', updatedAt: '2' }, { status: 'refused', updatedAt: '1' }).winner).toBe('local');
    expect(resolveStopConflict({ notes: 'a', updatedAt: '2' }, { notes: 'b', updatedAt: '1' }).merged.notes).toBe('b / a');

    const q = new OfflineQueue(new MemoryStore());
    await q.enqueue({ ...upd('s1', { status: 'pending', updatedAt: '2026-12-02T09:00:00Z' }), baseVersion: 1 });
    let call = 0;
    const res = await q.flush(async (m) => {
      if (call++ === 0) return { ok: false, conflict: true, remote: { status: 'delivered', version: 3, updatedAt: '2026-12-02T08:00:00Z' } };
      expect(m.payload.status).toBe('delivered');
      expect(m.baseVersion).toBe(3);
      return { ok: true };
    });
    expect(res).toMatchObject({ sent: 1, conflictsResolved: 1, remaining: 0 });
  });

  it('een offline toegevoegde en weer verwijderde stop wordt nooit verstuurd', async () => {
    const q = new OfflineQueue(new MemoryStore());
    await q.enqueue({ type: 'stop.insert', entityId: 'n1', payload: {} });
    await q.enqueue({ type: 'stop.delete', entityId: 'n1', payload: {} });
    expect(q.size).toBe(0);
  });
});

describe('navigatie', () => {
  it('maakt deep links voor Google Maps en Apple Maps', () => {
    const d = { lat: 52.37, lng: 4.89 };
    expect(navigationUrl('google', d, 'web')).toBe('https://www.google.com/maps/dir/?api=1&destination=52.37,4.89&travelmode=driving');
    expect(navigationUrl('google', d, 'ios')).toBe('comgooglemaps://?daddr=52.37,4.89&directionsmode=driving');
    expect(navigationUrl('apple', d, 'ios')).toBe('maps://?daddr=52.37,4.89&dirflg=d');
    expect(navigationUrl('apple', d, 'web')).toContain('maps.apple.com');
  });

  it('detecteert afwijking pas na een grace-periode', () => {
    const line: [number, number][] = [[52.37, 4.89], [52.38, 4.89]];
    const off = { lat: 52.375, lng: 4.9 }; // ~680 m oostelijk
    let r = detectDeviation(off, line, {}, 0);
    expect(r).toMatchObject({ offRoute: true, shouldReroute: false });
    r = detectDeviation(off, line, r.state, 20000);
    expect(r.shouldReroute).toBe(true);
    r = detectDeviation(off, line, r.state, 30000);
    expect(r.shouldReroute).toBe(false); // cooldown
    expect(detectDeviation({ lat: 52.375, lng: 4.8901 }, line, r.state, 40000).offRoute).toBe(false);
    expect(hasArrived({ lat: 52.37, lng: 4.89 }, { lat: 52.3702, lng: 4.8902 })).toBe(true);
  });
});

describe('Smart Delivery AI', () => {
  it('herkent de voorbeeldvragen', () => {
    expect(classifyIntent('Wat is mijn snelste route?')).toBe('fastest_route');
    expect(classifyIntent('Welke adressen liggen dicht bij elkaar?')).toBe('clusters');
    expect(classifyIntent('Hoeveel tijd heb ik nog nodig?')).toBe('remaining_time');
    expect(classifyIntent('Welke stops kan ik het beste combineren?')).toBe('clusters');
    expect(classifyIntent('Hoeveel leveringen heb ik nog?')).toBe('remaining_count');
    expect(classifyIntent('Hoe kan ik mijn route efficiënter maken?')).toBe('efficiency');
  });

  it('antwoordt alleen met echte routegegevens', async () => {
    const route = await optimized(12);
    const a = answerQuestion('Hoeveel leveringen heb ik nog?', route);
    expect(a.answer).toContain('nog 12 van de 12');
    const t = answerQuestion('Hoeveel tijd heb ik nog nodig?', route, new Date('2026-12-02T07:00:00Z'));
    expect(t.facts.remainingSec).toBeGreaterThan(0);
    expect(t.answer).toContain('mockmodus');
    const f = answerQuestion('Wat is mijn snelste route?', route);
    expect(f.facts.metrics).toEqual(route.metrics);
  });

  it('verzint niets zonder optimalisatie', async () => {
    const route = await buildRoute(5);
    expect(answerQuestion('Hoeveel tijd heb ik nog nodig?', route).answer).toMatch(/nog niet geoptimaliseerd/);
    expect(answerQuestion('Hoeveel tijd?', undefined).facts).toEqual({ hasRoute: false });
  });

  it('vindt clusters van nabije stops', async () => {
    const route = await buildRoute(40);
    const clusters = findClusters(route.stops, 150);
    expect(clusters.length).toBeGreaterThan(0);
    for (const c of clusters) expect(c.stops.length).toBeGreaterThanOrEqual(2);
  });
});

describe('onderweg stops aanpassen', () => {
  it('eerst naar een stop in de buurt: wordt de volgende, oude bestemming schuift op', async () => {
    let route = await optimized(5);
    route = changeStopStatus(route, nextStop(route)!.id, 'delivered').route; // stop 1 klaar, stop 2 onderweg
    const was = nextStop(route)!;
    const ordered = [...route.stops].sort((a, b) => a.sequence - b.sequence);
    const pick = ordered[4];
    route = prioritizeStop(route, pick.id);
    const now = nextStop(route)!;
    expect(now.id).toBe(pick.id);
    expect(now.sequence).toBe(2);
    expect(route.stops.find((s) => s.id === was.id)).toMatchObject({ status: 'pending', sequence: 3 });
    expect(route.stops.filter((s) => s.status === 'en_route')).toHaveLength(1);
    expect(route.stops.find((s) => s.sequence === 1)?.status).toBe('delivered');
  });
  it('standaard eindstop: vast adres of terug naar begin', () => {
    const start = { label: 'Depot', lat: 52.3, lng: 4.9 };
    const end = { label: 'Thuis', lat: 52.4, lng: 4.8 };
    expect(createRoute({ userId: 'u', settings: { ...DEFAULT_SETTINGS, defaultStart: start, defaultEnd: end } }).end).toEqual(end);
    expect(createRoute({ userId: 'u', settings: { ...DEFAULT_SETTINGS, defaultStart: start, defaultEnd: end, endAtStart: true } }).end).toEqual(start);
    expect(createRoute({ userId: 'u', settings: DEFAULT_SETTINGS }).end).toBeUndefined();
  });
});
