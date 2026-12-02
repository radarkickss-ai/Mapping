import {
  dedupeAddresses, findDuplicates, formatAddress, modeLabel, parseAddressLine, parseCsvAddresses, rowsToAddresses, splitAddressText, validateAddress,
  type OptimizationMode, type ParsedAddress,
} from '@swiftroute/core';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button, Card, Input, Note, Screen, Segmented, s } from '../../src/components/ui';
import { api, useStore } from '../../src/lib/store';
import { colors } from '../../src/theme';

export default function ImportScreen() {
  const router = useRouter();
  const settings = useStore((st) => st.settings);
  const newRoute = useStore((st) => st.newRoute);
  const importAddresses = useStore((st) => st.importAddresses);
  const [text, setText] = useState('');
  const [list, setList] = useState<ParsedAddress[]>([]);
  const [mode, setMode] = useState<OptimizationMode>(settings.defaultOptimizationMode);
  const [startText, setStartText] = useState(settings.defaultStart?.label ?? '');
  const [start, setStart] = useState(settings.defaultStart);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);

  const dups = useMemo(() => new Set(findDuplicates(list).flatMap((g) => g.indices.slice(1))), [list]);
  const issues = useMemo(() => list.map(validateAddress), [list]);

  const add = (items: ParsedAddress[]) => setList((l) => [...l, ...items].slice(0, 250));

  const pickFile = async () => {
    setError(null);
    const res = await DocumentPicker.getDocumentAsync({ type: ['text/csv', 'text/plain', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '*/*'], copyToCacheDirectory: true });
    if (res.canceled) return;
    const asset = res.assets[0];
    try {
      const file = new File(asset.uri);
      if (/\.xlsx$/i.test(asset.name)) {
        const { readSheet } = await import('read-excel-file/universal');
        const rows = await readSheet(await file.arrayBuffer());
        add(rowsToAddresses(rows as unknown as (string | number | null)[][]));
      } else {
        add(parseCsvAddresses(await file.text()));
      }
    } catch (e) {
      setError(`Bestand kon niet worden gelezen: ${(e as Error).message}`);
    }
  };

  const useMyLocation = async () => {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (!perm.granted) return setError('Geef toestemming voor locatie.');
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    setStart({ label: 'Huidige locatie', lat: pos.coords.latitude, lng: pos.coords.longitude });
    setStartText('Huidige locatie');
  };

  const submit = async () => {
    setError(null);
    if (!list.length) return setError('Voeg eerst adressen toe.');
    try {
      let startPlace = start;
      if (startText.trim() && !start) {
        const { results } = await api.geocode([parseAddressLine(startText)]);
        if (results[0].status === 'failed') throw new Error('Startadres niet gevonden.');
        startPlace = { label: results[0].formattedAddress, lat: results[0].lat, lng: results[0].lng };
      }
      const route = newRoute({ mode, start: startPlace, startTime: new Date().toISOString() });
      const { failed } = await importAddresses(route.id, list, (d, t) => setProgress(`${d}/${t} gegeocodeerd`));
      setProgress(null);
      setList([]);
      if (failed) setError(`${failed} adres(sen) niet gevonden — corrigeer ze op het Route-scherm.`);
      router.push('/route');
    } catch (e) {
      setProgress(null);
      setError((e as Error).message);
    }
  };

  return (
    <Screen title="Adressen">
      <Card style={{ gap: 10 }}>
        <Input multiline placeholder={'Eén adres per regel\nStraatnaam 10, 1012 AB Amsterdam'} value={text} onChangeText={setText} style={{ minHeight: 120, textAlignVertical: 'top' }} />
        <View style={s.row}>
          <Button title={`Toevoegen${text.trim() ? ` (${splitAddressText(text).length})` : ''}`} onPress={() => { add(splitAddressText(text).map((l) => parseAddressLine(l))); setText(''); }} disabled={!text.trim()} style={{ flex: 1 }} />
          <Button title="Excel/CSV" variant="secondary" onPress={pickFile} />
        </View>
      </Card>

      {list.length > 0 && (
        <Card style={{ gap: 8 }}>
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <Text style={s.h2}>{list.length} adressen</Text>
            {dups.size > 0 && <Pressable onPress={() => setList(dedupeAddresses(list).unique)}><Text style={{ color: colors.amber }}>{dups.size} dubbel — verwijder</Text></Pressable>}
          </View>
          {list.map((a, i) => (
            <View key={i} style={[s.row, { paddingVertical: 6, borderTopWidth: i ? 1 : 0, borderColor: colors.border }]}>
              <Text style={[s.muted, { width: 26 }]}>{i + 1}</Text>
              <View style={{ flex: 1 }}>
                <Text style={s.text} numberOfLines={1}>{formatAddress(a) || a.raw}</Text>
                {issues[i].length > 0 && <Text style={{ color: colors.red, fontSize: 12 }}>{issues[i].map((x) => x.message).join(' ')}</Text>}
                {dups.has(i) && <Text style={{ color: colors.amber, fontSize: 12 }}>Dubbel adres</Text>}
              </View>
              <Pressable onPress={() => setList((l) => l.filter((_, j) => j !== i))} hitSlop={10}><Text style={{ color: colors.faint, fontSize: 18 }}>✕</Text></Pressable>
            </View>
          ))}
        </Card>
      )}

      <Card style={{ gap: 10 }}>
        <Text style={s.label}>Startlocatie</Text>
        <View style={s.row}>
          <Input placeholder="Adres van depot (optioneel)" value={startText} onChangeText={(t) => { setStartText(t); setStart(undefined); }} style={{ flex: 1 }} />
          <Button title="📍" variant="secondary" onPress={useMyLocation} />
        </View>
        <Text style={s.label}>Optimalisatie</Text>
        <Segmented value={mode} options={(['fastest', 'shortest', 'smart'] as const).map((m) => [m, modeLabel(m)] as [OptimizationMode, string])} onChange={setMode} />
      </Card>
      {error && <Note tone="error" text={error} />}
      {progress && <Note tone="ok" text={progress} />}
      <Button title={`Controleer & geocodeer${list.length ? ` (${list.length})` : ''}`} onPress={submit} disabled={!list.length || !!progress} big />
    </Screen>
  );
}
