// Reminders on the server (TAM-03..05), the parts the whole app needs (not only the Reminders page):
// telling the server this browser's time zone, knowing whether the server keeps reminders, and moving the reminders this
// browser kept by itself ("remind me about this message", reminders.ts) to the server once, so they ring on every device.

import { useEffect, useState } from 'react';
import { api, ApiError } from './api';
import { live } from './live';
import { forget, readReminders } from './reminders';

let has: Promise<boolean> | null = null;
/** Whether this server keeps reminders (GET /api/reminders/counts answers). Asked once per page; a network error asks again next time. */
export function serverReminders(): Promise<boolean> {
  has ??= api('/reminders/counts').then(() => true, e => {
    if (e instanceof ApiError && e.status === 404) return false;
    has = null; return false;
  });
  return has;
}

/** The id that makes moving a device reminder safe to repeat: the server answers the same reminder twice. */
export const deviceClientId = (uid: number, id: string) => `dev:${uid}:${id}`;

/** At start, once signed in: the time zone, then the device reminders up to the server. Quiet: a failure only waits for the next start. */
export async function startReminders(uid: number) {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) await api('/me/timezone', { body: { tz } }).catch(() => {});
    if (!(await serverReminders())) return;
    for (const r of readReminders(uid)) {
      await api('/reminders', { body: { title: r.chat, dueAt: new Date(Math.max(r.at, Date.now() + 60_000)).toISOString(), tz, circleId: r.circleId, messageId: r.messageId, clientId: deviceClientId(uid, r.id) } });
      forget(uid, r.id);
    }
  } catch { /* the rest moves next time */ }
}

/** The bell's badge: what needs a look (overdue, and suggestions to confirm). 0 when the server keeps no reminders. */
export function useReminderBadge(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () => void serverReminders().then(on => (on ? api<{ overdue: number; suggested: number }>('/reminders/counts') : null))
      .then(c => { if (alive && c) setN((c.overdue || 0) + (c.suggested || 0)); }).catch(() => {});
    load();
    const off = live.on(f => { if (f.t === 'reminders' || f.t === 'reminder_due') load(); });
    const tick = setInterval(load, 5 * 60_000);   // something can fall overdue with nobody touching it
    return () => { alive = false; off(); clearInterval(tick); };
  }, []);
  return n;
}
