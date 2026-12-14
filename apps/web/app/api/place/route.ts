import { rateLimit, requireUser } from '@/lib/server/auth';
import { services } from '@/lib/server/providers';

/** Volledig adres + coördinaten bij een gekozen suggestie. GET /api/place?id=adr-... */
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const limited = rateLimit(`place:${auth.userId}`, 120);
  if (limited) return limited;
  const id = (new URL(req.url).searchParams.get('id') ?? '').slice(0, 200);
  const { geocoder } = services();
  if (!geocoder.place || !id) return Response.json({ error: 'Onbekend adres.' }, { status: 400 });
  try {
    const result = await geocoder.place(id);
    if (result.status === 'failed') return Response.json({ error: 'Adres niet gevonden.' }, { status: 404 });
    return Response.json({ result });
  } catch {
    return Response.json({ error: 'Adres ophalen mislukt.' }, { status: 502 });
  }
}
