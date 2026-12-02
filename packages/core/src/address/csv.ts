import type { ParsedAddress } from '../types';
import { normalizePostalCode, normalizeWhitespace, parseAddressLine, type ParseOptions } from './parser';

/** Detecteer het scheidingsteken van een CSV-bestand op basis van de eerste regels. */
export function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).slice(0, 10).join('\n');
  const candidates = [';', ',', '\t', '|'];
  let best = ',', bestScore = -1;
  for (const d of candidates) {
    const counts = sample.split('\n').filter(Boolean).map((l) => splitCsvLine(l, d).length);
    if (counts.length === 0) continue;
    const consistent = counts.every((c) => c === counts[0]);
    const score = (consistent ? 1000 : 0) + counts[0];
    if (counts[0] > 1 && score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}

function splitCsvLine(line: string, delimiter: string): string[] {
  return parseCsv(line, delimiter)[0] ?? [];
}

/** RFC4180-compatibele CSV-parser (quotes, escaped quotes, regeleinden binnen quotes). */
export function parseCsv(text: string, delimiter?: string): string[][] {
  const d = delimiter ?? detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '') inQuotes = true;
    else if (ch === d) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

export type ColumnRole =
  | 'address'
  | 'street'
  | 'houseNumber'
  | 'addition'
  | 'postalCode'
  | 'city'
  | 'country'
  | 'notes'
  | 'timeWindowStart'
  | 'timeWindowEnd'
  | 'ignore';

const HEADER_ALIASES: Record<Exclude<ColumnRole, 'ignore'>, string[]> = {
  address: ['adres', 'address', 'volledig adres', 'afleveradres', 'bezorgadres', 'full address'],
  street: ['straat', 'straatnaam', 'street', 'street name'],
  houseNumber: ['huisnummer', 'nr', 'nummer', 'huisnr', 'house number', 'number', 'no'],
  addition: ['toevoeging', 'huisnummertoevoeging', 'addition', 'suffix', 'toev'],
  postalCode: ['postcode', 'postal code', 'zip', 'zipcode', 'zip code', 'pc'],
  city: ['plaats', 'woonplaats', 'stad', 'city', 'town', 'gemeente'],
  country: ['land', 'country'],
  notes: ['notitie', 'notities', 'opmerking', 'opmerkingen', 'note', 'notes', 'instructies', 'instructions'],
  timeWindowStart: ['van', 'tijd van', 'venster van', 'start', 'from', 'tw start', 'time window start'],
  timeWindowEnd: ['tot', 'tijd tot', 'venster tot', 'eind', 'end', 'to', 'tw end', 'time window end'],
};

/** Herken kolommen op basis van de kopregel. Geeft null als er geen herkenbare kopregel is. */
export function detectColumns(header: string[]): ColumnRole[] | null {
  let recognised = 0;
  const roles = header.map((h): ColumnRole => {
    const key = normalizeWhitespace(h.toLowerCase().replace(/[_.:]/g, ' '));
    for (const [role, aliases] of Object.entries(HEADER_ALIASES) as [ColumnRole, string[]][]) {
      if (aliases.includes(key)) {
        recognised++;
        return role;
      }
    }
    return 'ignore';
  });
  return recognised > 0 ? roles : null;
}

/**
 * Zet tabelrijen (uit CSV of Excel) om naar adressen.
 * - Met herkende kopregel: kolommen worden gemapt.
 * - Zonder kopregel: kolommen worden samengevoegd tot één adresregel en slim geparst.
 */
export function rowsToAddresses(rows: (string | number | null | undefined)[][], opts: ParseOptions & { columns?: ColumnRole[] } = {}): ParsedAddress[] {
  const clean = rows.map((r) => r.map((c) => (c === null || c === undefined ? '' : String(c).trim())));
  if (clean.length === 0) return [];
  let roles = opts.columns ?? detectColumns(clean[0]);
  let data = clean;
  if (!opts.columns && roles) data = clean.slice(1);
  const out: ParsedAddress[] = [];
  for (const row of data) {
    if (row.every((c) => c === '')) continue;
    if (!roles) {
      out.push(parseAddressLine(row.filter(Boolean).join(', '), opts));
      continue;
    }
    const get = (role: ColumnRole) => {
      const idx = roles!.indexOf(role);
      return idx >= 0 ? row[idx]?.trim() || undefined : undefined;
    };
    const full = get('address');
    let parsed: ParsedAddress;
    if (full) {
      parsed = parseAddressLine([full, get('postalCode'), get('city')].filter(Boolean).join(', '), opts);
    } else {
      const line = [
        [get('street'), [get('houseNumber'), get('addition')].filter(Boolean).join(' ')].filter(Boolean).join(' '),
        [get('postalCode'), get('city')].filter(Boolean).join(' '),
      ]
        .filter(Boolean)
        .join(', ');
      parsed = parseAddressLine(line, opts);
      // Structurele kolommen gaan vóór geparste waarden.
      if (get('street')) parsed.street = get('street');
      if (get('houseNumber')) {
        const hn = /^(\d+)\s*[-/]?\s*(.*)$/.exec(get('houseNumber')!);
        parsed.houseNumber = hn ? hn[1] : get('houseNumber');
        parsed.houseNumberAddition = (get('addition') ?? (hn?.[2] || undefined))?.toUpperCase();
      }
      if (get('postalCode')) parsed.postalCode = normalizePostalCode(get('postalCode'));
      if (get('city')) parsed.city = get('city');
    }
    const country = get('country');
    if (country) parsed.country = /^(be|belgi)/i.test(country) ? 'BE' : /^(nl|neder)/i.test(country) ? 'NL' : country.toUpperCase().slice(0, 2);
    const notes = get('notes');
    if (notes) parsed.notes = notes;
    const tws = get('timeWindowStart'), twe = get('timeWindowEnd');
    if (tws) parsed.timeWindowStart = tws.replace('.', ':').padStart(5, '0');
    if (twe) parsed.timeWindowEnd = twe.replace('.', ':').padStart(5, '0');
    out.push(parsed);
  }
  return out;
}

export function parseCsvAddresses(text: string, opts: ParseOptions = {}): ParsedAddress[] {
  return rowsToAddresses(parseCsv(text), opts);
}
