'use client';
import { MAX_SCAN_PHOTOS, scanInBatches } from '@swiftroute/client';
import { api } from './api';

export { MAX_SCAN_PHOTOS };

export type { ScanImage } from '@swiftroute/client';
import type { ScanImage } from '@swiftroute/client';

/** Foto verkleinen (max. 1800 px, scherp genoeg voor tekst) en als JPEG-base64 teruggeven. */
export async function toJpegBase64(file: File, max = 1800): Promise<{ mediaType: 'image/jpeg'; data: string; preview: string }> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', 0.8);
  return { mediaType: 'image/jpeg', data: url.split(',')[1], preview: url };
}

const KEY = 'sr-scan-code';

/** Eén groepje foto's; vraagt eenmalig de scan-code (SCAN_ACCESS_CODE) en onthoudt die op dit apparaat. */
async function scanOne(images: ScanImage[]) {
  try {
    return await api.scan(images, localStorage.getItem(KEY) ?? undefined);
  } catch (e) {
    if ((e as { status?: number }).status !== 401) throw e;
    const code = window.prompt('Voer je scan-code in (eenmalig op dit apparaat):')?.trim();
    if (!code) throw new Error('Scannen geannuleerd: scan-code nodig.');
    const r = await api.scan(images, code);
    localStorage.setItem(KEY, code);
    return r;
  }
}

/** Adressen uitlezen uit max. 20 foto's (in groepjes, zodat de upload niet te groot wordt). */
export function scanImages(images: ScanImage[], onProgress?: (done: number, total: number) => void) {
  return scanInBatches(images, scanOne, onProgress);
}
