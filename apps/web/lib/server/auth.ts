import 'server-only';
import { createClient } from '@supabase/supabase-js';

export type AuthResult = { ok: true; userId: string } | { ok: false; response: Response };

/**
 * Controleer de Supabase-sessie (Bearer-token). Zonder Supabase-configuratie (lokale/mockmodus)
 * zijn de API's alleen bedoeld voor lokale ontwikkeling en wordt een lokale gebruiker aangenomen.
 */
export async function requireUser(req: Request): Promise<AuthResult> {
  // Zonder login (persoonlijk gebruik): elke bezoeker mag de plan-API gebruiken; begrenzing per IP-adres.
  if (process.env.NEXT_PUBLIC_AUTH_MODE === 'none') {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || req.headers.get('x-real-ip') || 'onbekend';
    return { ok: true, userId: `anon:${ip}` };
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) {
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_LOCAL_MODE !== 'true') {
      return { ok: false, response: Response.json({ error: 'Server is niet geconfigureerd (Supabase ontbreekt).' }, { status: 503 }) };
    }
    return { ok: true, userId: 'local-user' };
  }
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return { ok: false, response: Response.json({ error: 'Niet ingelogd.' }, { status: 401 }) };
  const sb = createClient(url, anon, { auth: { persistSession: false } });
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) return { ok: false, response: Response.json({ error: 'Sessie verlopen. Log opnieuw in.' }, { status: 401 }) };
  return { ok: true, userId: data.user.id };
}

const buckets = new Map<string, { tokens: number; at: number }>();

/** Eenvoudige token-bucket per gebruiker+endpoint, om kosten van externe API's te beperken. */
export function rateLimit(key: string, perMinute: number): Response | null {
  const now = Date.now();
  const b = buckets.get(key) ?? { tokens: perMinute, at: now };
  b.tokens = Math.min(perMinute, b.tokens + ((now - b.at) / 60000) * perMinute);
  b.at = now;
  if (b.tokens < 1) {
    buckets.set(key, b);
    return Response.json({ error: 'Te veel verzoeken. Probeer het over een minuut opnieuw.' }, { status: 429 });
  }
  b.tokens -= 1;
  buckets.set(key, b);
  return null;
}
