import { rateLimit, requireUser } from '@/lib/server/auth';
import { services } from '@/lib/server/providers';

/** Autocomplete: adressuggesties terwijl je typt. GET /api/suggest?q=damrak%201&lat=52.37&lng=4.9 */
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const limited = rateLimit(`suggest:${auth.userId}`, 240);
  if (limited) return limited;
  const url = new URL(req.url);
  const q = (url.searchParams.get('q') ?? '').slice(0, 120);
  const lat = Number(url.searchParams.get('lat')), lng = Number(url.searchParams.get('lng'));
  const near = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0) ? { lat, lng } : undefined;
  const { geocoder } = services();
  if (!geocoder.suggest) return Response.json({ suggestions: [], supported: false });
  try {
    return Response.json({ suggestions: await geocoder.suggest(q, { near }), supported: true }, { headers: { 'Cache-Control': 'private, max-age=60' } });
  } catch {
    return Response.json({ error: 'Adressuggesties niet beschikbaar.' }, { status: 502 });
  }
}
