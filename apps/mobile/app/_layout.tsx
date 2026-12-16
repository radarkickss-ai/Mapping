import 'react-native-url-polyfill/auto';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { loadRemoteRoutes, loadRemoteSettings, subscribeRealtime } from '@swiftroute/client';
import { useStore } from '../src/lib/store';
import { supabase } from '../src/lib/supabase';
import { colors } from '../src/theme';

/** Root: authenticatie, eerste synchronisatie en realtime-updates tussen telefoon en webdashboard. */
export default function RootLayout() {
  const router = useRouter();
  const segments = useSegments();
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(!supabase());

  useEffect(() => {
    const sb = supabase();
    if (!sb) {
      setReady(true);
      return;
    }
    let unsub = () => {};
    const start = async (userId: string) => {
      useStore.getState().setUser(userId);
      await useStore.getState().flush();
      try {
        const [remote, settings] = await Promise.all([loadRemoteRoutes(sb), loadRemoteSettings(sb)]);
        if (remote && useStore.getState().pendingSync === 0) useStore.getState().setRoutes(remote);
        if (settings && useStore.getState().pendingSync === 0) useStore.getState().setSettings(settings);
      } catch {
        /* offline: lokale kopie blijft bruikbaar */
      }
      unsub();
      unsub = subscribeRealtime(
        sb,
        (stop) => {
          const st = useStore.getState();
          const route = st.routes.find((r) => r.id === stop.routeId);
          if (!route) return;
          const local = route.stops.find((x) => x.id === stop.id);
          if (local && (local.serverVersion ?? 0) >= stop.version) return;
          st.upsertRouteLocal({ ...route, stops: local ? route.stops.map((x) => (x.id === stop.id ? { ...x, ...stop } : x)) : [...route.stops, stop] });
        },
        async () => {
          const remote = await loadRemoteRoutes(sb).catch(() => null);
          if (remote && useStore.getState().pendingSync === 0) useStore.getState().setRoutes(remote);
        },
      );
    };
    sb.auth.getSession().then(async ({ data }) => {
      setSignedIn(!!data.session);
      if (data.session) await start(data.session.user.id);
      setReady(true);
    });
    const { data: sub } = sb.auth.onAuthStateChange((event, session) => {
      setSignedIn(!!session);
      if (event === 'SIGNED_IN' && session) void start(session.user.id);
    });
    return () => {
      unsub();
      sub.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const onLogin = segments[0] === 'login';
    if (!signedIn && !onLogin) router.replace('/login');
    if (signedIn && onLogin) router.replace('/');
  }, [ready, signedIn, segments, router]);

  if (!ready) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={colors.neon} />
      </View>
    );
  }
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerStyle: { backgroundColor: colors.navy950 }, headerTintColor: colors.text, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="login" options={{ headerShown: false }} />
        <Stack.Screen name="navigate" options={{ title: 'Navigatie', headerBackTitle: 'Terug' }} />
        <Stack.Screen name="dashboard" options={{ title: 'Dashboard' }} />
        <Stack.Screen name="history" options={{ title: 'Routegeschiedenis' }} />
        <Stack.Screen name="settings" options={{ title: 'Instellingen' }} />
        <Stack.Screen name="account" options={{ title: 'Account' }} />
        <Stack.Screen name="assistant" options={{ title: 'Smart Delivery AI' }} />
      </Stack>
    </SafeAreaProvider>
  );
}
