import type { LatLng } from '../types';
import type { RouteIndex } from './index';

/** Vaste flitser of trajectcontrole (bron: OpenStreetMap). */
export interface SpeedCamera {
  id: string;
  lat: number;
  lng: number;
  kind: 'fixed' | 'section_start' | 'section_end';
  maxspeed?: number;
}

interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  members?: { type: string; ref: number; role: string }[];
}

const kmh = (v?: string) => {
  const n = v ? parseInt(v, 10) : NaN;
  return Number.isFinite(n) && n > 0 && n <= 200 ? n : undefined;
};

/** Zet een Overpass-antwoord om in flitsers: losse flitspalen en begin/eind van trajectcontroles. */
export function parseOverpassCameras(json: { elements?: OsmElement[] }): SpeedCamera[] {
  const els = json.elements ?? [];
  const nodes = new Map<number, OsmElement>();
  for (const e of els) if (e.type === 'node' && e.lat !== undefined && e.lon !== undefined) nodes.set(e.id, e);
  const out = new Map<string, SpeedCamera>();
  for (const e of els) {
    if (e.type === 'node' && e.tags?.highway === 'speed_camera' && e.lat !== undefined) {
      out.set(`n${e.id}`, { id: `n${e.id}`, lat: e.lat, lng: e.lon!, kind: 'fixed', maxspeed: kmh(e.tags.maxspeed) });
    }
    if (e.type === 'relation' && e.tags?.type === 'enforcement') {
      const sectional = e.tags.enforcement === 'average_speed';
      const max = kmh(e.tags.maxspeed);
      for (const m of e.members ?? []) {
        const n = m.type === 'node' ? nodes.get(m.ref) : undefined;
        if (!n) continue;
        const kind = sectional ? (m.role === 'from' ? 'section_start' : m.role === 'to' ? 'section_end' : undefined) : m.role === 'device' ? 'fixed' : undefined;
        if (!kind) continue;
        const id = `n${n.id}`;
        const prev = out.get(id);
        out.set(id, { id, lat: n.lat!, lng: n.lon!, kind: prev?.kind === 'fixed' && kind === 'fixed' ? 'fixed' : kind, maxspeed: max ?? prev?.maxspeed ?? kmh(n.tags?.maxspeed) });
      }
    }
  }
  return [...out.values()];
}

export interface CameraOnRoute {
  camera: SpeedCamera;
  /** Afstand langs de route tot de flitser (m). */
  alongM: number;
}

/** Flitsers die op (binnen `maxOffM` van) de route liggen, gesorteerd langs de route. */
export function camerasOnRoute(idx: RouteIndex, cameras: SpeedCamera[], maxOffM = 25): CameraOnRoute[] {
  const { line, cum } = idx;
  if (line.length < 2) return [];
  const res: CameraOnRoute[] = [];
  for (const c of cameras) {
    let best = Infinity;
    let along = 0;
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i], b = line[i + 1];
      const k = Math.cos((a[0] * Math.PI) / 180) * 111_320;
      const ax = 0, ay = 0, bx = (b[1] - a[1]) * k, by = (b[0] - a[0]) * 111_320;
      const px = (c.lng - a[1]) * k, py = (c.lat - a[0]) * 111_320;
      const len2 = bx * bx + by * by;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * bx + (py - ay) * by) / len2)) : 0;
      const d = Math.hypot(px - t * bx, py - t * by);
      if (d < best) {
        best = d;
        along = cum[i] + t * (cum[i + 1] - cum[i]);
      }
    }
    if (best <= maxOffM) res.push({ camera: c, alongM: along });
  }
  return res.sort((x, y) => x.alongM - y.alongM);
}

/** Eerstvolgende flitser vóór je (binnen `withinM`), met afstand. */
export function nextCamera(onRoute: CameraOnRoute[], alongM: number, withinM = 1000): (CameraOnRoute & { distM: number }) | undefined {
  for (const c of onRoute) {
    const d = c.alongM - alongM;
    if (d > -10 && d <= withinM) return { ...c, distM: Math.max(0, d) };
  }
  return undefined;
}

/** Tegels van 0,25° die een gebied bedekken (voor caching van het ophalen). */
export function cameraTiles(points: LatLng[]): string[] {
  const set = new Set<string>();
  for (const p of points) set.add(`${(Math.floor(p.lat * 4) / 4).toFixed(2)},${(Math.floor(p.lng * 4) / 4).toFixed(2)}`);
  return [...set];
}

