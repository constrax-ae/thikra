import { all, one, run } from '../db.ts';
import { tx } from './helpers.ts';
import { isReadOnly } from '../billing.ts';
import { flag } from './ops.ts';
import { isEncrypted } from './e2ee.ts';
import { documentAssessed } from './messages.ts';
import { MEMORY_CATEGORIES, attachMessage, note, recordEvent } from './memory.ts';
import { assess, type Sensitivity } from '../../core/agent.ts';
import { AiError, callModel, configured as aiConfigured, jsonFromText } from './ai.ts';
import { freezeRange } from './excerpt.ts';
import { REVIEW_SYSTEM, fitMessages, validateDecisions, type DayMessage, type Decision, type ReviewContext } from '../../core/review-model.ts';
import { addDays, BASELINE_DAYS, dayWindow, decideReview, localDay, localHour, type DayCounts } from '../../core/review.ts';
import { circleTz, DEFAULT_TZ, parseTime } from './tz.ts';
export { DEFAULT_TZ };

// The nightly review, step 1 (docs/FAMILY-AGENT-NIGHTLY-DESIGN.md). During the day a nightly circle's messages are only flagged (see analyze()).
// After the circle's local midnight, once the circle has been quiet for a while, the day is counted and compared with the circle's own normal.
// A day with nothing flagged and nothing unusual is closed without anyone reading it. Otherwise it is reviewed: with no model provider yet,
// the review turns the flagged messages into memories by the same rules a live circle uses (messages.ts documentAssessed -> memory.ts recordEvent),
// so a nightly circle never documents less than a live one. With a model (THIKRA_AI_REVIEW=on and a provider) the model proposes and
// core/review-model.ts checks; what is accepted still becomes a memory through recordEvent (people, day, duplicate check, media caps).

/** How long a circle must have been silent before its night review starts (tune). */
export const QUIET_MS = 60 * 60_000;
/** From this local hour the review goes ahead whether or not the circle is still chatting (tune). */
export const CUTOFF_HOUR = 4;

/** The most of a day's text sent to the model in one call, in characters (tune). */
export const MAX_INPUT_CHARS = 60_000;
/** Each circle's monthly share of model tokens for night reviews, input and output together (tune; THIKRA_REVIEW_MONTH_TOKENS overrides). */
export const DEFAULT_MONTH_TOKENS = 400_000;
const monthTokens = () => { const v = Number((process.env.THIKRA_REVIEW_MONTH_TOKENS ?? '').trim()); return process.env.THIKRA_REVIEW_MONTH_TOKENS && Number.isFinite(v) && v >= 0 ? v : DEFAULT_MONTH_TOKENS; };
/** Reading a day with a language model needs a provider AND the deployment's explicit switch: the day's chat leaves the server only then. */
export const reviewByModel = () => aiConfigured() && ['on', '1', 'true'].includes((process.env.THIKRA_AI_REVIEW ?? '').trim().toLowerCase());
let aiFetch: typeof fetch = (...a) => fetch(...a);
/** Tests replace the network call. */
export const setReviewFetch = (f: typeof fetch) => { aiFetch = f; };

export interface ReviewResult { circleId: number; day: string; status: 'closed' | 'reviewed'; reason: string; entries: number }

const sqlTime = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const zero = (): DayCounts => ({ messages: 0, images: 0, videos: 0, voice: 0, replies: 0, flagged: 0 });

/** The counters for each local day between two instants, from the messages after `afterId` (nothing from before the agent was switched on is looked at). */
function countDays(circleId: number, fromMs: number, toMs: number, tz: string, afterId: number): Map<string, DayCounts> {
  const days = new Map<string, DayCounts>();
  const at = (t: string) => { const d = localDay(parseTime(t), tz); let c = days.get(d); if (!c) { c = zero(); days.set(d, c); } return c; };
  const base = `m.circle_id = ? AND m.id > ? AND m.kind != 'system' AND m.deleted_at IS NULL AND m.created_at >= ? AND m.created_at < ?`;
  const args = [circleId, afterId, sqlTime(fromMs), sqlTime(toMs)];
  for (const m of all(`SELECT m.created_at AS t, m.kind, m.reply_to AS reply, m.archive_status AS st FROM messages m WHERE ${base}`, ...args)) {
    const c = at(m.t);
    c.messages++;
    if (m.kind === 'voice') c.voice++;
    if (m.reply) c.replies++;
    if (m.st === 'flagged') c.flagged++;
  }
  for (const m of all(`SELECT m.created_at AS t, md.kind FROM media md JOIN messages m ON m.id = md.message_id WHERE ${base} AND md.kind IN ('image','video')`, ...args)) {
    const c = at(m.t);
    if (m.kind === 'image') c.images++; else c.videos++;
  }
  return days;
}

