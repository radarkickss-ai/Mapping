import type { ManeuverKind } from '@swiftroute/core';
import Svg, { Circle, Path } from 'react-native-svg';

/** Afslagpijl zoals in Apple Kaarten / Google Maps. */
export function ManeuverIcon({ kind, size = 48, color = '#fff' }: { kind?: ManeuverKind; size?: number; color?: string }) {
  const p = { fill: 'none', stroke: color, strokeWidth: 3.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  const d: Record<string, string> = {
    straight: 'M16 28V5M9 12l7-7 7 7',
    depart: 'M16 28V5M9 12l7-7 7 7',
    left: 'M22 28V15a4 4 0 0 0-4-4H6M12 5l-6 6 6 6',
    right: 'M10 28V15a4 4 0 0 1 4-4h12M20 5l6 6-6 6',
    'slight-left': 'M20 28v-9a6 6 0 0 0-1.8-4.2L9 6M9 14V6h8',
    'slight-right': 'M12 28v-9a6 6 0 0 1 1.8-4.2L23 6M23 14V6h-8',
    'sharp-left': 'M22 5v15a4 4 0 0 1-4 4H8M8 24l-1-9M8 24l9 1',
    'sharp-right': 'M10 5v15a4 4 0 0 0 4 4h10M24 24l1-9M24 24l-9 1',
    uturn: 'M20 28V12a6 6 0 0 0-12 0v10M4 18l4 5 4-5',
    merge: 'M10 28V18l6-6V4M22 28V18l-6-6M10 10l6-6 6 6',
    'fork-left': 'M16 28V17L9 7M16 17l7-10M9 14V7h7',
    'fork-right': 'M16 28V17l7-10M16 17L9 7M23 14V7h-7',
    'ramp-left': 'M22 28V17l-12-11M10 14V6h8',
    'ramp-right': 'M10 28V17L22 6M22 14V6h-8',
  };
  return (
    <Svg viewBox="0 0 32 32" width={size} height={size}>
      {kind === 'roundabout' ? (
        <>
          <Circle cx="16" cy="13" r="6" {...p} />
          <Path d="M16 28v-9M20.5 8.5 26 3M26 9V3h-6" {...p} />
        </>
      ) : kind === 'arrive' ? (
        <>
          <Path d="M9 29V4" {...p} />
          <Path d="M9 5h15l-4 5 4 5H9" fill={color} stroke={color} strokeWidth={2} strokeLinejoin="round" />
        </>
      ) : (
        <Path d={d[kind ?? 'straight'] ?? d.straight} {...p} />
      )}
    </Svg>
  );
}
