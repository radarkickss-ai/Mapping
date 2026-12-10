import { resolveProofUrl } from '@swiftroute/client';
import { formatClock, type Stop } from '@swiftroute/core';
import { useEffect, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { s } from './ui';

/** Afleverbewijs van een afgeronde stop. */
export function ProofView({ stop }: { stop: Stop }) {
  const [photo, setPhoto] = useState<string | undefined>();
  useEffect(() => {
    let alive = true;
    resolveProofUrl(supabase(), stop.proof?.photoUri).then((u) => alive && setPhoto(u));
    return () => {
      alive = false;
    };
  }, [stop.proof?.photoUri]);
  const p = stop.proof;
  if (!p) return <Text style={s.muted}>Geen afleverbewijs vastgelegd.</Text>;
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.muted}>Vastgelegd om {formatClock(p.capturedAt)}{p.recipientName ? ` · ontvanger: ${p.recipientName}` : ''}</Text>
      {p.note && <Text style={s.text}>📝 {p.note}</Text>}
      {photo && <Image source={{ uri: photo }} style={{ height: 160, borderRadius: 10 }} resizeMode="cover" />}
      {p.signatureDataUrl && <Text style={s.muted}>✍️ Handtekening vastgelegd</Text>}
    </View>
  );
}
