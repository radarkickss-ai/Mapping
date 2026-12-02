import { describe, expect, it } from 'vitest';
import { createRoute, parseAddressLine, stopFromAddress } from '@swiftroute/core';
import { optimizeRequest } from '../lib/server/schemas';

describe('invoervalidatie', () => {
  it('weigert te grote of ongeldige routes', () => {
    const route = createRoute({ userId: 'u' });
    expect(optimizeRequest.safeParse({ route }).success).toBe(true);
    expect(optimizeRequest.safeParse({ route: { ...route, mode: 'teleport' } }).success).toBe(false);
    const stop = stopFromAddress(route.id, parseAddressLine('Damrak 1, Amsterdam'), 1);
    expect(optimizeRequest.safeParse({ route: { ...route, stops: Array(251).fill(stop) } }).success).toBe(false);
  });
});
