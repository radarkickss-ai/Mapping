import type { Route } from '@swiftroute/core';
import { rateLimit, requireUser } from '@/lib/server/auth';
import { optimizeWithProviders } from '@/lib/server/optimize';
import { optimizeRequest } from '@/lib/server/schemas';

export const maxDuration = 60;

/** Route-optimalisatie draait server-side: zware berekeningen en API-sleutels blijven van de telefoon af. */
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const limited = rateLimit(`optimize:${auth.userId}`, 30);
  if (limited) return limited;
  const parsed = optimizeRequest.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Ongeldige route.', details: parsed.error.flatten() }, { status: 400 });
  const { route, options } = parsed.data;
  const plannable = route.stops.filter((s) => s.lat !== undefined && s.geocodeStatus !== 'failed');
  if (plannable.length === 0) return Response.json({ error: 'Er zijn geen gegeocodeerde stops om te plannen.' }, { status: 422 });
  try {
    const result = await optimizeWithProviders(route as unknown as Route, {
      reoptimize: options.reoptimize,
      origin: options.origin,
      departure: options.departure ? new Date(options.departure) : undefined,
      geometry: options.geometry,
    });
    return Response.json(result);
  } catch (e) {
    return Response.json({ error: `Optimalisatie mislukt: ${(e as Error).message}` }, { status: 502 });
  }
}
