import { describe, expect, it } from 'vitest';
import { destinationSide, MockRoutingProvider, osrmJunction, pickRoute, preferenceForMode, relativeAngle, speedLimitAt, TomTomTrafficProvider, tomtomManeuver, type FetchLike } from '../src';

describe('routekeuze', () => {
  const routes = [
    { id: 'snel', distanceM: 9000, durationSec: 600 },
    { id: 'kort', distanceM: 6000, durationSec: 660 },
    { id: 'traag', distanceM: 6500, durationSec: 900 },
  ];
  it('kiest snelste, kortste of slimste', () => {
    expect(pickRoute(routes, 'fastest').id).toBe('snel');
    expect(pickRoute(routes, 'shortest').id).toBe('kort');
    // 1 min langzamer maar 3 km korter → slim kiest de kortere.
    expect(pickRoute(routes, 'balanced').id).toBe('kort');
    expect(pickRoute([routes[0], { id: 'x', distanceM: 8800, durationSec: 900 }], 'balanced').id).toBe('snel');
  });
  it('vertaalt routemodus', () => {
    expect(preferenceForMode('shortest')).toBe('shortest');
    expect(preferenceForMode('smart')).toBe('balanced');
    expect(preferenceForMode('fastest')).toBe('fastest');
  });
});

describe('kruispunt-pijl', () => {
  it('relatieve hoeken', () => {
    expect(relativeAngle(90, 0)).toBe(90);
    expect(relativeAngle(350, 10)).toBe(-20);
    expect(relativeAngle(180, 0)).toBe(-180);
  });
  it('OSRM-kruispunt rechtsaf met overige wegen', () => {
    // Echte data (Kattenburgerstraat): aankomend uit 285° → rijrichting 105°, uitgang 195° = rechtsaf.
    const j = osrmJunction({ bearings: [15, 105, 195, 285], in: 3, out: 2 })!;
    expect(j.out).toBe(90);
    expect(j.others.sort((a, b) => a - b)).toEqual([-90, 0]);
  });
});

describe('TomTom live verkeer', () => {
  const body = {
    routes: [
      {
        summary: { lengthInMeters: 5000, travelTimeInSeconds: 900, trafficDelayInSeconds: 300 },
        legs: [{ points: [{ latitude: 52.37, longitude: 4.9 }, { latitude: 52.38, longitude: 4.91 }] }],
        guidance: { instructions: [] },
      },
      {
        summary: { lengthInMeters: 6000, travelTimeInSeconds: 700, trafficDelayInSeconds: 0 },
        legs: [{ points: [{ latitude: 52.37, longitude: 4.9 }, { latitude: 52.375, longitude: 4.92 }, { latitude: 52.38, longitude: 4.91 }] }],
        guidance: {
          instructions: [
            { routeOffsetInMeters: 0, travelTimeInSeconds: 0, point: { latitude: 52.37, longitude: 4.9 }, maneuver: 'DEPART', message: 'Vertrek', street: 'Rokin' },
            { routeOffsetInMeters: 2500, travelTimeInSeconds: 300, point: { latitude: 52.375, longitude: 4.92 }, maneuver: 'TURN_LEFT', message: 'Sla linksaf', street: 'Damrak', turnAngleInDecimalDegrees: -90 },
            { routeOffsetInMeters: 6000, travelTimeInSeconds: 700, point: { latitude: 52.38, longitude: 4.91 }, maneuver: 'ARRIVE', message: 'Aangekomen' },
          ],
        },
      },
    ],
  };
  let url = '';
  const fetchFn: FetchLike = async (u) => {
    url = u;
    return { ok: true, status: 200, json: async () => body } as Awaited<ReturnType<FetchLike>>;
  };
  it('kiest de route zonder file en zet instructies om', async () => {
    const p = new TomTomTrafficProvider('k', new MockRoutingProvider(), fetchFn);
    const r = await p.route([{ lat: 52.37, lng: 4.9 }, { lat: 52.38, lng: 4.91 }], { steps: true, prefer: 'fastest' });
    expect(url).toContain('traffic=true');
    expect(url).toContain('maxAlternatives=2');
    expect(r.durationSec).toBe(700);
    expect(r.trafficAware).toBe(true);
    expect(r.coordinates).toHaveLength(3);
    expect(r.steps!.map((s) => s.maneuver)).toEqual(['depart', 'left', 'arrive']);
    expect(r.steps![1]).toMatchObject({ distanceM: 3500, street: 'Damrak', junction: { out: -90, others: [] } });
  });
  it('manoeuvres', () => {
    expect(tomtomManeuver('ROUNDABOUT_RIGHT')).toBe('roundabout');
    expect(tomtomManeuver('MAKE_UTURN')).toBe('uturn');
    expect(tomtomManeuver('KEEP_RIGHT')).toBe('fork-right');
  });
});

import { buildRouteIndex, pointAlong, sliceRoute } from '../src';
describe('stuk route', () => {
  const idx = buildRouteIndex([[52.37, 4.9], [52.37, 4.91], [52.38, 4.91]]);
  it('punt en stuk rond de bocht', () => {
    const half = pointAlong(idx, idx.cum[1] / 2);
    expect(half[1]).toBeCloseTo(4.905, 4);
    const s = sliceRoute(idx, idx.cum[1] - 30, idx.cum[1] + 25);
    expect(s).toHaveLength(3);
    expect(s[1]).toEqual([52.37, 4.91]);
  });
});

