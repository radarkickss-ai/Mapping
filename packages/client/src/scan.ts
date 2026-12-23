import type { ParsedAddress } from '@swiftroute/core';

export type ScanImage = { mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string };
export type ScanReply = { addresses: ParsedAddress[]; unreadable: string[] };

/** Zoveel foto's (pagina's) mag je in één keer scannen. */
export const MAX_SCAN_PHOTOS = 20;
/** Per verzoek: max. foto's en max. grootte (base64-tekens), ruim onder de uploadlimiet van de server (±4,5 MB). */
const PER_BATCH = 3;
const BATCH_CHARS = 3_200_000;
const PARALLEL = 2;

/** Foto's in groepjes verdelen die elk binnen de uploadlimiet blijven. */
export function scanBatches<T extends { data: string }>(images: T[]): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let size = 0;
  for (const img of images) {
    if (cur.length && (cur.length >= PER_BATCH || size + img.data.length > BATCH_CHARS)) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(img);
    size += img.data.length;
  }
  if (cur.length) out.push(cur);
  return out;
}

const key = (a: ParsedAddress) =>
  (a.postalCode && a.houseNumber
    ? `${a.postalCode}|${a.houseNumber}|${a.houseNumberAddition ?? ''}`
    : a.raw
  ).toLowerCase().replace(/[\s.,'’-]+/g, '');

/**
 * Veel foto's scannen: in groepjes naar de server (max. 2 tegelijk), daarna samenvoegen in de volgorde van de foto's.
 * Een adres dat op twee foto's staat (overlappende foto's) komt er één keer in.
 */
export async function scanInBatches(
  images: ScanImage[],
  scanOne: (batch: ScanImage[]) => Promise<ScanReply>,
  onProgress?: (donePhotos: number, totalPhotos: number) => void,
): Promise<ScanReply> {
  const batches = scanBatches(images.slice(0, MAX_SCAN_PHOTOS));
  const results: ScanReply[] = new Array(batches.length);
  let done = 0;
  let next = 0;
  onProgress?.(0, Math.min(images.length, MAX_SCAN_PHOTOS));
  const worker = async () => {
    while (next < batches.length) {
      const i = next++;
      results[i] = await scanOne(batches[i]);
      done += batches[i].length;
      onProgress?.(done, Math.min(images.length, MAX_SCAN_PHOTOS));
    }
  };
  // Eerste groep alleen (zodat bijv. een scan-code maar één keer gevraagd wordt), daarna parallel.
  if (batches.length) {
    results[0] = await scanOne(batches[0]);
    done = batches[0].length;
    next = 1;
    onProgress?.(done, Math.min(images.length, MAX_SCAN_PHOTOS));
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  const seen = new Set<string>();
  const addresses: ParsedAddress[] = [];
  for (const r of results) {
    for (const a of r.addresses) {
      const k = key(a);
      if (seen.has(k)) continue;
      seen.add(k);
      addresses.push(a);
    }
  }
  return { addresses, unreadable: results.flatMap((r) => r.unreadable) };
}
