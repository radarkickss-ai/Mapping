import { describe, expect, it } from 'vitest';
import { parseEwkbPoint, routeToRow, rowToRoute, rowToSettings, settingsToRow, stopPatchToRpc, stopToRow } from '../src/db';

import { applyGeocode, createRoute, DEFAULT_SETTINGS, MockGeocoder, parseAddressLine, stopFromAddress } from '@swiftroute/core';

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

  it('instellingen ↔ user_settings-rij is omkeerbaar', () => {
    const settings = { ...DEFAULT_SETTINGS, preferredNavigation: 'apple' as const, defaultStart: { label: 'Depot', lat: 52.37, lng: 4.9 }, breaks: [] };
    const row = settingsToRow(settings, 'u1');
    expect(row).toMatchObject({ user_id: 'u1', preferred_navigation: 'apple', default_start_location: 'SRID=4326;POINT(4.9 52.37)' });
    expect(rowToSettings({ ...row, default_start_location: ewkb(4.9, 52.37) })).toEqual(settings);
  });

  it('RPC-patch bevat alleen gewijzigde velden', () => {
    expect(stopPatchToRpc({ status: 'delivered', completedAt: 'x' })).toEqual({ delivery_status: 'delivered', completed_at: 'x' });
  });
});


describe('lijstvolgorde zonder databasekolom', () => {
  it('rowToRoute laat keepOrder weg als de kolom ontbreekt', async () => {
    const { rowToRoute } = await import('../src/db');
    const base = { id: 'r1', route_name: 'x', optimization_mode: 'smart', status: 'draft', start_time: new Date().toISOString(), vehicle: { type: 'van' }, breaks: [], warnings: [], version: 1, created_at: '', updated_at: '' };
    expect('keepOrder' in rowToRoute(base as never, [])).toBe(false);
    expect(rowToRoute({ ...base, keep_order: true } as never, []).keepOrder).toBe(true);
  });
});
