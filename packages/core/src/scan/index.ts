import { normalizePostalCode, parseAddressLine } from '../address/parser';
import type { ParsedAddress } from '../types';
import { parseHHMM } from '../util';

/**
 * Rittenlijst scannen: een foto van een (papieren) rittenlijst wordt server-side door een
 * vision-model uitgelezen naar onderstaande structuur. Deze module zet die om naar
 * ParsedAddress — via dezelfde parser als geplakte tekst, zodat validatie, duplicaatherkenning
 * en geocodering identiek werken.
 */
export interface ScannedAddress {
  /** De regel zoals hij op de foto staat. */
  raw_text: string;
  street: string | null;
  house_number: string | null;
  addition: string | null;
  postal_code: string | null;
  city: string | null;
  notes: string | null;
  time_window_start: string | null;
  time_window_end: string | null;
  /** Het model twijfelt over (een deel van) dit adres, bijv. slecht leesbaar handschrift. */
  uncertain: boolean;
}

export interface ScanResult {
  addresses: ScannedAddress[];
  /** Regels die op een adres leken maar niet leesbaar waren. */
  unreadable_lines: string[];
}

const clean = (v: string | null | undefined) => {
  const t = (v ?? '').replace(/\s+/g, ' ').trim();
  return t && !/^(null|onbekend|n\/a|-)$/i.test(t) ? t : undefined;
};

const hhmm = (v: string | null) => {
  const t = clean(v)?.replace('.', ':');
  if (!t) return undefined;
  const padded = t.padStart(5, '0');
  return parseHHMM(padded) !== undefined ? padded : undefined;
};

/** Zet gescande adressen om naar ParsedAddress (gestructureerde velden gaan vóór de vrije tekst). */
export function scannedToParsed(items: ScannedAddress[], defaultCountry = 'NL'): ParsedAddress[] {
  const out: ParsedAddress[] = [];
  for (const it of items) {
    const raw = clean(it.raw_text) ?? [it.street, it.house_number, it.postal_code, it.city].map(clean).filter(Boolean).join(' ');
    if (!raw) continue;
    const base = parseAddressLine(raw, { defaultCountry });
    const street = clean(it.street);
    const num = clean(it.house_number);
    const numMatch = num ? /^(\d{1,5})\s*[-/]?\s*([A-Za-z0-9]{0,4})$/.exec(num) : null;
    const a: ParsedAddress = {
      ...base,
      street: street ?? base.street,
      houseNumber: numMatch ? numMatch[1] : base.houseNumber,
      houseNumberAddition: (clean(it.addition) ?? (numMatch?.[2] || undefined) ?? base.houseNumberAddition)?.toUpperCase(),
      postalCode: normalizePostalCode(clean(it.postal_code)) ?? base.postalCode,
      city: clean(it.city) ?? base.city,
      notes: [base.notes, clean(it.notes)].filter(Boolean).join(' / ') || undefined,
      timeWindowStart: hhmm(it.time_window_start) ?? base.timeWindowStart,
      timeWindowEnd: hhmm(it.time_window_end) ?? base.timeWindowEnd,
      needsReview: it.uncertain || undefined,
    };
    out.push(a);
  }
  return out;
}

/** Instructie voor het vision-model. Bewust streng: niets verzinnen, twijfel markeren. */
export const SCAN_INSTRUCTIONS = `Je leest een foto van een rittenlijst / afleverlijst van een pakketbezorger (meestal Nederlands of Belgisch).
Haal ALLE afleveradressen eruit, in de volgorde waarin ze op de lijst staan.

Regels:
- Neem alleen over wat er werkelijk staat. Verzin of "verbeter" geen straatnamen, huisnummers, postcodes of plaatsen.
- Laat een veld null als het niet op de foto staat (bijv. geen postcode vermeld).
- Zet uncertain op true als je een deel van het adres niet zeker kunt lezen (handschrift, vlek, afgesneden).
- Neem klantnamen niet op in het adres. Zet bezorginstructies (bijv. "achterom", "bij buren 12", "bellen") in notes.
- Tijdvensters (bijv. "9-12", "na 14:00") als HH:MM in time_window_start/time_window_end.
- Sla kopteksten, totalen, barcodes, afzender- en depotadressen over.
- Regels die op een adres lijken maar onleesbaar zijn: zet de leesbare tekst in unreadable_lines.
- raw_text is de adresregel zoals hij op de lijst staat (zonder klantnaam).`;