const clock = (ms: number, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));

/** The day's messages as the reviewer reads them: who said what, when, which carry files, which the rules flagged. */
function dayMessages(circleId: number, afterId: number, win: { startMs: number; endMs: number }, tz: string): DayMessage[] {
  const files = new Map<number, Set<string>>();
  for (const f of all(`SELECT md.message_id AS mid, md.kind FROM media md JOIN messages m ON m.id = md.message_id
      WHERE m.circle_id = ? AND m.id > ? AND m.created_at >= ? AND m.created_at < ? AND md.kind IN ('image','video','audio','file')`, circleId, afterId, sqlTime(win.startMs), sqlTime(win.endMs))) {
    const set = files.get(Number(f.mid)) ?? new Set<string>(); set.add(f.kind === 'audio' ? 'voice' : String(f.kind)); files.set(Number(f.mid), set);
  }
  return all(`SELECT m.id, m.user_id AS userId, m.kind, m.reply_to AS reply, m.archive_status AS st, m.created_at AS t, COALESCE(NULLIF(m.body, ''), m.transcript, '') AS text, u.name AS author
      FROM messages m LEFT JOIN users u ON u.id = m.user_id
     WHERE m.circle_id = ? AND m.id > ? AND m.kind != 'system' AND m.deleted_at IS NULL AND m.created_at >= ? AND m.created_at < ? ORDER BY m.id`,
    circleId, afterId, sqlTime(win.startMs), sqlTime(win.endMs))
    .map(m => {
      const kinds = [...(files.get(Number(m.id)) ?? [])];
      if (m.kind === 'voice' && !kinds.includes('voice')) kinds.push('voice');
      return { id: Number(m.id), userId: m.userId == null ? null : Number(m.userId), author: String(m.author ?? ''), text: String(m.text ?? '').trim(), kinds, flagged: m.st === 'flagged', replyTo: m.reply == null ? null : Number(m.reply), at: clock(parseTime(m.t), tz) } as DayMessage;
    })
    .filter(m => m.text || m.kinds.length);
}

/** Write what the reviewer decided, as memories. Each decision stands on its own: one that cannot be written (the message already has a memory) is skipped. Returns how many memories were made or added to. */
function writeDecisions(circleId: number, decisions: Decision[]): number {
  let done = 0;
  const inMemory = (mid: number) => one('SELECT 1 FROM memory_sources s JOIN archive_entries e ON e.id = s.entry_id WHERE s.message_id = ? AND e.deleted_at IS NULL', mid);
  for (const d of decisions) {
    if (d.action === 'create') {
      if (inMemory(d.anchorMessageId!) || one('SELECT 1 FROM archive_entries WHERE message_id = ? AND deleted_at IS NULL', d.anchorMessageId)) continue;   // that message already has its memory
      const m = one("SELECT COALESCE(NULLIF(body, ''), transcript, '') AS text FROM messages WHERE id = ? AND circle_id = ? AND deleted_at IS NULL", d.anchorMessageId, circleId);
      if (!m) continue;                                                                                                        // deleted for everyone while the model was thinking
      const rec = recordEvent(circleId, d.anchorMessageId!, String(m.text), d.category as Parameters<typeof recordEvent>[3], false);
      if (!rec) continue;
      if (!rec.merged) {
        // the model's own words, day and range replace the rules' ones; the excerpt is exactly the conversation it pointed at
        run("UPDATE archive_entries SET title = ?, summary = ?, event_date = ?, writer = 'model', updated_at = datetime('now') WHERE id = ?", d.title, d.explanation, d.eventDate, rec.entryId);
        run('DELETE FROM archive_excerpt WHERE entry_id = ?', rec.entryId);
        note(rec.entryId, 'model', 'title', null, d.title);
      }
      freezeRange(rec.entryId, circleId, d.firstMessageId!, d.lastMessageId!, d.anchorMessageId);
      for (const mid of new Set(d.mediaMessageIds)) attachMessage(rec.entryId, mid);
      run("UPDATE messages SET archive_status = 'archived' WHERE id = ?", d.anchorMessageId);
    } else {
      const e = one("SELECT id FROM archive_entries WHERE id = ? AND circle_id = ? AND deleted_at IS NULL AND protected = 0 AND kind = 'event'", d.entryId, circleId);
      if (!e) continue;
      run("UPDATE archive_entries SET summary = substr(summary || char(10) || ?, 1, 900), writer = 'model', updated_at = datetime('now') WHERE id = ?", d.explanation, e.id);
      note(Number(e.id), 'model', 'summary', null, d.explanation);
      if (d.firstMessageId !== null && d.lastMessageId !== null) freezeRange(Number(e.id), circleId, d.firstMessageId, d.lastMessageId, null);
      for (const mid of d.mediaMessageIds) attachMessage(Number(e.id), mid);
    }
    done++;
  }
  return done;
}

