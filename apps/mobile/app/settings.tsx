import { modeLabel, type NavigationApp, type OptimizationMode } from '@swiftroute/core';
import { Switch, Text, View } from 'react-native';
import { Card, Input, Screen, Segmented, s } from '../src/components/ui';
import { ensureNotificationPermission } from '../src/lib/notifications';
import { useStore } from '../src/lib/store';
import { colors } from '../src/theme';

export default function Settings() {
  const settings = useStore((st) => st.settings);
  const update = useStore((st) => st.updateSettings);
  const brk = settings.breaks[0];
  return (
    <Screen>
      <Card style={{ gap: 12 }}>
        <Text style={s.label}>Standaard navigatie</Text>
        <Segmented value={settings.preferredNavigation} options={[['internal', 'SwiftRoute'], ['apple', 'Apple Maps'], ['google', 'Google Maps']] as [NavigationApp, string][]} onChange={(v) => update({ preferredNavigation: v })} />
        <Row label="Gesproken instructies" value={settings.voiceGuidance} onChange={(v) => update({ voiceGuidance: v })} />
        <Row label="Automatisch naar volgende stop" value={settings.autoAdvance} onChange={(v) => update({ autoAdvance: v })} />
      </Card>
      <Card style={{ gap: 12 }}>
        <Text style={s.label}>Standaard optimalisatie</Text>
        <Segmented value={settings.defaultOptimizationMode} options={(['fastest', 'shortest', 'smart'] as const).map((m) => [m, modeLabel(m)] as [OptimizationMode, string])} onChange={(v) => update({ defaultOptimizationMode: v })} />
        <Text style={s.label}>Tijd per stop (seconden)</Text>
        <Input keyboardType="number-pad" value={String(settings.defaultServiceTimeSec)} onChangeText={(t) => update({ defaultServiceTimeSec: Math.min(1800, Number(t) || 0) })} />
        <Text style={s.label}>Pauze na (minuten) / duur (minuten)</Text>
        <View style={s.row}>
          <Input style={{ flex: 1 }} keyboardType="number-pad" value={String(brk?.afterMinutes ?? 0)} onChangeText={(t) => update({ breaks: [{ afterMinutes: Number(t) || 0, durationMinutes: brk?.durationMinutes ?? 30 }] })} />
          <Input style={{ flex: 1 }} keyboardType="number-pad" value={String(brk?.durationMinutes ?? 0)} onChangeText={(t) => update({ breaks: Number(t) ? [{ afterMinutes: brk?.afterMinutes ?? 270, durationMinutes: Number(t) }] : [] })} />
        </View>
        <Row label="Pauzemeldingen" value={false} onChange={(v) => v && void ensureNotificationPermission()} />
      </Card>
    </Screen>
  );
}

function Row({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={[s.row, { justifyContent: 'space-between' }]}>
      <Text style={s.text}>{label}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.neon }} />
    </View>
  );
}
