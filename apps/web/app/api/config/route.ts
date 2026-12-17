import { services } from '@/lib/server/providers';

export const dynamic = 'force-dynamic';

/** Publieke (niet-geheime) informatie over de actieve configuratie — voor waarschuwingen in de UI. */
export async function GET() {
  const { geocoder, routing, navRouting, configError, admin } = services();
  return Response.json({
    geocoder: geocoder.name,
    routing: routing.name,
    mockGeocoder: geocoder.isMock,
    mockRouting: routing.isMock,
    trafficAware: routing.trafficAware,
    /** Navigatierit met live verkeer (files vermijden). */
    navTraffic: navRouting.trafficAware,
    sharedGeocodeCache: !!admin,
    orTools: !!process.env.OPTIMIZER_SERVICE_URL,
    assistantLlm: !!process.env.ANTHROPIC_API_KEY,
    photoScan: !!process.env.ANTHROPIC_API_KEY,
    configError: configError ?? null,
  });
}
