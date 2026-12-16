import { addressKey } from '../address/dedupe';
import { formatAddress, parseAddressLine } from '../address/parser';
import type { LatLng, ParsedAddress } from '../types';
import { haversineM, sleep } from '../util';

export interface GeocodeResult {
  lat: number;
  lng: number;
  formattedAddress: string;
  street?: string;
  houseNumber?: string;
  houseNumberAddition?: string;
  postalCode?: string;
  city?: string;
  /** 0..1 */
  confidence: number;
  status: 'ok' | 'ambiguous' | 'failed';
  provider: string;
  candidates?: { formattedAddress: string; lat: number; lng: number }[];
  /** Gezet als de geocoder niet bereikbaar was (dus NIET "adres niet gevonden"). */
  error?: string;
}

export interface Geocoder {
  readonly name: string;
  readonly isMock: boolean;
  /** Maximaal aantal verzoeken per seconde (gebruiksvoorwaarden). */
  readonly maxRps: number;
  /** `near`: voorkeur voor resultaten in de buurt (bijv. de startlocatie) bij onvolledige adressen. */
  geocode(address: ParsedAddress, opts?: GeocodeOptions): Promise<GeocodeResult>;
  /** Adressuggesties terwijl de gebruiker typt (autocomplete). */
  suggest?(query: string, opts?: GeocodeOptions): Promise<AddressSuggestion[]>;
  /** Volledig adres + coördinaten bij een gekozen suggestie. */
  place?(id: string): Promise<GeocodeResult>;
}

export interface GeocodeOptions {
  near?: LatLng;
}

export interface AddressSuggestion {
  id: string;
  /** Weergave, bijv. "Damrak 1, 1012LG Amsterdam". */
  label: string;
  /** address = compleet adres; street = alleen straat (huisnummer nog invullen). */
  kind: 'address' | 'street';
}

export type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<any>;
  text(): Promise<string>;
}>;

const FAILED = (provider: string, formatted = ''): GeocodeResult => ({
  lat: 0,
  lng: 0,
  formattedAddress: formatted,
  confidence: 0,
  status: 'failed',
  provider,
});

function pdokPoint(d: any): LatLng | undefined {
  const m = /POINT\(([-\d.]+) ([-\d.]+)\)/.exec(d?.centroide_ll ?? '');
  return m ? { lng: Number(m[1]), lat: Number(m[2]) } : undefined;
}

/** Het PDOK-document dat het dichtst bij `near` ligt. */
function closest(docs: any[], near: LatLng): any {
  let best = docs[0], bd = Infinity;
  for (const d of docs) {
    const p = pdokPoint(d);
    if (!p) continue;
    const dist = haversineM(p, near);
    if (dist < bd) { bd = dist; best = d; }
  }
  return best;
}

/**
 * PDOK Locatieserver — officiële, gratis geocoder van de Nederlandse overheid (BAG-gegevens).
 * Geen API-sleutel nodig. https://api.pdok.nl/bzk/locatieserver/search/v3_1/ui/
 */
export class PdokGeocoder implements Geocoder {
  readonly name = 'pdok';
  readonly isMock = false;
  readonly maxRps = 10;
  constructor(private fetchFn: FetchLike = fetch as unknown as FetchLike, private baseUrl = 'https://api.pdok.nl/bzk/locatieserver/search/v3_1') {}

  private near(opts?: GeocodeOptions) {
    return opts?.near ? `&lat=${opts.near.lat.toFixed(5)}&lon=${opts.near.lng.toFixed(5)}` : '';
  }

  private async search(q: string, opts?: GeocodeOptions, rows = 5): Promise<any[]> {
    const url = `${this.baseUrl}/free?q=${encodeURIComponent(q)}&fq=type:adres&rows=${rows}&fl=weergavenaam,straatnaam,huisnummer,huisletter,huisnummertoevoeging,postcode,woonplaatsnaam,centroide_ll,score${this.near(opts)}`;
    const res = await this.fetchFn(url);
    if (!res.ok) throw new GeocodeError(`PDOK gaf status ${res.status}`, res.status >= 500 || res.status === 429);
    const body = await res.json();
    return body?.response?.docs ?? [];
  }

