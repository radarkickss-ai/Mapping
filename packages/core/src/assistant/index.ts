import { nextStop, orderedStops, remainingStops } from '../model/route';
import { routeProgress } from '../stats';
import type { Route, Stop } from '../types';
import { FINAL_STATUSES } from '../types';
import { formatClock, formatDistance, formatDuration, haversineM } from '../util';

/**
 * Smart Delivery AI — beantwoordt vragen UITSLUITEND op basis van de echte routegegevens in de app.
 * Er worden geen reistijden of verkeerssituaties verzonnen: elk getal komt uit de route, de
 * optimalisatieresultaten of de leveringsstatussen. Als gegevens ontbreken, zegt de assistent dat.
 *
 * De server kan het antwoord optioneel laten herformuleren door een LLM, waarbij alleen `facts`
 * als bron mag dienen (zie apps/web/app/api/assistant/route.ts).
 */

export type AssistantIntent =
  | 'remaining_count'
  | 'remaining_time'
  | 'fastest_route'
  | 'clusters'
  | 'efficiency'
  | 'next_stop'
  | 'distance'
  | 'progress'
  | 'failed'
  | 'help';

export interface AssistantAnswer {
  intent: AssistantIntent;
  answer: string;
  facts: Record<string, unknown>;
  /** Voorgestelde acties die de UI als knop kan tonen (alleen bestaande functies). */
  actions?: { type: 'reoptimize' | 'set_mode'; mode?: Route['mode']; label: string }[];
}

const INTENT_PATTERNS: [AssistantIntent, RegExp][] = [
  ['clusters', /(dicht bij elkaar|bij elkaar|combineren|combineer|cluster|samen|lopend|zelfde straat|close together|combine)/i],
  ['efficiency', /(effici[eë]nt|verbeter|beter maken|optimaliseer|tips?|sneller klaar|improve|efficient)/i],
  ['fastest_route', /(snelste|snelst|fastest|kortste|shortest|beste route|welke route)/i],
  ['remaining_time', /(hoeveel tijd|hoe lang|wanneer (ben ik )?klaar|eindtijd|klaar om|time left|how long|finish)/i],
  ['failed', /(mislukt|niet thuis|geweigerd|probleem|failed|problem)/i],
  ['next_stop', /(volgende|next|waar moet ik heen|eerstvolgende)/i],
  ['distance', /(hoeveel km|kilometer|afstand|hoe ver|distance|how far)/i],
  ['progress', /(voortgang|hoe sta ik|overzicht|status|progress)/i],
  ['remaining_count', /(hoeveel (leveringen|pakketten|stops|adressen)|nog te (gaan|bezorgen)|how many)/i],
];

export function classifyIntent(question: string): AssistantIntent {
  for (const [intent, re] of INTENT_PATTERNS) if (re.test(question)) return intent;
  if (/hoeveel|nog/i.test(question)) return 'remaining_count';
  return 'help';
}

export interface StopCluster {
  stops: Stop[];
  label: string;
  maxSpreadM: number;
}

/**
 * Groepeer openstaande stops die dicht bij elkaar liggen (hemelsbreed ≤ radiusM),
 * bijvoorbeeld om één keer te parkeren en lopend te bezorgen. Single-linkage clustering.
 */
export function findClusters(stops: Stop[], radiusM = 120, minSize = 2): StopCluster[] {
  const pts = stops.filter((s) => s.lat !== undefined && s.lng !== undefined);
  const parent = pts.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < pts.length; i++)
    for (let j = i + 1; j < pts.length; j++)
      if (haversineM({ lat: pts[i].lat!, lng: pts[i].lng! }, { lat: pts[j].lat!, lng: pts[j].lng! }) <= radiusM) parent[find(i)] = find(j);
  const groups = new Map<number, Stop[]>();
  pts.forEach((s, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), s]));
  return [...groups.values()]
    .filter((g) => g.length >= minSize)
    .map((g) => {
      let spread = 0;
      for (const a of g) for (const b of g) spread = Math.max(spread, haversineM({ lat: a.lat!, lng: a.lng! }, { lat: b.lat!, lng: b.lng! }));
      const streets = [...new Set(g.map((s) => s.street).filter(Boolean))];
      return {
        stops: g.sort((a, b) => a.sequence - b.sequence),
        label: streets.length ? streets.slice(0, 2).join(' / ') : (g[0].postalCode ?? 'cluster'),
        maxSpreadM: Math.round(spread),
      };
    })
    .sort((a, b) => b.stops.length - a.stops.length);
}

const MODE_NL: Record<Route['mode'], string> = { fastest: 'Snelste route', shortest: 'Kortste route', smart: 'Slimste route' };

