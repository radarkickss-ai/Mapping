import { formatDistance, formatDuration, modeLabel, routeProgress } from '@swiftroute/core';
import { useRouter } from 'expo-router';
import { Alert, Pressable, Text, View } from 'react-native';
import { Card, ProgressBar, Screen, s } from '../src/components/ui';
import { useStore } from '../src/lib/store';
import { colors } from '../src/theme';

export default function History() {
  const router = useRouter();
  const { routes, activeRouteId, setActive, deleteRoute } = useStore();
  const sorted = [...routes].sort((a, b) => b.startTime.localeCompare(a.startTime));
  return (
    <Screen>
      {sorted.length === 0 && <Text style={s.muted}>Nog geen routes.</Text>}
      {sorted.map((r) => {
        const p = routeProgress(r);
        return (
          <Pressable key={r.id} onPress={() => { setActive(r.id); router.push('/route'); }} onLongPress={() => Alert.alert('Route verwijderen?', r.name, [{ text: 'Annuleren', style: 'cancel' }, { text: 'Verwijderen', style: 'destructive', onPress: () => deleteRoute(r.id) }])}>
            <Card style={{ gap: 8, borderColor: r.id === activeRouteId ? colors.neon : colors.border }}>
              <Text style={s.h2}>{r.name}</Text>
              <Text style={s.muted}>{new Date(r.startTime).toLocaleString('nl-NL', { dateStyle: 'medium', timeStyle: 'short' })} · {modeLabel(r.mode)}</Text>
              <ProgressBar pct={p.progressPct} />
              <View style={[s.row, { justifyContent: 'space-between' }]}>
                <Text style={s.muted}>{p.delivered}/{p.total} afgeleverd</Text>
                <Text style={s.muted}>{r.metrics ? `${formatDistance(r.metrics.totalDistanceM)} · ${formatDuration(r.metrics.totalDurationSec)}` : 'niet geoptimaliseerd'}</Text>
              </View>
            </Card>
          </Pressable>
        );
      })}
      <Text style={[s.muted, { textAlign: 'center' }]}>Houd een route ingedrukt om te verwijderen.</Text>
    </Screen>
  );
}
