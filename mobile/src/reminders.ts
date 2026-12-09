// "Remind me about this message" on the phone: kept on this phone only (like the web), and scheduled as a local
// notification, so it rings even with the app closed. Tapping it opens the chat at that message (tamtim://chat/12?m=345).
// Nothing goes to the server, and the notification carries no words of the message: only the chat's name.
import { useEffect, useState } from 'react';
import * as Notifications from 'expo-notifications';
import { Storage } from 'expo-sqlite/kv-store';
import type { Reminder } from '../../core/reminders';
import { t } from './i18n';

export { presets, split, type Reminder } from '../../core/reminders';

const key = (uid: number) => `tamtim_reminders_${uid}`;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach(l => l());

export function readReminders(uid: number): Reminder[] {
  try {
    const raw = JSON.parse(Storage.getItemSync(key(uid)) ?? '[]');
    return Array.isArray(raw) ? raw.filter((r): r is Reminder => r && typeof r.id === 'string' && Number.isFinite(r.at) && Number.isInteger(r.circleId) && Number.isInteger(r.messageId)) : [];
  } catch { return []; }
}
function write(uid: number, list: Reminder[]) {
  try { Storage.setItemSync(key(uid), JSON.stringify(list.sort((a, b) => a.at - b.at).slice(0, 200))); } catch { /* the reminder is lost, nothing else breaks */ }
  changed();
}
const notifId = (r: { circleId: number; messageId: number }) => `reminder-${r.circleId}-${r.messageId}`;

/** Sets (or moves) the reminder for one message, and schedules its notification. false when notifications are not allowed. */
export async function remind(uid: number, r: Omit<Reminder, 'id' | 'created'>): Promise<boolean> {
  const next: Reminder = { ...r, id: `${r.circleId}:${r.messageId}`, created: Date.now() };
  write(uid, [...readReminders(uid).filter(x => x.id !== next.id), next]);
  let perm = await Notifications.getPermissionsAsync();
  if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
  await Notifications.cancelScheduledNotificationAsync(notifId(r)).catch(() => {});
  if (!perm.granted) return false;   // kept in the list; it shows in the app, it just cannot ring
  await Notifications.scheduleNotificationAsync({
    identifier: notifId(r),
    content: { title: t.rem.ringing, body: r.chat, data: { url: `tamtim://chat/${r.circleId}?m=${r.messageId}` } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(r.at) },
  });
  return true;
}

/**
 * At start: schedule again every future reminder the system no longer holds. Android drops an app's scheduled alarms when
 * the app is force-stopped (and some phones on update), and the reminder then stayed in the list but never rang.
 */
export async function resyncReminders(uid: number): Promise<void> {
  try {
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) return;
    const held = new Set((await Notifications.getAllScheduledNotificationsAsync()).map(n => n.identifier));
    for (const r of readReminders(uid)) {
      if (r.at <= Date.now() || held.has(notifId(r))) continue;
      await Notifications.scheduleNotificationAsync({
        identifier: notifId(r),
        content: { title: t.rem.ringing, body: r.chat, data: { url: `tamtim://chat/${r.circleId}?m=${r.messageId}` } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(r.at) },
      });
    }
  } catch { /* nothing to put back */ }
}

export async function forget(uid: number, id: string) {
  const r = readReminders(uid).find(x => x.id === id);
  write(uid, readReminders(uid).filter(x => x.id !== id));
  if (r) await Notifications.cancelScheduledNotificationAsync(notifId(r)).catch(() => {});
}

/** This person's reminders, kept up to date when they change. */
export function useReminders(uid: number | undefined): Reminder[] {
  const [list, setList] = useState<Reminder[]>(() => (uid ? readReminders(uid) : []));
  useEffect(() => {
    if (!uid) return;
    const load = () => setList(readReminders(uid));
    load(); listeners.add(load);
    return () => { listeners.delete(load); };
  }, [uid]);
  return list;
}