export function answerQuestion(question: string, route: Route | undefined, now = new Date()): AssistantAnswer {
  const intent = classifyIntent(question);
  if (!route) {
    return { intent, answer: 'Er is nog geen actieve route. Voer eerst adressen in en optimaliseer je route.', facts: { hasRoute: false } };
  }
  const progress = routeProgress(route, now);
  const remaining = remainingStops(route);
  const optimized = !!route.metrics;
  const facts: Record<string, unknown> = {
    routeName: route.name,
    mode: route.mode,
    optimized,
    totalStops: progress.total,
    delivered: progress.delivered,
    open: progress.open,
    failed: progress.failed,
    progressPct: progress.progressPct,
    routingProvider: route.routingProvider,
    isMock: route.warnings.some((w) => w.code === 'mock_routing'),
  };
  const noPlan = 'De route is nog niet geoptimaliseerd, dus er zijn nog geen berekende reistijden. Tik op "Optimaliseer" om ze te berekenen.';
  const mockNote = facts.isMock ? ' (Let op: mockmodus — tijden zijn benaderd.)' : '';

  switch (intent) {
    case 'remaining_count': {
      return {
        intent,
        facts,
        answer: `Je hebt nog ${progress.open} van de ${progress.total} leveringen te gaan. ${progress.delivered} afgeleverd${progress.failed ? `, ${progress.failed} mislukt` : ''} (${progress.progressPct}% voltooid).`,
      };
    }
    case 'remaining_time': {
      if (!optimized) return { intent, facts, answer: noPlan };
      facts.remainingSec = progress.remainingSec;
      facts.expectedEnd = progress.expectedEnd;
      facts.avgSecPerDelivery = progress.avgSecPerDelivery;
      const pace = progress.avgSecPerDelivery ? ` Je gemiddelde tempo tot nu toe: ${formatDuration(progress.avgSecPerDelivery)} per stop.` : '';
      return {
        intent,
        facts,
        answer: progress.open === 0
          ? 'Alle stops zijn afgehandeld. Je bent klaar!'
          : `Volgens de planning heb je nog ongeveer ${formatDuration(progress.remainingSec)} nodig voor ${progress.open} stops. Verwachte eindtijd: ${progress.expectedEnd ? formatClock(progress.expectedEnd) : 'onbekend'}.${pace}${mockNote}`,
      };
    }
    case 'fastest_route': {
      if (!optimized) return { intent, facts, answer: noPlan, actions: [{ type: 'set_mode', mode: 'fastest', label: 'Optimaliseer op snelste route' }] };
      const m = route.metrics!;
      const c = route.comparison;
      facts.metrics = m;
      facts.comparison = c;
      const saved = c && c.savedSec > 0 ? ` Dat is ${formatDuration(c.savedSec)} (${c.savedPct}%) sneller dan de oorspronkelijke volgorde.` : '';
      const modeHint = route.mode !== 'fastest' ? ` Je huidige modus is "${MODE_NL[route.mode]}". Wil je puur op rijtijd optimaliseren, kies dan "Snelste route".` : '';
      return {
        intent,
        facts,
        answer: `Je huidige geoptimaliseerde route (${MODE_NL[route.mode]}): ${formatDistance(m.totalDistanceM)}, ${formatDuration(m.totalDriveSec)} rijtijd en ${formatDuration(m.totalDurationSec)} totaal incl. stops.${saved}${modeHint}${mockNote}`,
        actions: route.mode !== 'fastest' ? [{ type: 'set_mode', mode: 'fastest', label: 'Herbereken als snelste route' }] : undefined,
      };
    }
    case 'clusters': {
      const clusters = findClusters(remaining);
      facts.clusters = clusters.map((c) => ({ label: c.label, stops: c.stops.map((s) => s.sequence), spreadM: c.maxSpreadM }));
      if (!clusters.length) return { intent, facts, answer: 'Er liggen geen openstaande stops binnen ~120 m van elkaar. Combineren levert hier weinig op.' };
      const lines = clusters.slice(0, 5).map((c) => `• ${c.label}: stops ${c.stops.map((s) => s.sequence).join(', ')} (binnen ${c.maxSpreadM} m hemelsbreed)`);
      return {
        intent,
        facts,
        answer: `Deze stops liggen dicht bij elkaar — één keer parkeren en lopend bezorgen kan tijd besparen:\n${lines.join('\n')}`,
      };
    }
    case 'efficiency': {
      const tips: string[] = [];
      if (!optimized) tips.push('Optimaliseer de route: nu wordt de invoervolgorde gebruikt.');
      if (route.comparison && route.comparison.savedSec > 0)
        tips.push(`De optimalisatie bespaart al ${formatDuration(route.comparison.savedSec)} en ${formatDistance(Math.max(0, route.comparison.savedM))} ten opzichte van de invoervolgorde.`);
      const late = route.warnings.find((w) => w.code === 'time_window_violation');
      if (late) tips.push(`${late.stopIds?.length ?? 0} stop(s) halen hun tijdvenster niet; overweeg die tijdvensters te verruimen of eerder te vertrekken.`);
      const clusters = findClusters(remaining);
      const walkable = clusters.reduce((n, c) => n + c.stops.length, 0);
      if (walkable) tips.push(`${walkable} openstaande stops liggen in ${clusters.length} cluster(s) dicht bij elkaar — parkeer één keer en bezorg lopend.`);
      const retry = route.stops.filter((s) => s.status === 'retry').length;
      if (retry) tips.push(`${retry} stop(s) staan op "opnieuw proberen"; herbereken de route zodat ze op het beste moment terugkomen.`);
      const locked = route.stops.filter((s) => s.locked && !FINAL_STATUSES.includes(s.status)).length;
      if (locked) tips.push(`${locked} stop(s) zijn handmatig vastgezet; ontgrendel ze als de volgorde niet verplicht is, dan kan de optimalisatie meer winst maken.`);
      if (route.mode === 'shortest') tips.push('Je optimaliseert op afstand; "Slimste route" weegt ook rijtijd mee en levert vaak een kortere werkdag op.');
      if (route.warnings.some((w) => w.code === 'no_traffic_data')) tips.push('De huidige routeprovider gebruikt geen live verkeer; met Google Routes worden verkeersdrukte en spits meegenomen.');
      facts.tips = tips;
      return {
        intent,
        facts,
        answer: tips.length ? `Op basis van je route:\n${tips.map((t) => `• ${t}`).join('\n')}` : 'Je route is al geoptimaliseerd en ik zie geen verdere verbeterpunten in de gegevens.',
        actions: optimized ? [{ type: 'reoptimize', label: 'Herbereken resterende route' }] : undefined,
      };
    }
    case 'next_stop': {
      const n = nextStop(route);
      if (!n) return { intent, facts, answer: 'Er zijn geen openstaande stops meer.' };
      facts.next = { sequence: n.sequence, address: n.formattedAddress, eta: n.eta, notes: n.notes };
      return {
        intent,
        facts,
        answer: `Volgende stop: #${n.sequence} ${n.formattedAddress ?? n.rawAddress}${n.eta ? `, verwachte aankomst ${formatClock(n.eta)}` : ''}.${n.notes ? ` Notitie: ${n.notes}` : ''}`,
      };
    }
    case 'distance': {
      if (!optimized) return { intent, facts, answer: noPlan };
      facts.totalDistanceM = route.metrics!.totalDistanceM;
      facts.remainingDistanceM = progress.remainingDistanceM;
      return {
        intent,
        facts,
        answer: `Totale route: ${formatDistance(route.metrics!.totalDistanceM)}. Nog te rijden (geschat): ${formatDistance(progress.remainingDistanceM)}.${mockNote}`,
      };
    }
    case 'failed': {
      const failed = orderedStops(route).filter((s) => ['not_home', 'refused', 'wrong_address'].includes(s.status));
      facts.failedStops = failed.map((s) => ({ sequence: s.sequence, status: s.status, address: s.formattedAddress }));
      if (!failed.length) return { intent, facts, answer: 'Er zijn geen mislukte leveringen.' };
      const label: Record<string, string> = { not_home: 'niet thuis', refused: 'geweigerd', wrong_address: 'onjuist adres' };
      return { intent, facts, answer: `Mislukte leveringen (${failed.length}):\n${failed.map((s) => `• #${s.sequence} ${s.formattedAddress} — ${label[s.status]}`).join('\n')}` };
    }
    case 'progress': {
      return {
        intent,
        facts,
        answer: `${progress.progressPct}% voltooid: ${progress.delivered} afgeleverd, ${progress.failed} mislukt, ${progress.open} open.${optimized ? ` Verwachte eindtijd ${progress.expectedEnd ? formatClock(progress.expectedEnd) : 'onbekend'}.` : ''}`,
      };
    }
    default:
      return {
        intent: 'help',
        facts,
        answer:
          'Ik beantwoord vragen over je eigen route, bijvoorbeeld:\n• Hoeveel leveringen heb ik nog?\n• Hoeveel tijd heb ik nog nodig?\n• Welke adressen liggen dicht bij elkaar?\n• Wat is mijn snelste route?\n• Hoe kan ik mijn route efficiënter maken?\n• Wat is mijn volgende stop?',
      };
  }
}
