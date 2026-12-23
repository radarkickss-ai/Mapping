'use client';
import { useSyncExternalStore } from 'react';

/** Kaartweergave: donker (standaard, prettig 's avonds), licht, of automatisch op tijd van de dag. */
export type MapTheme = 'dark' | 'light' | 'auto';

const KEY = 'sr-map-theme';
const listeners = new Set<() => void>();

function read(): MapTheme {
  if (typeof window === 'undefined') return 'dark';
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'auto' ? v : 'dark';
}

export function setMapTheme(t: MapTheme) {
  localStorage.setItem(KEY, t);
  listeners.forEach((l) => l());
}

/** Is het nu donker buiten (grofweg)? */
export const isNightTime = () => {
  const h = new Date().getHours();
  return h < 7 || h >= 18;
};

/** Huidige keuze en of de kaart nu donker moet zijn. */
export function useMapTheme(): { theme: MapTheme; dark: boolean } {
  const theme = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
    () => 'dark' as MapTheme,
  );
  return { theme, dark: theme === 'dark' || (theme === 'auto' && isNightTime()) };
}