  /**
   * Zoekstrategie:
   *  1. postcode + huisnummer (BAG-sleutel, meest betrouwbaar);
   *  2. als dat geen exact huisnummer oplevert (bijv. verkeerde postcode in de aangeleverde lijst):
   *     straat + huisnummer + plaats.
   * Een resultaat waarvan straat én plaats niet overeenkomen, telt als "niet gevonden".
   */
  async geocode(a: ParsedAddress, opts?: GeocodeOptions): Promise<GeocodeResult> {
    if (a.country !== 'NL') return FAILED(this.name, a.raw);
    const queries: string[] = [];
    const num = `${a.houseNumber ?? ''}${a.houseNumberAddition ? ' ' + a.houseNumberAddition : ''}`.trim();
    if (a.postalCode && a.houseNumber) queries.push(`${a.postalCode.replace(/\s/g, '')} ${num}`);
    if (a.street) queries.push([a.street, num, a.city ?? a.postalCode].filter(Boolean).join(' '));
    if (!queries.length) queries.push(formatAddress(a) || a.raw);

    let fallback: { doc: any; docs: any[] } | undefined;
    // Zonder postcode en plaats: van de exacte treffers de dichtstbijzijnde nemen (PDOK weegt de buurt maar licht mee).
    const unplaced = !a.postalCode && !a.city && !!opts?.near;
    for (const q of queries) {
      const docs = await this.search(q, opts, unplaced ? 20 : 5);
      if (!docs.length) continue;
      const matches = docs.filter((d) => this.numberMatches(d, a) && this.streetMatches(d, a));
      const exact = unplaced && matches.length > 1 ? closest(matches, opts!.near!) : matches[0];
      if (exact) return this.toResult(exact, docs, a, true);
      if (!fallback) fallback = { doc: docs[0], docs };
    }
    if (!fallback) return FAILED(this.name, a.raw);
    const plausible = this.streetMatches(fallback.doc, a) || this.cityMatches(fallback.doc, a);
    return plausible ? this.toResult(fallback.doc, fallback.docs, a, false) : FAILED(this.name, a.raw);
  }

  /** Autocomplete via de PDOK suggest-service: adressen én straten, dichtbij eerst. */
  async suggest(query: string, opts?: GeocodeOptions): Promise<AddressSuggestion[]> {
    const q = query.trim();
    if (q.length < 3) return [];
    // Met een huisnummer in de invoer alleen volledige adressen; anders ook straten.
    const types = /\d/.test(q) ? 'type:adres' : 'type:(adres OR weg)';
    const url = `${this.baseUrl}/suggest?q=${encodeURIComponent(q)}&fq=${encodeURIComponent(types)}&rows=8${this.near(opts)}`;
    const res = await this.fetchFn(url);
    if (!res.ok) throw new GeocodeError(`PDOK suggest gaf status ${res.status}`, res.status >= 500 || res.status === 429);
    const docs: any[] = (await res.json())?.response?.docs ?? [];
    return docs.map((d) => ({ id: String(d.id), label: String(d.weergavenaam), kind: d.type === 'weg' ? 'street' : 'address' }));
  }

  async place(id: string): Promise<GeocodeResult> {
    if (!/^[a-z]{3}-[0-9a-f]{16,64}$/i.test(id)) return FAILED(this.name, id);
    const res = await this.fetchFn(`${this.baseUrl}/lookup?id=${encodeURIComponent(id)}&fl=id,type,weergavenaam,straatnaam,huisnummer,huisletter,huisnummertoevoeging,postcode,woonplaatsnaam,centroide_ll`);
    if (!res.ok) throw new GeocodeError(`PDOK lookup gaf status ${res.status}`, res.status >= 500 || res.status === 429);
    const d = (await res.json())?.response?.docs?.[0];
    if (!d) return FAILED(this.name, id);
    const r = this.toResult(d, [d], { raw: d.weergavenaam, country: 'NL' }, d.type === 'adres');
    if (d.type === 'adres') {
      const add = [d.huisletter, d.huisnummertoevoeging].filter(Boolean).join('');
      return { ...r, confidence: 1, houseNumberAddition: add || undefined } as GeocodeResult;
    }
    return r;
  }

