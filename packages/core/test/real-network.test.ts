import { describe, expect, it } from 'vitest';
import { batchGeocode, OsrmProvider, parseAddressLine, PdokGeocoder } from '../src';

/**
 * Integratietest tegen de ECHTE diensten (PDOK + OSRM-demoserver). Draait alleen met REAL_NETWORK=1,
 * zodat de gewone testsuite geen internet nodig heeft:  REAL_NETWORK=1 pnpm --filter @swiftroute/core test
 */
const run = process.env.REAL_NETWORK === '1' ? describe : describe.skip;

run('echte diensten (PDOK + OSRM)', () => {
  it('geocodeert echte Nederlandse adressen, ook met verkeerde postcode', async () => {
    const list = ['Damrak 1, 1012 LG Amsterdam', 'Coolsingel 40, 3011 AD Rotterdam', 'Domplein 29, 3512 JE Utrecht', 'Damrak 20, 1012 LG Amsterdam', 'Nietbestaandestraat 999, 1012 ZZ Amsterdam'].map((l) => parseAddressLine(l));
    const { results, stats } = await batchGeocode(new PdokGeocoder(), list);
    expect(stats.errors).toBe(0);
    expect(results.slice(0, 4).map((r) => r.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect(results[0].lat).toBeCloseTo(52.376, 2);
    expect(results[4].status).toBe('failed');
  }, 30000);

  it('autocomplete: suggesties dichtbij en exacte locatie bij keuze', async () => {
    const g = new PdokGeocoder();
    const rotterdam = await g.suggest('kerkstraat 10', { near: { lat: 51.92, lng: 4.48 } });
    expect(rotterdam[0].label).toMatch(/Rotterdam/);
    const [first] = await g.suggest('damrak 1 amsterdam');
    const place = await g.place(first.id);
    expect(place).toMatchObject({ status: 'ok', street: 'Damrak', houseNumber: '1', city: 'Amsterdam' });
    const partial = await g.geocode(parseAddressLine('Coolsingel 40'), { near: { lat: 51.92, lng: 4.48 } });
    expect(partial.city).toBe('Rotterdam');
    // bestaat in meerdere plaatsen: de dichtstbijzijnde wint
    const amsterdam = await g.geocode(parseAddressLine('Utrechtsestraat 27'), { near: { lat: 52.3791, lng: 4.9003 } });
    expect(amsterdam.city).toBe('Amsterdam');
  }, 30000);

  it('haalt een echte rijmatrix en route met Nederlandse instructies op', async () => {
    const osrm = new OsrmProvider();
    const pts = [{ lat: 52.3791, lng: 4.9003 }, { lat: 52.3763, lng: 4.8975 }, { lat: 52.3667, lng: 4.8945 }];
    const m = await osrm.matrix(pts);
    expect(m.isMock).toBe(false);
    expect(m.durations[0][1]).toBeGreaterThan(0);
    // eenrichtingsverkeer: heen en terug zijn in het centrum vrijwel nooit gelijk
    expect(m.distances[0][2]).not.toBe(m.distances[2][0]);
    const r = await osrm.route(pts, { steps: true });
    expect(r.coordinates.length).toBeGreaterThan(10);
    expect(r.steps!.some((s) => /linksaf|rechtsaf|rechtdoor/.test(s.instruction))).toBe(true);
    expect(r.steps!.every((s) => !!s.maneuver)).toBe(true);
    expect(r.steps![0].maneuver).toBe('depart');
    expect(r.steps!.at(-1)!.maneuver).toBe('arrive');
  }, 30000);
});
