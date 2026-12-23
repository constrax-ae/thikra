// "Add to calendar" for a reminder (TAM-05): an iCalendar file, handed to the phone's share sheet, where Calendar takes it.
// The builder is the web's (web/src/reminderViews.ts reminderIcs), so both make the same event: the reminder's time,
// 15 minutes long, its repeat as a rule, and an alert at the time itself.
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { Reminder } from './RemindersPage';

const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsTime = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const RRULE = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' } as const;
const bytes = (ch: string) => { const c = ch.codePointAt(0)!; return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; };

/** Lines over 75 bytes are folded (RFC 5545 3.1), never inside a UTF-8 character. */
function fold(line: string): string {
  let total = 0; for (const ch of line) total += bytes(ch);
  if (total <= 75) return line;
  const out: string[] = []; let cur = '', size = 0, limit = 75;
  for (const ch of line) {
    const n = bytes(ch);
    if (size + n > limit) { out.push(cur); cur = ''; size = 0; limit = 74; }   // a continued line starts with a space
    cur += ch; size += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

export function reminderIcs(r: Reminder, now = new Date()): string {
  const start = new Date(r.snoozedUntil ?? r.dueAt);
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

/** Writes the reminder as "<title>.ics" and opens the share sheet on it (Calendar is offered on iPhone and Android). */
export async function addToCalendar(r: Reminder): Promise<void> {
  const name = `${(r.title || 'Reminder').replace(/[\\/:*?"<>|\n\r]+/g, ' ').trim().slice(0, 60) || 'Reminder'}.ics`;
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.write(reminderIcs(r));
  await Sharing.shareAsync(file.uri, { mimeType: 'text/calendar', UTI: 'public.calendar-event', dialogTitle: r.title });
}
