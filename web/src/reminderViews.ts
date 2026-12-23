// The Reminders page's data (TAM-05): one list, sorted into Suggestions / Overdue / Today / Upcoming / Done.
// Two sources: the server's reminders (GET /api/reminders, the app session's TAM-03..05 routes) once they exist,
// and until then the "remind me about this message" reminders this browser keeps (reminders.ts). Pure, so it is tested.

import type { Reminder as DeviceReminder } from '../../core/reminders.ts';

export type Repeat = null | 'daily' | 'weekly' | 'monthly' | 'yearly';
export interface ServerReminder {
  id: number | string; title: string; notes: string | null; dueAt: string; tz?: string; repeat: Repeat;
  state: 'suggested' | 'scheduled' | 'done' | 'dismissed'; snoozedUntil: string | null;
  source: 'manual' | 'ai'; circleId: number | null; messageId: number | null; circleName?: string | null; quote?: string | null;
  shared?: boolean; recipients?: number[]; createdAt?: string; updatedAt?: string;
  /** False when someone shared it with me: then only done and snooze are mine to do (the owner edits, confirms, dismisses, deletes). */
  mine?: boolean;
  /** Kept in this browser only (the old "remind me"), not on the server. */
  device?: boolean;
}
export type View = 'suggested' | 'overdue' | 'today' | 'upcoming' | 'done';
export const VIEWS: View[] = ['today', 'upcoming', 'overdue', 'suggested', 'done'];

/** When it rings next: a snooze moves it. */
export const nextAt = (r: ServerReminder) => Date.parse(r.snoozedUntil ?? r.dueAt);

/** A device reminder in the server's shape: its words are the chat's name (the message's own words are never kept). */
export function fromDevice(r: DeviceReminder): ServerReminder {
  return { id: `d:${r.id}`, title: r.chat, notes: null, dueAt: new Date(r.at).toISOString(), repeat: null, state: 'scheduled', snoozedUntil: null,
    source: 'manual', circleId: r.circleId, messageId: r.messageId, circleName: r.chat, device: true };
}

/** Sorts every reminder into the page's views. "Today" ends at local midnight; overdue is anything scheduled before now. */
export function bucket(list: ServerReminder[], now: number): Record<View, ServerReminder[]> {
  const end = new Date(now); end.setHours(24, 0, 0, 0);
  const out: Record<View, ServerReminder[]> = { suggested: [], overdue: [], today: [], upcoming: [], done: [] };
  for (const r of list) {
    if (r.state === 'dismissed') continue;
    if (r.state === 'suggested') { out.suggested.push(r); continue; }
    if (r.state === 'done') { out.done.push(r); continue; }
    const at = nextAt(r);
    if (!Number.isFinite(at)) continue;
    (at <= now ? out.overdue : at < end.getTime() ? out.today : out.upcoming).push(r);
  }
  const soon = (a: ServerReminder, b: ServerReminder) => nextAt(a) - nextAt(b);
  out.suggested.sort(soon); out.overdue.sort(soon); out.today.sort(soon); out.upcoming.sort(soon);
  out.done.sort((a, b) => Date.parse(b.updatedAt ?? b.dueAt) - Date.parse(a.updatedAt ?? a.dueAt));
  return out;
}

/** The view to open on: what needs a look first. */
export function firstView(b: Record<View, ServerReminder[]>): View {
  return b.overdue.length ? 'overdue' : b.today.length ? 'today' : b.suggested.length ? 'suggested' : b.upcoming.length ? 'upcoming' : 'today';
}

/** Snooze choices: in an hour, or tomorrow at 9. */
export function snoozeTimes(now: Date): { h1: number; tomorrow: number } {
  const t = new Date(now); t.setDate(t.getDate() + 1); t.setHours(9, 0, 0, 0);
  return { h1: now.getTime() + 3600_000, tomorrow: t.getTime() };
}

// ---- Add to calendar (TAM-05): one reminder as an .ics file the phone's or computer's calendar opens ----------------
const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsTime = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
/** Lines over 75 bytes are folded (RFC 5545 3.1), never inside a UTF-8 character. */
function fold(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = []; let cur = '', size = 0, limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > limit) { out.push(cur); cur = ''; size = 0; limit = 74; }   // a continued line starts with a space
    cur += ch; size += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}
const RRULE: Record<NonNullable<Repeat>, string> = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' };
export function reminderIcs(r: ServerReminder, now = new Date()): string {
  const start = new Date(nextAt(r));
  const about = [r.notes, r.quote, r.circleName].filter(Boolean).join('\n');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Tamtim//Reminders//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:reminder-${String(r.id).replace(/[^\w-]/g, '')}@tamtim.com`,
    `DTSTAMP:${icsTime(now)}`, `DTSTART:${icsTime(start)}`, `DTEND:${icsTime(new Date(start.getTime() + 15 * 60_000))}`,
    `SUMMARY:${icsText(r.title)}`,
    ...(about ? [`DESCRIPTION:${icsText(about)}`] : []),
    ...(r.repeat ? [`RRULE:FREQ=${RRULE[r.repeat]}`] : []),
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(r.title)}`, 'TRIGGER:PT0M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}
