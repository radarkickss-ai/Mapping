import type { SupabaseClient } from '@supabase/supabase-js';
import type { Stop } from '@swiftroute/core';

export const PROOF_BUCKET = 'proofs';
const STORAGE_PREFIX = `storage://${PROOF_BUCKET}/`;

/** Staat de afleverfoto alleen nog op dit apparaat (data-URL of lokaal bestand)? */
export function isLocalPhoto(uri?: string): uri is string {
  return !!uri && !uri.startsWith(STORAGE_PREFIX);
}

/** Lees een lokale foto als bytes. Werkt met data-URL's (web) en file://-URI's (iOS). */
export async function readLocalFile(uri: string): Promise<ArrayBuffer> {
  const res = await fetch(uri);
  if (!res.ok && !uri.startsWith('data:')) throw new Error(`Foto niet leesbaar (${res.status})`);
  return res.arrayBuffer();
}

/**
 * Upload een lokaal bewaarde afleverfoto naar de privé-bucket (map = gebruikers-id, zie RLS-policy).
 * Geeft de nieuwe storage://-URI terug.
 */
export async function uploadProofPhoto(sb: SupabaseClient, stop: Pick<Stop, 'id'>, localUri: string, read = readLocalFile): Promise<string> {
  const { data } = await sb.auth.getSession();
  const uid = data.session?.user.id;
  if (!uid) throw new Error('Niet ingelogd');
  const body = await read(localUri);
  const path = `${uid}/${stop.id}-${Date.now()}.jpg`;
  const { error } = await sb.storage.from(PROOF_BUCKET).upload(path, body, { contentType: 'image/jpeg', upsert: false });
  if (error) throw new Error(error.message);
  return `${STORAGE_PREFIX}${path}`;
}

/** Toonbare URL voor een afleverfoto: tijdelijk ondertekende URL voor geüploade foto's, anders de lokale URI. */
export async function resolveProofUrl(sb: SupabaseClient | null, uri?: string): Promise<string | undefined> {
  if (!uri) return undefined;
  if (!uri.startsWith(STORAGE_PREFIX)) return uri;
  if (!sb) return undefined;
  const { data, error } = await sb.storage.from(PROOF_BUCKET).createSignedUrl(uri.slice(STORAGE_PREFIX.length), 3600);
  return error ? undefined : data.signedUrl;
}
