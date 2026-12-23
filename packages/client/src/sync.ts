import { resolveStopConflict, type ConflictResolver, type Mutation, type Route, type Stop, type SyncOutcome, type UserSettings } from '@swiftroute/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { routeToRow, rowToRoute, rowToSettings, rowToStop, settingsToRow, stopPatchToRpc, stopToRow } from './db';

const isNetworkError = (e: unknown) => e instanceof TypeError || /fetch|network/i.test(String((e as Error)?.message));

/**
 * Verstuurt offline-mutaties naar Supabase. RLS zorgt dat alleen eigen gegevens geschreven kunnen worden.
 * Geeft null in lokale modus.
 */
export function makeSender(sb: SupabaseClient | null): { send: (m: Mutation) => Promise<SyncOutcome>; resolve: ConflictResolver } | null {
  if (!sb) return null;
  const send = async (m: Mutation): Promise<SyncOutcome> => {
    try {
      switch (m.type) {
        case 'route.upsert': {
          const route = (m.payload as { route: Route }).route;
          let { error } = await sb.from('routes').upsert(routeToRow(route));
          // Database nog zonder kolom keep_order (migratie niet gedraaid): zonder die kolom opslaan; lijstvolgorde blijft op het toestel.
          if (error && /keep_order/.test(error.message)) {
            const { keep_order: _omit, ...row } = routeToRow(route);
            ({ error } = await sb.from('routes').upsert(row));
          }
          if (error) return { ok: false, retryable: !error.code?.startsWith('42'), error: error.message };
          if (route.stops) {
            if (route.stops.length) {
              const { error: e2 } = await sb.from('stops').upsert(route.stops.map(stopToRow));
              if (e2) return { ok: false, retryable: !e2.code?.startsWith('42'), error: e2.message };
            }
            const ids = route.stops.map((s) => s.id);
            const del = sb.from('stops').delete().eq('route_id', route.id);
            const { error: e3 } = ids.length ? await del.not('id', 'in', `(${ids.join(',')})`) : await del;
            if (e3) return { ok: false, retryable: true, error: e3.message };
          }
          return { ok: true };
        }
        case 'settings.upsert': {
          const { data: auth } = await sb.auth.getSession();
          const uid = auth.session?.user.id;
          if (!uid) return { ok: false, retryable: true, error: 'Niet ingelogd' };
          const { error } = await sb.from('user_settings').upsert(settingsToRow(m.payload as unknown as UserSettings, uid), { onConflict: 'user_id' });
          return error ? { ok: false, retryable: !error.code?.startsWith('42'), error: error.message } : { ok: true };
        }
        case 'route.patch': {
          const { error } = await sb.from('routes').update(m.payload).eq('id', m.entityId);
          return error ? { ok: false, retryable: true, error: error.message } : { ok: true };
        }
        case 'route.delete': {
          const { error } = await sb.from('routes').delete().eq('id', m.entityId);
          return error ? { ok: false, retryable: true, error: error.message } : { ok: true };
        }
        case 'stop.update': {
          const { data, error } = await sb.rpc('apply_stop_update', { p_id: m.entityId, p_base_version: m.baseVersion ?? null, p_patch: stopPatchToRpc(m.payload as Partial<Stop>) });
          if (error) return { ok: false, retryable: true, error: error.message };
          if (data?.conflict) return { ok: false, conflict: true, remote: rowToStop(data.remote) as unknown as Record<string, unknown> };
          if (data?.error === 'not_found') return { ok: true }; // stop is nog niet gesynchroniseerd: de route-upsert neemt de status mee
          return { ok: true };
        }
        case 'event.insert': {
          const e = m.payload as { id: string; routeId: string; stopId?: string; type: string; timestamp: string; metadata?: unknown };
          const { error } = await sb.from('route_events').upsert({ id: e.id, route_id: e.routeId, stop_id: e.stopId ?? null, event_type: e.type, timestamp: e.timestamp, metadata: e.metadata ?? {} });
          // Event bij een nog niet gesynchroniseerde stop: niet blokkeren.
          return error && !error.code?.startsWith('23') ? { ok: false, retryable: true, error: error.message } : { ok: true };
        }
        default:
          return { ok: true };
      }
    } catch (e) {
      return { ok: false, retryable: isNetworkError(e), error: (e as Error).message };
    }
  };
  const resolve: ConflictResolver = (m, remote) => {
    const { merged } = resolveStopConflict(m.payload as Partial<Stop>, remote as Partial<Stop>);
    return { action: 'retry', payload: merged as Record<string, unknown>, baseVersion: (remote as Partial<Stop>).version };
  };
  return { send, resolve };
}

/** Laad alle routes van de ingelogde gebruiker (RLS filtert automatisch). */
export async function loadRemoteRoutes(sb: SupabaseClient | null): Promise<Route[] | null> {
  if (!sb) return null;
  const { data: routes, error } = await sb.from('routes').select('*').order('created_at', { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  if (!routes?.length) return [];
  const { data: stops, error: e2 } = await sb.from('stops').select('*').in('route_id', routes.map((r) => r.id)).order('sequence_number');
  if (e2) throw new Error(e2.message);
  return routes.map((r) => rowToRoute(r, (stops ?? []).filter((s) => s.route_id === r.id)));
}

/** Realtime: wijzigingen van een ander apparaat (telefoon ↔ dashboard) direct verwerken. */
export function subscribeRealtime(sb: SupabaseClient | null, onStop: (s: Stop) => void, onRouteChanged: (routeId: string) => void): () => void {
  if (!sb) return () => {};
  const channel = sb
    .channel('swiftroute-sync')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'stops' }, (payload: { eventType: string; new: any; old: any }) => {
      if (payload.eventType !== 'DELETE' && payload.new) onStop(rowToStop(payload.new));
      else if (payload.old && (payload.old as { route_id?: string }).route_id) onRouteChanged((payload.old as { route_id: string }).route_id);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'routes' }, (payload: { new: any; old: any }) => {
      const id = (payload.new as { id?: string })?.id ?? (payload.old as { id?: string })?.id;
      if (id) onRouteChanged(id);
    })
    .subscribe();
  return () => {
    void sb.removeChannel(channel);
  };
}

/** Instellingen van de ingelogde gebruiker (aangemaakt bij registratie door de database-trigger). */
export async function loadRemoteSettings(sb: SupabaseClient | null): Promise<UserSettings | null> {
  if (!sb) return null;
  const { data, error } = await sb.from('user_settings').select('*').maybeSingle();
  if (error) throw new Error(error.message);
  return data ? rowToSettings(data) : null;
}
