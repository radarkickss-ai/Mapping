import { relativeAngle, STATUS_COLORS, type Route, type Stop } from '@swiftroute/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import MapView, { Marker, Polyline, type Region } from 'react-native-maps';
import { colors } from '../theme';

/**
 * Interactieve kaart (Apple Maps op iOS via react-native-maps).
 * Groen = afgeleverd, oranje = huidige bestemming, blauw = te bezorgen, rood = probleem.
 */
type NavCam = { lat: number; lng: number; heading: number; speed?: number | null };

/** Navigatiepijl: rendert los van de kaart zodat alleen dit onderdeel elk beeldje bijwerkt. */
function NavPuck({ subscribe }: { subscribe: (fn: (p: NavCam) => void) => () => void }) {
  const [p, setP] = useState<NavCam | null>(null);
  useEffect(() => subscribe(setP), [subscribe]);
  if (!p) return null;
  return (
    <Marker coordinate={{ latitude: p.lat, longitude: p.lng }} anchor={{ x: 0.5, y: 0.5 }} flat rotation={p.heading} zIndex={2000} tracksViewChanges={false}>
      <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 4 }}>
        <Text style={{ color: '#2f7cf6', fontSize: 22, fontWeight: '900', marginTop: -2 }}>▲</Text>
      </View>
    </Marker>
  );
}

/** Hoogte van de camera op snelheid: in de stad dichtbij, op de snelweg verder vooruit (zoals Apple Kaarten). */
const altitudeFor = (speed?: number | null) => 330 + Math.min(700, Math.max(0, (speed ?? 0) * 3.6 - 30) * 9);

