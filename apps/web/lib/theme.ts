'use client';
import { useEffect, useState, useSyncExternalStore } from 'react';

/** Kaartweergave: automatisch (standaard: licht overdag, donker na zonsondergang), donker of licht. */
export type MapTheme = 'dark' | 'light' | 'auto';

const KEY = 'sr-map-theme';
const listeners = new Set<() => void>();

function read(): MapTheme {
  if (typeof window === 'undefined') return 'auto';
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' ? v : 'auto';
}

export function setMapTheme(t: MapTheme) {
  localStorage.setItem(KEY, t);
  listeners.forEach((l) => l());
}

/**
 * Is het nu donker buiten? Zonsopkomst/-ondergang (NOAA-benadering) voor Nederland,
 * met een kwartier marge: in december donker vanaf ±16:45, in juni pas na ±22:15.
 */
export function isNightTime(date = new Date(), lat = 52.2, lng = 5.3): boolean {
  const rad = Math.PI / 180;
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const day = Math.floor((date.getTime() - start) / 86_400_000);
  const g = ((2 * Math.PI) / 365) * (day - 1);
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g);
  const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const cosH = (Math.cos(90.833 * rad) - Math.sin(lat * rad) * Math.sin(decl)) / (Math.cos(lat * rad) * Math.cos(decl));
  const ha = Math.acos(Math.min(1, Math.max(-1, cosH))) / rad;
  const sunriseMin = 720 - 4 * (lng + ha) - eqTime; // minuten na middernacht UTC
  const sunsetMin = 720 - 4 * (lng - ha) - eqTime;
  const nowMin = date.getUTCHours() * 60 + date.getUTCMinutes();
  return nowMin < sunriseMin - 15 || nowMin > sunsetMin + 15;
}

/** Huidige keuze en of de kaart nu donker moet zijn. */
export function useMapTheme(): { theme: MapTheme; dark: boolean } {
  const theme = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
    () => 'auto' as MapTheme,
  );
  // Automatisch: elke minuut opnieuw kijken, zodat de kaart tijdens de rit vanzelf naar nacht/dag wisselt.
  const [, tick] = useState(0);
  useEffect(() => {
    if (theme !== 'auto') return;
    const id = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, [theme]);
  return { theme, dark: theme === 'dark' || (theme === 'auto' && isNightTime()) };
}

/** Volgorde voor een gescande rittenlijst: in scanvolgorde rijden (standaard) of optimaliseren. */
export type ScanOrder = 'list' | 'optimize';
const SCAN_KEY = 'sr-scan-order';
const readScanOrder = (): ScanOrder => (typeof window !== 'undefined' && localStorage.getItem(SCAN_KEY) === 'optimize' ? 'optimize' : 'list');
export const getScanOrder = readScanOrder;
export function setScanOrder(v: ScanOrder) {
  localStorage.setItem(SCAN_KEY, v);
  listeners.forEach((l) => l());
}
export function useScanOrder(): ScanOrder {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    readScanOrder,
    () => 'list' as ScanOrder,
  );
}
