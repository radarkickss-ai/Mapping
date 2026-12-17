import { describe, expect, it } from 'vitest';
import { announcementStage, bearingDeg, buildRouteIndex, formatNavDistance, maneuverText, navProgress, osrmManeuver, projectOnRoute, stepPositions } from '../src';

// Een L-vormige route: 500 m naar het oosten, dan 500 m naar het noorden.
const lat0 = 52.37, lng0 = 4.9;
const dLng = 500 / (111320 * Math.cos((lat0 * Math.PI) / 180));
const dLat = 500 / 110574;
const line: [number, number][] = [[lat0, lng0], [lat0, lng0 + dLng / 2], [lat0, lng0 + dLng], [lat0 + dLat / 2, lng0 + dLng], [lat0 + dLat, lng0 + dLng]];
const steps = [
  { location: line[0], instruction: 'Vertrek', maneuver: 'depart' as const, street: 'Oostweg' },
  { location: line[2], instruction: 'Ga linksaf', maneuver: 'left' as const, street: 'Noordstraat' },
  { location: line[4], instruction: 'Aangekomen', maneuver: 'arrive' as const },
];

describe('turn-by-turn navigatie', () => {
  const idx = buildRouteIndex(line);
  const along = stepPositions(steps, idx);

  it('meet de route en de positie van elke manoeuvre', () => {
    expect(idx.total).toBeGreaterThan(990);
    expect(idx.total).toBeLessThan(1010);
    expect(along[1]).toBeCloseTo(500, -1);
  });

  it('weet hoe ver de volgende afslag is en welke richting de route op gaat', () => {
    const pos = { lat: lat0 + 0.00005, lng: lng0 + dLng * 0.3 }; // 150 m gereden, ~5 m naast de weg
    const p = navProgress(pos, idx, along);
    expect(p.nextStep).toBe(1);
    expect(p.distToNextM).toBeCloseTo(350, -1);
    expect(p.offRouteM).toBeLessThan(8);
    expect(Math.round(p.bearing)).toBe(90); // oost
    expect(p.remainingM).toBeCloseTo(850, -1);
  });

  it('springt na de afslag naar de volgende manoeuvre', () => {
    const p = navProgress({ lat: lat0 + dLat * 0.2, lng: lng0 + dLng }, idx, along);
    expect(p.nextStep).toBe(2);
    expect(Math.round(p.bearing)).toBe(0); // noord
  });

  it('projecteert niet terug op een eerder deel van de route', () => {
    const p = projectOnRoute({ lat: lat0 + dLat * 0.9, lng: lng0 + dLng }, idx, 3);
    expect(p.segment).toBe(3);
  });

  it('teksten en afstanden zoals Google/Apple', () => {
    expect(maneuverText(steps[1])).toBe('Sla linksaf naar Noordstraat');
    expect(maneuverText({ instruction: '', maneuver: 'roundabout', exit: 2, street: 'Rokin' })).toBe('Neem op de rotonde de 2e afslag naar Rokin');
    expect(formatNavDistance(1234)).toBe('1,2 km');
    expect(formatNavDistance(347)).toBe('350 m');
    expect(formatNavDistance(123)).toBe('120 m');
    expect(formatNavDistance(42)).toBe('40 m');
    expect(osrmManeuver('turn', 'slight right')).toBe('slight-right');
    expect(osrmManeuver('roundabout', 'right')).toBe('roundabout');
    expect(bearingDeg({ lat: 52, lng: 4 }, { lat: 52, lng: 5 })).toBeCloseTo(89.6, 0);
  });

  it('kondigt aan op ver, dichtbij en nu', () => {
    expect(announcementStage(400, 14)).toBe('far');
    expect(announcementStage(100)).toBe('near');
    expect(announcementStage(20)).toBe('now');
    expect(announcementStage(145)).toBe(null);
    expect(announcementStage(900, 10)).toBe(null);
  });
});