export function RouteMap({ route, me, leg, onSelect, selectedId, follow, height = 360, fill, bottomInset = 0, topInset = 0, navCamera, traveled, turn }: {
  route?: Route;
  me?: { lat: number; lng: number } | null;
  leg?: [number, number][];
  onSelect?: (s: Stop) => void;
  selectedId?: string;
  follow?: boolean;
  height?: number | `${number}%`;
  /** Schermvullend zonder rand (hoofdscherm zoals Apple/Google Maps). */
  fill?: boolean;
  /** Ruimte die panelen onder/boven innemen. */
  bottomInset?: number;
  topInset?: number;
  /** Navigatiecamera: volgt deze positie met de rijrichting boven, gekanteld (3D). */
  navCamera?: NavCam | null;
  /** Gereden deel van de rit (wordt grijs getekend). */
  traveled?: [number, number][];
  /** Stuk route rond de volgende afslag (witte pijl op de weg). */
  turn?: [number, number][];
}) {
  const ref = useRef<MapView>(null);
  const stops = useMemo(() => (route ? [...route.stops].filter((s) => s.lat !== undefined).sort((a, b) => a.sequence - b.sequence) : []), [route]);
  const current = stops.find((s) => s.status === 'en_route') ?? stops.find((s) => s.status === 'pending' || s.status === 'retry');

  useEffect(() => {
    if (!stops.length || follow) return;
    ref.current?.fitToCoordinates(stops.map((s) => ({ latitude: s.lat!, longitude: s.lng! })), { edgePadding: { top: 60 + topInset, bottom: 60 + bottomInset, left: 40, right: 40 }, animated: true });
  }, [route?.id, stops.length, follow]);

  useEffect(() => {
    if (follow && me && !navCamera) ref.current?.animateCamera({ center: { latitude: me.lat, longitude: me.lng }, zoom: 16 }, { duration: 500 });
  }, [follow, me, navCamera]);

  // Navigatiecamera zoals Apple Kaarten: rijrichting boven, gekanteld. Tussen GPS-metingen (±1 per seconde)
  // wordt positie en richting elk beeldje geïnterpoleerd, zodat camera en pijl vloeiend meebewegen.
  const anim = useRef({ from: null as NavCam | null, to: null as NavCam | null, start: 0, dur: 1000, lastFix: 0, shown: null as NavCam | null, alt: 350, lastFrame: 0 });
  const listeners = useRef(new Set<(p: NavCam) => void>());
  const subscribe = useRef((fn: (p: NavCam) => void) => {
    listeners.current.add(fn);
    if (anim.current.shown) fn(anim.current.shown);
    return () => void listeners.current.delete(fn);
  }).current;
  const isNav = !!navCamera;
  useEffect(() => {
    if (!navCamera) return;
    const a = anim.current;
    const now = Date.now();
    const gap = a.lastFix ? now - a.lastFix : 1000;
    a.lastFix = now;
    a.from = a.shown ?? navCamera;
    a.to = navCamera;
    a.start = now;
    a.dur = Math.min(2000, Math.max(250, gap * 1.1));
  }, [navCamera]);
  useEffect(() => {
    if (!isNav) return;
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const a = anim.current;
      const now = Date.now();
      if (!a.from || !a.to || now - a.lastFrame < 30) return; // ±30 fps is genoeg en spaart de accu
      a.lastFrame = now;
      const k = Math.min(1, (now - a.start) / a.dur);
      const s: NavCam = {
        lat: a.from.lat + (a.to.lat - a.from.lat) * k,
        lng: a.from.lng + (a.to.lng - a.from.lng) * k,
        heading: (a.from.heading + relativeAngle(a.to.heading, a.from.heading) * k + 360) % 360,
        speed: a.to.speed,
      };
      a.shown = s;
      a.alt += (altitudeFor(s.speed) - a.alt) * 0.03;
      ref.current?.setCamera({ center: { latitude: s.lat, longitude: s.lng }, heading: s.heading, pitch: 60, altitude: a.alt, zoom: 17.6 });
      listeners.current.forEach((fn) => fn(s));
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [isNav]);

  const initial: Region = { latitude: stops[0]?.lat ?? 52.37, longitude: stops[0]?.lng ?? 4.9, latitudeDelta: 0.08, longitudeDelta: 0.08 };
  return (
    <View style={fill ? { flex: 1 } : { height, borderRadius: 20, overflow: 'hidden', borderWidth: 1, borderColor: colors.border }}>
      <MapView
        ref={ref}
        style={{ flex: 1 }}
        initialRegion={initial}
        userInterfaceStyle="dark"
        showsUserLocation={(!!me || fill) && !navCamera}
        showsCompass={!navCamera}
        showsBuildings
        pitchEnabled
        showsPointsOfInterests={!navCamera}
        mapPadding={{ top: topInset, bottom: bottomInset, left: 0, right: 0 }}
      >
        {route?.geometry && route.geometry.length > 1 && (
          <Polyline coordinates={route.geometry.map(([la, ln]) => ({ latitude: la, longitude: ln }))} strokeColor="rgba(59,130,246,0.45)" strokeWidth={4} />
        )}
        {leg && leg.length > 1 && <Polyline coordinates={leg.map(([la, ln]) => ({ latitude: la, longitude: ln }))} strokeColor={navCamera ? '#2f7cf6' : colors.neon} strokeWidth={navCamera ? 10 : 6} />}
        {traveled && traveled.length > 1 && <Polyline coordinates={traveled.map(([la, ln]) => ({ latitude: la, longitude: ln }))} strokeColor="#9aa4b2" strokeWidth={10} zIndex={2} />}
        {stops.map((s) => {
          const isCur = s.id === current?.id;
          const size = isCur || s.id === selectedId ? 32 : 24;
          return (
            <Marker key={s.id} coordinate={{ latitude: s.lat!, longitude: s.lng! }} onPress={() => onSelect?.(s)} zIndex={isCur ? 1000 : 1} tracksViewChanges={false}>
              <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: STATUS_COLORS[s.status], borderWidth: 2, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: colors.bg, fontWeight: '900', fontSize: 11 }}>{s.sequence}</Text>
              </View>
            </Marker>
          );
        })}
        {turn && turn.length > 1 && (
          <>
            <Polyline coordinates={turn.map(([la, ln]) => ({ latitude: la, longitude: ln }))} strokeColor="#1f2937" strokeWidth={9} zIndex={3} />
            <Polyline coordinates={turn.map(([la, ln]) => ({ latitude: la, longitude: ln }))} strokeColor="#ffffff" strokeWidth={5} zIndex={4} />
          </>
        )}
        {isNav && <NavPuck subscribe={subscribe} />}
        {route?.start && <Marker coordinate={{ latitude: route.start.lat, longitude: route.start.lng }} title={`Start: ${route.start.label}`} pinColor={colors.neon} />}
      </MapView>
    </View>
  );
}
