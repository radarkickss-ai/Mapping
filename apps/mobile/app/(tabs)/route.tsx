import { formatClock, formatDistance, formatDuration, modeLabel, parseAddressLine, type OptimizationMode, type Stop } from '@swiftroute/core';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { navigationUrl } from '@swiftroute/core';
import { RouteMap } from '../../src/components/RouteMap';
import { Button, Card, Input, Note, Screen, Segmented, Stat, StatusBadge, s } from '../../src/components/ui';
import { scheduleBreakReminder } from '../../src/lib/notifications';
import { useRoute, useStore } from '../../src/lib/store';
import { colors } from '../../src/theme';

export default function RouteScreen() {
  const router = useRouter();
  const route = useRoute();
  const { optimize, reoptimize, setRouteMode, editStop, deleteStop, regeocodeStop, addStopToRoute, busy } = useStore();
  const [selected, setSelected] = useState<Stop | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [newAddr, setNewAddr] = useState('');

  if (!route) return <Screen title="Route"><Note text="Nog geen route. Voer eerst adressen in." /></Screen>;
  const stops = [...route.stops].sort((a, b) => a.sequence - b.sequence);
  const problems = stops.filter((x) => x.geocodeStatus === 'failed' || x.geocodeStatus === 'ambiguous');
  const m = route.metrics, c = route.comparison;

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Screen title="Route">
      <Text style={s.muted}>{route.name} · {stops.length} stops</Text>
      <Segmented value={route.mode} options={(['fastest', 'shortest', 'smart'] as const).map((k) => [k, modeLabel(k)] as [OptimizationMode, string])} onChange={(mode) => setRouteMode(route.id, mode)} />
      {route.status === 'active' ? (
        <Button title="Herbereken resterende route" loading={!!busy} onPress={() => run(() => reoptimize(route.id))} />
      ) : (
        <Button title="Optimaliseer route" loading={!!busy} onPress={() => run(async () => { await optimize(route.id, route.mode); const r = useStore.getState().routes.find((x) => x.id === route.id); if (r) void scheduleBreakReminder(r); })} big />
      )}
      {error && <Note tone="error" text={error} />}

      {problems.map((p) => (
        <Card key={p.id} style={{ gap: 8, borderColor: 'rgba(245,158,11,0.4)' }}>
          <Text style={{ color: colors.amber }}>{p.geocodeError ? 'Geocoder niet bereikbaar — probeer opnieuw' : p.geocodeStatus === 'failed' ? 'Niet gevonden' : 'Controleer'}: “{p.rawAddress}”</Text>
          <FixRow onSubmit={(v) => run(() => regeocodeStop(route.id, p.id, parseAddressLine(v)))} onDelete={() => deleteStop(route.id, p.id)} initial={p.formattedAddress ?? p.rawAddress} />
        </Card>
      ))}

      {m && (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <Stat label="Afstand" value={formatDistance(m.totalDistanceM)} />
            <Stat label="Rijtijd" value={formatDuration(m.totalDriveSec)} />
            <Stat label="Totaal" value={formatDuration(m.totalDurationSec)} />
            <Stat label="Eindtijd" value={formatClock(m.endTime)} />
            <Stat label="Tijdwinst" value={c && c.savedSec > 0 ? formatDuration(c.savedSec) : '—'} accent />
            <Stat label="Km bespaard" value={c && c.savedM > 0 ? formatDistance(c.savedM) : '—'} accent />
          </View>
          {c && <Text style={s.muted}>Oorspronkelijk: {formatDistance(c.original.totalDistanceM)} · {formatDuration(c.original.totalDurationSec)} → geoptimaliseerd: {formatDistance(c.optimized.totalDistanceM)} · {formatDuration(c.optimized.totalDurationSec)}</Text>}
          {route.warnings.map((w, i) => <Note key={i} tone={w.code.startsWith('mock') || w.code === 'time_window_violation' ? 'warn' : 'info'} text={w.message} />)}
          <Button title="Start navigatie" onPress={() => router.push('/navigate')} />
        </>
      )}

      <RouteMap route={route} onSelect={setSelected} selectedId={selected?.id} />
      {selected && (
        <Card style={{ gap: 8 }}>
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <Text style={s.h2}>#{selected.sequence}</Text>
            <Pressable onPress={() => setSelected(undefined)} hitSlop={10}><Text style={s.muted}>Sluiten</Text></Pressable>
          </View>
          <Text style={s.text}>{selected.formattedAddress}</Text>
          <View style={s.row}><StatusBadge status={selected.status} />{selected.eta && <Text style={s.muted}>ETA {formatClock(selected.eta)}</Text>}</View>
          {selected.notes && <Text style={{ color: colors.amber }}>📝 {selected.notes}</Text>}
          <View style={s.row}>
            {selected.lat !== undefined && (
              <>
                <Button title="Apple Maps" variant="secondary" style={{ flex: 1 }} onPress={() => Linking.openURL(navigationUrl('apple', { lat: selected.lat!, lng: selected.lng! }, 'ios'))} />
                <Button title="Google Maps" variant="secondary" style={{ flex: 1 }} onPress={async () => { const u = navigationUrl('google', { lat: selected.lat!, lng: selected.lng! }, 'ios'); Linking.openURL((await Linking.canOpenURL(u)) ? u : navigationUrl('google', { lat: selected.lat!, lng: selected.lng! }, 'web')); }} />
              </>
            )}
          </View>
          <Button title={selected.locked ? '🔓 Ontgrendel' : '🔒 Zet vast'} variant="secondary" onPress={() => { editStop(route.id, selected.id, { locked: !selected.locked }); setSelected({ ...selected, locked: !selected.locked }); }} />
        </Card>
      )}

      <Card style={{ gap: 8 }}>
        <View style={s.row}>
          <Input placeholder="Levering toevoegen…" value={newAddr} onChangeText={setNewAddr} style={{ flex: 1 }} />
          <Button title="+" onPress={() => { if (newAddr.trim()) { void run(() => addStopToRoute(route.id, parseAddressLine(newAddr))); setNewAddr(''); } }} />
        </View>
        {stops.map((x) => (
          <Pressable key={x.id} onPress={() => setSelected(x)} style={[s.row, { paddingVertical: 8, borderTopWidth: 1, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '800', width: 30, fontSize: 16 }}>{x.sequence}</Text>
            <View style={{ flex: 1 }}>
              <Text style={s.text} numberOfLines={1}>{x.formattedAddress ?? x.rawAddress}</Text>
              <View style={s.row}><StatusBadge status={x.status} />{x.eta && <Text style={s.muted}>{formatClock(x.eta)}</Text>}{x.locked && <Text>🔒</Text>}</View>
            </View>
          </Pressable>
        ))}
      </Card>
    </Screen>
  );
}

function FixRow({ initial, onSubmit, onDelete }: { initial: string; onSubmit: (v: string) => void; onDelete: () => void }) {
  const [v, setV] = useState(initial);
  return (
    <View style={s.row}>
      <Input value={v} onChangeText={setV} style={{ flex: 1 }} />
      <Button title="Zoek" variant="secondary" onPress={() => onSubmit(v)} />
      <Button title="✕" variant="danger" onPress={onDelete} />
    </View>
  );
}
