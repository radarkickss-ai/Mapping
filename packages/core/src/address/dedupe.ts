import type { ParsedAddress } from '../types';

function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Genormaliseerde sleutel voor duplicaatdetectie en geocode-cache. */
export function addressKey(a: Pick<ParsedAddress, 'street' | 'houseNumber' | 'houseNumberAddition' | 'postalCode' | 'city' | 'country' | 'raw'>): string {
  const num = `${a.houseNumber ?? ''}${(a.houseNumberAddition ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  // Postcode + huisnummer is in NL uniek: sterkste sleutel.
  if (a.postalCode && a.houseNumber) {
    return `${a.country}|pc|${a.postalCode.replace(/\s/g, '').toUpperCase()}|${num}`;
  }
  const street = stripAccents((a.street ?? '').toLowerCase())
    .replace(/\bstr\.?$/, 'straat')
    .replace(/[^a-z0-9]/g, '');
  const city = stripAccents((a.city ?? '').toLowerCase()).replace(/[^a-z0-9]/g, '');
  if (street || num) return `${a.country}|st|${street}|${num}|${city}`;
  return `${a.country}|raw|${stripAccents(a.raw.toLowerCase()).replace(/[^a-z0-9]/g, '')}`;
}

export interface DuplicateGroup {
  key: string;
  indices: number[];
}

/** Vind groepen dubbele adressen. Vergelijkt ook straat+nummer+plaats met adressen die wél een postcode hebben. */
export function findDuplicates(addresses: ParsedAddress[]): DuplicateGroup[] {
  const groups = new Map<string, number[]>();
  const streetKeyToPc = new Map<string, string>();
  const streetKey = (a: ParsedAddress) =>
    a.street && a.houseNumber
      ? `${stripAccents(a.street.toLowerCase()).replace(/[^a-z0-9]/g, '')}|${a.houseNumber}${(a.houseNumberAddition ?? '').toLowerCase()}|${stripAccents((a.city ?? '').toLowerCase()).replace(/[^a-z0-9]/g, '')}`
      : undefined;
  // Eerste pass: koppel straatsleutels aan postcode-sleutels.
  addresses.forEach((a) => {
    const sk = streetKey(a);
    if (sk && a.postalCode && a.city) streetKeyToPc.set(sk, addressKey(a));
  });
  addresses.forEach((a, i) => {
    let key = addressKey(a);
    const sk = streetKey(a);
    if (sk && !a.postalCode && streetKeyToPc.has(sk)) key = streetKeyToPc.get(sk)!;
    const list = groups.get(key) ?? [];
    list.push(i);
    groups.set(key, list);
  });
  return [...groups.entries()].filter(([, idx]) => idx.length > 1).map(([key, indices]) => ({ key, indices }));
}

/** Verwijder duplicaten; de eerste vermelding blijft behouden. Notities van duplicaten worden samengevoegd. */
export function dedupeAddresses(addresses: ParsedAddress[]): { unique: ParsedAddress[]; removed: number } {
  const dups = findDuplicates(addresses);
  const drop = new Set<number>();
  const merged = addresses.map((a) => ({ ...a }));
  for (const g of dups) {
    const [keep, ...rest] = g.indices;
    const notes = new Set([merged[keep].notes, ...rest.map((i) => merged[i].notes)].filter(Boolean) as string[]);
    if (notes.size) merged[keep].notes = [...notes].join(' / ');
    rest.forEach((i) => drop.add(i));
  }
  return { unique: merged.filter((_, i) => !drop.has(i)), removed: drop.size };
}
