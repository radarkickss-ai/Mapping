import { describe, expect, it } from 'vitest';
import { batchGeocode, MockGeocoder, parseAddressLine, PdokGeocoder, resolvedToGeocode, validateAddress, type FetchLike, type Geocoder } from '../src';

const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });

describe('adres-autocomplete', () => {
  it('PDOK suggest: adressen en straten, dichtbij eerst (lat/lon meegestuurd)', async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(decodeURIComponent(url));
      return json({ response: { docs: [
        { type: 'adres', weergavenaam: 'Damrak 1, 1012LG Amsterdam', id: 'adr-8f4d573be765b4c80dd635ba73747903' },
        { type: 'weg', weergavenaam: 'Damrak, Amsterdam', id: 'wbg-0123456789abcdef0123456789abcdef' },
      ] } });
    }) as unknown as FetchLike;
    const g = new PdokGeocoder(fetchFn);
    const out = await g.suggest('damrak', { near: { lat: 52.37, lng: 4.9 } });
    expect(urls[0]).toContain('/suggest?q=damrak');
    expect(urls[0]).toContain('type:(adres OR weg)');
    expect(urls[0]).toContain('&lat=52.37000&lon=4.90000');
    expect(out).toEqual([
      { id: 'adr-8f4d573be765b4c80dd635ba73747903', label: 'Damrak 1, 1012LG Amsterdam', kind: 'address' },
      { id: 'wbg-0123456789abcdef0123456789abcdef', label: 'Damrak, Amsterdam', kind: 'street' },
    ]);
    await g.suggest('damrak 1');
    expect(urls[1]).toContain('fq=type:adres&');
    expect(await g.suggest('da')).toEqual([]);
  });

  it('PDOK place: volledig adres met coördinaten en toevoeging', async () => {
    const fetchFn = (async () => json({ response: { docs: [{ type: 'adres', weergavenaam: 'Kerkstraat 10B, 1017GB Amsterdam', straatnaam: 'Kerkstraat', huisnummer: 10, huisletter: 'B', postcode: '1017GB', woonplaatsnaam: 'Amsterdam', centroide_ll: 'POINT(4.89 52.36)' }] } })) as unknown as FetchLike;
    const r = await new PdokGeocoder(fetchFn).place('adr-0123456789abcdef0123456789abcdef');
    expect(r).toMatchObject({ status: 'ok', confidence: 1, lat: 52.36, lng: 4.89, street: 'Kerkstraat', houseNumber: '10', houseNumberAddition: 'B', postalCode: '1017 GB', city: 'Amsterdam' });
    expect((await new PdokGeocoder(fetchFn).place('../../etc')).status).toBe('failed');
  });

  it('onvolledig adres: geen fout, wel zoeken in de buurt van de startlocatie', async () => {
    const a = parseAddressLine('Damrak 1');
    const issues = validateAddress(a);
    expect(issues.every((i) => i.severity === 'warning')).toBe(true);
    const seen: unknown[] = [];
    const spy: Geocoder = { name: 'spy', isMock: true, maxRps: 1000, geocode: async (x, o) => (seen.push(o), new MockGeocoder().geocode(x, o)) };
    const { results } = await batchGeocode(spy, [a], { near: { lat: 52.37, lng: 4.9 } });
    expect(seen[0]).toEqual({ near: { lat: 52.37, lng: 4.9 } });
    expect(results[0].status).toBe('ok');
    expect(results[0].lat).toBeCloseTo(52.37, 1);
  });

  it('adres zonder plaats: van meerdere exacte treffers wint de dichtstbijzijnde', async () => {
    const doc = (plaats: string, lng: number, lat: number) => ({ weergavenaam: `Utrechtsestraat 27, ${plaats}`, straatnaam: 'Utrechtsestraat', huisnummer: 27, woonplaatsnaam: plaats, postcode: '1017VH', centroide_ll: `POINT(${lng} ${lat})` });
    const fetchFn = (async () => json({ response: { docs: [doc('Alkmaar', 4.75, 52.63), doc('Amsterdam', 4.9, 52.36), doc('Utrecht', 5.12, 52.09)] } })) as unknown as FetchLike;
    const r = await new PdokGeocoder(fetchFn).geocode(parseAddressLine('Utrechtsestraat 27'), { near: { lat: 52.37, lng: 4.9 } });
    expect(r.city).toBe('Amsterdam');
  });

  it('mock-autocomplete en gekozen adressen hoeven niet opnieuw opgezocht te worden', async () => {
    const m = new MockGeocoder();
    const [s] = await m.suggest('Kerkstraat 10, Amsterdam');
    expect(s.kind).toBe('address');
    expect((await m.place(s.id)).status).toBe('ok');
    const resolved = { ...parseAddressLine('Damrak 1, 1012 LG Amsterdam'), resolved: { lat: 52.377, lng: 4.898, formattedAddress: 'Damrak 1, 1012LG Amsterdam', provider: 'pdok' } };
    expect(resolvedToGeocode(resolved)).toMatchObject({ status: 'ok', lat: 52.377, confidence: 1 });
    expect(validateAddress({ ...parseAddressLine('Damrak 1'), resolved: resolved.resolved })).toEqual([]);
  });
});
