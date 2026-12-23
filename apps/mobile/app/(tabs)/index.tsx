import {
  FINAL_STATUSES, formatClock, formatDistance, formatDuration, nextStop, parseAddressLine, routeProgress, splitAddressText,
  type LatLng, type ParsedAddress, type Route,
} from '@swiftroute/core';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, PanResponder, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AddressAutocomplete } from '../../src/components/AddressAutocomplete';
import { RouteMap } from '../../src/components/RouteMap';
import { Button, Segmented, StatusBadge, s } from '../../src/components/ui';
import { useRoute, useStore } from '../../src/lib/store';
import { colors } from '../../src/theme';

function needsOptimize(route?: Route) {
  if (!route) return false;
  const open = route.stops.filter((x) => !FINAL_STATUSES.includes(x.status) && x.geocodeStatus !== 'failed');
  return open.length > 0 && (!route.metrics || open.some((x) => !x.eta));
}

/**
 * Hoofdscherm zoals Apple Maps / Waze: kaart over het hele scherm, zoekbalk bovenin om adressen
 * snel achter elkaar toe te voegen en een onderpaneel met de stops en één grote actieknop.
 */
export default function MapHome() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height: screenH } = useWindowDimensions();
  const route = useRoute();
  const settings = useStore((st) => st.settings);
  const busy = useStore((st) => st.busy);
  const [me, setMe] = useState<LatLng | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Onderpaneel: inklapbaar door te slepen (zoals Apple/Google Maps).
  const snaps = useMemo(() => [150, Math.round(screenH * 0.45), Math.round(screenH * 0.8)], [screenH]);
  const [snap, setSnap] = useState(0);
  const height = useRef(new Animated.Value(snaps[0])).current;
  const startH = useRef(snaps[0]);
  useEffect(() => {
    Animated.spring(height, { toValue: snaps[snap], useNativeDriver: false, bounciness: 4 }).start();
  }, [snap, snaps, height]);
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 6,
      onPanResponderGrant: () => height.stopAnimation((v) => (startH.current = v)),
      onPanResponderMove: (_, g) => height.setValue(Math.max(snaps[0], Math.min(snaps[2], startH.current - g.dy))),
      onPanResponderRelease: (_, g) => {
        const h = startH.current - g.dy - g.vy * 120;
        let best = 0;
        snaps.forEach((v, i) => (Math.abs(v - h) < Math.abs(snaps[best] - h) ? (best = i) : null));
        setSnap(best);
        if (best === snap) Animated.spring(height, { toValue: snaps[best], useNativeDriver: false }).start();
      },
    }),
  ).current;

  useEffect(() => {
    let sub: Location.LocationSubscription | undefined;
    (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) return;
      sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, distanceInterval: 50 }, (p) => setMe({ lat: p.coords.latitude, lng: p.coords.longitude }));
    })();
    return () => sub?.remove();
  }, []);

  const flash = (msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2000);
  };

  const ensureRoute = (): Route => {
    const st = useStore.getState();
    const current = st.routes.find((r) => r.id === st.activeRouteId);
    if (current && !['completed', 'archived'].includes(current.status)) return current;
    const start = me ? { label: 'Mijn locatie', lat: me.lat, lng: me.lng } : settings.defaultStart;
    return st.newRoute({ start, startTime: new Date().toISOString() });
  };

  const addOne = async (a: ParsedAddress, label: string) => {
    setError(null);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const r = ensureRoute();
    try {
      await useStore.getState().addStopToRoute(r.id, a);
      const added = useStore.getState().routes.find((x) => x.id === r.id)?.stops.at(-1);
      if (added?.geocodeStatus === 'failed') setError(`"${label}" niet gevonden — kies een suggestie.`);
      else flash(`✓ ${label}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const addMany = async (text: string) => {
    const lines = splitAddressText(text);
    if (lines.length < 2) return false;
    const r = ensureRoute();
    const { failed } = await useStore.getState().importAddresses(r.id, lines.map((l) => parseAddressLine(l)));
    flash(`✓ ${lines.length - failed} adressen toegevoegd`);
    setSnap(1);
    return true;
  };

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const stops = route ? [...route.stops].sort((a, b) => a.sequence - b.sequence) : [];
  const open = stops.filter((x) => !FINAL_STATUSES.includes(x.status));
  const stale = needsOptimize(route);
  const next = route ? nextStop(route) : undefined;
  const p = route ? routeProgress(route) : undefined;
  const near = route?.start ?? me ?? settings.defaultStart;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <RouteMap route={route} me={me} fill bottomInset={snaps[snap]} topInset={insets.top + 70} />

      {/* Zoekbalk */}
      <View style={{ position: 'absolute', top: insets.top + 8, left: 12, right: 12, gap: 6 }}>
        <View style={{ backgroundColor: colors.navy900, borderRadius: 18, padding: 6, borderWidth: 1, borderColor: colors.border, shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 12 }}>
          <AddressAutocomplete
            near={near}
            placeholder={stops.length ? 'Volgend adres toevoegen…' : 'Adres toevoegen…'}
            onSelect={(a, label) => void addOne(a, label)}
          />
        </View>
        <Pressable
          onPress={async () => {
            const text = await Clipboard.getStringAsync();
            if (!(await addMany(text))) setError('Kopieer eerst een lijst met adressen (één per regel), bijvoorbeeld uit je mail of notities.');
          }}
          style={{ alignSelf: 'flex-start', backgroundColor: colors.navy900, borderRadius: 99, paddingHorizontal: 12, paddingVertical: 7, borderWidth: 1, borderColor: colors.border }}
        >
          <Text style={{ color: colors.text, fontSize: 13 }}>📋 Lijst plakken</Text>
        </Pressable>
        {!!busy && <Text style={{ alignSelf: 'flex-start', backgroundColor: colors.navy900, color: colors.neon, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 99, overflow: 'hidden' }}>{busy}</Text>}
        {!!toast && <Text style={{ alignSelf: 'flex-start', backgroundColor: colors.neon, color: colors.bg, fontWeight: '700', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 99, overflow: 'hidden' }}>{toast}</Text>}
        {!!error && (
          <Pressable onPress={() => setError(null)} style={{ backgroundColor: '#3b0d0d', borderRadius: 12, padding: 10 }}>
            <Text style={{ color: '#fca5a5' }}>{error}</Text>
          </Pressable>
        )}
      </View>

      {/* Onderpaneel */}
      <Animated.View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height, backgroundColor: colors.navy950, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, borderColor: colors.border }}>
        <View {...pan.panHandlers} style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 }}>
          <Pressable onPress={() => setSnap((x) => (x + 1) % 3)} hitSlop={10}>
            <View style={{ alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.2)', marginBottom: 8 }} />
          </Pressable>
          <Text style={[s.h2, { fontSize: 20 }]}>
            {stops.length ? `${open.length} stop${open.length === 1 ? '' : 's'}` : 'Nog geen adressen'}
            {p && p.delivered > 0 ? <Text style={{ color: colors.neon, fontSize: 14 }}>{`  ${p.delivered} afgeleverd`}</Text> : null}
          </Text>
          <Text style={s.muted} numberOfLines={1}>
            {!stops.length
              ? 'Typ een adres hierboven of plak een lijst.'
              : route?.metrics && !stale
                ? `${formatDistance(route.metrics.totalDistanceM)} · ${formatDuration(route.metrics.totalDurationSec)} · klaar ±${formatClock(route.metrics.endTime)}`
                : 'Volgorde nog niet geoptimaliseerd'}
          </Text>
        </View>
        {stops.length > 0 && (
          <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingBottom: 10 }}>
            {stale ? (
              <Button title={busy ? 'Bezig…' : route?.keepOrder ? `Plan in lijstvolgorde (${open.length})` : `✨ Optimaliseer route (${open.length})`} style={{ flex: 1 }} loading={!!busy} onPress={() => run(() => useStore.getState().optimize(route!.id, route!.mode))} />
            ) : next ? (
              <>
                <Button title="➤  Start" style={{ flex: 1 }} onPress={() => router.push('/navigate')} />
                <Button title="↻" variant="secondary" onPress={() => run(() => useStore.getState().reoptimize(route!.id, me ?? undefined))} />
              </>
            ) : (
              <Text style={{ color: colors.neon, fontWeight: '700', flex: 1, textAlign: 'center', paddingVertical: 12 }}>🎉 Alle stops afgehandeld</Text>
            )}
          </View>
        )}
        <ScrollView contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: insets.bottom + 90 }}>
          {stops.length > 1 && (
            <View style={{ paddingHorizontal: 4, paddingBottom: 10 }}>
              <Segmented
                value={route?.keepOrder ? 'list' : 'smart'}
                options={[['smart', 'Slimste volgorde'], ['list', 'Lijstvolgorde']]}
                onChange={(v) => {
                  const keep = v === 'list';
                  if (keep !== !!route?.keepOrder) void run(() => useStore.getState().setKeepOrder(route!.id, keep));
                }}
              />
              <Text style={[s.muted, { fontSize: 12, marginTop: 4 }]}>
                {route?.keepOrder ? 'Stops in de volgorde van je rittenlijst; alleen de route ertussen wordt berekend.' : 'De app zet de stops in de snelste volgorde.'}
              </Text>
            </View>
          )}
          {stops.map((x) => (
            <View key={x.id} style={[s.row, { paddingVertical: 10, borderTopWidth: 1, borderColor: colors.border }]}>
              <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: x.geocodeStatus === 'failed' ? 'rgba(239,68,68,0.2)' : 'rgba(255,255,255,0.08)' }}>
                <Text style={{ color: x.geocodeStatus === 'failed' ? colors.red : colors.text, fontWeight: '800' }}>{x.geocodeStatus === 'failed' ? '!' : x.geocodeStatus === 'pending' ? '…' : x.sequence}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.text} numberOfLines={1}>{x.formattedAddress ?? x.rawAddress}</Text>
                <View style={s.row}>
                  {x.status !== 'pending' && <StatusBadge status={x.status} />}
                  {!!x.eta && !FINAL_STATUSES.includes(x.status) && <Text style={s.muted}>ETA {formatClock(x.eta)}</Text>}
                  {x.geocodeStatus === 'failed' && <Text style={{ color: colors.red, fontSize: 12 }}>niet gevonden — verbeter via Route</Text>}
                </View>
              </View>
              <Pressable hitSlop={10} onPress={() => useStore.getState().deleteStop(route!.id, x.id)}>
                <Text style={{ color: colors.faint, fontSize: 18 }}>✕</Text>
              </Pressable>
            </View>
          ))}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
            <Button title="📋 Lijst / Excel" variant="secondary" style={{ flex: 1 }} onPress={() => router.push('/import')} />
            <Button title="📷 Foto scannen" variant="secondary" style={{ flex: 1 }} onPress={() => router.push('/import')} />
          </View>
          {stops.length > 0 && (
            <Pressable
              style={{ marginTop: 16 }}
              onPress={() =>
                Alert.alert('Nieuwe route?', 'De huidige route blijft bewaard in de geschiedenis.', [
                  { text: 'Annuleren', style: 'cancel' },
                  { text: 'Nieuwe route', onPress: () => useStore.getState().setActive(undefined) },
                ])
              }
            >
              <Text style={[s.muted, { textAlign: 'center', textDecorationLine: 'underline' }]}>＋ Nieuwe route beginnen</Text>
            </Pressable>
          )}
        </ScrollView>
      </Animated.View>
    </View>
  );
}
