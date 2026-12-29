import { z } from 'zod';

/** Invoervalidatie voor alle API-routes. */
const latLng = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
const place = latLng.extend({ label: z.string().max(200) });
const hhmm = z.string().regex(/^\d{2}:\d{2}$/);

export const parsedAddressSchema = z.object({
  raw: z.string().min(1).max(500),
  street: z.string().max(200).optional(),
  houseNumber: z.string().max(20).optional(),
  houseNumberAddition: z.string().max(20).optional(),
  postalCode: z.string().max(20).optional(),
  city: z.string().max(100).optional(),
  country: z.string().min(2).max(2),
  notes: z.string().max(2000).optional(),
  timeWindowStart: hhmm.optional(),
  timeWindowEnd: hhmm.optional(),
});

export const geocodeRequest = z.object({ addresses: z.array(parsedAddressSchema).min(1).max(250), near: latLng.optional() });

const stopSchema = z
  .object({
    id: z.string().min(1).max(64),
    routeId: z.string().max(64),
    rawAddress: z.string().max(500),
    country: z.string().max(2),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    geocodeStatus: z.enum(['pending', 'ok', 'ambiguous', 'failed']),
    sequence: z.number().int().positive(),
    originalSequence: z.number().int().positive(),
    status: z.enum(['pending', 'en_route', 'delivered', 'not_home', 'refused', 'wrong_address', 'retry']),
    timeWindowStart: hhmm.optional(),
    timeWindowEnd: hhmm.optional(),
    serviceTimeSec: z.number().int().min(0).max(7200),
    locked: z.boolean(),
    version: z.number().int(),
  })
  .passthrough();

export const routeSchema = z
  .object({
    id: z.string().min(1).max(64),
    userId: z.string().max(64),
    name: z.string().max(200),
    mode: z.enum(['fastest', 'shortest', 'smart']),
    status: z.enum(['draft', 'optimized', 'active', 'completed', 'archived']),
    start: place.optional(),
    end: place.optional(),
    startTime: z.string().datetime(),
    vehicle: z.object({ type: z.enum(['car', 'van', 'bike', 'ebike', 'scooter', 'truck']) }).passthrough(),
    breaks: z.array(z.object({ afterMinutes: z.number().min(0).max(1440), durationMinutes: z.number().min(0).max(240) })).max(5),
    stops: z.array(stopSchema).max(250),
    warnings: z.array(z.any()).default([]),
    version: z.number().int(),
  })
  .passthrough();

export const optimizeRequest = z.object({
  route: routeSchema,
  options: z
    .object({
      reoptimize: z.boolean().optional(),
      origin: latLng.optional(),
      departure: z.string().datetime().optional(),
      geometry: z.boolean().optional(),
    })
    .default({}),
});

export const geometryRequest = z.object({ points: z.array(latLng).min(2).max(250), steps: z.boolean().optional(), prefer: z.enum(['fastest', 'shortest', 'balanced']).optional(), heading: z.number().min(0).max(360).optional() });

export const assistantRequest = z.object({ question: z.string().min(1).max(500), route: routeSchema.optional() });
