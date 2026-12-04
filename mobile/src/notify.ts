import { createClient, notificationsFor } from '@fooddex/core';
import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import i18n from 'i18next';
import { useEffect, useRef } from 'react';
import { AppState, Linking } from 'react-native';
import { loadLanguage } from './api';
import { storage } from './storage';

/**
 * Reminders as Android notifications (#47). There is no push service: the phone asks the household
 * server what to show (`/api/reminders/notify`) and shows it itself, as local notifications. It asks
 * when the app opens or comes back, and in the background about every 15 minutes (`background.ts`;
 * Android's WorkManager decides the exact time, and may wait longer when the battery is low).
 * Offline or signed out: nothing.
 */
/** Kept from the first version, so phones that registered it keep the same task. */
export const BACKGROUND_TASK = 'fooddex-reminders';
const CHANNEL = 'reminders';

export const notificationsSupported = true;

// The one handler for every notification the app shows while it is open, at load time, so a failure
// here would stop the whole app from starting: notifications go quiet instead. Update notices (they
// carry `action`) go in the list only, as the Updates card shows the same; reminders also show a banner.
try {
  Notifications.setNotificationHandler({
    handleNotification: async (n) => {
      const update = typeof n.request.content.data?.action === 'string';
      return { shouldShowBanner: !update, shouldShowList: true, shouldPlaySound: !update, shouldSetBadge: false };
    },
  });
} catch (e) {
  console.warn('[notifications] unavailable', e);
}

async function channel(): Promise<void> {
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: i18n.t('reminders.title'),
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

export type NotifyPermission = 'on' | 'off' | 'blocked';

export async function notifyPermission(): Promise<NotifyPermission> {
  const p = await Notifications.getPermissionsAsync().catch(() => null);
  if (p?.granted) return 'on';
  return p && !p.canAskAgain ? 'blocked' : 'off';
}

/** Asks Android for notifications (Android 13 and later show a prompt) and starts the background check. */
export async function turnOnNotifications(): Promise<NotifyPermission> {
  await channel();
  const p = await Notifications.requestPermissionsAsync();
  if (p.granted) await startBackgroundCheck();
  return notifyPermission();
}

export function openNotificationSettings(): void {
  void Linking.openSettings();
}

/** Registers the background check once. Never throws: without it, reminders still come on app open. */
export async function startBackgroundCheck(): Promise<void> {
  try {
    if (!(await TaskManager.isTaskRegisteredAsync(BACKGROUND_TASK))) await BackgroundTask.registerTaskAsync(BACKGROUND_TASK, { minimumInterval: 15 });
  } catch (e) {
    console.warn('[reminders] background check not registered', e);
  }
}

/** Every reminder notification carries `source: 'reminders'`, so a tap on another kind (app updates) isn't taken for one. */
async function show(title: string, body: string, data: Record<string, unknown> = {}): Promise<void> {
  await Notifications.scheduleNotificationAsync({ content: { title, body, data: { ...data, source: 'reminders' } }, trigger: { channelId: CHANNEL } });
}

const isReminder = (r: Notifications.NotificationResponse | null) => r?.notification.request.content.data?.source === 'reminders';

export async function sendTestNotification(): Promise<void> {
  await channel();
  await show(i18n.t('reminders.testTitle'), i18n.t('reminders.testBody'));
}

/** Asks the server what to show now and shows it; how many it showed. Never throws. */
export async function checkReminders(): Promise<number> {
  try {
    if ((await notifyPermission()) !== 'on') return 0; // not asked: they stay unshown for later
    const token = await storage.get('token');
    const server = (await storage.get('server')) ?? process.env.EXPO_PUBLIC_FOODDEX_URL;
    if (!token || !server) return 0;
    await loadLanguage();
    await channel();
    const res = await createClient(server, { token: () => token }).notifyReminders();
    const shown = notificationsFor(res, (k, o) => i18n.t(k, { ...o }), i18n.language);
    for (const n of shown) await show(n.title, n.body, n.reminderId ? { reminderId: n.reminderId } : {});
    return shown.length;
  } catch {
    return 0;
  }
}

/**
 * While signed in: check at start and on coming back to the app, keep the background check registered
 * once notifications are allowed, and open the reminders page when one is tapped.
 */
export function useReminderNotifications(on: boolean, open: () => void): void {
  const opener = useRef(open);
  useEffect(() => { opener.current = open; });
  useEffect(() => {
    const open = () => opener.current();
    if (!on) return;
    void notifyPermission().then((p) => { if (p === 'on') void startBackgroundCheck(); });
    void checkReminders();
    const app = AppState.addEventListener('change', (st) => st === 'active' && void checkReminders());
    let tap: { remove(): void } | undefined;
    try {
      if (isReminder(Notifications.getLastNotificationResponse())) open();
      tap = Notifications.addNotificationResponseReceivedListener((r) => { if (isReminder(r)) open(); });
    } catch (e) {
      console.warn('[reminders] notification taps unavailable', e);
    }
    return () => { app.remove(); tap?.remove(); };
  }, [on]);
}
