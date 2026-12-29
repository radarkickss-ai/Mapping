import { describe, expect, it } from 'vitest';
import { buildRouteIndex, cameraTiles, camerasOnRoute, nextCamera, parseOverpassCameras } from '../src';

describe('flitsers', () => {
  const osm: Parameters<typeof parseOverpassCameras>[0] = {
    elements: [
      { type: 'node', id: 1, lat: 52.3535, lon: 4.8951, tags: { highway: 'speed_camera', maxspeed: '50' } },
      { type: 'node', id: 2, lat: 52.36, lon: 4.9 },
      { type: 'node', id: 3, lat: 52.37, lon: 4.9 },
      { type: 'relation', id: 9, tags: { type: 'enforcement', enforcement: 'average_speed', maxspeed: '100' }, members: [{ type: 'node', ref: 2, role: 'from' }, { type: 'node', ref: 3, role: 'to' }] },
    ],
  };
  it('leest flitspalen en trajectcontroles', () => {
    const c = parseOverpassCameras(osm);
    expect(c).toHaveLength(3);
    expect(c.find((x) => x.id === 'n1')).toMatchObject({ kind: 'fixed', maxspeed: 50 });
    expect(c.find((x) => x.id === 'n2')).toMatchObject({ kind: 'section_start', maxspeed: 100 });
    expect(c.find((x) => x.id === 'n3')?.kind).toBe('section_end');
  });
  it('vindt flitsers op de route en de eerstvolgende', () => {
    const idx = buildRouteIndex([[52.353, 4.895], [52.354, 4.895], [52.355, 4.895]]);
    const cams = parseOverpassCameras(osm);
    const on = camerasOnRoute(idx, cams);
    expect(on.map((x) => x.camera.id)).toEqual(['n1']); // trajectpunten liggen niet op deze route
    expect(on[0].alongM).toBeGreaterThan(50);
    expect(nextCamera(on, 0)?.distM).toBeCloseTo(on[0].alongM, 0);
    expect(nextCamera(on, on[0].alongM + 20)).toBeUndefined();
  });
  it('tegels', () => {
    expect(cameraTiles([{ lat: 52.37, lng: 4.9 }, { lat: 52.24, lng: 4.9 }])).toEqual(['52.25,4.75', '52.00,4.75']);
  });
});
