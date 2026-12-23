import { describe, expect, it } from 'vitest';
import type { ParsedAddress } from '@swiftroute/core';
import { scanBatches, scanInBatches } from '../src/scan';

const img = (n: number) => ({ mediaType: 'image/jpeg' as const, data: 'x'.repeat(n) });

describe('rittenlijst in groepjes scannen', () => {
  it('max. 3 foto’s en ±3,2 MB per groep', () => {
    expect(scanBatches([img(10), img(10), img(10), img(10)]).map((b) => b.length)).toEqual([3, 1]);
    expect(scanBatches([img(2_000_000), img(2_000_000), img(10)]).map((b) => b.length)).toEqual([1, 2]);
  });

  it('voegt samen in fotovolgorde en haalt dubbele adressen weg', async () => {
    const photos = Array.from({ length: 7 }, (_, i) => ({ mediaType: 'image/jpeg' as const, data: String(i) }));
    const progress: number[] = [];
    const r = await scanInBatches(
      photos,
      async (batch) => {
        await new Promise((res) => setTimeout(res, batch[0].data === '0' ? 5 : 1));
        return {
          addresses: batch.map((b) => ({ raw: `Straat ${b.data}`, street: 'Straat', houseNumber: b.data, postalCode: '1012AB' }) as ParsedAddress)
            .concat(batch[0].data === '3' ? [{ raw: 'straat 0, 1012 AB', street: 'Straat', houseNumber: '0', postalCode: '1012AB' } as ParsedAddress] : []),
          unreadable: batch[0].data === '6' ? ['vlek'] : [],
        };
      },
      (d) => progress.push(d),
    );
    expect(r.addresses.map((a) => a.houseNumber)).toEqual(['0', '1', '2', '3', '4', '5', '6']);
    expect(r.unreadable).toEqual(['vlek']);
    expect(progress.at(-1)).toBe(7);
  });
});
