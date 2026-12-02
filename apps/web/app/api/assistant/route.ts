import Anthropic from '@anthropic-ai/sdk';
import { answerQuestion, type Route } from '@swiftroute/core';
import { rateLimit, requireUser } from '@/lib/server/auth';
import { assistantRequest } from '@/lib/server/schemas';

const SYSTEM = `Je bent Smart Delivery AI, de assistent van de bezorgapp SwiftRoute AI.
Je herformuleert een al berekend antwoord kort en vriendelijk in het Nederlands voor een bezorger onderweg.
Regels:
- Gebruik UITSLUITEND de getallen en feiten uit het meegegeven JSON-blok "facts" en het concept-antwoord.
- Verzin nooit reistijden, afstanden, verkeerssituaties of adressen. Ontbreekt informatie, zeg dat dan.
- Maximaal 4 korte zinnen of een korte opsomming.`;

/**
 * De feiten worden altijd deterministisch uit de routegegevens berekend (packages/core/assistant).
 * Alleen als ANTHROPIC_API_KEY is ingesteld, laat de server het antwoord natuurlijker formuleren;
 * bij elke fout valt hij terug op het deterministische antwoord.
 */
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const limited = rateLimit(`assistant:${auth.userId}`, 30);
  if (limited) return limited;
  const parsed = assistantRequest.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Ongeldige vraag.' }, { status: 400 });
  const base = answerQuestion(parsed.data.question, parsed.data.route as unknown as Route | undefined);
  if (!process.env.ANTHROPIC_API_KEY || base.intent === 'help') return Response.json({ ...base, source: 'rules' });

  try {
    const client = new Anthropic();
    const response = await client.beta.messages.create({
      model: process.env.ANTHROPIC_MODEL ?? 'claude-opus-5-5',
      max_tokens: 1024,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system: SYSTEM,
      messages: [
        {
          role: 'user',
          content: `Vraag van de bezorger: ${parsed.data.question}\n\nConcept-antwoord:\n${base.answer}\n\nfacts:\n${JSON.stringify(base.facts)}`,
        },
      ],
    } as Parameters<typeof client.beta.messages.create>[0]) as Anthropic.Beta.BetaMessage;
    if (response.stop_reason === 'refusal') return Response.json({ ...base, source: 'rules' });
    const text = response.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map((b) => b.text).join('\n').trim();
    return Response.json({ ...base, answer: text || base.answer, source: text ? 'llm' : 'rules' });
  } catch (e) {
    if (e instanceof Anthropic.APIError) console.error(`Assistent LLM-fout ${e.status}: ${e.message}`);
    return Response.json({ ...base, source: 'rules' });
  }
}
