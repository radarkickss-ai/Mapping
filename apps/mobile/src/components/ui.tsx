import { STATUS_COLORS, statusLabel, type DeliveryStatus } from '@swiftroute/core';
import * as Haptics from 'expo-haptics';
import type React from 'react';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, radius } from '../theme';

export function Screen({ children, scroll = true, title, right }: { children: ReactNode; scroll?: boolean; title?: string; right?: ReactNode }) {
  const body = (
    <>
      {title && (
        <View style={s.header}>
          <Text style={s.h1}>{title}</Text>
          {right}
        </View>
      )}
      {children}
    </>
  );
  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      {scroll ? <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">{body}</ScrollView> : <View style={[s.content, { flex: 1 }]}>{body}</View>}
    </SafeAreaView>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[s.card, style]}>{children}</View>;
}

type Variant = 'primary' | 'secondary' | 'danger';
export function Button({ title, onPress, variant = 'primary', big, disabled, loading, icon, style }: { title: string; onPress: () => void; variant?: Variant; big?: boolean; disabled?: boolean; loading?: boolean; icon?: ReactNode; style?: ViewStyle }) {
  const bg = variant === 'primary' ? colors.neon : variant === 'danger' ? 'rgba(239,68,68,0.15)' : 'rgba(255,255,255,0.06)';
  const fg = variant === 'primary' ? colors.bg : variant === 'danger' ? '#fca5a5' : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || loading}
      onPress={() => {
        void Haptics.impactAsync(big ? Haptics.ImpactFeedbackStyle.Heavy : Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
      style={({ pressed }) => [s.btn, { backgroundColor: bg, opacity: disabled ? 0.5 : pressed ? 0.85 : 1, paddingVertical: big ? 22 : 14, borderWidth: variant === 'primary' ? 0 : 1, borderColor: variant === 'danger' ? 'rgba(239,68,68,0.35)' : colors.border }, style]}
    >
      {loading ? <ActivityIndicator color={fg} /> : icon}
      <Text style={{ color: fg, fontWeight: '800', fontSize: big ? 24 : 16 }}>{title}</Text>
    </Pressable>
  );
}

export function Stat({ label, value, accent }: { label: string; value: ReactNode; accent?: boolean }) {
  return (
    <View style={[s.card, { flex: 1, minWidth: '45%', padding: 14 }]}>
      <Text style={s.label}>{label}</Text>
      <Text style={{ color: accent ? colors.neon : colors.text, fontSize: 22, fontWeight: '800', marginTop: 4 }}>{value}</Text>
    </View>
  );
}

export function StatusBadge({ status }: { status: DeliveryStatus }) {
  const c = STATUS_COLORS[status];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 99, backgroundColor: `${c}22`, borderWidth: 1, borderColor: `${c}55`, alignSelf: 'flex-start' }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c }} />
      <Text style={{ color: c, fontSize: 12, fontWeight: '600' }}>{statusLabel(status)}</Text>
    </View>
  );
}

export function ProgressBar({ pct, failedPct = 0 }: { pct: number; failedPct?: number }) {
  return (
    <View style={{ height: 12, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.06)', overflow: 'hidden', flexDirection: 'row' }}>
      <View style={{ width: `${Math.max(0, pct - failedPct)}%`, backgroundColor: colors.neon }} />
      <View style={{ width: `${failedPct}%`, backgroundColor: colors.red }} />
    </View>
  );
}

export function Input({ ref, ...props }: TextInputProps & { ref?: React.Ref<React.ComponentRef<typeof TextInput>> }) {
  return <TextInput ref={ref} placeholderTextColor={colors.faint} {...props} style={[s.input, props.style]} />;
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <View style={s.segment}>
      {options.map(([k, l]) => (
        <Pressable key={k} onPress={() => onChange(k)} style={[s.segItem, value === k && { backgroundColor: colors.neon }]}>
          <Text style={{ color: value === k ? colors.bg : colors.muted, fontWeight: value === k ? '800' : '500', fontSize: 13 }}>{l}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Note({ text, tone = 'info' }: { text: string; tone?: 'info' | 'warn' | 'error' | 'ok' }) {
  const c = tone === 'error' ? colors.red : tone === 'warn' ? colors.amber : tone === 'ok' ? colors.neon : colors.blue;
  return (
    <View style={{ backgroundColor: `${c}1a`, borderColor: `${c}44`, borderWidth: 1, borderRadius: radius.sm, padding: 10 }}>
      <Text style={{ color: c, fontSize: 13 }}>{text}</Text>
    </View>
  );
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  h1: { color: colors.text, fontSize: 28, fontWeight: '900', letterSpacing: -0.5 },
  h2: { color: colors.text, fontSize: 18, fontWeight: '800' },
  text: { color: colors.text, fontSize: 15 },
  muted: { color: colors.muted, fontSize: 13 },
  label: { color: colors.muted, fontSize: 11, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.6 },
  card: { backgroundColor: colors.navy900, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 16, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 16, shadowOffset: { width: 0, height: 8 } },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: radius.md, paddingHorizontal: 16 },
  input: { backgroundColor: colors.ink800, borderColor: colors.border, borderWidth: 1, borderRadius: radius.md, color: colors.text, paddingHorizontal: 12, paddingVertical: 12, fontSize: 16 },
  segment: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: radius.md, padding: 4, gap: 4 },
  segItem: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: radius.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
