import type { ManeuverKind, NavStep } from '@swiftroute/core';
import { View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

/** Afslagpijl zoals in Apple Kaarten / Google Maps. */
export function ManeuverIcon({ kind, size = 48, color = '#fff', junction }: { kind?: ManeuverKind; size?: number; color?: string; junction?: NavStep['junction'] }) {
  if (junction && kind && JUNCTION_KINDS.has(kind)) return <JunctionArrow junction={junction} size={size} color={color} />;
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

const JUNCTION_KINDS = new Set(['left', 'right', 'slight-left', 'slight-right', 'sharp-left', 'sharp-right', 'straight', 'fork-left', 'fork-right']);

/** Afslagpijl zoals Apple Kaarten: de weg die je neemt dik, de andere wegen van het kruispunt grijs. */
function JunctionArrow({ junction, size, color }: { junction: NonNullable<NavStep['junction']>; size: number; color: string }) {
  const cx = 24, cy = 25;
  const pt = (deg: number, r: number) => [cx + r * Math.sin((deg * Math.PI) / 180), cy - r * Math.cos((deg * Math.PI) / 180)];
  const [ex, ey] = pt(junction.out, 17);
  const a = (junction.out * Math.PI) / 180;
  const tip = [ex + 6 * Math.sin(a), ey - 6 * Math.cos(a)];
  const l = [ex + 6 * Math.sin(a - Math.PI / 2), ey - 6 * Math.cos(a - Math.PI / 2)];
  const r = [ex + 6 * Math.sin(a + Math.PI / 2), ey - 6 * Math.cos(a + Math.PI / 2)];
  const f = (n: number) => n.toFixed(1);
  return (
    <Svg viewBox="0 0 48 48" width={size} height={size}>
      {junction.others.map((o, i) => {
        const [x, y] = pt(o, 19);
        return <Path key={i} d={`M${cx} ${cy}L${f(x)} ${f(y)}`} stroke={color} strokeOpacity={0.35} strokeWidth={5} strokeLinecap="round" fill="none" />;
      })}
      <Path d={`M${cx} 46V${cy}L${f(ex)} ${f(ey)}`} stroke={color} strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Path d={`M${f(tip[0])} ${f(tip[1])}L${f(l[0])} ${f(l[1])}L${f(r[0])} ${f(r[1])}Z`} fill={color} stroke={color} strokeWidth={2} strokeLinejoin="round" />
    </Svg>
  );
}

/** Rijstrookadvies: pijltjes per strook, de juiste stroken fel. */
export function LaneGuide({ lanes }: { lanes: NonNullable<NavStep['lanes']> }) {
  const kind = (d: string): ManeuverKind =>
    (({ left: 'left', right: 'right', 'slight left': 'slight-left', 'slight right': 'slight-right', 'sharp left': 'sharp-left', 'sharp right': 'sharp-right', uturn: 'uturn' }) as Record<string, ManeuverKind>)[d] ?? 'straight';
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 6, paddingVertical: 6, backgroundColor: 'rgba(0,0,0,0.3)', borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.1)' }}>
      {lanes.map((ln, i) => (
        <ManeuverIcon key={i} kind={kind(ln.dirs[0] ?? 'straight')} size={26} color={ln.valid ? '#fff' : 'rgba(255,255,255,0.3)'} />
      ))}
    </View>
  );
}