/**
 * The flagged messages become entries by the same rules a live circle uses; this is what a nightly circle falls back to, and what a circle switched back to live
 * gets at once. Without a window it takes every flagged message after the agent was switched on. Returns how many entries were written.
 */
function documentFlagged(circleId: number, afterId: number, win: { startMs: number; endMs: number } | null): number {
  let made = 0;
  const bounds = win ? ' AND m.created_at >= ? AND m.created_at < ?' : '';
  const args = win ? [sqlTime(win.startMs), sqlTime(win.endMs)] : [];
  const sens = String(one('SELECT sensitivity FROM circles WHERE id = ?', circleId)?.sensitivity ?? 'medium') as Sensitivity;
  for (const m of all(`SELECT m.id, COALESCE(NULLIF(m.body, ''), m.transcript, '') AS text FROM messages m
      WHERE m.circle_id = ? AND m.id > ? AND m.archive_status = 'flagged' AND m.deleted_at IS NULL${bounds} ORDER BY m.id`, circleId, afterId, ...args)) {
    const text = String(m.text);
    if (!text) { run("UPDATE messages SET archive_status = 'none' WHERE id = ?", m.id); continue; }
    documentAssessed(circleId, Number(m.id), text, assess(text, sens, false), sens, false);   // exactly what a live circle would have done with it
    if (one('SELECT 1 FROM memory_sources s JOIN archive_entries e ON e.id = s.entry_id WHERE s.message_id = ? AND e.deleted_at IS NULL', m.id)) made++;
  }
  return made;
}
/** A circle switched from nightly back to live: what was flagged and not yet reviewed is documented now. */
export function flushFlagged(circleId: number): number {
  const c = one('SELECT timezone, agent_from_id FROM circles WHERE id = ?', circleId);
  return c ? documentFlagged(circleId, Number(c.agent_from_id ?? 0), null) : 0;
}

