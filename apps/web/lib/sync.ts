'use client';
import { loadRemoteRoutes as load, loadRemoteSettings as loadSettings, subscribeRealtime as sub } from '@swiftroute/client';
import type { Stop } from '@swiftroute/core';
import { supabase } from './supabase';

export const loadRemoteRoutes = () => load(supabase());
export const subscribeRealtime = (onStop: (s: Stop) => void, onRouteChanged: (id: string) => void) => sub(supabase(), onStop, onRouteChanged);
export const loadRemoteSettings = () => loadSettings(supabase());
