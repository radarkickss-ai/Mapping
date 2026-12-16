import type { AddressIssue, ParsedAddress } from '../types';
import { parseHHMM } from '../util';

/**
 * Slimme adresparser, primair voor Nederlandse adressen, met fallback voor België/overig.
 *
 * Ondersteunde vormen (o.a.):
 *   Straatnaam 10, 1012 AB Amsterdam
 *   Straatnaam 10A 1012AB Amsterdam
 *   Straatnaam 10-2, Amsterdam
 *   Eerste Jan Steenstraat 12 hs, 1072 NE Amsterdam
 *   1012AB 10            (postcode + huisnummer)
 *   1012 AB, 10-a
 *   Straatnaam 10, 1012 AB Amsterdam | Bel aan bij buren   (notitie na |)
 *   Straatnaam 10, 1012 AB Amsterdam [09:00-12:00]          (tijdvenster)
 */

// NL-postcode: 4 cijfers (niet beginnend met 0) + 2 letters, letters SA/SD/SS komen niet voor.
const NL_POSTCODE = /\b([1-9]\d{3})\s?(?!SA|SD|SS|sa|sd|ss)([A-Za-z]{2})\b/;
const BE_POSTCODE = /\b([1-9]\d{3})\b/;
const TIME_WINDOW = /[[(]?\s*(\d{1,2}[:.]\d{2})\s*(?:-|–|tot|to)\s*(\d{1,2}[:.]\d{2})\s*[\])]?/i;
// Huisnummer met optionele toevoeging: 10, 10A, 10 A, 10-2, 10/3, 10 hs, 10-bis, 10 III
const HOUSE_NUMBER = /^(\d{1,5})(?:\s*[-/]?\s*([A-Za-z]{1,3}|\d{1,4}|bis|hs|huis|boven|bov|I{1,3}|IV))?$/i;

// Veelgebruikte afkortingen aan het eind van een straatnaam ("Kerkstr." → "Kerkstraat").
const STREET_ABBREVIATIONS: [RegExp, string][] = [
  [/\s?str\.?$/i, 'straat'],
  [/\s?ln\.?$/i, 'laan'],
  [/\s?pln\.?$/i, 'plein'],
  [/\s?kd\.?$/i, 'kade'],
  [/\s?gr\.?$/i, 'gracht'],
];

