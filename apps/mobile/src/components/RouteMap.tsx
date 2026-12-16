import { STATUS_COLORS, type Route, type Stop } from '@swiftroute/core';
import { useEffect, useMemo, useRef } from 'react';
import { Text, View } from 'react-native';
import MapView, { Marker, Polyline, type Region } from 'react-native-maps';
import { colors } from '../theme';

/**
 * Interactieve kaart (Apple Maps op iOS via react-native-maps).
 * Groen = afgeleverd, oranje = huidige bestemming, blauw = te bezorgen, rood = probleem.
 */
export function RouteMap({ route, me, leg, onSelect, selectedId, follow, height = 360, fill, bottomInset = 0, topInset = 0 }: {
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
}) {
  const ref = useRef<MapView>(null);
  const stops = useMemo(() => (route ? [...route.stops].filter((s) => s.lat !== undefined).sort((a, b) => a.sequence - b.sequence) : []), [route]);
  const current = stops.find((s) => s.status === 'en_route') ?? stops.find((s) => s.status === 'pending' || s.status === 'retry');

  useEffect(() => {
    if (!stops.length || follow) return;
    ref.current?.fitToCoordinates(stops.map((s) => ({ latitude: s.lat!, longitude: s.lng! })), { edgePadding: { top: 60 + topInset, bottom: 60 + bottomInset, left: 40, right: 40 }, animated: true });
  }, [route?.id, stops.length, follow]);

  useEffect(() => {
    if (follow && me) ref.current?.animateCamera({ center: { latitude: me.lat, longitude: me.lng }, zoom: 16 }, { duration: 500 });
  }, [follow, me]);

  const initial: Region = { latitude: stops[0]?.lat ?? 52.37, longitude: stops[0]?.lng ?? 4.9, latitudeDelta: 0.08, longitudeDelta: 0.08 };
  return (
    <View style={fill ? { flex: 1 } : { height, borderRadius: 20, overflow: 'hidden', borderWidth: 1, borderColor: colors.border }}>
      <MapView
        ref={ref}
        style={{ flex: 1 }}
        initialRegion={initial}
        userInterfaceStyle="dark"
        showsUserLocation={!!me || fill}
        showsCompass
        mapPadding={{ top: topInset, bottom: bottomInset, left: 0, right: 0 }}
      >
        {route?.geometry && route.geometry.length > 1 && (
          <Polyline coordinates={route.geometry.map(([la, ln]) => ({ latitude: la, longitude: ln }))} strokeColor="rgba(59,130,246,0.45)" strokeWidth={4} />
        )}
        {leg && leg.length > 1 && <Polyline coordinates={leg.map(([la, ln]) => ({ latitude: la, longitude: ln }))} strokeColor={colors.neon} strokeWidth={6} />}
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
        {route?.start && <Marker coordinate={{ latitude: route.start.lat, longitude: route.start.lng }} title={`Start: ${route.start.label}`} pinColor={colors.neon} />}
      </MapView>
    </View>
  );
}
