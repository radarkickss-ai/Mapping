'use client';
import { createAppStore } from '@swiftroute/client';
import type { KeyValueStore } from '@swiftroute/core';
import { api } from './api';
import { supabase } from './supabase';

const localKv: KeyValueStore = {
  getItem: async (k) => (typeof localStorage === 'undefined' ? null : localStorage.getItem(k)),
  setItem: async (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      console.warn('Lokale opslag vol; oudste gegevens blijven op de server bewaard.');
    }
  },
  removeItem: async (k) => localStorage.removeItem(k),
};

export const { useStore, offlineQueue } = createAppStore({
  api,
  storage: localKv,
  getSupabase: supabase,
  isOnline: () => typeof navigator === 'undefined' || navigator.onLine,
  storageKey: 'swiftroute.web',
});

export const useRoute = (id?: string) => useStore((s) => s.routes.find((r) => r.id === (id ?? s.activeRouteId)));
