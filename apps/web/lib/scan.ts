'use client';
import { api } from './api';

export type ScanImage = { mediaType: 'image/jpeg'; data: string };

/** Foto verkleinen (max. 2000 px, scherp genoeg voor tekst) en als JPEG-base64 teruggeven. */
export async function toJpegBase64(file: File, max = 2000): Promise<ScanImage & { preview: string }> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', 0.85);
  return { mediaType: 'image/jpeg', data: url.split(',')[1], preview: url };
}

const KEY = 'sr-scan-code';

/** Adressen uitlezen; vraagt eenmalig de scan-code (SCAN_ACCESS_CODE) en onthoudt die op dit apparaat. */
export async function scanImages(images: ScanImage[]) {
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
