import { useRouter, type Href } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { Card, Screen, s } from '../../src/components/ui';
import { colors } from '../../src/theme';

const ITEMS: [Href, string, string][] = [
  ['/dashboard', '📊', 'Dashboard & statistieken'],
  ['/import', '📋', 'Lijst plakken, Excel of foto'],
  ['/route', '🗺️', 'Route bewerken'],
  ['/assistant', '🤖', 'Smart Delivery AI'],
  ['/history', '🕑', 'Routegeschiedenis'],
  ['/settings', '⚙️', 'Instellingen'],
  ['/account', '👤', 'Account'],
];

export default function More() {
  const router = useRouter();
  return (
    <Screen title="Meer">
      <Card style={{ paddingVertical: 4 }}>
        {ITEMS.map(([href, icon, label], i) => (
          <Pressable key={label} onPress={() => router.push(href)} style={[s.row, { paddingVertical: 16, borderTopWidth: i ? 1 : 0, borderColor: colors.border }]}>
            <Text style={{ fontSize: 22 }}>{icon}</Text>
            <Text style={[s.text, { flex: 1, fontSize: 17 }]}>{label}</Text>
            <Text style={s.muted}>›</Text>
          </Pressable>
        ))}
      </Card>
      <Text style={[s.muted, { textAlign: 'center' }]}>SwiftRoute AI · Less Driving. More Deliveries.</Text>
    </Screen>
  );
}
