import { describe, expect, it } from 'vitest';
import { learnedServiceSec, liveSchedule, type Route, type Stop } from '../src';

const t = (min: number) => new Date(Date.UTC(2026, 11, 31, 8, min)).toISOString();
const stop = (i: number, extra: Partial<Stop> = {}): Stop =>
  ({ id: `s${i}`, sequence: i, originalSequence: i, status: 'pending', serviceTimeSec: 120, lat: 52.37 + i * 0.001, lng: 4.9, geocodeStatus: 'ok', eta: t(i * 5), attempts: 0, locked: false, country: 'NL', rawAddress: '', updatedAt: t(0), version: 1, ...extra }) as Stop;
const route = (stops: Stop[], extra: Partial<Route> = {}) => ({ id: 'r', stops, metrics: { endTime: t(stops.length * 5 + 2) }, ...extra }) as unknown as Route;

describe('live tijden', () => {
  it('rekent vanaf de echte aankomst bij de volgende stop door', () => {
    const r = route([stop(1), stop(2), stop(3)]);
    // gepland: aankomst 8:05, 8:10, 8:15 (rijden 3 min + 2 min aan de deur)
    const s = liveSchedule(r, { now: new Date(t(0)), nextStopId: 's1', nextArrival: new Date(t(9)) });
    expect(s.etas.get('s1')!.toISOString()).toBe(t(9));
    expect(s.etas.get('s2')!.toISOString()).toBe(t(14));
    expect(s.etas.get('s3')!.toISOString()).toBe(t(19));
    expect(s.finish!.toISOString()).toBe(t(21));
  });
  it('leert de tijd per stop uit afgeronde stops', () => {
    const done = [1, 2, 3, 4].map((i) => stop(i, { status: 'delivered', completedAt: t(i * 6) })); // elke 6 min, ±110 m rijden
    const l = learnedServiceSec(route(done), 120);
    expect(l.samples).toBe(3);
    expect(l.sec).toBeGreaterThan(200); // ruim boven de standaard 2 min
    expect(l.sec).toBeLessThan(340);
  });
  it('rit naar de eindstop telt mee', () => {
    const r = route([stop(1), stop(2)], { end: { label: 'Depot', lat: 52.3, lng: 4.9 }, metrics: { endTime: t(30) } } as Partial<Route>);
    const s = liveSchedule(r, { now: new Date(t(0)) });
    // laatste aankomst 8:10, +2 min deur, + (8:30 − 8:10 − 2 min) = 18 min naar depot → 8:30
    expect(s.finish!.toISOString()).toBe(t(30));
  });
});
