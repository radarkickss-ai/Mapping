import type { AddressSuggestion, GeocodeResult, LatLng, ParsedAddress } from '@swiftroute/core';
import { parseAddressLine } from '@swiftroute/core';
import * as Location from 'expo-location';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { api } from '../lib/store';
import { colors, radius } from '../theme';
import { Button, Input } from './ui';

function placeToAddress(r: GeocodeResult, label: string): ParsedAddress {
  return {
    raw: r.formattedAddress || label,
    street: r.street,
    houseNumber: r.houseNumber,
    houseNumberAddition: r.houseNumberAddition,
    postalCode: r.postalCode,
    city: r.city,
    country: 'NL',
    resolved: { lat: r.lat, lng: r.lng, formattedAddress: r.formattedAddress || label, provider: r.provider },
  };
}

/**
 * Adresveld met suggesties terwijl je typt (zoals Apple/Google Maps).
 * "damrak 1" is genoeg; suggesties in de buurt van je positie of startlocatie komen eerst.
 */
export function AddressAutocomplete({
  onSelect,
  near,
  placeholder = 'Zoek een adres…',
  defaultValue = '',
  clearOnSelect = true,
  buttonTitle = '+',
}: {
  onSelect: (address: ParsedAddress, label: string) => void;
  near?: LatLng;
  placeholder?: string;
  defaultValue?: string;
  clearOnSelect?: boolean;
  buttonTitle?: string;
}) {
  const [text, setText] = useState(defaultValue);
  const [cityHint, setCityHint] = useState('');
  const [items, setItems] = useState<AddressSuggestion[]>([]);
  const [focused, setFocused] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [here, setHere] = useState<LatLng | undefined>();
  const seq = useRef(0);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  // Laatst bekende positie als zoekgebied (alleen als er al toestemming is; geen extra pop-up).
  useEffect(() => {
    if (near) return;
    Location.getForegroundPermissionsAsync()
      .then(async (p) => {
        if (!p.granted) return;
        const pos = await Location.getLastKnownPositionAsync();
        if (pos) setHere({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      })
      .catch(() => {});
  }, [near]);

  useEffect(() => {
    if (text.trim().length < 3) {
      setItems([]);
      return;
    }
    const id = ++seq.current;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await api.suggest(`${text} ${cityHint}`.trim(), near ?? here);
        if (id === seq.current) {
          setItems(r.suggestions);
          setError(null);
        }
      } catch (e) {
        if (id === seq.current) setError((e as Error).message);
      } finally {
        if (id === seq.current) setLoading(false);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [text, cityHint, near, here]);

  const reset = (label: string) => {
    if (clearOnSelect) {
      setText('');
      setCityHint('');
    } else setText(label);
    setItems([]);
  };

  const choose = async (s: AddressSuggestion) => {
    if (s.kind === 'street') {
      const [street, ...rest] = s.label.split(',');
      setText(`${street.trim()} `);
      setCityHint(rest.join(' ').trim());
      inputRef.current?.focus();
      return;
    }
    // Veld meteen leeg en actief houden, zodat je direct het volgende adres kunt typen.
    seq.current++;
    reset(s.label);
    if (clearOnSelect) inputRef.current?.focus();
    try {
      const { result } = await api.place(s.id);
      onSelect(placeToAddress(result, s.label), s.label);
    } catch {
      onSelect(parseAddressLine(s.label), s.label);
    }
  };

  const submitFreeText = () => {
    if (!text.trim()) return;
    const full = cityHint ? `${text.trim()}, ${cityHint}` : text.trim();
    onSelect(parseAddressLine(full), full);
    reset(full);
    if (clearOnSelect) inputRef.current?.focus();
  };

  const showList = focused && text.trim().length >= 3 && (items.length > 0 || loading || !!error);
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Input
            ref={inputRef}
            value={text}
            placeholder={placeholder}
            autoCorrect={false}
            autoCapitalize="words"
            textContentType="fullStreetAddress"
            returnKeyType="done"
            blurOnSubmit={!clearOnSelect}
            onChangeText={(t) => {
              setText(t);
              if (!t) setCityHint('');
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setTimeout(() => setFocused(false), 200)}
            onSubmitEditing={() => (items[0]?.kind === 'address' ? void choose(items[0]) : submitFreeText())}
          />
          {!!cityHint && <Text style={{ position: 'absolute', right: 12, top: 14, color: colors.faint, fontSize: 12 }}>{cityHint}</Text>}
        </View>
        <Button title={buttonTitle} onPress={submitFreeText} />
      </View>
      {showList && (
        <View style={{ backgroundColor: colors.navy800, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' }}>
          {items.map((s, i) => (
            <Pressable
              key={s.id}
              onPress={() => void choose(s)}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderColor: colors.border, backgroundColor: pressed ? colors.neonSoft : 'transparent' })}
            >
              <Text style={{ fontSize: 14 }}>{s.kind === 'street' ? '🛣️' : '📍'}</Text>
              <Text style={{ color: colors.text, flex: 1, fontSize: 15 }} numberOfLines={1}>{s.label}</Text>
              {s.kind === 'street' && <Text style={{ color: colors.faint, fontSize: 12 }}>+ nr.</Text>}
            </Pressable>
          ))}
          {loading && !items.length && <ActivityIndicator style={{ padding: 12 }} color={colors.neon} />}
          {!!error && <Text style={{ color: colors.red, padding: 12 }}>{error}</Text>}
        </View>
      )}
    </View>
  );
}
