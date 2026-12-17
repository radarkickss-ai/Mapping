import {
  announcementStage, buildRouteIndex, formatClock, formatDuration, formatNavDistance, haversineM, maneuverText, navigationUrl, navProgress, nextStop,
  routeProgress, stepPositions, type NavStep, type RouteIndex,
} from '@swiftroute/core';
import * as Haptics from 'expo-haptics';
import { useKeepAwake } from 'expo-keep-awake';
import * as Location from 'expo-location';
import { Stack, useRouter } from 'expo-router';
import * as Speech from 'expo-speech';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ManeuverIcon } from '../src/components/ManeuverIcon';
import { RouteMap } from '../src/components/RouteMap';
import { Note } from '../src/components/ui';
import { notifyNow } from '../src/lib/notifications';
import { api, isOnline, useRoute, useStore } from '../src/lib/store';
import { colors } from '../src/theme';

type Fix = { lat: number; lng: number; accuracy?: number; heading?: number | null; speed?: number | null };
type Leg = { coords: [number, number][]; distanceM: number; durationSec: number; steps: NavStep[]; forStopId: string; mock: boolean; idx: RouteIndex; stepAlong: number[] };

const GREEN = '#0b7a43';
const say = (t: string) => {
  Speech.stop();
  Speech.speak(t, { language: 'nl-NL' });
};

