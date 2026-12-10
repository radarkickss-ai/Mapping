import { formatClock, nextStop, routeProgress, statusLabel, type DeliveryStatus, type Stop } from '@swiftroute/core';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ProofSheet, type Proof } from '../../src/components/ProofSheet';
import { ProofView } from '../../src/components/ProofView';
import { Button, Card, Note, ProgressBar, Screen, Segmented, StatusBadge, s } from '../../src/components/ui';
import { useRoute, useStore } from '../../src/lib/store';
import { colors } from '../../src/theme';

type Filter = 'open' | 'done' | 'failed';

export default function Deliveries() {
  const route = useRoute();
  const setStatus = useStore((st) => st.setStatus);
  const [filter, setFilter] = useState<Filter>('open');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [proof, setProof] = useState<Proof>({});
  const [showProof, setShowProof] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!route) return <Screen title="Leveringen"><Note text="Geen actieve route." /></Screen>;
  const p = routeProgress(route);
  const next = nextStop(route);
  const list = [...route.stops].sort((a, b) => a.sequence - b.sequence).filter((x) =>
    filter === 'open' ? ['pending', 'en_route', 'retry'].includes(x.status) : filter === 'done' ? x.status === 'delivered' : ['not_home', 'refused', 'wrong_address'].includes(x.status),
  );
  const current = route.stops.find((x) => x.id === selectedId) ?? next;

  const mark = async (st: Stop, status: DeliveryStatus) => {
    setError(null);
    try {
      const hasProof = Object.values(proof).some(Boolean);
      await setStatus(route.id, st.id, status, hasProof ? proof : undefined);
      setProof({});
      setShowProof(false);
      setSelectedId(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Screen title="Leveringen">
      <Text style={s.muted}>{p.delivered} afgeleverd · {p.failed} mislukt · {p.open} open</Text>
      <ProgressBar pct={p.progressPct} failedPct={p.total ? Math.round((p.failed / p.total) * 100) : 0} />
      {error && <Note tone="error" text={error} />}
      {current && ['pending', 'en_route', 'retry'].includes(current.status) && (
        <Card style={{ gap: 10 }}>
          <Text style={s.label}>{current.id === next?.id ? 'Huidige bestemming' : 'Geselecteerd'} · #{current.sequence}</Text>
          <Text style={[s.h2, { fontSize: 22 }]}>{current.formattedAddress ?? current.rawAddress}</Text>
          <View style={s.row}><StatusBadge status={current.status} />{current.eta && <Text style={s.muted}>ETA {formatClock(current.eta)}</Text>}</View>
          {current.notes && <Text style={{ color: colors.amber }}>📝 {current.notes}</Text>}
          <Button title="✓ AFGELEVERD" big onPress={() => mark(current, 'delivered')} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {(['not_home', 'refused', 'wrong_address', 'retry'] as DeliveryStatus[]).map((st) => (
              <Button key={st} title={statusLabel(st)} variant={st === 'retry' ? 'secondary' : 'danger'} style={{ flexBasis: '47%', flexGrow: 1 }} onPress={() => mark(current, st)} />
            ))}
          </View>
          <Pressable onPress={() => setShowProof((v) => !v)}><Text style={{ color: colors.neon }}>{showProof ? '▾' : '▸'} Afleverbewijs (optioneel)</Text></Pressable>
          {showProof && <ProofSheet key={current.id} stopId={current.id} value={proof} onChange={setProof} />}
        </Card>
      )}
      {current && !['pending', 'en_route', 'retry'].includes(current.status) && (
        <Card style={{ gap: 8 }}>
          <Text style={s.label}>#{current.sequence}{current.completedAt ? ` · afgerond om ${formatClock(current.completedAt)}` : ''}</Text>
          <Text style={s.h2}>{current.formattedAddress ?? current.rawAddress}</Text>
          <StatusBadge status={current.status} />
          <ProofView stop={current} />
        </Card>
      )}
      <Segmented value={filter} options={[['open', 'Open'], ['done', 'Afgeleverd'], ['failed', 'Mislukt']]} onChange={setFilter} />
      <Card style={{ paddingVertical: 4 }}>
        {list.map((x, i) => (
          <Pressable key={x.id} onPress={() => setSelectedId(x.id)} style={[s.row, { paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '800', width: 30, fontSize: 16 }}>{x.sequence}</Text>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={s.text} numberOfLines={1}>{x.formattedAddress ?? x.rawAddress}</Text>
              <View style={s.row}><StatusBadge status={x.status} /><Text style={s.muted}>{x.completedAt ? formatClock(x.completedAt) : x.eta ? `ETA ${formatClock(x.eta)}` : ''}</Text></View>
            </View>
            {x.status !== 'pending' && x.status !== 'en_route' && filter !== 'open' && (
              <Pressable onPress={() => mark(x, 'retry')} hitSlop={8}><Text style={{ color: colors.muted }}>↺</Text></Pressable>
            )}
          </Pressable>
        ))}
        {list.length === 0 && <Text style={[s.muted, { padding: 16, textAlign: 'center' }]}>Geen stops in deze lijst.</Text>}
      </Card>
    </Screen>
  );
}
