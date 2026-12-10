import { describe, expect, it, vi } from 'vitest';
import {
  batchGeocode, decodePolyline, encodePolyline, GeocodeError, GoogleGeocoder, GoogleRoutesProvider, MemoryGeocodeCache, MockGeocoder,
  NominatimGeocoder, OsrmProvider, parseAddressLine, PdokGeocoder, createGeocoder, createRoutingProvider, providerConfigFromEnv, type FetchLike, type Geocoder,
} from '../src';

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });

describe('geocodering', () => {
  it('PDOK: zoekt op postcode+huisnummer en leest de coördinaten', async () => {
    const fetchFn = vi.fn(async () =>
      json({ response: { docs: [{ weergavenaam: 'Damrak 1, 1012LG Amsterdam', straatnaam: 'Damrak', huisnummer: 1, postcode: '1012LG', woonplaatsnaam: 'Amsterdam', centroide_ll: 'POINT(4.89446 52.37625)', score: 12 }] } }),
    );
    const g = new PdokGeocoder(fetchFn as unknown as FetchLike);
    const r = await g.geocode(parseAddressLine('Damrak 1, 1012 LG Amsterdam'));
    expect((fetchFn.mock.calls[0] as unknown as string[])[0]).toContain('q=1012LG%201');
    expect(r).toMatchObject({ status: 'ok', lat: 52.37625, lng: 4.89446, postalCode: '1012 LG', city: 'Amsterdam', provider: 'pdok' });
  });

  it('PDOK: geen resultaat → failed; serverfout → retryable error', async () => {
    const g1 = new PdokGeocoder((async () => json({ response: { docs: [] } })) as unknown as FetchLike);
    expect((await g1.geocode(parseAddressLine('Nergensstraat 999, 9999 ZZ Nergens'))).status).toBe('failed');
    const g2 = new PdokGeocoder((async () => json({}, 503)) as unknown as FetchLike);
    await expect(g2.geocode(parseAddressLine('Damrak 1, 1012 LG Amsterdam'))).rejects.toBeInstanceOf(GeocodeError);
  });

  it('PDOK: verkeerde postcode → tweede zoekpoging op straat + nummer + plaats', async () => {
    const doc = (straat: string, nr: number, pc: string, plaats: string) => ({ weergavenaam: `${straat} ${nr}, ${pc} ${plaats}`, straatnaam: straat, huisnummer: nr, postcode: pc, woonplaatsnaam: plaats, centroide_ll: 'POINT(4.9 52.37)' });
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(decodeURIComponent(url));
      return url.includes('q=1012LG')
        ? json({ response: { docs: [doc('Damrak', 8, '1012LG', 'Amsterdam')] } })
        : json({ response: { docs: [doc('Damrak', 20, '1012LJ', 'Amsterdam')] } });
    }) as unknown as FetchLike;
    const r = await new PdokGeocoder(fetchFn).geocode(parseAddressLine('Damrak 20, 1012 LG Amsterdam'));
    expect(urls).toHaveLength(2);
    expect(urls[1]).toContain('q=Damrak 20 Amsterdam');
    expect(r).toMatchObject({ status: 'ok', houseNumber: '20', postalCode: '1012 LJ' });
  });

  it('PDOK: een andere straat in een andere plaats telt als niet gevonden', async () => {
    const fetchFn = (async () => json({ response: { docs: [{ weergavenaam: 'Amsterdamsestraatweg 999, 3555HS Utrecht', straatnaam: 'Amsterdamsestraatweg', huisnummer: 999, postcode: '3555HS', woonplaatsnaam: 'Utrecht', centroide_ll: 'POINT(5.1 52.1)' }] } })) as unknown as FetchLike;
    const r = await new PdokGeocoder(fetchFn).geocode(parseAddressLine('Nietbestaandestraat 999, 1012 ZZ Amsterdam'));
    expect(r.status).toBe('failed');
  });

  it('PDOK: huisletter moet overeenkomen voor een zeker resultaat', async () => {
    const fetchFn = (async () => json({ response: { docs: [{ weergavenaam: 'Kerkstraat 10B, 1017GB Amsterdam', straatnaam: 'Kerkstraat', huisnummer: 10, huisletter: 'B', postcode: '1017GB', woonplaatsnaam: 'Amsterdam', centroide_ll: 'POINT(4.9 52.36)' }] } })) as unknown as FetchLike;
    expect((await new PdokGeocoder(fetchFn).geocode(parseAddressLine('Kerkstraat 10B, 1017 GB Amsterdam'))).status).toBe('ok');
    expect((await new PdokGeocoder(fetchFn).geocode(parseAddressLine('Kerkstraat 10A, 1017 GB Amsterdam'))).status).toBe('ambiguous');
  });

  it('batchGeocode: onbereikbare geocoder is een fout, geen "niet gevonden"', async () => {
    const down: Geocoder = { name: 'down', isMock: false, maxRps: 1000, geocode: async () => { throw new TypeError('fetch failed'); } };
    const { results, stats } = await batchGeocode(down, [parseAddressLine('Damrak 1, 1012 LG Amsterdam')], { retries: 1 });
    expect(results[0]).toMatchObject({ status: 'failed', error: 'fetch failed' });
    expect(stats.errors).toBe(1);
  });

  it('Nominatim stuurt User-Agent mee en respecteert 1 req/s', async () => {
    const fetchFn = vi.fn(async () => json([{ lat: '52.1', lon: '5.1', display_name: 'X', address: { house_number: '10', road: 'Kerkstraat' } }]));
    const g = new NominatimGeocoder(fetchFn as unknown as FetchLike, 'https://nominatim.example', 'Test/1.0');
    expect(g.maxRps).toBe(1);
    const r = await g.geocode(parseAddressLine('Kerkstraat 10, Utrecht'));
    expect((fetchFn.mock.calls[0] as any)[1].headers['User-Agent']).toBe('Test/1.0');
    expect(r.status).toBe('ok');
  });

  it('Google Geocoding: ROOFTOP = ok, anders ambiguous', async () => {
    const res = (type: string) => json({ status: 'OK', results: [{ formatted_address: 'A', geometry: { location: { lat: 1, lng: 2 }, location_type: type }, address_components: [] }] });
    expect((await new GoogleGeocoder('k', (async () => res('ROOFTOP')) as unknown as FetchLike).geocode(parseAddressLine('Damrak 1, Amsterdam'))).status).toBe('ok');
    expect((await new GoogleGeocoder('k', (async () => res('APPROXIMATE')) as unknown as FetchLike).geocode(parseAddressLine('Damrak 1, Amsterdam'))).status).toBe('ambiguous');
  });

  it('batchGeocode: cache en deduplicatie voorkomen onnodige API-calls', async () => {
    const inner = new MockGeocoder();
    const spy: Geocoder = { name: 'spy', isMock: true, maxRps: 1000, geocode: vi.fn((a) => inner.geocode(a)) };
    const cache = new MemoryGeocodeCache();
    const list = ['Damrak 1, 1012 LG Amsterdam', 'damrak 1, 1012LG Amsterdam', 'Kerkstraat 10, 1017 GB Amsterdam'].map((l) => parseAddressLine(l));
    const first = await batchGeocode(spy, list, { cache });
    expect(first.stats.apiCalls).toBe(2);
    expect(first.results[0]).toEqual(first.results[1]);
    const second = await batchGeocode(spy, list, { cache });
    expect(second.stats.apiCalls).toBe(0);
    expect(second.stats.cacheHits).toBe(3);
  });

  it('batchGeocode: probeert tijdelijke fouten opnieuw', async () => {
    let calls = 0;
    const flaky: Geocoder = {
      name: 'flaky', isMock: true, maxRps: 1000,
      geocode: async (a) => {
        if (calls++ === 0) throw new GeocodeError('tijdelijk', true);
        return new MockGeocoder().geocode(a);
      },
    };
    const { results, stats } = await batchGeocode(flaky, [parseAddressLine('Damrak 1, 1012 LG Amsterdam')], { retries: 2 });
    expect(results[0].status).toBe('ok');
    expect(stats.apiCalls).toBe(2);
  });

  it('mock-geocoder faalt eerlijk op onbekende/onvolledige adressen', async () => {
    expect((await new MockGeocoder().geocode(parseAddressLine('Kerkstraat, Nergenshuizen'))).status).toBe('failed');
  });
});

