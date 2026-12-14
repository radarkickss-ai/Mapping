import { batchGeocode, type ParsedAddress } from '@swiftroute/core';
import { rateLimit, requireUser } from '@/lib/server/auth';
import { services } from '@/lib/server/providers';
import { geocodeRequest } from '@/lib/server/schemas';

export const maxDuration = 120;

export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const limited = rateLimit(`geocode:${auth.userId}`, 20);
  if (limited) return limited;
  const parsed = geocodeRequest.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Ongeldige invoer.', details: parsed.error.flatten() }, { status: 400 });
  const { geocoder, geoCache } = services();
  try {
    const { results, stats } = await batchGeocode(geocoder, parsed.data.addresses as ParsedAddress[], { cache: geoCache, concurrency: 4, near: parsed.data.near });
    if (stats.errors > 0 && stats.errors === stats.total - stats.cacheHits) {
      return Response.json({ error: `Geocoder (${geocoder.name}) is niet bereikbaar. Probeer het zo opnieuw.` }, { status: 502 });
    }
    return Response.json({ results, stats, provider: geocoder.name, mock: geocoder.isMock });
  } catch (e) {
    return Response.json({ error: `Geocoderen mislukt: ${(e as Error).message}` }, { status: 502 });
  }
}
