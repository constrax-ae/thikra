// "Remind me about this message" on the phone. It is kept by the server (TAM-03..05, server/routes/reminders.ts), as
// the web's is, so it shows in Reminders on every device and rings once, by push, even with the app closed. This phone
// keeps a small note of it too: which messages have one (the mark in the menu) and the server's id, to move or cancel
// it. A reminder set while the server cannot be reached rings from this phone (a local notification) and moves up to
// the server at the next start. The notification carries no words of the message: only the chat's name.
import { useEffect, useState } from 'react';
import * as Notifications from 'expo-notifications';
import { Storage } from 'expo-sqlite/kv-store';
import type { Reminder } from '../../core/reminders';
import { api } from './api';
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

// This phone's reminder ↔ the server's reminder.
const idsKey = (uid: number) => `tamtim_reminder_server_${uid}`;
const serverIds = (uid: number): Record<string, number> => { try { return JSON.parse(Storage.getItemSync(idsKey(uid)) ?? '{}') ?? {}; } catch { return {}; } };
const setServerId = (uid: number, id: string, sid: number | null) => {
  const m = serverIds(uid);
  if (sid) m[id] = sid; else delete m[id];
  try { Storage.setItemSync(idsKey(uid), JSON.stringify(m)); } catch { /* it is found again by its clientId */ }
};
/** The same id the web uses, so moving a reminder up is safe to repeat: the server answers with the same reminder. */
const clientId = (uid: number, id: string) => `dev:${uid}:${id}`;
const tzNow = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; } };
/** Kept by the server; its id, or null when the server could not be reached. */
async function toServer(uid: number, r: Reminder): Promise<number | null> {
  const due = new Date(Math.max(r.at, Date.now() + 60_000)).toISOString();
  const known = serverIds(uid)[r.id];
  try {
    if (known) {
      await api(`/reminders/${known}`, { method: 'PATCH', body: { dueAt: due } });
      return known;
    }
    const { id } = await api<{ id: number }>('/reminders', { body: { title: r.chat || t.rem.ringing, dueAt: due, tz: tzNow(), circleId: r.circleId, messageId: r.messageId, clientId: clientId(uid, r.id) } });
    setServerId(uid, r.id, id);
    return id;
  } catch (e: any) {
    if (known && e?.status === 404) { setServerId(uid, r.id, null); return toServer(uid, r); }   // deleted elsewhere: made again
    return null;
  }
}

/** Sets (or moves) the reminder for one message, and schedules its notification. false when notifications are not allowed. */
export async function remind(uid: number, r: Omit<Reminder, 'id' | 'created'>): Promise<boolean> {
  const next: Reminder = { ...r, id: `${r.circleId}:${r.messageId}`, created: Date.now() };
  write(uid, [...readReminders(uid).filter(x => x.id !== next.id), next]);
  let perm = await Notifications.getPermissionsAsync();
  if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
  // Kept by the server: it rings by push, so this phone schedules nothing of its own (it would ring twice).
  if (await toServer(uid, next)) {
    await Notifications.cancelScheduledNotificationAsync(notifId(r)).catch(() => {});
    return perm.granted;
  }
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
    // Those this phone kept by itself (set offline, or before the server kept reminders): up to the server, once.
    const ids = serverIds(uid);
    for (const r of readReminders(uid)) {
      if (ids[r.id]) continue;
      if (r.at <= Date.now()) continue;
      if (await toServer(uid, r)) await Notifications.cancelScheduledNotificationAsync(notifId(r)).catch(() => {});
    }
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) return;
    const onServer = serverIds(uid);
    const held = new Set((await Notifications.getAllScheduledNotificationsAsync()).map(n => n.identifier));
    for (const r of readReminders(uid)) {
      if (onServer[r.id] || r.at <= Date.now() || held.has(notifId(r))) continue;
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
  const sid = serverIds(uid)[id];
  if (sid) { setServerId(uid, id, null); await api(`/reminders/${sid}`, { method: 'DELETE' }).catch(() => {}); }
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
