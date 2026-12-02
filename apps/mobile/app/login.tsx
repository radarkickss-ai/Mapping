import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { Button, Input, Note, Screen, Segmented, s } from '../src/components/ui';
import { supabase } from '../src/lib/supabase';
import { colors } from '../src/theme';

export default function Login() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    const sb = supabase();
    if (!sb) return;
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      } else {
        if (password.length < 8) throw new Error('Wachtwoord moet minimaal 8 tekens zijn.');
        const { error } = await sb.auth.signUp({ email: email.trim(), password });
        if (error) throw error;
        setInfo('Account aangemaakt. Bevestig je e-mailadres en log daarna in.');
      }
    } catch (e) {
      const m = (e as Error).message;
      setError(/Invalid login/i.test(m) ? 'Onjuist e-mailadres of wachtwoord.' : m);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ gap: 16, marginTop: 60 }}>
        <View>
          <Text style={{ color: colors.text, fontSize: 36, fontWeight: '900' }}>
            SwiftRoute <Text style={{ color: colors.neon }}>AI</Text>
          </Text>
          <Text style={s.muted}>Less Driving. More Deliveries.</Text>
        </View>
        <Segmented value={mode} options={[['login', 'Inloggen'], ['register', 'Registreren']]} onChange={setMode} />
        <Input placeholder="E-mailadres" autoCapitalize="none" keyboardType="email-address" textContentType="emailAddress" value={email} onChangeText={setEmail} />
        <Input placeholder="Wachtwoord" secureTextEntry textContentType={mode === 'login' ? 'password' : 'newPassword'} value={password} onChangeText={setPassword} />
        {error && <Note tone="error" text={error} />}
        {info && <Note tone="ok" text={info} />}
        <Button title={mode === 'login' ? 'Inloggen' : 'Account aanmaken'} onPress={submit} loading={loading} big />
      </KeyboardAvoidingView>
    </Screen>
  );
}
