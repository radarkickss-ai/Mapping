import { describe, expect, it } from 'vitest';
import { dedupeAddresses, findDuplicates, formatAddress, parseAddressLine, parseCsv, parseCsvAddresses, rowsToAddresses, splitAddressText, validateAddress } from '../src';

describe('adresparser', () => {
  it.each([
    ['Straatnaam 10, 1012 AB Amsterdam', { street: 'Straatnaam', houseNumber: '10', postalCode: '1012 AB', city: 'Amsterdam' }],
    ['Straatnaam 20, 3011 AA Rotterdam', { street: 'Straatnaam', houseNumber: '20', postalCode: '3011 AA', city: 'Rotterdam' }],
    ['Straatnaam 30, 3511 CE Utrecht', { street: 'Straatnaam', houseNumber: '30', postalCode: '3511 CE', city: 'Utrecht' }],
    ['Kerkstraat 10A 1017GB AMSTERDAM', { street: 'Kerkstraat', houseNumber: '10', houseNumberAddition: 'A', postalCode: '1017 GB', city: 'Amsterdam' }],
    ['Eerste Jan Steenstraat 12-2, 1072 NE Amsterdam', { street: 'Eerste Jan Steenstraat', houseNumber: '12', houseNumberAddition: '2', postalCode: '1072 NE' }],
    ['Kerkstr. 5, Haarlem', { street: 'Kerkstraat', houseNumber: '5', city: 'Haarlem' }],
    ['Laan 1940-1945 12, 3818 AA Amersfoort', { street: 'Laan 1940-1945', houseNumber: '12', postalCode: '3818 AA' }],
    ['1012AB 10', { postalCode: '1012 AB', houseNumber: '10' }],
    ['Damrak 1 hs, 1012 LG Amsterdam, Nederland', { street: 'Damrak', houseNumber: '1', houseNumberAddition: 'HS', city: 'Amsterdam', country: 'NL' }],
  ])('parseert "%s"', (line, expected) => {
    expect(parseAddressLine(line)).toMatchObject(expected);
  });

  it('herkent notities en tijdvensters', () => {
    const a = parseAddressLine('Damrak 1, 1012 LG Amsterdam [09:00-12:00] | Bel aan bij de buren');
    expect(a).toMatchObject({ street: 'Damrak', houseNumber: '1', timeWindowStart: '09:00', timeWindowEnd: '12:00', notes: 'Bel aan bij de buren', city: 'Amsterdam' });
  });

  it('herkent Belgische adressen', () => {
    expect(parseAddressLine('Meir 50, 2000 Antwerpen, België')).toMatchObject({ street: 'Meir', houseNumber: '50', postalCode: '2000', city: 'Antwerpen', country: 'BE' });
  });

  it('valideert onvolledige adressen', () => {
    expect(validateAddress(parseAddressLine('Kerkstraat, Amsterdam')).map((i) => i.code)).toContain('missing_house_number');
    expect(validateAddress(parseAddressLine('Kerkstraat 10')).map((i) => i.code)).toContain('missing_postal_code_and_city');
    expect(validateAddress(parseAddressLine('Kerkstraat 10, 1012 AB Amsterdam'))).toEqual([]);
    expect(validateAddress(parseAddressLine('!!!')).map((i) => i.code)).toEqual(['unparseable']);
    expect(validateAddress({ ...parseAddressLine('Kerkstraat 10, 1012 AB Amsterdam'), timeWindowStart: '12:00', timeWindowEnd: '09:00' }).map((i) => i.code)).toContain('invalid_time_window');
  });

  it('formatteert adressen', () => {
    expect(formatAddress(parseAddressLine('kerkstraat 10a 1017gb amsterdam'))).toBe('kerkstraat 10A, 1017 GB Amsterdam');
  });

  it('verwerkt 100 geplakte adressen en samengevoegde regels', () => {
    const text = Array.from({ length: 100 }, (_, i) => `${i + 1}. Kerkstraat ${i + 1}, 1017 GB Amsterdam`).join('\n');
    const lines = splitAddressText(text);
    expect(lines).toHaveLength(100);
    expect(parseAddressLine(lines[41])).toMatchObject({ houseNumber: '42', postalCode: '1017 GB' });
    expect(splitAddressText('Damrak 1\n1012 LG Amsterdam\nDamrak 2, 1012 LG Amsterdam')).toEqual(['Damrak 1, 1012 LG Amsterdam', 'Damrak 2, 1012 LG Amsterdam']);
  });
});

describe('CSV/Excel-import', () => {
  it('parseert CSV met puntkomma en quotes', () => {
    const rows = parseCsv('adres;notitie\n"Damrak 1, 1012 LG Amsterdam";"Bel 2x; achterom"\n');
    expect(rows).toEqual([['adres', 'notitie'], ['Damrak 1, 1012 LG Amsterdam', 'Bel 2x; achterom']]);
  });

  it('mapt gestructureerde kolommen', () => {
    const csv = 'Straat,Huisnummer,Toevoeging,Postcode,Plaats,Opmerking,Van,Tot\nKerkstraat,10,a,1017gb,Amsterdam,Achterom,9:00,12:00\nDamrak,1,,1012 LG,Amsterdam,,,\n';
    const out = parseCsvAddresses(csv);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ street: 'Kerkstraat', houseNumber: '10', houseNumberAddition: 'A', postalCode: '1017 GB', city: 'Amsterdam', notes: 'Achterom', timeWindowStart: '09:00', timeWindowEnd: '12:00' });
    expect(out[1]).toMatchObject({ street: 'Damrak', houseNumber: '1', postalCode: '1012 LG' });
  });

  it('werkt zonder kopregel (Excel-rijen)', () => {
    const out = rowsToAddresses([['Kerkstraat 10', '1017 GB', 'Amsterdam'], [null, null, null], ['Damrak 1', 1012, 'LG Amsterdam']]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ street: 'Kerkstraat', houseNumber: '10', postalCode: '1017 GB', city: 'Amsterdam' });
  });
});

describe('dubbele adressen', () => {
  it('herkent duplicaten in verschillende schrijfwijzen', () => {
    const list = [
      'Kerkstraat 10, 1017 GB Amsterdam',
      'kerkstraat 10, 1017GB amsterdam',
      'Damrak 1, 1012 LG Amsterdam',
      'Kerkstraat 10, Amsterdam',
      'Kerkstraat 10A, 1017 GB Amsterdam',
    ].map((l) => parseAddressLine(l));
    const groups = findDuplicates(list);
    expect(groups).toHaveLength(1);
    expect(groups[0].indices).toEqual([0, 1, 3]);
    const { unique, removed } = dedupeAddresses(list);
    expect(removed).toBe(2);
    expect(unique).toHaveLength(3);
  });
});
