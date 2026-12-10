import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { SCAN_INSTRUCTIONS, type ScanResult } from '@swiftroute/core';
import { z } from 'zod/v4';

const ScannedAddress = z.object({
  raw_text: z.string(),
  street: z.string().nullable(),
  house_number: z.string().nullable(),
  addition: z.string().nullable(),
  postal_code: z.string().nullable(),
  city: z.string().nullable(),
  notes: z.string().nullable(),
  time_window_start: z.string().nullable(),
  time_window_end: z.string().nullable(),
  uncertain: z.boolean(),
});
const ScanSchema = z.object({ addresses: z.array(ScannedAddress), unreadable_lines: z.array(z.string()) });

export type ScanImage = { mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string };

export class ScanError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

/**
 * Lees adressen uit foto's van een rittenlijst met Claude (vision + gestructureerde output).
 * Alle pagina's gaan in één verzoek, zodat de volgorde over pagina's heen behouden blijft.
 */
export async function scanRouteList(images: ScanImage[]): Promise<ScanResult> {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new ScanError('Foto-scan is niet geconfigureerd op de server (ANTHROPIC_API_KEY ontbreekt). Plak de adressen als tekst of importeer een bestand.', 503);
  }
  const client = new Anthropic();
  try {
    const response = await client.messages.parse({
      model: process.env.ANTHROPIC_SCAN_MODEL ?? process.env.ANTHROPIC_MODEL ?? 'claude-opus-5-5',
      max_tokens: 16000,
      system: SCAN_INSTRUCTIONS,
      messages: [
        {
          role: 'user',
          content: [
            ...images.flatMap((img, i) => [
              { type: 'text' as const, text: `Pagina ${i + 1} van ${images.length}:` },
              { type: 'image' as const, source: { type: 'base64' as const, media_type: img.mediaType, data: img.data } },
            ]),
            { type: 'text' as const, text: 'Lees alle afleveradressen van deze rittenlijst uit, in volgorde over alle pagina’s.' },
          ],
        },
      ],
      output_config: { format: zodOutputFormat(ScanSchema) },
    });
    if (response.stop_reason === 'refusal') throw new ScanError('De foto kon niet worden verwerkt.', 422);
    if (response.stop_reason === 'max_tokens') throw new ScanError('De lijst is te lang voor één scan. Scan minder pagina’s tegelijk.', 422);
    if (!response.parsed_output) throw new ScanError('Er konden geen adressen uit de foto worden gelezen.', 422);
    return response.parsed_output;
  } catch (e) {
    if (e instanceof ScanError) throw e;
    if (e instanceof Anthropic.RateLimitError) throw new ScanError('De scandienst is even druk. Probeer het over een minuut opnieuw.', 429);
    if (e instanceof Anthropic.BadRequestError) throw new ScanError('De foto kon niet worden gelezen (ongeldig of te groot bestand).', 400);
    if (e instanceof Anthropic.AuthenticationError) throw new ScanError('Foto-scan: ongeldige API-sleutel op de server.', 503);
    if (e instanceof Anthropic.APIError) throw new ScanError(`Scandienst gaf een fout (${e.status}).`, 502);
    throw new ScanError('Scandienst niet bereikbaar. Controleer de verbinding en probeer opnieuw.', 502);
  }
}