describe('routeproviders', () => {
  it('OSRM: splitst grote matrices in blokken binnen max-table-size', async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(url);
      const q = new URL(url);
      const src = q.searchParams.get('sources')!.split(';');
      const dst = q.searchParams.get('destinations')!.split(';');
      return json({ code: 'Ok', durations: src.map(() => dst.map(() => 60)), distances: src.map(() => dst.map(() => 500)) });
    }) as unknown as FetchLike;
    const pts = Array.from({ length: 25 }, (_, i) => ({ lat: 52 + i * 0.001, lng: 4.9 }));
    const m = await new OsrmProvider('https://osrm.example', fetchFn, 10).matrix(pts);
    expect(urls.length).toBe(25); // 5×5 blokken van 5
    expect(m.durations[3][20]).toBe(60);
    expect(m.durations[7][7]).toBe(0);
    expect(m.isMock).toBe(false);
  });

  it('OSRM: route-geometrie en Nederlandse instructies', async () => {
    const geometry = encodePolyline([[52.0, 4.0], [52.001, 4.001]], 6);
    const fetchFn = (async () => json({ code: 'Ok', routes: [{ geometry, distance: 150, duration: 30, legs: [{ steps: [{ maneuver: { type: 'turn', modifier: 'left', location: [4.0, 52.0] }, name: 'Damrak', distance: 150, duration: 30 }] }] }] })) as unknown as FetchLike;
    const r = await new OsrmProvider('https://osrm.example', fetchFn).route([{ lat: 52, lng: 4 }, { lat: 52.001, lng: 4.001 }], { steps: true });
    expect(r.coordinates).toEqual([[52, 4], [52.001, 4.001]]);
    expect(r.steps![0].instruction).toBe('Ga linksaf naar Damrak');
  });

  it('Google Routes: leest de matrix-stream en markeert verkeersbewust', async () => {
    const fetchFn = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.routingPreference).toBe('TRAFFIC_AWARE');
      const out = [];
      for (let i = 0; i < body.origins.length; i++) for (let j = 0; j < body.destinations.length; j++) out.push({ originIndex: i, destinationIndex: j, duration: `${100 + i}s`, distanceMeters: 1000, condition: 'ROUTE_EXISTS' });
      return json(out);
    });
    const m = await new GoogleRoutesProvider('key', fetchFn as unknown as FetchLike, 2).matrix([{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }, { lat: 3, lng: 3 }]);
    expect(fetchFn).toHaveBeenCalledTimes(4);
    expect(m.trafficAware).toBe(true);
    expect(m.durations[2][0]).toBe(100);
  });

  it('polyline encode/decode is omkeerbaar', () => {
    const pts: [number, number][] = [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]];
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual(pts);
    expect(decodePolyline(encodePolyline(pts, 6), 6)).toEqual(pts);
  });

  it('providerfactory: mock zonder configuratie, fout zonder sleutel', () => {
    const cfg = providerConfigFromEnv({});
    expect(createGeocoder(cfg).isMock).toBe(true);
    expect(createRoutingProvider(cfg).isMock).toBe(true);
    expect(() => createRoutingProvider(providerConfigFromEnv({ ROUTING_PROVIDER: 'google' }))).toThrow(/GOOGLE_MAPS_API_KEY/);
    expect(createGeocoder(providerConfigFromEnv({ GEOCODER_PROVIDER: 'pdok' })).name).toBe('pdok');
  });
});