import { significantSteps } from '../src';
describe('alleen echte afslagen', () => {
  it('voegt rechtdoor-stappen samen', () => {
    const s = significantSteps([
      { maneuver: 'depart', distanceM: 100, durationSec: 10 },
      { maneuver: 'straight', distanceM: 200, durationSec: 20 },
      { maneuver: 'right', distanceM: 50, durationSec: 5 },
      { maneuver: 'straight', distanceM: 70, durationSec: 7 },
      { maneuver: 'arrive', distanceM: 0, durationSec: 0 },
    ]);
    expect(s.map((x) => x.maneuver)).toEqual(['depart', 'right', 'arrive']);
    expect(s[0].distanceM).toBe(300);
    expect(s[1].distanceM).toBe(120);
  });
});

describe('destinationSide', () => {
  // Noordwaarts over de Ceintuurbaan-achtige lijn (lat neemt toe).
  const line: [number, number][] = [[52.3530, 4.8950], [52.3535, 4.8950], [52.3540, 4.8950]];
  it('adres oostelijk bij noordwaarts rijden = rechts', () => {
    expect(destinationSide(line, { lat: 52.3540, lng: 4.8952 })?.side).toBe('right');
  });
  it('adres westelijk = links', () => {
    expect(destinationSide(line, { lat: 52.3540, lng: 4.8948 })?.side).toBe('left');
  });
  it('adres recht vooruit = ahead, met afstand', () => {
    const r = destinationSide(line, { lat: 52.35405, lng: 4.8950 });
    expect(r?.side).toBe('ahead');
    expect(r!.offsetM).toBeGreaterThan(4);
  });
});

describe('TomTom maximumsnelheid', () => {
  const route = {
    summary: { lengthInMeters: 1000, travelTimeInSeconds: 100 },
    legs: [{ points: [{ latitude: 52.37, longitude: 4.9 }, { latitude: 52.371, longitude: 4.9 }, { latitude: 52.372, longitude: 4.9 }] }],
    sections: [
      { sectionType: 'TRAVEL_MODE', startPointIndex: 0, endPointIndex: 2 },
      { sectionType: 'SPEED_LIMIT', startPointIndex: 0, endPointIndex: 1, maxSpeedLimitInKmh: 30 },
      { sectionType: 'SPEED_LIMIT', startPointIndex: 1, endPointIndex: 2, maxSpeedLimitInKmh: 50 },
    ],
    guidance: { instructions: [] },
  };
  it('leest limieten en vraagt ze op', async () => {
    const urls: string[] = [];
    const f: FetchLike = async (u) => {
      urls.push(u);
      return { ok: true, status: 200, json: async () => ({ routes: [route] }) } as Awaited<ReturnType<FetchLike>>;
    };
    const r = await new TomTomTrafficProvider('k', new MockRoutingProvider(), f).route([{ lat: 52.37, lng: 4.9 }, { lat: 52.372, lng: 4.9 }], { steps: true, prefer: 'shortest' });
    expect(urls[0]).toContain('sectionType=speedLimit');
    expect(r.speedLimits).toEqual([{ from: 0, to: 1, kmh: 30 }, { from: 1, to: 2, kmh: 50 }]);
    expect(speedLimitAt(r.speedLimits, 0)).toBe(30);
    expect(speedLimitAt(r.speedLimits, 1)).toBe(50);
    expect(speedLimitAt(r.speedLimits, 5)).toBeUndefined();
  });
  it('valt terug zonder limieten bij status 400', async () => {
    const urls: string[] = [];
    const f: FetchLike = async (u) => {
      urls.push(u);
      const bad = u.includes('sectionType');
      return { ok: !bad, status: bad ? 400 : 200, json: async () => ({ routes: [{ ...route, sections: [] }] }) } as Awaited<ReturnType<FetchLike>>;
    };
    const r = await new TomTomTrafficProvider('k', new MockRoutingProvider(), f).route([{ lat: 52.37, lng: 4.9 }, { lat: 52.372, lng: 4.9 }], { steps: true, prefer: 'shortest' });
    expect(urls).toHaveLength(2);
    expect(r.coordinates).toHaveLength(3);
    expect(r.speedLimits).toBeUndefined();
  });
});

describe('rijrichting bij herberekenen', () => {
  it('TomTom krijgt vehicleHeading mee', async () => {
    let url = '';
    const f: FetchLike = async (u) => {
      url = u;
      return { ok: true, status: 200, json: async () => ({ routes: [{ summary: { lengthInMeters: 10, travelTimeInSeconds: 2 }, legs: [{ points: [{ latitude: 52.37, longitude: 4.9 }, { latitude: 52.371, longitude: 4.9 }] }] }] }) } as Awaited<ReturnType<FetchLike>>;
    };
    await new TomTomTrafficProvider('k', new MockRoutingProvider(), f).route([{ lat: 52.37, lng: 4.9 }, { lat: 52.371, lng: 4.9 }], { heading: 183.6 });
    expect(url).toContain('vehicleHeading=184');
  });
});
