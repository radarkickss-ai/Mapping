import { parseOverpassCameras, type SpeedCamera } from '@swiftroute/core';

/**
 * Vaste flitsers en trajectcontroles uit OpenStreetMap (via Overpass), per tegel van 0,25°.
 * GET /api/cameras?t=52.25,4.75 → { cameras: SpeedCamera[] }. Een dag bewaard (server + CDN).
 */

const BBOX = { west: 2.25, east: 7.5, south: 49.25, north: 53.75 }; // NL + BE (ruim)
const OVERPASS = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
const DAY = 24 * 60 * 60 * 1000;
const cache = new Map<string, { at: number; cameras: SpeedCamera[] }>();

export async function GET(req: Request) {
  const t = new URL(req.url).searchParams.get('t') ?? '';
  const m = /^(\d{2}\.\d{2}),(-?\d{1,2}\.\d{2})$/.exec(t);
  const s = m ? Number(m[1]) : NaN, w = m ? Number(m[2]) : NaN;
  if (!m || (s * 4) % 1 !== 0 || (w * 4) % 1 !== 0) return Response.json({ error: 'Ongeldige tegel.' }, { status: 400 });
  if (s < BBOX.south || s > BBOX.north || w < BBOX.west || w > BBOX.east) return Response.json({ cameras: [] }, { headers: { 'Cache-Control': 'public, s-maxage=86400' } });

  const hit = cache.get(t);
  if (hit && Date.now() - hit.at < DAY) return reply(hit.cameras);

  const bbox = `${s},${w},${s + 0.25},${w + 0.25}`;
  const query = `[out:json][timeout:25];(node["highway"="speed_camera"](${bbox});relation["type"="enforcement"]["enforcement"~"^(maxspeed|average_speed)$"](${bbox}););out body;>;out skel qt;`;
  try {
    const res = await fetch(OVERPASS, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'SwiftRoute/1.0 (route-app)' },
      body: new URLSearchParams({ data: query }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`Overpass ${res.status}`);
    const cameras = parseOverpassCameras(await res.json());
    cache.set(t, { at: Date.now(), cameras });
    return reply(cameras);
  } catch (e) {
    if (hit) return reply(hit.cameras); // liever oude gegevens dan niets
    return Response.json({ error: `Flitsers niet beschikbaar: ${(e as Error).message}`, cameras: [] }, { status: 502 });
  }
}

const reply = (cameras: SpeedCamera[]) =>
  Response.json({ cameras }, { headers: { 'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400' } });
