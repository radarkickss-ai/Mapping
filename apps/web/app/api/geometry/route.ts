import { rateLimit, requireUser } from '@/lib/server/auth';
import { services } from '@/lib/server/providers';
import { geometryRequest } from '@/lib/server/schemas';

/** Rijroute + instructies voor één rit (geïntegreerde navigatie). */
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const limited = rateLimit(`geometry:${auth.userId}`, 60);
  if (limited) return limited;
  const parsed = geometryRequest.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Ongeldige invoer.' }, { status: 400 });
  const { routing } = services();
  try {
    const geo = await routing.route(parsed.data.points, { steps: parsed.data.steps });
    return Response.json({ ...geo, provider: routing.name, mock: routing.isMock });
  } catch (e) {
    return Response.json({ error: `Route ophalen mislukt: ${(e as Error).message}` }, { status: 502 });
  }
}
