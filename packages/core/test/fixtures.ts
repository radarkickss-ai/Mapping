import { createRoute, MockGeocoder, MockRoutingProvider, parseAddressLine, planningPoints, stopFromAddress, applyGeocode, type Route } from '../src';

const STREETS = ['Kerkstraat', 'Prinsengracht', 'Herengracht', 'Damrak', 'Overtoom', 'Ceintuurbaan', 'Rozengracht', 'Vijzelstraat', 'Utrechtsestraat', 'Weteringschans', 'Haarlemmerdijk', 'Javastraat', 'Linnaeusstraat', 'Van Woustraat', 'Albert Cuypstraat'];
const POSTCODES = ['1012 AB', '1015 CJ', '1016 DK', '1017 RT', '1054 HA', '1073 GK', '1016 NR', '1017 CW', '1017 VJ', '1017 ZL', '1013 EJ', '1094 HD', '1092 HP', '1074 AN', '1072 AK'];

/** Genereer n realistische Amsterdamse adresregels (deterministisch). */
export function amsterdamAddresses(n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % STREETS.length;
    out.push(`${STREETS[k]} ${10 + ((i * 13) % 180)}, ${POSTCODES[k]} Amsterdam`);
  }
  return out;
}

/** Bouw een volledig gegeocodeerde route (mock) met n stops. */
export async function buildRoute(n: number, overrides: Partial<Route> = {}): Promise<Route> {
  const route = createRoute({ userId: 'u1', name: 'Test', start: { label: 'Depot', lat: 52.3676, lng: 4.9041 }, startTime: '2026-12-02T07:00:00.000Z' });
  const geo = new MockGeocoder();
  const stops = [];
  const lines = amsterdamAddresses(n);
  for (let i = 0; i < lines.length; i++) {
    const a = parseAddressLine(lines[i]);
    stops.push(applyGeocode(stopFromAddress(route.id, a, i + 1), await geo.geocode(a)));
  }
  return { ...route, stops, ...overrides };
}

export async function mockMatrixFor(route: Route, opts: Parameters<typeof planningPoints>[1] = {}) {
  const pp = planningPoints(route, opts);
  return new MockRoutingProvider().matrix(pp.points);
}
