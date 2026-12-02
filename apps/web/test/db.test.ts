import { describe, expect, it } from 'vitest';
import { parseEwkbPoint, routeToRow, rowToRoute, stopPatchToRpc, stopToRow } from '../lib/db';
import { optimizeRequest } from '../lib/server/schemas';
import { applyGeocode, createRoute, MockGeocoder, parseAddressLine, stopFromAddress } from '@swiftroute/core';

function ewkb(lng: number, lat: number) {
  const buf = new ArrayBuffer(25);
  const v = new DataView(buf);
  v.setUint8(0, 1);
  v.setUint32(1, 0x20000001, true);
  v.setUint32(5, 4326, true);
  v.setFloat64(9, lng, true);
  v.setFloat64(17, lat, true);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('databasemapping', () => {
  it('leest PostGIS EWKB-punten', () => {
    expect(parseEwkbPoint(ewkb(4.9041, 52.3676))).toEqual({ lng: 4.9041, lat: 52.3676 });
    expect(parseEwkbPoint('zz')).toBeUndefined();
  });

  it('route ↔ rijen is omkeerbaar', async () => {
    const route = createRoute({ userId: 'u', start: { label: 'Depot', lat: 52.37, lng: 4.9 } });
    const a = parseAddressLine('Damrak 1, 1012 LG Amsterdam [09:00-12:00]');
    route.stops.push(applyGeocode(stopFromAddress(route.id, a, 1), await new MockGeocoder().geocode(a)));
    const row = { ...routeToRow(route), user_id: 'u', start_location: ewkb(4.9, 52.37), created_at: route.createdAt, updated_at: route.updatedAt };
    const stopRow = { ...stopToRow(route.stops[0]), time_window_start: '09:00:00', time_window_end: '12:00:00', updated_at: route.stops[0].updatedAt };
    const back = rowToRoute(row, [stopRow]);
    expect(back.start).toEqual({ label: 'Depot', lat: 52.37, lng: 4.9 });
    expect(back.stops[0]).toMatchObject({ id: route.stops[0].id, timeWindowStart: '09:00', timeWindowEnd: '12:00', lat: route.stops[0].lat, serverVersion: 2 });
  });

  it('RPC-patch bevat alleen gewijzigde velden', () => {
    expect(stopPatchToRpc({ status: 'delivered', completedAt: 'x' })).toEqual({ delivery_status: 'delivered', completed_at: 'x' });
  });
});

describe('invoervalidatie', () => {
  it('weigert te grote of ongeldige routes', () => {
    const route = createRoute({ userId: 'u' });
    expect(optimizeRequest.safeParse({ route }).success).toBe(true);
    expect(optimizeRequest.safeParse({ route: { ...route, mode: 'teleport' } }).success).toBe(false);
    const stop = stopFromAddress(route.id, parseAddressLine('Damrak 1, Amsterdam'), 1);
    expect(optimizeRequest.safeParse({ route: { ...route, stops: Array(251).fill(stop) } }).success).toBe(false);
  });
});