  private norm(s?: string) {
    return (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }
  private numberMatches(d: any, a: ParsedAddress) {
    if (!a.houseNumber) return true;
    if (String(d.huisnummer) !== a.houseNumber) return false;
    if (!a.houseNumberAddition) return true;
    const add = this.norm(a.houseNumberAddition);
    return this.norm(d.huisletter) === add || this.norm(d.huisnummertoevoeging) === add || this.norm(`${d.huisletter ?? ''}${d.huisnummertoevoeging ?? ''}`) === add;
  }
  private streetMatches(d: any, a: ParsedAddress) {
    if (!a.street) return true;
    const x = this.norm(d.straatnaam), y = this.norm(a.street);
    return !!x && (x === y || x.includes(y) || y.includes(x));
  }
  private cityMatches(d: any, a: ParsedAddress) {
    if (a.city) return this.norm(d.woonplaatsnaam) === this.norm(a.city);
    return !!a.postalCode && String(d.postcode).slice(0, 4) === a.postalCode.slice(0, 4);
  }
  private toResult(d: any, docs: any[], a: ParsedAddress, exact: boolean): GeocodeResult {
    const pt = (x: any) => {
      const m = /POINT\(([-\d.]+) ([-\d.]+)\)/.exec(x.centroide_ll ?? '');
      return m ? { formattedAddress: x.weergavenaam as string, lng: Number(m[1]), lat: Number(m[2]) } : null;
    };
    const loc = pt(d);
    if (!loc) return FAILED(this.name, a.raw);
    const pc = d.postcode ? `${String(d.postcode).slice(0, 4)} ${String(d.postcode).slice(4)}` : undefined;
    return {
      ...loc,
      street: d.straatnaam,
      houseNumber: d.huisnummer !== undefined ? String(d.huisnummer) : undefined,
      postalCode: pc,
      city: d.woonplaatsnaam,
      confidence: exact ? 0.95 : 0.6,
      status: exact ? 'ok' : 'ambiguous',
      provider: this.name,
      candidates: docs.map(pt).filter(Boolean) as GeocodeResult['candidates'],
    };
  }
}

/**
 * Nominatim (OpenStreetMap). Gebruiksvoorwaarden: max 1 verzoek/seconde, eigen User-Agent verplicht,
 * resultaten cachen. Voor productie bij voorkeur een eigen Nominatim-instantie gebruiken.
 */
export class NominatimGeocoder implements Geocoder {
  readonly name = 'nominatim';
  readonly isMock = false;
  readonly maxRps = 1;
  constructor(
    private fetchFn: FetchLike = fetch as unknown as FetchLike,
    private baseUrl = 'https://nominatim.openstreetmap.org',
    private userAgent = 'SwiftRouteAI/0.1 (self-hosted)',
  ) {}

  async geocode(a: ParsedAddress): Promise<GeocodeResult> {
    const params = new URLSearchParams({ format: 'jsonv2', addressdetails: '1', limit: '3', countrycodes: a.country.toLowerCase() });
    if (a.street) params.set('street', `${a.houseNumber ?? ''}${a.houseNumberAddition ?? ''} ${a.street}`.trim());
    if (a.postalCode) params.set('postalcode', a.postalCode);
    if (a.city) params.set('city', a.city);
    if (!a.street) params.set('q', a.raw);
    const res = await this.fetchFn(`${this.baseUrl}/search?${params}`, { headers: { 'User-Agent': this.userAgent, 'Accept-Language': 'nl' } });
    if (!res.ok) throw new GeocodeError(`Nominatim gaf status ${res.status}`, res.status >= 500 || res.status === 429);
    const list: any[] = await res.json();
    if (!list.length) return FAILED(this.name, a.raw);
    const b = list[0];
    const ad = b.address ?? {};
    const exact = !a.houseNumber || ad.house_number === `${a.houseNumber}${a.houseNumberAddition ?? ''}` || ad.house_number === a.houseNumber;
    return {
      lat: Number(b.lat),
      lng: Number(b.lon),
      formattedAddress: b.display_name,
      street: ad.road,
      houseNumber: ad.house_number,
      postalCode: ad.postcode,
      city: ad.city ?? ad.town ?? ad.village,
      confidence: exact ? 0.85 : 0.5,
      status: exact ? 'ok' : 'ambiguous',
      provider: this.name,
      candidates: list.map((x) => ({ formattedAddress: x.display_name, lat: Number(x.lat), lng: Number(x.lon) })),
    };
  }
}

/** Google Geocoding API. Let op: Google-voorwaarden beperken het langdurig cachen van coördinaten (max. 30 dagen). */
export class GoogleGeocoder implements Geocoder {
  readonly name = 'google';
  readonly isMock = false;
  readonly maxRps = 25;
  constructor(private apiKey: string, private fetchFn: FetchLike = fetch as unknown as FetchLike) {}

