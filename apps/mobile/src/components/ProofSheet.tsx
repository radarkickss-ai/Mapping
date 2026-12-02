import * as ImagePicker from 'expo-image-picker';
import { useRef, useState } from 'react';
import { Image, PanResponder, Pressable, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { supabase } from '../lib/supabase';
import { colors } from '../theme';
import { Button, Input, s } from './ui';

export interface Proof {
  photoUri?: string;
  signatureDataUrl?: string;
  note?: string;
  recipientName?: string;
}

/** Optioneel afleverbewijs: foto (camera), handtekening (vinger), ontvanger en opmerking. */
export function ProofSheet({ stopId, value, onChange }: { stopId: string; value: Proof; onChange: (p: Proof) => void }) {
  const [paths, setPaths] = useState<string[]>([]);
  const current = useRef('');
  const [, force] = useState(0);
  const [uploading, setUploading] = useState(false);
  const width = useRef(320);

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        current.current = `M${e.nativeEvent.locationX.toFixed(1)},${e.nativeEvent.locationY.toFixed(1)}`;
        force((n) => n + 1);
      },
      onPanResponderMove: (e) => {
        current.current += ` L${e.nativeEvent.locationX.toFixed(1)},${e.nativeEvent.locationY.toFixed(1)}`;
        force((n) => n + 1);
      },
      onPanResponderRelease: () => {
        setPaths((p) => {
          const next = [...p, current.current];
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.round(width.current)} 140">${next.map((d) => `<path d="${d}" stroke="#0b0d10" stroke-width="3" fill="none" stroke-linecap="round"/>`).join('')}</svg>`;
          onChange({ ...value, signatureDataUrl: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}` });
          return next;
        });
        current.current = '';
      },
    }),
  ).current;

  const takePhoto = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return;
    const res = await ImagePicker.launchCameraAsync({ quality: 0.6, allowsEditing: false });
    if (res.canceled) return;
    const asset = res.assets[0];
    setUploading(true);
    try {
      const sb = supabase();
      if (sb) {
        const { data: u } = await sb.auth.getUser();
        const path = `${u.user?.id}/${stopId}-${Date.now()}.jpg`;
        const body = await (await fetch(asset.uri)).arrayBuffer();
        const { error } = await sb.storage.from('proofs').upload(path, body, { contentType: 'image/jpeg' });
        if (!error) return onChange({ ...value, photoUri: `storage://proofs/${path}` });
      }
      onChange({ ...value, photoUri: asset.uri }); // offline: lokaal bestand, later handmatig te uploaden
    } finally {
      setUploading(false);
    }
  };

  return (
    <View style={{ gap: 10 }}>
      <Button title={value.photoUri ? 'Foto vervangen' : 'Foto als afleverbewijs'} variant="secondary" onPress={takePhoto} loading={uploading} />
      {value.photoUri && !value.photoUri.startsWith('storage://') && <Image source={{ uri: value.photoUri }} style={{ height: 120, borderRadius: 10 }} resizeMode="cover" />}
      {value.photoUri?.startsWith('storage://') && <Text style={{ color: colors.neon }}>Foto geüpload ✓</Text>}
      <View style={s.row}>
        <Text style={[s.label, { flex: 1 }]}>Handtekening</Text>
        <Pressable onPress={() => { setPaths([]); onChange({ ...value, signatureDataUrl: undefined }); }}><Text style={s.muted}>Wissen</Text></Pressable>
      </View>
      <View {...pan.panHandlers} onLayout={(e) => (width.current = e.nativeEvent.layout.width)} style={{ height: 140, backgroundColor: '#fff', borderRadius: 12 }}>
        <Svg width="100%" height="100%">
          {[...paths, current.current].filter(Boolean).map((d, i) => <Path key={i} d={d} stroke="#0b0d10" strokeWidth={3} fill="none" strokeLinecap="round" />)}
        </Svg>
      </View>
      <Input placeholder="Naam ontvanger" value={value.recipientName ?? ''} onChangeText={(t) => onChange({ ...value, recipientName: t || undefined })} />
      <Input placeholder="Opmerking (bijv. bij buren nr. 12)" value={value.note ?? ''} onChangeText={(t) => onChange({ ...value, note: t || undefined })} />
    </View>
  );
}
