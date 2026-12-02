'use client';
import dynamic from 'next/dynamic';
import type { MapViewProps } from './MapView';

/** Leaflet heeft `window` nodig: alleen client-side laden. */
export const Map = dynamic<MapViewProps>(() => import('./MapView'), {
  ssr: false,
  loading: () => <div className="flex h-[420px] items-center justify-center rounded-2xl bg-ink-800 text-white/40">Kaart laden…</div>,
});
