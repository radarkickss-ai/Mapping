import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { createApi, createAppStore } from '@swiftroute/client';
import type { KeyValueStore } from '@swiftroute/core';
import { config } from './config';
import { supabase } from './supabase';

/**
 * Alle zware berekeningen (geocodering, matrix, optimalisatie) draaien server-side;
 * de telefoon bewaart route en wachtrij lokaal zodat afvinken offline blijft werken.
 */
export const api = createApi({
  baseUrl: config.apiUrl,
  getAccessToken: async () => (await supabase()?.auth.getSession())?.data.session?.access_token,
});

let online = true;
NetInfo.addEventListener((s) => {
  const was = online;
  online = !!s.isConnected && s.isInternetReachable !== false;
  if (online && !was) void useStore.getState().flush();
});

const kv: KeyValueStore = {
  getItem: (k) => AsyncStorage.getItem(k),
  setItem: (k, v) => AsyncStorage.setItem(k, v),
  removeItem: (k) => AsyncStorage.removeItem(k),
};

export const { useStore, offlineQueue } = createAppStore({ api, storage: kv, getSupabase: supabase, isOnline: () => online, storageKey: 'swiftroute.ios' });
export const isOnline = () => online;
export const useRoute = (id?: string) => useStore((s) => s.routes.find((r) => r.id === (id ?? s.activeRouteId)));
