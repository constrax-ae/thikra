// TAM-03: reminders from voice notes. A voice note that arrives without a transcript is written out by the speech-to-text
// service (server/lib/transcribe.ts) and then read for a date or time like a typed message. Only when someone in the chat
// has reminder suggestions on; never for view-once notes or encrypted chats (the route does not call this for those).
import { transcriber } from './transcribe.ts';
import { wantsSuggestions } from './reminders.ts';
import { afterMessage } from './moments.ts';
import { analyze } from './messages.ts';
import { announceUpdate, searchable } from './helpers.ts';
import { run } from '../db.ts';

/** Longest note sent for writing out: 5 minutes (a reminder is said in seconds; a long note costs more and rarely is one). */
export const VOICE_TEXT_MAX_MS = 5 * 60_000;

/** A ceiling on notes written out a day, whatever happens (THIKRA_VOICE_TEXT_DAILY, default 500). */
let budget = { day: '', used: 0 };
const takeBudget = () => {
  const day = new Date().toISOString().slice(0, 10), cap = Number(process.env.THIKRA_VOICE_TEXT_DAILY) || 500;
  if (budget.day !== day) budget = { day, used: 0 };
  if (budget.used >= cap) return false;
  budget.used++; return true;
};
export const resetVoiceTextBudget = () => { budget = { day: '', used: 0 }; };

/** Runs after the reply is sent; a failure only means no transcript and no suggestion, never a lost note. */
export async function voiceToReminder(circleId: number, senderId: number, messageId: number, audio: Buffer, mime: string, durationMs: number | null) {
  const t = transcriber();
  if (!t || (durationMs !== null && durationMs > VOICE_TEXT_MAX_MS)) return;
  if (!wantsSuggestions(circleId, senderId, messageId) || !takeBudget()) return;
  try {
    const text = (await t.transcribe(audio, mime)).replace(/\s+/g, ' ').trim().slice(0, 4000);
    if (!text) return;
    // Not over a transcript that arrived meanwhile, nor on a note deleted meanwhile.
    const r = run("UPDATE messages SET transcript = ?, search_text = ?, archive_status = 'none' WHERE id = ? AND transcript IS NULL AND deleted_at IS NULL",
      text, searchable(text) ?? '', messageId);
    if (!r.changes) return;
    announceUpdate(circleId, messageId);
    analyze(circleId, messageId, text);
    afterMessage(circleId, senderId, text, messageId);
  } catch (e) {
    console.error('[voice text]', e instanceof Error ? e.message : e);
  }
}
