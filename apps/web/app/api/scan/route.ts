import { scannedToParsed } from '@swiftroute/core';
import { z } from 'zod';
import { rateLimit, requireUser } from '@/lib/server/auth';
import { scanRouteList, ScanError } from '@/lib/server/scan';

export const maxDuration = 120;

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // limiet van de Claude API per afbeelding
const request = z.object({
  images: z
    .array(z.object({ mediaType: z.enum(['image/jpeg', 'image/png', 'image/webp']), data: z.string().min(100).regex(/^[A-Za-z0-9+/=]+$/) }))
    .min(1)
    .max(6),
});

/** Foto's van een papieren rittenlijst → adressen (ter controle in de app, daarna geocoderen en plannen). */
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const limited = rateLimit(`scan:${auth.userId}`, 10);
  if (limited) return limited;
  const parsed = request.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Ongeldige foto’s (max. 6 JPEG/PNG/WebP).' }, { status: 400 });
  if (parsed.data.images.some((i) => (i.data.length * 3) / 4 > MAX_IMAGE_BYTES)) {
    return Response.json({ error: 'Een foto is te groot (max. 5 MB).' }, { status: 413 });
  }
  try {
    const result = await scanRouteList(parsed.data.images);
    return Response.json({ addresses: scannedToParsed(result.addresses), unreadable: result.unreadable_lines });
  } catch (e) {
    if (e instanceof ScanError) return Response.json({ error: e.message }, { status: e.status });
    return Response.json({ error: 'Scannen mislukt.' }, { status: 500 });
  }
}
