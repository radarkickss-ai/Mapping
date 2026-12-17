import type { ManeuverKind, NavStep } from '@swiftroute/core';

const JUNCTION_KINDS = new Set(['left', 'right', 'slight-left', 'slight-right', 'sharp-left', 'sharp-right', 'straight', 'fork-left', 'fork-right']);

/**
 * Afslagpijl zoals Apple Kaarten: de weg die je neemt in dik wit, de andere wegen van het kruispunt grijs.
 * Alleen als er kruispuntgegevens zijn; anders het standaardsymbool.
 */
function JunctionArrow({ junction, size, className }: { junction: NonNullable<NavStep['junction']>; size: number; className?: string }) {
  const cx = 24, cy = 25, R = 17;
  const pt = (deg: number, r: number) => [cx + r * Math.sin((deg * Math.PI) / 180), cy - r * Math.cos((deg * Math.PI) / 180)] as const;
  const [ex, ey] = pt(junction.out, R);
  const a = (junction.out * Math.PI) / 180;
  // Pijlpunt: driehoek in de rijrichting van de uitgang.
  const tip = [ex + 6 * Math.sin(a), ey - 6 * Math.cos(a)];
  const l = [ex + 6 * Math.sin(a - Math.PI / 2), ey - 6 * Math.cos(a - Math.PI / 2)];
  const r = [ex + 6 * Math.sin(a + Math.PI / 2), ey - 6 * Math.cos(a + Math.PI / 2)];
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} className={className} aria-hidden>
      {junction.others.map((o, i) => {
        const [x, y] = pt(o, 19);
        return <path key={i} d={`M${cx} ${cy}L${x.toFixed(1)} ${y.toFixed(1)}`} stroke="currentColor" strokeOpacity={0.35} strokeWidth={5} strokeLinecap="round" fill="none" />;
      })}
      <path d={`M${cx} 46V${cy}L${ex.toFixed(1)} ${ey.toFixed(1)}`} stroke="currentColor" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d={`M${tip[0].toFixed(1)} ${tip[1].toFixed(1)}L${l[0].toFixed(1)} ${l[1].toFixed(1)}L${r[0].toFixed(1)} ${r[1].toFixed(1)}Z`} fill="currentColor" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" />
    </svg>
  );
}

/** Rijstrookadvies zoals Apple Kaarten: pijltjes per strook, de juiste stroken fel. */
export function LaneGuide({ lanes, className }: { lanes: NonNullable<NavStep['lanes']>; className?: string }) {
  const kind = (d: string): ManeuverKind =>
    (({ left: 'left', right: 'right', 'slight left': 'slight-left', 'slight right': 'slight-right', 'sharp left': 'sharp-left', 'sharp right': 'sharp-right', uturn: 'uturn' }) as Record<string, ManeuverKind>)[d] ?? 'straight';
  return (
    <div className={`flex items-end justify-center gap-1 ${className ?? ''}`}>
      {lanes.map((l, i) => (
        <span key={i} className={`rounded-md px-0.5 ${l.valid ? 'text-white' : 'text-white/30'}`}>
          <ManeuverIcon kind={kind(l.dirs[0] ?? 'straight')} size={26} />
        </span>
      ))}
    </div>
  );
}

/** Afslagpijl zoals in Google Maps / Apple Kaarten. */
export function ManeuverIcon({ kind, size = 48, className, junction }: { kind?: ManeuverKind; size?: number; className?: string; junction?: NavStep['junction'] }) {
  if (junction && kind && JUNCTION_KINDS.has(kind)) return <JunctionArrow junction={junction} size={size} className={className} />;
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 3.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  const paths: Record<string, React.ReactNode> = {
    straight: <path d="M16 28V5M9 12l7-7 7 7" {...common} />,
    depart: <path d="M16 28V5M9 12l7-7 7 7" {...common} />,
    left: <path d="M22 28V15a4 4 0 0 0-4-4H6M12 5l-6 6 6 6" {...common} />,
    right: <path d="M10 28V15a4 4 0 0 1 4-4h12M20 5l6 6-6 6" {...common} />,
    'slight-left': <path d="M20 28v-9a6 6 0 0 0-1.8-4.2L9 6M9 14V6h8" {...common} />,
    'slight-right': <path d="M12 28v-9a6 6 0 0 1 1.8-4.2L23 6M23 14V6h-8" {...common} />,
    'sharp-left': <path d="M22 5v15a4 4 0 0 1-4 4H8M8 24l-1-9M8 24l9 1" {...common} />,
    'sharp-right': <path d="M10 5v15a4 4 0 0 0 4 4h10M24 24l1-9M24 24l-9 1" {...common} />,
    uturn: <path d="M20 28V12a6 6 0 0 0-12 0v10M4 18l4 5 4-5" {...common} />,
    roundabout: (
      <>
        <circle cx="16" cy="13" r="6" {...common} />
        <path d="M16 28v-9M20.5 8.5 26 3M26 9V3h-6" {...common} />
      </>
    ),
    merge: <path d="M10 28V18l6-6V4M22 28V18l-6-6M10 10l6-6 6 6" {...common} />,
    'fork-left': <path d="M16 28V17L9 7M16 17l7-10M9 14V7h7" {...common} />,
    'fork-right': <path d="M16 28V17l7-10M16 17L9 7M23 14V7h-7" {...common} />,
    'ramp-left': <path d="M22 28V17l-12-11M10 14V6h8" {...common} />,
    'ramp-right': <path d="M10 28V17L22 6M22 14V6h-8" {...common} />,
    arrive: (
      <>
        <path d="M9 29V4" {...common} />
        <path d="M9 5h15l-4 5 4 5H9" fill="currentColor" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" />
      </>
    ),
  };
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} className={className} aria-hidden>
      {paths[kind ?? 'straight'] ?? paths.straight}
    </svg>
  );
}
