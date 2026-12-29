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
  const { routing, navRouting } = services();
  const opts = { steps: parsed.data.steps, prefer: parsed.data.prefer, heading: parsed.data.heading };
  try {
    // Rit naar één stop: met live verkeer (TomTom) als dat is ingesteld; valt terug op de gewone provider.
    const geo = await navRouting.route(parsed.data.points, opts).catch((e) => {
      if (navRouting === routing) throw e;
      console.error(`Verkeersroute mislukt, terugval op ${routing.name}: ${(e as Error).message}`);
      return routing.route(parsed.data.points, opts);
    });
    return Response.json({ ...geo, provider: geo.trafficAware ? navRouting.name : routing.name, mock: routing.isMock, trafficAware: !!geo.trafficAware || routing.trafficAware });
  } catch (e) {
    return Response.json({ error: `Route ophalen mislukt: ${(e as Error).message}` }, { status: 502 });
  }
}
