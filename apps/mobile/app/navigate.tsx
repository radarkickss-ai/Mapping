import {
  detectDeviation, formatClock, formatDistance, formatDuration, hasArrived, haversineM, navigationUrl, nextStop, remainingAlongLine, routeProgress,
  type DeviationState, type NavStep,
} from '@swiftroute/core';
import * as Location from 'expo-location';
import { useKeepAwake } from 'expo-keep-awake';
import * as Speech from 'expo-speech';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RouteMap } from '../src/components/RouteMap';
import { Button, Note, ProgressBar, s } from '../src/components/ui';
import { notifyNow } from '../src/lib/notifications';
import { api, isOnline, useRoute, useStore } from '../src/lib/store';
import { colors } from '../src/theme';

type Pos = { lat: number; lng: number; accuracy?: number };
type Leg = { coords: [number, number][]; distanceM: number; durationSec: number; steps: NavStep[]; forStopId: string; mock: boolean };

const say = (t: string) => {
  Speech.stop();
  Speech.speak(t, { language: 'nl-NL' });
};

/** Geïntegreerde navigatie op iPhone: live GPS, ETA, afwijkingsdetectie, gesproken instructies, automatisch naar volgende stop. */
export default function Navigate() {
  // Scherm blijft aan zolang je navigeert.
  useKeepAwake();
  const route = useRoute();
  const settings = useStore((st) => st.settings);
  const setStatus = useStore((st) => st.setStatus);
  const reoptimize = useStore((st) => st.reoptimize);
  const [me, setMe] = useState<Pos | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [leg, setLeg] = useState<Leg | null>(null);
  const [legError, setLegError] = useState<string | null>(null);
  const [voice, setVoice] = useState(settings.voiceGuidance);
  const dev = useRef<DeviationState>({});
  const spoken = useRef('');
  const fetching = useRef(false);
  const arrivedFor = useRef<string | null>(null);
  const next = route ? nextStop(route) : undefined;

  useEffect(() => {
    let sub: Location.LocationSubscription | undefined;
    (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) return setGpsError('Geef toestemming voor locatie om live te navigeren.');
      sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, distanceInterval: 5, timeInterval: 2000 }, (p) =>
        setMe({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy ?? undefined }),
      );
    })();
    return () => sub?.remove();
  }, []);

  useEffect(() => {
    if (route && next && next.status !== 'en_route') void setStatus(route.id, next.id, 'en_route');
  }, [route, next, setStatus]);

  const fetchLeg = useCallback(async (from: Pos, stopId: string, lat: number, lng: number) => {
    if (fetching.current || !isOnline()) return;
    fetching.current = true;
    try {
      const g = await api.geometry([from, { lat, lng }], true);
      setLeg({ coords: g.coordinates, distanceM: g.distanceM, durationSec: g.durationSec, steps: g.steps ?? [], forStopId: stopId, mock: g.mock });
      setLegError(null);
    } catch (e) {
      setLegError((e as Error).message);
    } finally {
      fetching.current = false;
    }
  }, []);

  useEffect(() => {
    if (me && next?.lat !== undefined && leg?.forStopId !== next.id) void fetchLeg(me, next.id, next.lat, next.lng!);
  }, [me, next, leg?.forStopId, fetchLeg]);

  useEffect(() => {
    if (!me || !leg || !next || next.lat === undefined || leg.mock) return;
    const r = detectDeviation(me, leg.coords, dev.current);
    dev.current = r.state;
    if (r.shouldReroute) {
      if (voice) say('Je wijkt af van de route. Route wordt herberekend.');
      void fetchLeg(me, next.id, next.lat, next.lng!);
    }
  }, [me, leg, next, voice, fetchLeg]);

  const remainingM = me && leg ? remainingAlongLine(me, leg.coords) : leg?.distanceM;
  const upcoming = me && leg?.steps.length
    ? leg.steps.find((st, i) => i > 0 && haversineM(me, { lat: st.location[0], lng: st.location[1] }) > 15 && remainingAlongLine({ lat: st.location[0], lng: st.location[1] }, leg.coords) < (remainingM ?? Infinity)) ?? leg.steps[leg.steps.length - 1]
    : undefined;
  const distToStep = me && upcoming ? haversineM(me, { lat: upcoming.location[0], lng: upcoming.location[1] }) : undefined;

  useEffect(() => {
    if (!voice || !upcoming || distToStep === undefined) return;
    const key = `${upcoming.instruction}@${upcoming.location.join(',')}`;
    if (distToStep < 200 && spoken.current !== key) {
      spoken.current = key;
      say(`Over ${Math.round(distToStep / 10) * 10} meter: ${upcoming.instruction}`);
    }
  }, [voice, upcoming, distToStep]);

  const arrived = !!(me && next?.lat !== undefined && hasArrived(me, { lat: next.lat, lng: next.lng! }, 50));
  useEffect(() => {
    if (arrived && next && arrivedFor.current !== next.id) {
      arrivedFor.current = next.id;
      if (voice) say(`Je bent aangekomen bij stop ${next.sequence}`);
      void notifyNow('Aangekomen', `Stop ${next.sequence}: ${next.formattedAddress ?? ''}`);
    }
  }, [arrived, next, voice]);

  if (!route?.metrics) return <SafeAreaView style={s.screen}><View style={s.content}><Note text="Optimaliseer eerst een route." /></View></SafeAreaView>;
  if (!next) {
    const p = routeProgress(route);
    return <SafeAreaView style={s.screen}><View style={s.content}><Text style={s.h1}>🎉 Route voltooid</Text><Text style={s.text}>{p.delivered} afgeleverd, {p.failed} mislukt.</Text></View></SafeAreaView>;
  }
  const ratio = leg && remainingM !== undefined && leg.distanceM > 0 ? Math.min(1, remainingM / leg.distanceM) : 1;
  const eta = leg ? new Date(Date.now() + leg.durationSec * ratio * 1000) : next.eta ? new Date(next.eta) : undefined;
  const p = routeProgress(route);

  const complete = async (status: 'delivered' | 'not_home' | 'retry') => {
    await setStatus(route.id, next.id, status);
    setLeg(null);
    dev.current = {};
  };
  const external = async () => {
    if (next.lat === undefined) return;
    const dest = { lat: next.lat, lng: next.lng! };
    const app = settings.preferredNavigation === 'google' ? 'google' : 'apple';
    const url = navigationUrl(app, dest, 'ios');
    await Linking.openURL((await Linking.canOpenURL(url)) ? url : navigationUrl(app, dest, 'web'));
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ flex: 1 }}>
        <RouteMap route={route} me={me} leg={leg?.coords} follow height="100%" />
        <View style={{ position: 'absolute', top: 12, left: 12, right: 12, gap: 8 }}>
          <View style={[s.card, s.row, { padding: 12 }]}>
            <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: colors.neon, alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontSize: 22 }}>➤</Text></View>
            <View style={{ flex: 1 }}>
              <Text style={[s.h2]} numberOfLines={2}>{upcoming?.instruction ?? (leg ? 'Volg de route' : 'Route ophalen…')}</Text>
              {distToStep !== undefined && <Text style={s.muted}>over {formatDistance(distToStep)}</Text>}
            </View>
            <Pressable onPress={() => setVoice((v) => !v)} hitSlop={10}><Text style={{ fontSize: 22, opacity: voice ? 1 : 0.3 }}>🔊</Text></Pressable>
          </View>
          {gpsError && <Note tone="error" text={gpsError} />}
          {legError && <Note tone="error" text={`${legError} Gebruik externe navigatie.`} />}
          {leg?.mock && <Note tone="warn" text="Mockmodus: geen echte rijroute/instructies." />}
        </View>
      </View>
      <SafeAreaView edges={['bottom']} style={{ backgroundColor: colors.navy950, padding: 16, gap: 10, borderTopWidth: 1, borderColor: colors.border }}>
        <View style={[s.row, { justifyContent: 'space-between' }]}>
          <View style={{ flex: 1 }}>
            <Text style={s.label}>Stop {next.sequence} van {route.stops.length}</Text>
            <Text style={[s.h2, { fontSize: 20 }]} numberOfLines={1}>{next.formattedAddress ?? next.rawAddress}</Text>
            {next.notes && <Text style={{ color: colors.amber }} numberOfLines={1}>📝 {next.notes}</Text>}
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ color: colors.neon, fontSize: 26, fontWeight: '900' }}>{eta ? formatClock(eta) : '—'}</Text>
            <Text style={s.muted}>{remainingM !== undefined ? formatDistance(remainingM) : ''}{leg ? ` · ${formatDuration(leg.durationSec * ratio)}` : ''}</Text>
          </View>
        </View>
        <ProgressBar pct={p.progressPct} />
        <Button title="✓ AFGELEVERD" big onPress={() => complete('delivered')} />
        <View style={s.row}>
          <Button title="Niet thuis" variant="danger" style={{ flex: 1 }} onPress={() => complete('not_home')} />
          <Button title="Overslaan" variant="secondary" style={{ flex: 1 }} onPress={() => complete('retry')} />
          <Button title="Extern" variant="secondary" style={{ flex: 1 }} onPress={external} />
        </View>
        <Pressable onPress={() => reoptimize(route.id, me ?? undefined).catch(() => setLegError('Herberekenen vereist internet.'))}>
          <Text style={[s.muted, { textAlign: 'center', textDecorationLine: 'underline' }]}>Resterende route herberekenen vanaf mijn locatie</Text>
        </Pressable>
      </SafeAreaView>
    </View>
  );
}