export function normalizeWhitespace(s: string): string {
  return s.replace(/[ \t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function normalizePostalCode(pc?: string): string | undefined {
  if (!pc) return undefined;
  const m = NL_POSTCODE.exec(pc.toUpperCase());
  if (m) return `${m[1]} ${m[2].toUpperCase()}`;
  const b = /^\s*([1-9]\d{3})\s*$/.exec(pc);
  return b ? b[1] : pc.trim().toUpperCase();
}

export function isValidDutchPostalCode(pc: string): boolean {
  return /^[1-9]\d{3} ?(?!SA|SD|SS)[A-Z]{2}$/i.test(pc.trim());
}

function titleCaseCity(city: string): string {
  return city
    .toLowerCase()
    .split(/(\s|-)/)
    .map((p) => (p.length > 1 && !["'s", 'aan', 'den', 'de', 'op', 'van', 'het', 'ter', 'ten'].includes(p) ? p[0].toUpperCase() + p.slice(1) : p))
    .join('')
    .replace(/^'s /, "'s-")
    .replace(/^./, (c) => c.toUpperCase());
}

function cleanStreet(street: string): string {
  let s = normalizeWhitespace(street.replace(/[,;]+$/g, ''));
  for (const [re, full] of STREET_ABBREVIATIONS) {
    if (re.test(s)) {
      s = s.replace(re, full);
      break;
    }
  }
  return s;
}

/** Splits "Straatnaam 10A" in straat + huisnummer + toevoeging. */
function splitStreetAndNumber(part: string): { street?: string; houseNumber?: string; addition?: string } {
  const s = normalizeWhitespace(part);
  // Straat gevolgd door nummer (+ toevoeging) — de straatnaam mag zelf cijfers bevatten ("Laan 1940-1945 12").
  const m = /^(.*?[A-Za-zÀ-ÿ].*?\S)\s+(\d{1,5})(?:\s*[-/]?\s*([A-Za-z]{1,3}\b|\d{1,4}\b|bis\b|hs\b|huis\b|boven\b|I{1,3}\b|IV\b))?\s*$/i.exec(s);
  if (m && !/^\d+$/.test(m[1])) {
    return { street: cleanStreet(m[1]), houseNumber: m[2], addition: m[3]?.toUpperCase() };
  }
  // Nummer vóór straat (Belgische/Franse notatie "10 Rue de ...") — alleen als er geen ander nummer is.
  const f = /^(\d{1,5})([A-Za-z]?)\s*,?\s+([A-Za-zÀ-ÿ].*)$/.exec(s);
  if (f) return { street: cleanStreet(f[3]), houseNumber: f[1], addition: f[2] ? f[2].toUpperCase() : undefined };
  const n = HOUSE_NUMBER.exec(s);
  if (n) return { houseNumber: n[1], addition: n[2]?.toUpperCase() };
  if (/[A-Za-z]/.test(s)) return { street: cleanStreet(s) };
  return {};
}

export interface ParseOptions {
  defaultCountry?: string;
  defaultCity?: string;
}

/** Parse één adresregel naar gestructureerde velden. */
export function parseAddressLine(line: string, opts: ParseOptions = {}): ParsedAddress {
  const country = opts.defaultCountry ?? 'NL';
  let text = normalizeWhitespace(line);
  const result: ParsedAddress = { raw: text, country };

  // Notitie na | of //
  const noteIdx = text.search(/\s(\||\/\/)\s?/);
  if (noteIdx >= 0) {
    result.notes = text.slice(noteIdx).replace(/^\s*(\||\/\/)\s*/, '').trim() || undefined;
    text = text.slice(0, noteIdx).trim();
  }

  // Tijdvenster
  const tw = TIME_WINDOW.exec(text);
  if (tw && parseHHMM(tw[1]) !== undefined && parseHHMM(tw[2]) !== undefined) {
    result.timeWindowStart = tw[1].replace('.', ':').padStart(5, '0');
    result.timeWindowEnd = tw[2].replace('.', ':').padStart(5, '0');
    text = normalizeWhitespace(text.replace(tw[0], ' ')).replace(/[,\s]+$/, '');
  }

  // Land achteraan ("..., Nederland" / "NL")
  const countryMatch = /,?\s*(nederland|the netherlands|netherlands|nl|belgië|belgie|belgium|be)\s*$/i.exec(text);
  if (countryMatch) {
    const c = countryMatch[1].toLowerCase();
    result.country = c.startsWith('b') ? 'BE' : 'NL';
    text = text.slice(0, countryMatch.index).trim();
  }

  // Postcode zoeken
  let pcMatch = NL_POSTCODE.exec(text);
  let before = text;
  let after = '';
  if (pcMatch && result.country !== 'BE') {
    result.postalCode = `${pcMatch[1]} ${pcMatch[2].toUpperCase()}`;
    before = text.slice(0, pcMatch.index);
    after = text.slice(pcMatch.index + pcMatch[0].length);
  } else {
    // Belgische postcode (4 cijfers) gevolgd door plaatsnaam: "..., 2000 Antwerpen"
    const be = /,\s*([1-9]\d{3})\s+([A-Za-zÀ-ÿ'’\- ]+)$/.exec(text);
    if (be) {
      result.postalCode = be[1];
      result.city = titleCaseCity(be[2].trim());
      if (!countryMatch) result.country = opts.defaultCountry ?? 'NL';
      before = text.slice(0, be.index);
      after = '';
      pcMatch = null;
    }
  }

  before = before.replace(/[,;\s]+$/, '').trim();
  after = after.replace(/^[,;\s]+/, '').trim();

  // Plaats: na postcode, of laatste kommadeel als er geen postcode is.
  if (pcMatch) {
    // "1012AB 10" → wat na de postcode komt kan ook het huisnummer zijn
    const numAfter = /^(\d{1,5})(?:\s*[-/]?\s*([A-Za-z]{1,3}|\d{1,4}))?\b\s*,?\s*(.*)$/.exec(after);
    if (!before && numAfter) {
      result.houseNumber = numAfter[1];
      result.houseNumberAddition = numAfter[2]?.toUpperCase();
      if (numAfter[3]) result.city = titleCaseCity(numAfter[3].replace(/^[,\s]+/, ''));
    } else if (after) {
      result.city = titleCaseCity(after.split(',')[0].trim());
    }
  }

  if (before) {
    const parts = before.split(/\s*[,;]\s*/).filter(Boolean);
    // Bij "Straat 10, Amsterdam" zonder postcode is het laatste deel de plaats.
    if (!result.postalCode && !result.city && parts.length >= 2 && !/\d/.test(parts[parts.length - 1])) {
      result.city = titleCaseCity(parts.pop()!);
    }
    // "Straat, 10" → samenvoegen
    let streetPart = parts.join(' ');
    // Huisnummer los na komma: "Kerkstraat, 10"
    const { street, houseNumber, addition } = splitStreetAndNumber(streetPart);
    if (street) result.street = street;
    if (houseNumber && !result.houseNumber) {
      result.houseNumber = houseNumber;
      result.houseNumberAddition = addition;
    }
    if (!street && !houseNumber && /[A-Za-zÀ-ÿ]/.test(streetPart)) result.street = streetPart;
    streetPart = '';
  }

  if (!result.city && opts.defaultCity && !result.postalCode) result.city = opts.defaultCity;
  return result;
}

/** Controleer een geparst adres en geef problemen terug vóór geocodering/optimalisatie. */
export function validateAddress(a: ParsedAddress): AddressIssue[] {
  const issues: AddressIssue[] = [];
  const hasPcAndNumber = !!a.postalCode && !!a.houseNumber;
  if (!a.street && !hasPcAndNumber && !a.postalCode && !a.houseNumber) {
    issues.push({ code: 'unparseable', message: 'Adres kon niet worden herkend.', severity: 'error' });
    return issues;
  }
  if (!a.houseNumber) issues.push({ code: 'missing_house_number', message: 'Huisnummer ontbreekt.', severity: 'error' });
  if (!a.street && !a.postalCode) issues.push({ code: 'missing_street', message: 'Straatnaam ontbreekt.', severity: 'error' });
  if (!a.postalCode && !a.city && !a.resolved) {
    // Geen fout: we zoeken het adres in de buurt van de startlocatie en laten kiezen bij twijfel.
    issues.push({ code: 'missing_postal_code_and_city', message: 'Geen postcode/plaats — we zoeken in de buurt van je startlocatie.', severity: 'warning' });
  }
  if (a.postalCode && a.country === 'NL' && !isValidDutchPostalCode(a.postalCode)) {
    issues.push({ code: 'invalid_postal_code', message: `Ongeldige postcode "${a.postalCode}".`, severity: 'error' });
  }
  if (a.needsReview) {
    issues.push({ code: 'scan_uncertain', message: 'Onzeker uit de foto gelezen — controleer dit adres.', severity: 'warning' });
  }
  if (a.timeWindowStart || a.timeWindowEnd) {
    const s = parseHHMM(a.timeWindowStart), e = parseHHMM(a.timeWindowEnd);
    if (s === undefined || e === undefined || e <= s) {
      issues.push({ code: 'invalid_time_window', message: 'Tijdvenster is ongeldig.', severity: 'warning' });
    }
  }
  return issues;
}

/** Geformatteerd adres voor weergave en geocodering. */
export function formatAddress(a: Pick<ParsedAddress, 'street' | 'houseNumber' | 'houseNumberAddition' | 'postalCode' | 'city'>): string {
  const num = [a.houseNumber, a.houseNumberAddition].filter(Boolean).join(a.houseNumberAddition && /^\d/.test(a.houseNumberAddition) ? '-' : '');
  const line1 = [a.street, num].filter(Boolean).join(' ');
  const line2 = [a.postalCode, a.city].filter(Boolean).join(' ');
  return [line1, line2].filter(Boolean).join(', ');
}

/**
 * Splits geplakte tekst in adresregels. Ondersteunt één adres per regel, en ook
 * adressen die over twee regels verdeeld zijn ("Straat 1\n1012 AB Amsterdam").
 */
export function splitAddressText(text: string): string[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => normalizeWhitespace(l.replace(/^\s*(\d{1,3}[.)]|[-•*])\s+/, '')))
    .filter((l) => l.length > 0);
  const out: string[] = [];
  for (const line of lines) {
    const isPcCityOnly = /^[1-9]\d{3}\s?[A-Za-z]{2}\s+[A-Za-zÀ-ÿ'’\- ]+$/.test(line);
    const prev = out[out.length - 1];
    if (isPcCityOnly && prev && !NL_POSTCODE.test(prev) && /\d/.test(prev)) {
      out[out.length - 1] = `${prev}, ${line}`;
    } else {
      out.push(line);
    }
  }
  return out;
}

export { BE_POSTCODE, NL_POSTCODE };
