import { formatClock, formatDistance, formatDuration, modeLabel, nextStop, routeProgress } from '@swiftroute/core';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Note, ProgressBar, Screen, Stat, StatusBadge, s } from '../../src/components/ui';
import { useRoute, useStore } from '../../src/lib/store';
import { colors } from '../../src/theme';

export default function Dashboard() {
  const router = useRouter();
  const route = useRoute();
  const pending = useStore((st) => st.pendingSync);
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);

  if (!route) {
    return (
      <Screen title="Dashboard">
        <Card style={{ alignItems: 'center', gap: 12, paddingVertical: 32 }}>
          <Text style={s.text}>Nog geen route.</Text>
          <Button title="Adressen invoeren" onPress={() => router.push('/import')} />
        </Card>
      </Screen>
    );
  }
  const p = routeProgress(route, now);
  const next = nextStop(route);
  return (
    <Screen title="Dashboard">
      <Text style={s.muted}>{route.name} · {modeLabel(route.mode)}</Text>
      {pending > 0 && <Note tone="info" text={`${pending} wijziging(en) wachten op synchronisatie.`} />}
      {route.warnings.some((w) => w.code.startsWith('mock')) && <Note tone="warn" text="Mockmodus: afstanden en tijden zijn benaderd." />}
      <Card style={{ gap: 10 }}>
        <View style={[s.row, { justifyContent: 'space-between', alignItems: 'flex-end' }]}>
          <View>
            <Text style={s.label}>Voortgang</Text>
            <Text style={{ color: colors.neon, fontSize: 40, fontWeight: '900' }}>{p.progressPct}%</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={s.muted}>Verwachte eindtijd</Text>
            <Text style={[s.h2]}>{p.expectedEnd ? formatClock(p.expectedEnd) : '—'}</Text>
          </View>
        </View>
        <ProgressBar pct={p.progressPct} failedPct={p.total ? Math.round((p.failed / p.total) * 100) : 0} />
      </Card>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <Stat label="Totaal" value={p.total} />
        <Stat label="Afgeleverd" value={p.delivered} accent />
        <Stat label="Openstaand" value={p.open} />
        <Stat label="Mislukt" value={p.failed} />
        <Stat label="Gereden km" value={formatDistance(p.drivenDistanceM)} />
        <Stat label="Resterend km" value={formatDistance(p.remainingDistanceM)} />
        <Stat label="Rijtijd" value={formatDuration(p.totalDriveSec)} />
        <Stat label="Per levering" value={p.avgSecPerDelivery ? formatDuration(p.avgSecPerDelivery) : '—'} />
      </View>
      {next && (
        <Card style={{ gap: 8 }}>
          <Text style={s.label}>Volgende bestemming</Text>
          <Text style={s.h2}>#{next.sequence} {next.formattedAddress}</Text>
          <View style={s.row}><StatusBadge status={next.status} />{next.eta && <Text style={s.muted}>ETA {formatClock(next.eta)}</Text>}</View>
          {route.metrics && <Button title="Start navigatie" onPress={() => router.push('/navigate')} big />}
        </Card>
      )}
    </Screen>
  );
}