/** Turn-by-turn navigatie zoals Apple Kaarten / Google Maps. */
export default function Navigate() {
  useKeepAwake();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const route = useRoute();
  const settings = useStore((st) => st.settings);
  const setStatus = useStore((st) => st.setStatus);
  const [fix, setFix] = useState<Fix | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [leg, setLeg] = useState<Leg | null>(null);
  const [legError, setLegError] = useState<string | null>(null);
  const [voice, setVoice] = useState(settings.voiceGuidance);
  const fetching = useRef(false);
  const segHint = useRef(0);
  const spoken = useRef(new Set<string>());
  const offSince = useRef<number | null>(null);
  const lastBearing = useRef(0);
  const next = route ? nextStop(route) : undefined;

  useEffect(() => {
    let sub: Location.LocationSubscription | undefined;
    (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) return setGpsError('Geef toestemming voor locatie om te navigeren.');
      sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, distanceInterval: 3, timeInterval: 1000 }, (p) =>
        setFix({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy ?? undefined, heading: p.coords.heading, speed: p.coords.speed }),
      );
    })();
    return () => sub?.remove();
  }, []);

  useEffect(() => {
    if (route && next && next.status !== 'en_route') void setStatus(route.id, next.id, 'en_route');
  }, [route, next, setStatus]);

  const fetchLeg = useCallback(async (from: Fix, stopId: string, lat: number, lng: number) => {
    if (fetching.current || !isOnline()) return;
    fetching.current = true;
    try {
      const g = await api.geometry([from, { lat, lng }], true);
      const idx = buildRouteIndex(g.coordinates);
      const steps = g.steps ?? [];
      setLeg({ coords: g.coordinates, distanceM: g.distanceM, durationSec: g.durationSec, steps, forStopId: stopId, mock: g.mock, idx, stepAlong: stepPositions(steps, idx) });
      segHint.current = 0;
      spoken.current.clear();
      offSince.current = null;
      setLegError(null);
    } catch (e) {
      setLegError((e as Error).message);
    } finally {
      fetching.current = false;
    }
  }, []);

  useEffect(() => {
    if (fix && next?.lat !== undefined && leg?.forStopId !== next.id) void fetchLeg(fix, next.id, next.lat, next.lng!);
  }, [fix, next, leg?.forStopId, fetchLeg]);

  const progress = useMemo(() => (fix && leg && leg.coords.length > 1 ? navProgress(fix, leg.idx, leg.stepAlong, segHint.current) : null), [fix, leg]);
  useEffect(() => {
    if (progress) segHint.current = progress.segment;
  }, [progress]);

  // Positie op de weg vastklikken + rijrichting (zoals navigatie-apps).
  const camera = useMemo(() => {
    if (!fix) return null;
    const onRoad = progress && progress.offRouteM < 30;
    let heading = lastBearing.current;
    if (onRoad) heading = progress!.bearing;
    else if ((fix.speed ?? 0) > 1.5 && fix.heading != null && fix.heading >= 0) heading = fix.heading;
    lastBearing.current = heading;
    const p = onRoad ? progress!.point : fix;
    return { lat: p.lat, lng: p.lng, heading };
  }, [fix, progress]);

  const step = progress && leg && progress.nextStep >= 0 ? leg.steps[progress.nextStep] : undefined;
  const after = progress && leg && progress.nextStep >= 0 ? leg.steps[progress.nextStep + 1] : undefined;
  const afterGap = progress && leg && after ? leg.stepAlong[progress.nextStep + 1] - leg.stepAlong[progress.nextStep] : Infinity;
  const arrived = !!(fix && next?.lat !== undefined && (haversineM(fix, { lat: next.lat, lng: next.lng! }) < 50 || (progress && progress.remainingM < 35)));

  useEffect(() => {
    if (!voice || !progress || !step) return;
    const stage = announcementStage(progress.distToNextM, fix?.speed ?? 10);
    if (!stage) return;
    const key = `${progress.nextStep}:${stage}`;
    if (spoken.current.has(key)) return;
    spoken.current.add(key);
    const text = maneuverText(step);
    if (stage === 'now') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    say(stage === 'now' ? text : `Over ${formatNavDistance(progress.distToNextM).replace(' m', ' meter').replace(' km', ' kilometer')}, ${text.charAt(0).toLowerCase()}${text.slice(1)}`);
  }, [voice, progress, step, fix?.speed]);

  useEffect(() => {
    if (arrived && next && !spoken.current.has(`arrived:${next.id}`)) {
      spoken.current.add(`arrived:${next.id}`);
      if (voice) say(`Je bent aangekomen bij stop ${next.sequence}`);
      void notifyNow('Aangekomen', `Stop ${next.sequence}: ${next.formattedAddress ?? ''}`);
    }
  }, [arrived, next, voice]);

  useEffect(() => {
    if (!progress || !fix || !next || next.lat === undefined || leg?.mock) return;
    if (progress.offRouteM <= 45 + Math.min(60, fix.accuracy ?? 0)) {
      offSince.current = null;
      return;
    }
    offSince.current ??= Date.now();
    if (Date.now() - offSince.current > 8000) {
      if (voice) say('Route wordt herberekend');
      void fetchLeg(fix, next.id, next.lat, next.lng!);
    }
  }, [progress, fix, next, leg?.mock, voice, fetchLeg]);

  if (!route?.metrics || !next) {
    const p = route ? routeProgress(route) : undefined;
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, justifyContent: 'center', padding: 24, gap: 12 }}>
        <Stack.Screen options={{ headerShown: true }} />
        <Text style={{ color: colors.text, fontSize: 24, fontWeight: '900' }}>{route?.metrics ? '🎉 Route voltooid' : 'Optimaliseer eerst een route'}</Text>
        {p && <Text style={{ color: colors.muted }}>{p.delivered} afgeleverd, {p.failed} mislukt.</Text>}
      </View>
    );
  }

  const remainingM = progress?.remainingM ?? leg?.distanceM;
  const remainingSec = leg && remainingM !== undefined && leg.distanceM > 0 ? leg.durationSec * (remainingM / leg.distanceM) : undefined;
  const eta = remainingSec !== undefined ? new Date(Date.now() + remainingSec * 1000) : next.eta ? new Date(next.eta) : undefined;
  const traveled = progress && leg ? [...leg.coords.slice(0, progress.segment + 1), [progress.point.lat, progress.point.lng] as [number, number]] : undefined;
  const speedKmh = fix?.speed != null && fix.speed >= 0 ? Math.round(fix.speed * 3.6) : null;

  const complete = async (status: 'delivered' | 'not_home' | 'retry') => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    await setStatus(route.id, next.id, status);
    setLeg(null);
  };
  const external = async () => {
    if (next.lat === undefined) return;
    const dest = { lat: next.lat, lng: next.lng! };
    const app = settings.preferredNavigation === 'google' ? 'google' : 'apple';
    const url = navigationUrl(app, dest, 'ios');
    await Linking.openURL((await Linking.canOpenURL(url)) ? url : navigationUrl(app, dest, 'web'));
  };

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <Stack.Screen options={{ headerShown: false }} />
      <RouteMap route={route} leg={leg?.coords} traveled={traveled} navCamera={camera} fill topInset={insets.top + 120} bottomInset={arrived ? 260 : 190} />

      {/* Instructiebalk */}
      <View style={{ position: 'absolute', top: insets.top + 6, left: 8, right: 8, gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: GREEN, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 12, shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 10 }}>
          <ManeuverIcon kind={arrived ? 'arrive' : step?.maneuver} size={50} />
          <View style={{ flex: 1 }}>
            {arrived ? (
              <Text style={{ color: '#fff', fontSize: 26, fontWeight: '900' }}>Aangekomen</Text>
            ) : step && progress ? (
              <>
                <Text style={{ color: '#fff', fontSize: 32, fontWeight: '900' }}>{formatNavDistance(progress.distToNextM)}</Text>
                <Text style={{ color: '#fff', fontSize: 18, fontWeight: '700' }} numberOfLines={1}>{step.maneuver === 'arrive' ? (next.street ?? 'Bestemming') : step.street ?? maneuverText(step)}</Text>
              </>
            ) : (
              <Text style={{ color: '#fff', fontSize: 20, fontWeight: '800' }}>{leg ? 'Volg de route' : legError ? 'Geen route' : 'Route berekenen…'}</Text>
            )}
          </View>
        </View>
        {after && afterGap < 350 && !arrived && after.maneuver !== 'straight' && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: '#075a31', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6 }}>
            <Text style={{ color: '#fff', fontWeight: '700' }}>Dan</Text>
            <ManeuverIcon kind={after.maneuver} size={22} />
          </View>
        )}
        {(gpsError || legError) && <Note tone="error" text={gpsError ?? `${legError} Gebruik externe navigatie.`} />}
        {leg?.mock && <Note tone="warn" text="Mockmodus: geen echte rijroute." />}
      </View>

      {speedKmh !== null && !arrived && (
        <View style={{ position: 'absolute', left: 12, bottom: 200, width: 56, height: 56, borderRadius: 28, backgroundColor: 'rgba(11,13,16,0.85)', borderWidth: 2, borderColor: 'rgba(255,255,255,0.8)', alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: '#fff', fontSize: 18, fontWeight: '800' }}>{speedKmh}</Text>
          <Text style={{ color: 'rgba(255,255,255,0.6)', fontSize: 9 }}>km/u</Text>
        </View>
      )}
      <Pressable onPress={() => setVoice((v) => !v)} style={{ position: 'absolute', right: 12, bottom: arrived ? 290 : 200, width: 48, height: 48, borderRadius: 24, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ fontSize: 20 }}>{voice ? '🔊' : '🔇'}</Text>
      </Pressable>

      {/* Onderbalk */}
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 16, paddingTop: 12, paddingBottom: insets.bottom + 10, gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Pressable onPress={() => router.back()} hitSlop={10} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.06)', alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 20 }}>✕</Text>
          </Pressable>
          <View style={{ flex: 1, alignItems: 'center' }}>
            <Text style={{ color: GREEN, fontSize: 26, fontWeight: '900' }}>{remainingSec !== undefined ? formatDuration(remainingSec) : '—'}</Text>
            <Text style={{ color: 'rgba(0,0,0,0.55)' }}>{remainingM !== undefined ? formatNavDistance(remainingM) : ''}{eta ? ` · ${formatClock(eta)}` : ''}</Text>
          </View>
          <Pressable onPress={external} hitSlop={10} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.06)', alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 18 }}>↗︎</Text>
          </Pressable>
        </View>
        <Text style={{ textAlign: 'center', color: 'rgba(0,0,0,0.7)', fontWeight: '600' }} numberOfLines={1}>Stop {next.sequence} van {route.stops.length} · {next.formattedAddress ?? next.rawAddress}</Text>
        {!!next.notes && <Text style={{ textAlign: 'center', color: '#b45309' }} numberOfLines={1}>📝 {next.notes}</Text>}
        {arrived ? (
          <>
            <Pressable onPress={() => complete('delivered')} style={{ backgroundColor: GREEN, borderRadius: 16, paddingVertical: 18, alignItems: 'center' }}>
              <Text style={{ color: '#fff', fontSize: 22, fontWeight: '900' }}>✓ AFGELEVERD</Text>
            </Pressable>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Pressable onPress={() => complete('not_home')} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.06)', borderRadius: 12, paddingVertical: 12, alignItems: 'center' }}><Text style={{ fontWeight: '700' }}>Niet thuis</Text></Pressable>
              <Pressable onPress={() => complete('retry')} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.06)', borderRadius: 12, paddingVertical: 12, alignItems: 'center' }}><Text style={{ fontWeight: '700' }}>Overslaan</Text></Pressable>
            </View>
          </>
        ) : (
          <Pressable onPress={() => complete('delivered')} style={{ backgroundColor: 'rgba(0,0,0,0.06)', borderRadius: 12, paddingVertical: 11, alignItems: 'center' }}>
            <Text style={{ fontWeight: '700' }}>✓ Al afgeleverd</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}
