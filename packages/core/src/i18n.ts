import type { DeliveryStatus, OptimizationMode } from './types';

/** Meertaligheid: Nederlands is de standaard; nieuwe talen voeg je hier toe. */
export const translations = {
  nl: {
    status: {
      pending: 'Nog te bezorgen',
      en_route: 'Onderweg',
      delivered: 'Afgeleverd',
      not_home: 'Niet thuis',
      refused: 'Geweigerd',
      wrong_address: 'Onjuist adres',
      retry: 'Opnieuw proberen',
    } satisfies Record<DeliveryStatus, string>,
    mode: { fastest: 'Snelste route', shortest: 'Kortste route', smart: 'Slimste route' } satisfies Record<OptimizationMode, string>,
    modeDescription: {
      fastest: 'Optimaliseert op totale reistijd.',
      shortest: 'Optimaliseert op totale rijafstand.',
      smart: 'Combineert reistijd, afstand, verkeer en afleverbeperkingen.',
    } satisfies Record<OptimizationMode, string>,
  },
  en: {
    status: {
      pending: 'To deliver',
      en_route: 'En route',
      delivered: 'Delivered',
      not_home: 'Not home',
      refused: 'Refused',
      wrong_address: 'Wrong address',
      retry: 'Retry',
    } satisfies Record<DeliveryStatus, string>,
    mode: { fastest: 'Fastest route', shortest: 'Shortest route', smart: 'Smartest route' } satisfies Record<OptimizationMode, string>,
    modeDescription: {
      fastest: 'Optimises total travel time.',
      shortest: 'Optimises total driving distance.',
      smart: 'Balances time, distance, traffic and delivery constraints.',
    } satisfies Record<OptimizationMode, string>,
  },
} as const;

export type Language = keyof typeof translations;

export function statusLabel(s: DeliveryStatus, lang: Language = 'nl'): string {
  return translations[lang].status[s];
}

export function modeLabel(m: OptimizationMode, lang: Language = 'nl'): string {
  return translations[lang].mode[m];
}

/** Kleuren per status (kaart + UI): groen afgeleverd, oranje huidig, blauw open, rood probleem. */
export const STATUS_COLORS: Record<DeliveryStatus, string> = {
  pending: '#3B82F6',
  retry: '#3B82F6',
  en_route: '#F97316',
  delivered: '#22C55E',
  not_home: '#EF4444',
  refused: '#EF4444',
  wrong_address: '#EF4444',
};
