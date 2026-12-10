import { describe, expect, it } from 'vitest';
import { findDuplicates, scannedToParsed, validateAddress, type ScannedAddress } from '../src';

const item = (p: Partial<ScannedAddress>): ScannedAddress => ({
  raw_text: '', street: null, house_number: null, addition: null, postal_code: null, city: null, notes: null, time_window_start: null, time_window_end: null, uncertain: false, ...p,
});

describe('rittenlijst scannen', () => {
  it('zet gestructureerde scanresultaten om naar adressen', () => {
    const out = scannedToParsed([
      item({ raw_text: 'Damrak 1, 1012 LG Amsterdam', street: 'Damrak', house_number: '1', postal_code: '1012lg', city: 'Amsterdam', notes: 'achterom' }),
      item({ raw_text: 'Kerkstr 10a Haarlem 9-12', street: 'Kerkstraat', house_number: '10a', city: 'Haarlem', time_window_start: '9:00', time_window_end: '12.00' }),
      item({ raw_text: 'Coolsingel 4?, Rotterdam', street: 'Coolsingel', house_number: '4', city: 'Rotterdam', uncertain: true }),
      item({ raw_text: '   ', street: null }),
    ]);
    expect(out).toHaveLength(3);
    expect(out[0]).toMatchObject({ street: 'Damrak', houseNumber: '1', postalCode: '1012 LG', city: 'Amsterdam', notes: 'achterom' });
    expect(out[1]).toMatchObject({ street: 'Kerkstraat', houseNumber: '10', houseNumberAddition: 'A', city: 'Haarlem', timeWindowStart: '09:00', timeWindowEnd: '12:00' });
    expect(out[2].needsReview).toBe(true);
    expect(validateAddress(out[2]).map((i) => i.code)).toContain('scan_uncertain');
    expect(validateAddress(out[0])).toEqual([]);
  });

  it('valt terug op de parser als het model alleen tekst teruggeeft', () => {
    const [a] = scannedToParsed([item({ raw_text: 'Prinsengracht 263, 1016 GV Amsterdam' })]);
    expect(a).toMatchObject({ street: 'Prinsengracht', houseNumber: '263', postalCode: '1016 GV', city: 'Amsterdam' });
  });

  it('dubbele adressen op meerdere pagina\'s worden herkend', () => {
    const out = scannedToParsed([
      item({ raw_text: 'Damrak 1, 1012 LG Amsterdam' }),
      item({ raw_text: 'Damrak 1 1012LG Amsterdam' }),
    ]);
    expect(findDuplicates(out)).toHaveLength(1);
  });
});
