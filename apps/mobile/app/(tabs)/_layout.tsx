import { Tabs } from 'expo-router';
import { Text, type ColorValue } from 'react-native';
import { colors } from '../../src/theme';

const icon = (glyph: string) => ({ color }: { color: ColorValue }) => <Text style={{ color, fontSize: 20 }}>{glyph}</Text>;

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: { backgroundColor: colors.navy950, borderTopColor: colors.border, height: 88, paddingTop: 8 },
        tabBarActiveTintColor: colors.neon,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Dashboard', tabBarIcon: icon('▦') }} />
      <Tabs.Screen name="import" options={{ title: 'Adressen', tabBarIcon: icon('＋') }} />
      <Tabs.Screen name="route" options={{ title: 'Route', tabBarIcon: icon('➤') }} />
      <Tabs.Screen name="deliveries" options={{ title: 'Leveringen', tabBarIcon: icon('✓') }} />
      <Tabs.Screen name="more" options={{ title: 'Meer', tabBarIcon: icon('⋯') }} />
    </Tabs>
  );
}
