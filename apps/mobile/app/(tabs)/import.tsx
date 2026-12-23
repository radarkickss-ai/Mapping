import { MAX_SCAN_PHOTOS, scanInBatches } from '@swiftroute/client';
import * as SecureStore from 'expo-secure-store';
import {
  dedupeAddresses, findDuplicates, formatAddress, modeLabel, parseAddressLine, parseCsvAddresses, rowsToAddresses, splitAddressText, validateAddress,
  type OptimizationMode, type ParsedAddress,
} from '@swiftroute/core';
import * as DocumentPicker from 'expo-document-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { File } from 'expo-file-system';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { AddressAutocomplete } from '../../src/components/AddressAutocomplete';
import { Button, Card, Input, Note, Screen, Segmented, s } from '../../src/components/ui';
import { api, useStore } from '../../src/lib/store';
import { colors } from '../../src/theme';

export default function ImportScreen() {
  const router = useRouter();
  const settings = useStore((st) => st.settings);
  const newRoute = useStore((st) => st.newRoute);
  const importAddresses = useStore((st) => st.importAddresses);
  const optimize = useStore((st) => st.optimize);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<string | null>(null);
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [list, setList] = useState<ParsedAddress[]>([]);
  const [mode, setMode] = useState<OptimizationMode>(settings.defaultOptimizationMode);
  const [keepOrder, setKeepOrder] = useState(false);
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

  /** Scan met optionele scan-code: bij 401 eenmalig vragen en veilig op de iPhone bewaren. */
  const scanWithCode = async (images: Parameters<typeof api.scan>[0]) => {
    const KEY = 'sr-scan-code';
    try {
      return await api.scan(images, (await SecureStore.getItemAsync(KEY)) ?? undefined);
    } catch (e) {
      if ((e as { status?: number }).status !== 401) throw e;
      const code = await new Promise<string | undefined>((resolve) =>
        Alert.prompt('Scan-code', 'Voer je scan-code in (eenmalig op deze iPhone).', [
          { text: 'Annuleren', style: 'cancel', onPress: () => resolve(undefined) },
          { text: 'OK', onPress: (v?: string) => resolve(v?.trim() || undefined) },
        ], 'secure-text'),
      );
      if (!code) throw new Error('Scannen geannuleerd: scan-code nodig.');
      const r = await api.scan(images, code);
      await SecureStore.setItemAsync(KEY, code);
      return r;
    }
  };

  /** Foto's van de papieren rittenlijst → adressen (server leest ze uit), daarna controleren. */
  const scanList = () =>
    Alert.alert('Rittenlijst scannen', 'Maak een foto van je lijst of kies foto’s (max. 20 pagina’s).', [
      { text: 'Camera', onPress: () => void pickAndScan('camera') },
      { text: 'Fotobibliotheek', onPress: () => void pickAndScan('library') },
      { text: 'Annuleren', style: 'cancel' },
    ]);

  const pickAndScan = async (source: 'camera' | 'library') => {
    setError(null);
    const perm = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return setError('Geef toestemming voor de camera/foto’s om te scannen.');
    const res = source === 'camera'
      ? await ImagePicker.launchCameraAsync({ quality: 1 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: MAX_SCAN_PHOTOS, quality: 1 });
    if (res.canceled) return;
    setScanning(true);
    setScanProgress(null);
    try {
      const images = [];
      for (const asset of res.assets.slice(0, MAX_SCAN_PHOTOS)) {
        // Verkleinen tot max. 1800 px: scherp genoeg voor tekst, klein genoeg voor de upload.
        const ctx = ImageManipulator.manipulate(asset.uri);
        if (Math.max(asset.width, asset.height) > 1800) ctx.resize(asset.width >= asset.height ? { width: 1800 } : { height: 1800 });
        const out = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.8, base64: true });
        if (out.base64) images.push({ mediaType: 'image/jpeg' as const, data: out.base64 });
      }
      const r = await scanInBatches(images, scanWithCode, (d, t) => t > 3 && setScanProgress(`${d}/${t} foto's gelezen`));
      setScanProgress(null);
      if (!r.addresses.length) setError('Geen adressen gevonden. Maak een scherpere foto met de hele lijst in beeld.');
      add(r.addresses);
      // Gescande lijst: standaard in scanvolgorde rijden (te wisselen naar Optimaliseren).
      if (r.addresses.length) setKeepOrder(true);
      setUnreadable(r.unreadable);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setScanning(false);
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
        const { results } = await api.geocode([parseAddressLine(startText)], settings.defaultStart);
        if (results[0].status === 'failed') throw new Error('Startadres niet gevonden.');
        startPlace = { label: results[0].formattedAddress, lat: results[0].lat, lng: results[0].lng };
      }
      const route = newRoute({ mode, start: startPlace, startTime: new Date().toISOString(), keepOrder });
      const { failed } = await importAddresses(route.id, list, (d, t) => setProgress(`${d}/${t} gegeocodeerd`));
      setProgress(keepOrder ? 'Route in lijstvolgorde berekenen…' : 'Route optimaliseren…');
      await optimize(route.id, mode);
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
      <Button title={scanning ? `Adressen uitlezen…${scanProgress ? ` ${scanProgress}` : ''}` : '📷 Scan rittenlijst'} onPress={scanList} loading={scanning} big />
      {unreadable.length > 0 && <Note tone="warn" text={`Niet leesbaar, voeg handmatig toe: ${unreadable.join(' · ')}`} />}
      <Card style={{ gap: 8, zIndex: 20 }}>
        <Text style={s.label}>Adres zoeken</Text>
        <AddressAutocomplete near={start ?? settings.defaultStart} placeholder="bijv. damrak 1 of kerkstraat 10 haarlem" onSelect={(a) => add([a])} />
        <Text style={s.muted}>Niet alles invullen: kies een suggestie of tik op +.</Text>
      </Card>
      <Card style={{ gap: 10 }}>
        <Text style={s.label}>Of plak een hele lijst</Text>
        <Input multiline placeholder={'Eén adres per regel\nStraatnaam 10, 1012 AB Amsterdam'} value={text} onChangeText={setText} style={{ minHeight: 120, textAlignVertical: 'top' }} />
        <View style={s.row}>
          <Button title={`Toevoegen${text.trim() ? ` (${splitAddressText(text).length})` : ''}`} onPress={() => { add(splitAddressText(text).map((l) => parseAddressLine(l))); setText(''); }} disabled={!text.trim()} style={{ flex: 1 }} />
          <Button title="Excel/CSV" variant="secondary" onPress={pickFile} />
        </View>
      </Card>

      {list.length > 0 && (
        <Card style={{ gap: 8 }}>
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <Text style={s.h2}>{list.length} adressen <Text style={s.muted}>· tik om te verbeteren</Text></Text>
            {dups.size > 0 && <Pressable onPress={() => setList(dedupeAddresses(list).unique)}><Text style={{ color: colors.amber }}>{dups.size} dubbel — verwijder</Text></Pressable>}
          </View>
          {list.map((a, i) => (
            <Pressable
              key={i}
              onPress={() =>
                Alert.prompt('Adres aanpassen', 'Verbeter het adres zoals het op je lijst staat.', (text) => {
                  if (text?.trim()) setList((l) => l.map((x, j) => (j === i ? { ...parseAddressLine(text), notes: x.notes, timeWindowStart: x.timeWindowStart, timeWindowEnd: x.timeWindowEnd } : x)));
                }, 'plain-text', formatAddress(a) || a.raw)
              }
              style={[s.row, { paddingVertical: 6, borderTopWidth: i ? 1 : 0, borderColor: colors.border }]}
            >
              <Text style={[s.muted, { width: 26 }]}>{i + 1}</Text>
              <View style={{ flex: 1 }}>
                <Text style={s.text} numberOfLines={1}>{formatAddress(a) || a.raw}</Text>
                {issues[i].length > 0 && <Text style={{ color: issues[i].some((x) => x.severity === 'error') ? colors.red : colors.amber, fontSize: 12 }}>{issues[i].map((x) => x.message).join(' ')}</Text>}
                {dups.has(i) && <Text style={{ color: colors.amber, fontSize: 12 }}>Dubbel adres</Text>}
              </View>
              <Pressable onPress={() => setList((l) => l.filter((_, j) => j !== i))} hitSlop={10}><Text style={{ color: colors.faint, fontSize: 18 }}>✕</Text></Pressable>
            </Pressable>
          ))}
        </Card>
      )}

      <Card style={{ gap: 10 }}>
        <Text style={s.label}>Startlocatie</Text>
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <AddressAutocomplete
              key={start?.label ?? 'start'}
              defaultValue={startText}
              clearOnSelect={false}
              buttonTitle="✓"
              near={settings.defaultStart}
              placeholder="Adres van depot (optioneel)"
              onSelect={(a, label) => {
                setStartText(label);
                setStart(a.resolved ? { label: a.resolved.formattedAddress, lat: a.resolved.lat, lng: a.resolved.lng } : undefined);
              }}
            />
          </View>
          <Button title="📍" variant="secondary" onPress={useMyLocation} />
        </View>
        <Text style={s.label}>Optimalisatie</Text>
        <Segmented value={keepOrder ? 'list' : 'smart'} options={[['smart', 'Optimaliseren'], ['list', 'Lijstvolgorde']]} onChange={(v) => setKeepOrder(v === 'list')} />
        {!keepOrder && <Segmented value={mode} options={(['fastest', 'shortest', 'smart'] as const).map((m) => [m, modeLabel(m)] as [OptimizationMode, string])} onChange={setMode} />}
      </Card>
      {error && <Note tone="error" text={error} />}
      {progress && <Note tone="ok" text={progress} />}
      <Button title={`Plan mijn route${list.length ? ` (${list.length})` : ''}`} onPress={submit} disabled={!list.length || !!progress} big />
    </Screen>
  );
}