  async geocode(a: ParsedAddress): Promise<GeocodeResult> {
    const address = formatAddress(a) || a.raw;
    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&region=${a.country.toLowerCase()}&language=nl&key=${this.apiKey}`;
    const res = await this.fetchFn(url);
    if (!res.ok) throw new GeocodeError(`Google Geocoding gaf status ${res.status}`, res.status >= 500);
    const body = await res.json();
    if (body.status === 'OVER_QUERY_LIMIT') throw new GeocodeError('Google Geocoding: limiet bereikt', true);
    if (body.status !== 'OK' || !body.results?.length) return FAILED(this.name, a.raw);
    const r = body.results[0];
    const comp = (t: string) => r.address_components?.find((c: any) => c.types.includes(t))?.long_name;
    const precise = r.geometry.location_type === 'ROOFTOP' && !r.partial_match;
    return {
      lat: r.geometry.location.lat,
      lng: r.geometry.location.lng,
      formattedAddress: r.formatted_address,
      street: comp('route'),
      houseNumber: comp('street_number'),
      postalCode: comp('postal_code'),
      city: comp('locality'),
      confidence: precise ? 0.95 : 0.6,
      status: precise ? 'ok' : 'ambiguous',
      provider: this.name,
      candidates: body.results.map((x: any) => ({ formattedAddress: x.formatted_address, lat: x.geometry.location.lat, lng: x.geometry.location.lng })),
    };
  }
}

/** Centroïden van Nederlandse postcodegebieden (eerste 2 cijfers) — alleen voor de mockmodus. */
const PC2_CENTROIDS: Record<string, [number, number]> = {
  '10': [52.372, 4.895], '11': [52.35, 4.92], '12': [52.23, 5.17], '13': [52.37, 5.22], '14': [52.52, 4.85],
  '15': [52.45, 4.82], '16': [52.65, 5.05], '17': [52.78, 4.8], '18': [52.63, 4.75], '19': [52.48, 4.65],
  '20': [52.38, 4.64], '21': [52.3, 4.6], '22': [52.15, 4.5], '23': [52.16, 4.49], '24': [52.1, 4.7],
  '25': [52.08, 4.3], '26': [52.01, 4.36], '27': [52.03, 4.5], '28': [51.98, 4.62], '29': [51.92, 4.6],
  '30': [51.922, 4.479], '31': [51.92, 4.4], '32': [51.85, 4.3], '33': [51.81, 4.67], '34': [52.05, 5.1],
  '35': [52.09, 5.12], '36': [52.15, 5.05], '37': [52.15, 5.38], '38': [52.16, 5.39], '39': [51.98, 5.6],
  '40': [51.85, 5.43], '41': [51.89, 5.4], '42': [51.82, 5.0], '43': [51.5, 3.9], '44': [51.5, 3.6],
  '45': [51.33, 3.83], '46': [51.5, 4.3], '47': [51.6, 4.5], '48': [51.59, 4.78], '49': [51.65, 4.8],
  '50': [51.56, 5.08], '51': [51.65, 5.0], '52': [51.69, 5.3], '53': [51.75, 5.6], '54': [51.65, 5.62],
  '55': [51.44, 5.47], '56': [51.44, 5.48], '57': [51.48, 5.66], '58': [51.37, 6.17], '59': [51.36, 6.17],
  '60': [51.25, 5.7], '61': [51.0, 5.86], '62': [50.85, 5.69], '63': [50.88, 5.98], '64': [50.89, 5.98],
  '65': [51.84, 5.86], '66': [51.84, 5.7], '67': [52.03, 5.67], '68': [51.98, 5.91], '69': [52.0, 6.1],
  '70': [51.97, 6.3], '71': [51.97, 6.7], '72': [52.15, 6.2], '73': [52.21, 6.05], '74': [52.25, 6.16],
  '75': [52.22, 6.89], '76': [52.27, 6.78], '77': [52.51, 6.3], '78': [52.6, 6.9], '79': [52.71, 6.48],
  '80': [52.51, 6.09], '81': [52.45, 6.2], '82': [52.52, 5.47], '83': [52.7, 5.75], '84': [52.95, 6.0],
  '85': [52.95, 5.6], '86': [53.03, 5.66], '87': [53.03, 5.4], '88': [53.1, 5.5], '89': [53.2, 5.8],
  '90': [53.22, 6.07], '91': [53.3, 5.95], '92': [53.15, 6.15], '93': [53.15, 6.5], '94': [53.0, 6.55],
  '95': [52.98, 6.88], '96': [53.15, 6.88], '97': [53.219, 6.567], '98': [53.3, 6.5], '99': [53.33, 6.9],
};

const CITY_CENTROIDS: Record<string, [number, number]> = {
  amsterdam: [52.372, 4.895], rotterdam: [51.922, 4.479], utrecht: [52.091, 5.122], 'den haag': [52.078, 4.288],
  "'s-gravenhage": [52.078, 4.288], eindhoven: [51.441, 5.478], groningen: [53.219, 6.567], tilburg: [51.556, 5.091],
  almere: [52.37, 5.214], breda: [51.589, 4.776], nijmegen: [51.842, 5.853], haarlem: [52.387, 4.646],
  arnhem: [51.985, 5.899], zwolle: [52.512, 6.094], leiden: [52.16, 4.497], maastricht: [50.851, 5.691],
};

function hashUnit(s: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

/**
 * Mock-geocoder voor lokale ontwikkeling zonder internet/API-sleutels.
 * Plaatst adressen deterministisch rond het centrum van hun postcodegebied of stad.
 * De UI toont altijd een waarschuwing dat dit GEEN echte coördinaten zijn.
 */
export class MockGeocoder implements Geocoder {
  readonly name = 'mock';
  readonly isMock = true;
  readonly maxRps = 1000;

  /** Mock-autocomplete: één suggestie op basis van de eigen parser (gemarkeerd als mock in de UI). */
  async suggest(query: string, opts?: GeocodeOptions): Promise<AddressSuggestion[]> {
    const a = parseAddressLine(query);
    if (query.trim().length < 3 || !a.street) return [];
    const near = opts?.near ? `${opts.near.lat.toFixed(4)},${opts.near.lng.toFixed(4)}` : '';
    return [{ id: `mock:${near}:${encodeURIComponent(query.trim())}`, label: formatAddress(a) || a.raw, kind: a.houseNumber ? 'address' : 'street' }];
  }

  async place(id: string): Promise<GeocodeResult> {
    const m = /^mock:([^:]*):(.*)$/.exec(id);
    if (!m) return FAILED(this.name, id);
    const [lat, lng] = m[1] ? m[1].split(',').map(Number) : [];
    return this.geocode(parseAddressLine(decodeURIComponent(m[2])), m[1] ? { near: { lat, lng } } : undefined);
  }

  async geocode(a: ParsedAddress, opts?: GeocodeOptions): Promise<GeocodeResult> {
    let center: [number, number] | undefined;
    let spread = 0.03;
    if (a.postalCode) {
      center = PC2_CENTROIDS[a.postalCode.slice(0, 2)];
      // postcodes met dezelfde 4 cijfers liggen dicht bij elkaar
      if (center) {
        const sub = a.postalCode.slice(2, 4);
        center = [center[0] + (hashUnit(sub, 7) - 0.5) * 0.04, center[1] + (hashUnit(sub, 11) - 0.5) * 0.06];
        spread = 0.008;
      }
    }
    if (!center && a.city) center = CITY_CENTROIDS[a.city.toLowerCase()];
    if (!center && !a.city && opts?.near) center = [opts.near.lat, opts.near.lng];
    if (!center || !a.houseNumber) return FAILED(this.name, a.raw);
    const key = addressKey(a);
    const lat = center[0] + (hashUnit(key, 1) - 0.5) * spread;
    const lng = center[1] + (hashUnit(key, 2) - 0.5) * spread * 1.6;
    return {
      lat: Math.round(lat * 1e6) / 1e6,
      lng: Math.round(lng * 1e6) / 1e6,
      formattedAddress: formatAddress(a),
      street: a.street,
      houseNumber: a.houseNumber,
      postalCode: a.postalCode,
      city: a.city,
      confidence: 0.5,
      status: 'ok',
      provider: this.name,
    };
  }
}

export class GeocodeError extends Error {
  constructor(message: string, public retryable: boolean) {
    super(message);
  }
}

export interface CacheEntry {
  result: GeocodeResult;
  storedAt: number;
}

/** Opslag voor de geocode-cache. Implementaties: geheugen, localStorage, Supabase-tabel. */
export interface GeocodeCacheStore {
  get(key: string): Promise<CacheEntry | undefined>;
  set(key: string, entry: CacheEntry): Promise<void>;
}

export class MemoryGeocodeCache implements GeocodeCacheStore {
  private map = new Map<string, CacheEntry>();
  constructor(private maxEntries = 50000) {}
  async get(key: string) {
    const v = this.map.get(key);
    if (v) {
      this.map.delete(key);
      this.map.set(key, v); // LRU
    }
    return v;
  }
  async set(key: string, entry: CacheEntry) {
    this.map.set(key, entry);
    if (this.map.size > this.maxEntries) this.map.delete(this.map.keys().next().value as string);
  }
  get size() {
    return this.map.size;
  }
}

export interface BatchGeocodeOptions {
  cache?: GeocodeCacheStore;
  /** Voorkeurslocatie voor adressen zonder postcode en plaats (bijv. de startlocatie van de route). */
  near?: LatLng;
  /** Cache-houdbaarheid; standaard 30 dagen (compatibel met Google-voorwaarden). */
  ttlMs?: number;
  concurrency?: number;
  retries?: number;
  onProgress?: (done: number, total: number) => void;
}

export interface BatchGeocodeStats {
  total: number;
  cacheHits: number;
  apiCalls: number;
  failed: number;
  /** Adressen waarvoor de geocoder onbereikbaar was of een fout gaf. */
  errors: number;
}

/**
 * Geocodeer een lijst adressen met cache, deduplicatie, snelheidsbegrenzing en retries.
 * Identieke adressen worden maar één keer opgevraagd.
 */
export async function batchGeocode(
  geocoder: Geocoder,
  addresses: ParsedAddress[],
  opts: BatchGeocodeOptions = {},
): Promise<{ results: GeocodeResult[]; stats: BatchGeocodeStats }> {
  const ttl = opts.ttlMs ?? 30 * 24 * 3600 * 1000;
  const retries = opts.retries ?? 2;
  const minInterval = 1000 / geocoder.maxRps;
  const concurrency = Math.max(1, Math.min(opts.concurrency ?? 4, Math.ceil(geocoder.maxRps)));
  const stats: BatchGeocodeStats = { total: addresses.length, cacheHits: 0, apiCalls: 0, failed: 0, errors: 0 };
  const results: GeocodeResult[] = new Array(addresses.length);

  const byKey = new Map<string, number[]>();
  addresses.forEach((a, i) => {
    // Zonder postcode/plaats hangt het resultaat af van de buurt: neem die (afgerond) mee in de cachesleutel.
    const area = !a.postalCode && !a.city && opts.near ? `@${opts.near.lat.toFixed(1)},${opts.near.lng.toFixed(1)}` : '';
    const k = `${geocoder.name}:${addressKey(a)}${area}`;
    byKey.set(k, [...(byKey.get(k) ?? []), i]);
  });

  const queue = [...byKey.entries()];
  let lastCall = 0;
  let done = 0;
  const throttle = async () => {
    const wait = lastCall + minInterval - Date.now();
    lastCall = Math.max(Date.now(), lastCall + minInterval);
    if (wait > 0) await sleep(wait);
  };

  const worker = async () => {
    while (queue.length) {
      const [key, idxs] = queue.shift()!;
      const a = addresses[idxs[0]];
      let result: GeocodeResult | undefined;
      const cached = await opts.cache?.get(key);
      if (cached && Date.now() - cached.storedAt < ttl) {
        result = cached.result;
        stats.cacheHits += idxs.length;
      } else {
        for (let attempt = 0; attempt <= retries; attempt++) {
          try {
            await throttle();
            stats.apiCalls++;
            result = await geocoder.geocode(a, { near: opts.near });
            break;
          } catch (e) {
            const retryable = e instanceof GeocodeError ? e.retryable : true;
            if (!retryable || attempt === retries) {
              result = { ...FAILED(geocoder.name, a.raw), error: e instanceof Error ? e.message : String(e) };
              stats.errors++;
              break;
            }
            await sleep(250 * 2 ** attempt);
          }
        }
        if (result && result.status !== 'failed') await opts.cache?.set(key, { result, storedAt: Date.now() });
      }
      for (const i of idxs) {
        results[i] = result!;
        if (result!.status === 'failed') stats.failed++;
      }
      done += idxs.length;
      opts.onProgress?.(done, addresses.length);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return { results, stats };
}
