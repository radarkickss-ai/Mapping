import * as Notifications from 'expo-notifications';
import type { Route } from '@swiftroute/core';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export async function ensureNotificationPermission(): Promise<boolean> {
  const cur = await Notifications.getPermissionsAsync();
  if (cur.granted) return true;
  return (await Notifications.requestPermissionsAsync()).granted;
}

/** Plan een lokale melding voor de pauze op basis van de berekende route. */
export async function scheduleBreakReminder(route: Route) {
  const brk = route.breaks[0];
  if (!brk || !route.metrics || !(await ensureNotificationPermission())) return;
  const at = new Date(new Date(route.metrics.startTime).getTime() + brk.afterMinutes * 60000);
  if (at.getTime() <= Date.now()) return;
  await Notifications.cancelAllScheduledNotificationsAsync();
  await Notifications.scheduleNotificationAsync({
    content: { title: 'Tijd voor je pauze', body: `Je hebt ${brk.afterMinutes / 60} uur gewerkt. Neem ${brk.durationMinutes} minuten pauze.` },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at },
  });
}

export async function notifyNow(title: string, body: string) {
  if (!(await ensureNotificationPermission())) return;
  await Notifications.scheduleNotificationAsync({ content: { title, body }, trigger: null });
}
