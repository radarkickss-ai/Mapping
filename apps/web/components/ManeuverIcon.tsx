import type { ManeuverKind } from '@swiftroute/core';

/** Afslagpijl zoals in Google Maps / Apple Kaarten. */
export function ManeuverIcon({ kind, size = 48, className }: { kind?: ManeuverKind; size?: number; className?: string }) {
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
