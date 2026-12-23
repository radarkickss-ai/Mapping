/**
 * Filekleuren (TomTom Traffic Flow) als kaarttegels, via de server zodat TOMTOM_API_KEY geheim blijft.
 * Alleen wegen mét vertraging krijgen kleur (oranje/rood), zoals Apple Kaarten.
 * GET /api/traffic/{z}/{x}/{y}?night=1
 */

// Alleen Nederland en België (ruim): voorkomt misbruik van de sleutel.
const BBOX = { west: 2.3, east: 7.4, south: 49.4, north: 53.7 };

/** 1×1 doorzichtige PNG voor tegels buiten het gebied. */
const EMPTY = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

function tileBounds(z: number, x: number, y: number) {
  const n = 2 ** z;
  const lon = (i: number) => (i / n) * 360 - 180;
  const lat = (j: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * j) / n))) * 180) / Math.PI;
  return { west: lon(x), east: lon(x + 1), north: lat(y), south: lat(y + 1) };
}

export async function GET(req: Request, ctx: { params: Promise<{ z: string; x: string; y: string }> }) {
  const key = process.env.TOMTOM_API_KEY;
  if (!key) return new Response('Live verkeer niet ingesteld.', { status: 404 });
  const p = await ctx.params;
  const [z, x] = [Number(p.z), Number(p.x)];
  const y = Number(p.y.replace(/\.png$/, ''));
  if (![z, x, y].every(Number.isInteger) || z < 8 || z > 18 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) {
    return new Response('Ongeldige tegel.', { status: 400 });
  }
  const b = tileBounds(z, x, y);
  if (b.east < BBOX.west || b.west > BBOX.east || b.north < BBOX.south || b.south > BBOX.north) {
    return new Response(EMPTY, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' } });
  }
  const night = new URL(req.url).searchParams.get('night') === '1';
  // Eerst alleen wegen met vertraging (relative-delay); valt TomTom daarover, dan de standaard verkeersstijl.
  const styles = ['relative-delay', night ? 'relative0-dark' : 'relative0'];
  try {
    for (const style of styles) {
      const url = `https://api.tomtom.com/traffic/map/4/tile/flow/${style}/${z}/${x}/${y}.png?key=${encodeURIComponent(key)}&tileSize=256&thickness=3`;
      const r = await fetch(url, { cache: 'no-store' });
      if (r.status === 403 || r.status === 429) return new Response('Verkeer niet beschikbaar.', { status: 502 });
      if (!r.ok) continue;
      return new Response(await r.arrayBuffer(), {
        headers: {
          'Content-Type': 'image/png',
          // Verkeer verandert snel: 1 minuut in de browser, 2 minuten gedeeld op de server (scheelt TomTom-tegoed).
          'Cache-Control': 'public, max-age=60, s-maxage=120, stale-while-revalidate=60',
          'X-Traffic-Style': style,
        },
      });
    }
    return new Response('Verkeer niet beschikbaar.', { status: 502 });
  } catch {
    return new Response('Verkeer niet beschikbaar.', { status: 502 });
  }
}
