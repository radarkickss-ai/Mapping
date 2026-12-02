'use client';
import { navigationUrl, type Platform } from '@swiftroute/core';
import { Navigation } from 'lucide-react';

function platform(): Platform {
  if (typeof navigator === 'undefined') return 'web';
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ? 'ios' : /Android/.test(navigator.userAgent) ? 'android' : 'web';
}

/** Open de bestemming in Google Maps of Apple Maps (de interne planner blijft leidend voor de volgorde). */
export function ExternalNavButtons({ dest, compact }: { dest: { lat: number; lng: number }; compact?: boolean }) {
  const p = platform();
  const cls = compact ? 'btn-secondary py-2 text-sm' : 'btn-secondary';
  return (
    <>
      <a className={cls} href={navigationUrl('google', dest, p === 'ios' ? 'web' : p)} target="_blank" rel="noopener noreferrer">
        <Navigation size={16} /> Google Maps
      </a>
      <a className={cls} href={navigationUrl('apple', dest, p)} target="_blank" rel="noopener noreferrer">
        <Navigation size={16} /> Apple Maps
      </a>
    </>
  );
}

export function openExternal(app: 'google' | 'apple' | 'waze', dest: { lat: number; lng: number }) {
  const p = platform();
  window.open(navigationUrl(app, dest, app === 'google' && p === 'ios' ? 'web' : p), '_blank', 'noopener');
}
