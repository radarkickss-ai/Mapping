import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { Button, Input, s } from '../src/components/ui';
import { api, useRoute, useStore } from '../src/lib/store';
import { colors } from '../src/theme';

const SUGGESTIONS = ['Hoeveel leveringen heb ik nog?', 'Hoeveel tijd heb ik nog nodig?', 'Welke adressen liggen dicht bij elkaar?', 'Wat is mijn snelste route?', 'Hoe kan ik mijn route efficiënter maken?'];
type Msg = { role: 'user' | 'ai'; text: string; actions?: { type: 'reoptimize' | 'set_mode'; mode?: 'fastest' | 'shortest' | 'smart'; label: string }[] };

export default function Assistant() {
  const route = useRoute();
  const [msgs, setMsgs] = useState<Msg[]>([{ role: 'ai', text: 'Stel een vraag over je route. Ik gebruik alleen je echte routegegevens.' }]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(false);

  const ask = async (question: string) => {
    if (!question.trim()) return;
    setMsgs((m) => [...m, { role: 'user', text: question }]);
    setQ('');
    setLoading(true);
    try {
      const r = await api.assistant(question, route);
      setMsgs((m) => [...m, { role: 'ai', text: r.answer, actions: r.actions }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: 'ai', text: (e as Error).message }]);
    } finally {
      setLoading(false);
    }
  };
  const act = async (a: NonNullable<Msg['actions']>[number]) => {
    if (!route) return;
    try {
      if (a.type === 'set_mode') await useStore.getState().optimize(route.id, a.mode);
      else await useStore.getState().reoptimize(route.id);
      setMsgs((m) => [...m, { role: 'ai', text: 'Klaar — route herberekend.' }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: 'ai', text: (e as Error).message }]);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }}>
        {msgs.map((m, i) => (
          <View key={i} style={{ alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start', maxWidth: '88%', backgroundColor: m.role === 'user' ? colors.neon : colors.navy900, borderRadius: 16, padding: 12, gap: 8 }}>
            <Text style={{ color: m.role === 'user' ? colors.bg : colors.text, fontSize: 15 }}>{m.text}</Text>
            {m.actions?.map((a) => <Button key={a.label} title={a.label} variant="secondary" onPress={() => act(a)} />)}
          </View>
        ))}
        {loading && <Text style={s.muted}>Bezig…</Text>}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }} style={{ maxHeight: 44 }}>
        {SUGGESTIONS.map((x) => (
          <Pressable key={x} onPress={() => ask(x)} style={{ backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 99, paddingHorizontal: 12, paddingVertical: 8 }}>
            <Text style={{ color: colors.muted, fontSize: 13 }}>{x}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <View style={[s.row, { padding: 12, paddingBottom: 32 }]}>
        <Input style={{ flex: 1 }} value={q} onChangeText={setQ} placeholder="Stel een vraag…" onSubmitEditing={() => ask(q)} returnKeyType="send" />
        <Button title="➤" onPress={() => ask(q)} loading={loading} />
      </View>
    </KeyboardAvoidingView>
  );
}