/** Review one local day of one circle and record what was done. */
async function reviewDay(circle: { id: number; created_at: string; agent_from_id: number | null }, tz: string, day: string): Promise<ReviewResult> {
  const afterId = circle.agent_from_id ?? 0;
  const startMsg = afterId ? one('SELECT created_at FROM messages WHERE id = ?', afterId)?.created_at : null;
  const startDay = localDay(parseTime(startMsg ?? circle.created_at), tz);   // the first day this circle's agent could have seen
  const historyFrom = [addDays(day, -BASELINE_DAYS), startDay].sort().pop()!;
  const win = dayWindow(day, tz);
  const first = dayWindow(historyFrom, tz).startMs;
  const days = countDays(circle.id, first, win.endMs, tz, afterId);
  const today = days.get(day) ?? zero();
  const history: DayCounts[] = [];
  for (let d = historyFrom; d < day; d = addDays(d, 1)) history.push(days.get(d) ?? zero());
  const decision = decideReview(today, history);

  let entries = 0, note: string | null = null, tokensIn = 0, tokensOut = 0;
  if (decision.review) {
    let handled = false;
    if (!reviewByModel()) note = today.flagged > 0 ? 'rules' : 'no_provider';
    else {
      const fit = fitMessages(dayMessages(circle.id, afterId, win, tz), MAX_INPUT_CHARS);
      const existing = all(`SELECT id, title, category, event_date AS eventDate FROM archive_entries WHERE circle_id = ? AND deleted_at IS NULL AND declined = 0 AND protected = 0 AND kind = 'event' AND event_date >= ? ORDER BY id DESC LIMIT 20`, circle.id, addDays(day, -7));
      const used = Number(one('SELECT COALESCE(SUM(input_tokens + output_tokens), 0) AS t FROM agent_reviews WHERE circle_id = ? AND day LIKE ?', circle.id, `${day.slice(0, 7)}%`)!.t);
      const body = JSON.stringify({ day, entries: existing.map(e => ({ id: e.id, title: e.title, category: e.category, eventDate: e.eventDate })), messages: fit.messages.map(({ id, author, text, kinds, flagged, at }) => ({ id, author, text, kinds, flagged, at })) });
      if (used + Math.ceil(body.length / 2.5) + 2500 > monthTokens()) note = 'over_budget';
      else {
        try {
          const turn = await callModel({ system: REVIEW_SYSTEM, maxTokens: 2000, json: true, messages: [{ role: 'user', text: body }] }, aiFetch);
          tokensIn = turn.usage.input; tokensOut = turn.usage.output;
          run('INSERT INTO agent_usage (input_tokens, output_tokens) VALUES (?, ?)', tokensIn, tokensOut);   // the owner's monthly cost counts it too
          const ctx: ReviewContext = {
            day, categories: new Set<string>(MEMORY_CATEGORIES),   // every kind of memory this app keeps, as the instructions list them
            messages: new Map(fit.messages.map(m => [m.id, m])),
            members: new Set(all('SELECT u.name FROM circle_members cm JOIN users u ON u.id = cm.user_id WHERE cm.circle_id = ?', circle.id).map(r => String(r.name))),
            entries: new Map(existing.map(e => [Number(e.id), { id: Number(e.id), category: e.category ?? null }])),
          };
          const v = validateDecisions(jsonFromText(turn.text), ctx);
          tx(() => {
            entries = writeDecisions(circle.id, v.accepted);
            // what the rules flagged and the reviewer did not take up is not an event
            run("UPDATE messages SET archive_status = 'none' WHERE circle_id = ? AND id > ? AND archive_status = 'flagged' AND created_at >= ? AND created_at < ?", circle.id, afterId, sqlTime(win.startMs), sqlTime(win.endMs));
          });
          note = ['model', fit.truncated && 'truncated', v.held > 0 && `held=${v.held}`, v.rejected > 0 && `rejected=${v.rejected}`].filter(Boolean).join(' ');
          handled = true;
        } catch (e) {
          if (!(e instanceof AiError) && !(e instanceof SyntaxError)) console.error('night review (model):', e instanceof Error ? e.message : e);
          note = 'model_error';
        }
      }
    }
    if (!handled) entries += documentFlagged(circle.id, afterId, win);   // no model, or it did not help: the rules write what they flagged
  }
  const status = decision.review ? 'reviewed' : 'closed';
  run(`INSERT OR REPLACE INTO agent_reviews (circle_id, day, status, reason, note, messages, images, videos, voice, replies, flagged, entries, input_tokens, output_tokens) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    circle.id, day, status, decision.reason, note, today.messages, today.images, today.videos, today.voice, today.replies, today.flagged, entries, tokensIn, tokensOut);
  return { circleId: circle.id, day, status, reason: decision.reason, entries };
}

/**
 * Run the night review for every nightly circle whose previous local day has not been dealt with yet and whose time has come:
 * the circle has been quiet for an hour, or it is already past the cut-off hour on its own clock. Safe to call as often as you like.
 */
let running = false;
export async function runNightlyReviews(now: Date = new Date()): Promise<ReviewResult[]> {
  if (!flag('agent_enabled') || running) return [];
  running = true;   // a slow run (many model calls) must not be overlapped by the next one
  try {
    const done: ReviewResult[] = [];
    const circles = all(`SELECT id, timezone, created_at, agent_from_id FROM circles
      WHERE kind = 'circle' AND agent_active = 1 AND agent_mode = 'nightly' AND deleted_at IS NULL AND frozen_at IS NULL`);
    for (const c of circles) {
      if (isEncrypted(c.id) || isReadOnly(c.id)) continue;
      const tz = circleTz(c.timezone);
      const today = localDay(now.getTime(), tz), yesterday = addDays(today, -1);
      // yesterday, and any earlier day of the last two weeks that still has flagged messages (the server was down, or the circle was switched on late)
      const older = new Set(all("SELECT created_at AS t FROM messages WHERE circle_id = ? AND id > ? AND archive_status = 'flagged' AND deleted_at IS NULL AND created_at >= ?",
        c.id, c.agent_from_id ?? 0, sqlTime(now.getTime() - 15 * 86400_000)).map(r => localDay(parseTime(r.t), tz)).filter(d => d < yesterday));
      for (const day of [...older, yesterday].sort()) {
        if (one('SELECT 1 FROM agent_reviews WHERE circle_id = ? AND day = ?', c.id, day)) continue;
        if (day === yesterday) {
          const last = one("SELECT MAX(created_at) AS t FROM messages WHERE circle_id = ? AND kind != 'system'", c.id)?.t;
          const quiet = !last || now.getTime() - parseTime(last) >= QUIET_MS;
          if (!quiet && localHour(now.getTime(), tz) < CUTOFF_HOUR) continue;
        }
        done.push(await reviewDay(c as unknown as Parameters<typeof reviewDay>[0], tz, day));
      }
    }
    run("DELETE FROM agent_reviews WHERE day < date('now', '-120 days')");
    return done;
  } finally { running = false; }
}
