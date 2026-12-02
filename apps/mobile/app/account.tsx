import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Alert, Text } from 'react-native';
import { Button, Card, Note, Screen, s } from '../src/components/ui';
import { isSupabaseEnabled } from '../src/lib/config';
import { offlineQueue, useStore } from '../src/lib/store';
import { supabase } from '../src/lib/supabase';

export default function Account() {
  const [email, setEmail] = useState<string | null>(null);
  const pending = useStore((st) => st.pendingSync);
  const routes = useStore((st) => st.routes.length);
  useEffect(() => {
    supabase()?.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? null));
  }, []);

  const logout = () => {
    const doIt = async () => {
      await supabase()?.auth.signOut();
      await AsyncStorage.removeItem('swiftroute.ios.state');
      await offlineQueue.flush(async () => ({ ok: true }));
      useStore.getState().setRoutes([]);
    };
    if (pending > 0) Alert.alert('Niet-gesynchroniseerde wijzigingen', `${pending} wijziging(en) gaan verloren.`, [{ text: 'Annuleren', style: 'cancel' }, { text: 'Toch uitloggen', style: 'destructive', onPress: doIt }]);
    else void doIt();
  };

  return (
    <Screen>
      <Card style={{ gap: 10 }}>
        {isSupabaseEnabled() ? (
          <>
            <Text style={s.label}>Ingelogd als</Text>
            <Text style={s.h2}>{email ?? '…'}</Text>
            <Text style={s.muted}>{routes} routes · {pending} wachtende wijzigingen</Text>
            <Button title="Synchroniseer nu" variant="secondary" onPress={() => useStore.getState().flush()} />
            <Button title="Uitloggen" variant="danger" onPress={logout} />
          </>
        ) : (
          <Note text="Lokale modus: geen account. Stel EXPO_PUBLIC_SUPABASE_URL en EXPO_PUBLIC_SUPABASE_ANON_KEY in voor inloggen en synchronisatie." />
        )}
      </Card>
    </Screen>
  );
}
