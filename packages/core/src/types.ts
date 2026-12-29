/**
 * Domeinmodel van SwiftRoute AI.
 * Deze types worden gedeeld door web, mobiel, backend-API's en tests.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

export type DeliveryStatus =
  | 'pending' // Nog te bezorgen
  | 'en_route' // Onderweg
  | 'delivered' // Afgeleverd
  | 'not_home' // Niet thuis
  | 'refused' // Geweigerd
  | 'wrong_address' // Onjuist adres
  | 'retry'; // Opnieuw proberen

export const DELIVERY_STATUSES: DeliveryStatus[] = [
  'pending',
  'en_route',
  'delivered',
  'not_home',
  'refused',
  'wrong_address',
  'retry',
];

/** Statussen waarbij de stop als afgehandeld geldt (niet meer in te plannen). */
export const FINAL_STATUSES: DeliveryStatus[] = ['delivered', 'refused', 'wrong_address', 'not_home'];
/** Statussen die als mislukte levering tellen. */
export const FAILED_STATUSES: DeliveryStatus[] = ['not_home', 'refused', 'wrong_address'];

export type OptimizationMode = 'fastest' | 'shortest' | 'smart';
export type GeocodeStatus = 'pending' | 'ok' | 'ambiguous' | 'failed';
export type NavigationApp = 'internal' | 'google' | 'apple' | 'waze';
export type VehicleType = 'car' | 'van' | 'bike' | 'ebike' | 'scooter' | 'truck';

export interface ParsedAddress {
  raw: string;
  street?: string;
  houseNumber?: string;
  houseNumberAddition?: string;
  postalCode?: string;
  city?: string;
  country: string;
  notes?: string;
  timeWindowStart?: string; // "HH:MM"
  timeWindowEnd?: string; // "HH:MM"
  /** Uit een foto gelezen en (deels) onzeker: laat de bezorger dit adres controleren. */
  needsReview?: boolean;
  /** Al gekozen via autocomplete: exacte locatie bekend, opnieuw geocoderen is niet nodig. */
  resolved?: ResolvedLocation;
}

export interface ResolvedLocation {
  lat: number;
  lng: number;
  formattedAddress: string;
  provider: string;
}

export type AddressIssueCode =
  | 'missing_house_number'
  | 'missing_street'
  | 'missing_postal_code_and_city'
  | 'invalid_postal_code'
  | 'invalid_time_window'
  | 'unparseable'
  | 'scan_uncertain';

export interface AddressIssue {
  code: AddressIssueCode;
  message: string;
  severity: 'error' | 'warning';
}

export interface ProofOfDelivery {
  photoUri?: string;
  signatureDataUrl?: string;
  note?: string;
  recipientName?: string;
  capturedAt: string;
}

export interface Stop {
  id: string;
  routeId: string;
  rawAddress: string;
  street?: string;
  houseNumber?: string;
  houseNumberAddition?: string;
  postalCode?: string;
  city?: string;
  country: string;
  formattedAddress?: string;
  lat?: number;
  lng?: number;
  geocodeStatus: GeocodeStatus;
  /** Technische fout bij geocoderen (dienst onbereikbaar) — opnieuw proberen kan helpen. */
  geocodeError?: string;
  geocodeConfidence?: number;
  geocodeProvider?: string;
  /** Plaats in de (geoptimaliseerde) volgorde, 1-based. */
  sequence: number;
  /** Oorspronkelijke invoervolgorde, 1-based — voor de vergelijking origineel vs. geoptimaliseerd. */
  originalSequence: number;
  status: DeliveryStatus;
  timeWindowStart?: string;
  timeWindowEnd?: string;
  /** Verwachte servicetijd aan de deur in seconden. */
  serviceTimeSec: number;
  /** Handmatig vastgezet: blijft op zijn plek bij herberekening. */
  locked: boolean;
  notes?: string;
  eta?: string; // ISO
  completedAt?: string; // ISO
  attempts: number;
  proof?: ProofOfDelivery;
  updatedAt: string; // ISO
  version: number;
  /** Laatst bekende versie op de server (voor optimistic concurrency bij offline sync). */
  serverVersion?: number;
}

export interface BreakRule {
  /** Pauze nemen na zoveel minuten werktijd. */
  afterMinutes: number;
  durationMinutes: number;
}

export interface VehicleProfile {
  type: VehicleType;
  /** Optionele voertuigbeperkingen (doorgegeven aan routeproviders die het ondersteunen). */
  heightM?: number;
  weightT?: number;
  avoidTolls?: boolean;
  avoidHighways?: boolean;
}

export interface Place {
  label: string;
  lat: number;
  lng: number;
}

export type RouteStatus = 'draft' | 'optimized' | 'active' | 'completed' | 'archived';

export interface RouteMetrics {
  totalDistanceM: number;
  totalDriveSec: number;
  totalServiceSec: number;
  totalBreakSec: number;
  totalWaitSec: number;
  totalDurationSec: number;
  startTime: string;
  endTime: string;
  stopCount: number;
  lateStops: number;
}

export interface RouteComparison {
  original: RouteMetrics;
  optimized: RouteMetrics;
  savedSec: number;
  savedM: number;
  savedPct: number;
}

export interface RouteWarning {
  code:
    | 'mock_routing'
    | 'mock_geocoding'
    | 'time_window_violation'
    | 'ungeocoded_stops'
    | 'no_traffic_data'
    | 'long_route'
    | 'break_inserted'
    | 'partial_matrix';
  message: string;
  stopIds?: string[];
}

export interface Route {
  id: string;
  userId: string;
  name: string;
  mode: OptimizationMode;
  status: RouteStatus;
  start?: Place;
  end?: Place;
  /** Geplande vertrektijd (ISO). */
  startTime: string;
  vehicle: VehicleProfile;
  breaks: BreakRule[];
  stops: Stop[];
  metrics?: RouteMetrics;
  comparison?: RouteComparison;
  warnings: RouteWarning[];
  /** Gecodeerde polyline van de geoptimaliseerde rijroute (lat,lng paren). */
  geometry?: [number, number][];
  routingProvider?: string;
  /** Niet optimaliseren: rijden in de volgorde van de (papieren) rittenlijst; alleen rijtijden en route berekenen. */
  keepOrder?: boolean;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface UserSettings {
  preferredNavigation: NavigationApp;
  defaultOptimizationMode: OptimizationMode;
  defaultStart?: Place;
  /** Vaste eindstop (bv. depot of thuis). */
  defaultEnd?: Place;
  /** Rit eindigt waar hij begon (terug naar het beginpunt). */
  endAtStart?: boolean;
  defaultServiceTimeSec: number;
  voiceGuidance: boolean;
  autoAdvance: boolean;
  language: 'nl' | 'en';
  vehicle: VehicleProfile;
  breaks: BreakRule[];
}

export const DEFAULT_SETTINGS: UserSettings = {
  preferredNavigation: 'internal',
  defaultOptimizationMode: 'smart',
  defaultServiceTimeSec: 90,
  voiceGuidance: true,
  autoAdvance: true,
  language: 'nl',
  vehicle: { type: 'van' },
  breaks: [{ afterMinutes: 270, durationMinutes: 30 }],
};

export type RouteEventType =
  | 'route_created'
  | 'route_optimized'
  | 'route_reoptimized'
  | 'stop_status_changed'
  | 'stop_added'
  | 'stop_removed'
  | 'stop_updated'
  | 'deviation_detected'
  | 'navigation_started';

export interface RouteEvent {
  id: string;
  routeId: string;
  stopId?: string;
  type: RouteEventType;
  timestamp: string;
  metadata?: Record<string, unknown>;
}
