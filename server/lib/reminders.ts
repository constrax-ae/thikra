// Reminders kept by the server (TAM-03..05). Made by hand, or suggested from what people say in a chat ("call me
// tomorrow at 5", "العشاء يوم الجمعة الساعة 7"): a suggestion waits for its person to confirm or dismiss it. A confirmed
// one is delivered when due (push + live), also with the app closed; a repeating one moves on to its next time.
// Suggestions come from rules (English via chrono-node, Arabic by the patterns below); with a language model configured
// (lib/ai.ts) the model then reads the same message once, in the background, to name the plan in a few words, to catch a
// plan the rules missed, and to withdraw a suggestion that was not a plan. The rules stay the fallback. Nothing is suggested from an encrypted, disappearing, view-once or locked chat, nor for someone
// who turned suggestions off.
import * as chrono from 'chrono-node';
import { all, one, run, type Row } from '../db.ts';
import { live } from '../live.ts';
import { pushToUser } from '../push.ts';
import { callModel, configured as aiConfigured, jsonFromText } from './ai.ts';

export const DEFAULT_TZ = 'Asia/Dubai';
export const REPEATS = ['daily', 'weekly', 'monthly', 'yearly'] as const;
export type Repeat = (typeof REPEATS)[number];

export const validTz = (tz: unknown): tz is string => {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
};
export const tzOf = (userId: number) => { const tz = one('SELECT tz FROM users WHERE id = ?', userId)?.tz; return validTz(tz) ? tz : DEFAULT_TZ; };

// ---- time zones without a library -----------------------------------------------------------------------------------
/** Minutes east of UTC that `tz` is at `at`. */
export function offsetMin(tz: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(at).reduce<Record<string, number>>((o, p) => { if (p.type !== 'literal') o[p.type] = Number(p.value); return o; }, {});
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second);
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000);
}
/** The wall clock in `tz` at `at`: year, month (1-12), day, hours, minutes, weekday (0 = Sunday). */
export function wall(tz: string, at: Date) {
  const d = new Date(at.getTime() + offsetMin(tz, at) * 60000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes(), wd: d.getUTCDay() };
}
/** The instant that is this wall-clock time in `tz`. */
export function fromWall(tz: string, y: number, m: number, d: number, h: number, min: number): Date {
  const guess = Date.UTC(y, m - 1, d, h, min);
  let at = new Date(guess - offsetMin(tz, new Date(guess)) * 60000);
  at = new Date(guess - offsetMin(tz, at) * 60000);   // once more, for a change of offset in between
  return at;
}

// ---- finding a time in a message ------------------------------------------------------------------------------------
const AR_DIGITS: Record<string, string> = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };
const AR_DAYS: Array<[RegExp, number]> = [[/الأحد|الاحد/, 0], [/الإثنين|الاثنين|الأثنين/, 1], [/الثلاثاء|الثلاثا/, 2], [/الأربعاء|الاربعاء|الاربعا/, 3], [/الخميس/, 4], [/الجمعة|الجمعه/, 5], [/السبت/, 6]];
const AR_PM = /مساء|مساءً|م\b|العصر|الظهر|الليل|بالليل|المغرب|العشاء/;
const AR_AM = /صباح|صباحاً|ص\b|الصبح|الفجر/;

/** Arabic: a day word and/or "الساعة N", or "بعد N ساعات/دقائق". Returns the moment, or null. */
function arabicWhen(raw: string, tz: string, now: Date): { at: Date; hasTime: boolean } | null {
  const text = raw.replace(/[٠-٩۰-۹]/g, c => AR_DIGITS[c] ?? c);
  const rel = /بعد\s+(?:(\d{1,3})\s*)?(ساعة|ساعتين|ساعات|دقيقة|دقيقتين|دقائق|يوم|يومين|أيام|ايام)/.exec(text);
  if (rel) {
    const n = rel[1] ? Number(rel[1]) : /ساعتين|دقيقتين|يومين/.test(rel[2]) ? 2 : 1;
    const unit = /ساع/.test(rel[2]) ? 60 : /دقي/.test(rel[2]) ? 1 : 1440;
    return { at: new Date(now.getTime() + n * unit * 60000), hasTime: true };
  }
  const w = wall(tz, now);
  let dayOffset: number | null = null;
  if (/بعد\s*(غد|بكرة|بكره)/.test(text)) dayOffset = 2;
  else if (/غداً|غدا|بكرة|بكره|باكر/.test(text)) dayOffset = 1;
  else if (/اليوم|الليلة|الليله/.test(text)) dayOffset = 0;
  else for (const [re, wd] of AR_DAYS) if (re.test(text)) { dayOffset = (wd - w.wd + 7) % 7 || 7; break; }
  const tm = /(?:الساعة|الساعه|ساعة)\s*(\d{1,2})(?:[:.](\d{2}))?|(\d{1,2})(?:[:.](\d{2}))\s*(?:مساء|صباح|م\b|ص\b)?|(\d{1,2})\s*(?:مساءً|مساء|صباحاً|صباح|م\b|ص\b)/.exec(text);
  if (dayOffset === null && !tm) return null;
  let h = 9, min = 0, hasTime = false;
  if (tm) {
    h = Number(tm[1] ?? tm[3] ?? tm[5]); min = Number(tm[2] ?? tm[4] ?? 0); hasTime = true;
    if (h > 23 || min > 59) return null;
    const pm = AR_PM.test(text), am = AR_AM.test(text);
    if (h < 12 && (pm || (!am && h >= 1 && h <= 6))) h += 12;   // "الساعة 5" means the afternoon, as people say it
  }
  const base = new Date(Date.UTC(w.y, w.m - 1, w.d + (dayOffset ?? 0)));
  let at = fromWall(tz, base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), h, min);
  if (dayOffset === null && at.getTime() <= now.getTime()) at = new Date(at.getTime() + 86_400_000);   // "الساعة 5" already passed today: tomorrow
  return { at, hasTime };
}

/**
 * When a message says something is to happen: the moment (in the future, within a year) and whether a clock time was
 * said (else 9:00 that day). Null when it names no time, or only one in the past ("yesterday", "last Friday").
 */
export function whenIn(text: string, tz: string, now = new Date()): { at: Date; hasTime: boolean } | null {
  const words = text.trim();
  if (!words || words.length > 2000) return null;
  let found: { at: Date; hasTime: boolean } | null = /[؀-ۿ]/.test(words) ? arabicWhen(words, tz, now) : null;
  if (!found) {
    const res = chrono.parse(words, { instant: now, timezone: offsetMin(tz, now) }, { forwardDate: true })[0];
    if (res) {
      const hasTime = res.start.isCertain('hour');
      let at = res.start.date();
      if (!hasTime) { const w = wall(tz, at); at = fromWall(tz, w.y, w.m, w.d, 9, 0); }
      found = { at, hasTime };
    }
  }
  if (!found) return null;
  const ahead = found.at.getTime() - now.getTime();
  return ahead > 60_000 && ahead < 366 * 86_400_000 ? found : null;
}

// ---- suggestions from a chat ----------------------------------------------------------------------------------------
/** "every day / week / month / year", "monthly", "كل يوم / أسبوع / شهر / سنة", "شهرياً", "سنوياً". */
export function repeatIn(text: string): Repeat | null {
  const s = text.toLowerCase();
  if (/\b(every ?day|daily|each day)\b|كل يوم|يومي[اًا]?\b/.test(s)) return 'daily';
  if (/\b(every ?week|weekly|each week)\b|كل (أسبوع|اسبوع|جمعة|سبت|أحد|احد|إثنين|اثنين|ثلاثاء|أربعاء|اربعاء|خميس)|أسبوعي[اًا]?|اسبوعي[اًا]?/.test(s)) return 'weekly';
  if (/\b(every ?month|monthly|each month)\b|كل شهر|شهري[اًا]?\b/.test(s)) return 'monthly';
  if (/\b(every ?year|yearly|annually|each year|birthday|anniversary)\b|كل سنة|كل عام|سنوي[اًا]?|عيد ميلاد|ذكرى زواج/.test(s)) return 'yearly';
  return null;
}
/** The person asked for it outright ("remind me…", "ذكرني…"): made at once, no confirming needed. */
export const explicitAsk = (text: string) => /\b(remind me|set a reminder|don'?t let me forget)\b|ذكرني|ذكّرني|فكرني|نبهني|نبّهني|لا تخليني أنسى/i.test(text);
/** It is off: "cancelled", "not happening", "ملغي", "انلغى", "تأجل إلى أجل غير مسمى"… */
const CANCEL = /\b(cancel+ed|is off|not happening|called off|won'?t happen|no longer)\b|ملغي|ملغى|ألغي|الغي|انلغ|اتلغ|تلغ|ما في|ماكو|مافي/i;
/** It moved: "moved to", "postponed", "rescheduled", "instead", "تأجل", "خليها", "صار", "بدل"… */
const MOVED = /\b(moved?|postponed?|reschedul\w*|push(ed)? (it )?to|instead|changed? to|make it)\b|تأجل|اتأجل|أجلنا|اجلنا|نقلنا|خليها|خلها|خليه|صار|صارت|بدل|بدلاً|غيرنا|تغير/i;

const STOP = new Set(['the', 'and', 'for', 'with', 'you', 'me', 'at', 'on', 'to', 'is', 'it', 'we', 'our', 'tomorrow', 'today', 'tonight', 'pm', 'am',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'morning', 'evening', 'night', 'next', 'this', 'moved', 'cancelled', 'canceled',
  'في', 'على', 'من', 'الى', 'إلى', 'يوم', 'الساعة', 'الساعه', 'بكرة', 'بكره', 'غدا', 'غداً', 'اليوم', 'مساء', 'صباح', 'بعد', 'الليلة', 'صار', 'خليها', 'تأجل', 'ملغي']);
/** The words that say what it is about (not when). */
const topic = (text: string) => new Set(text.toLowerCase().replace(/[٠-٩\d:.,!?؟،]+/g, ' ').split(/[^\p{L}]+/u).filter(w => w.length >= 3 && !STOP.has(w)));

/** The reminder from this chat that a "moved" or "cancelled" message is about: same topic words, else the only recent one. */
function earlierOne(uid: number, circleId: number, text: string) {
  const open = all(`SELECT * FROM reminders WHERE owner_id = ? AND circle_id = ? AND source = 'ai' AND state IN ('suggested','scheduled')
                      AND created_at >= datetime('now', '-14 days') ORDER BY id DESC`, uid, circleId);
  if (!open.length) return undefined;
  const words = topic(text);
  const hit = open.find(r => [...topic(String(r.title))].some(w => words.has(w)));
  if (hit) return hit;
  const recent = open.filter(r => Date.parse(String(r.created_at).replace(' ', 'T') + 'Z') > Date.now() - 2 * 86_400_000);
  return recent.length === 1 ? recent[0] : undefined;
}

/**
 * After a readable message (or a voice note's words): who should get a reminder from it. In a one-to-one chat both people
 * (each their own, private); in a group or family circle the person who wrote it (who can share it when confirming).
 * "Remind me…" makes one at once; anything else that names a time is offered to be confirmed. A message saying an
 * earlier plan moved updates that reminder, and one saying it is off withdraws it, instead of making a second one.
 * Never from a disappearing or view-once message, never into a chat someone locked, never for someone who turned
 * suggestions off.
 */
/** Who may get a suggestion from this message: nobody from an encrypted, disappearing, view-once or deleted chat; in a
 *  one-to-one chat both people, else the writer; never someone who turned suggestions off or locked this chat. */
function eligible(circleId: number, senderId: number, messageId: number): number[] {
  const chat = one('SELECT kind, encrypted, disappear_seconds FROM circles WHERE id = ? AND deleted_at IS NULL', circleId);
  if (!chat || chat.encrypted || chat.disappear_seconds) return [];
  if (one('SELECT 1 FROM messages WHERE id = ? AND (view_once = 1 OR enc_kind IS NOT NULL)', messageId)) return [];
  const people = chat.kind === 'direct'
    ? all('SELECT user_id FROM circle_members WHERE circle_id = ? AND request = 0', circleId).map(r => r.user_id as number)
    : [senderId];
  return people.filter(uid => {
    const u = one('SELECT reminder_suggestions FROM users WHERE id = ?', uid);
    return !!u?.reminder_suggestions && !one('SELECT 1 FROM chat_prefs WHERE user_id = ? AND circle_id = ? AND locked = 1', uid, circleId);
  });
}

/** True if a person in this chat would get a reminder suggestion from this message (the switch is on, the chat is not locked…). */
export const wantsSuggestions = (circleId: number, senderId: number, messageId: number) => eligible(circleId, senderId, messageId).length > 0;

export function suggestFromMessage(circleId: number, senderId: number, text: string, messageId: number) {
  const people = eligible(circleId, senderId, messageId);
  if (!people.length) return;
  const title = text.replace(/\s+/g, ' ').trim().slice(0, 120);
  const told = new Set<number>();
  for (const uid of people) {
    const tz = tzOf(uid);
    const when = whenIn(text, tz);
    // It is off: a suggestion is withdrawn; a confirmed one waits for its person to say (it is marked, not deleted).
    if (CANCEL.test(text) && !when) {
      const r = earlierOne(uid, circleId, text);
      if (r) {
        if (r.state === 'suggested') run("UPDATE reminders SET state = 'dismissed', updated_at = datetime('now') WHERE id = ?", r.id);
        else run("UPDATE reminders SET notes = ?, updated_at = datetime('now') WHERE id = ?", `${text.slice(0, 200)}`, r.id);
        told.add(uid);
      }
      continue;
    }
    if (!when) continue;
    // It moved: the earlier one takes the new time (a confirmed one stays confirmed: the person sees it moved).
    if (MOVED.test(text)) {
      const r = earlierOne(uid, circleId, text);
      if (r) {
        run("UPDATE reminders SET due_at = ?, fired_at = NULL, snoozed_until = NULL, message_id = ?, updated_at = datetime('now') WHERE id = ?", when.at.toISOString(), messageId, r.id);
        told.add(uid);
        continue;
      }
    }
    // The same plan said twice ("dinner friday at 7" … "yes, friday at 7"): one reminder, not two.
    if (one(`SELECT 1 FROM reminders WHERE owner_id = ? AND circle_id = ? AND state IN ('suggested','scheduled') AND due_at = ?`, uid, circleId, when.at.toISOString())) continue;
    const mine = uid === senderId;
    const state = explicitAsk(text) && mine ? 'scheduled' : 'suggested';
    const r = run(`INSERT OR IGNORE INTO reminders (owner_id, title, due_at, tz, repeat, state, source, circle_id, message_id)
                   VALUES (?, ?, ?, ?, ?, ?, 'ai', ?, ?)`, uid, title, when.at.toISOString(), tz, repeatIn(text), state, circleId, messageId);
    if (r.changes) told.add(uid);
  }
  if (told.size) live.publishTo([...told], { t: 'reminders' });
  if (aiConfigured() && worthAsking(text)) void refineWithModel(circleId, senderId, text, messageId).catch(e => console.error('[reminders ai]', e?.message ?? e));
}

// ---- the language model (when one is configured) ------------------------------------------------------------------
/** Only a message that could name a time is sent to the model: a digit, a day or month word, or one of the usual words. */
const MAYBE_TIME = /\d|[٠-٩]|\b(today|tonight|tomorrow|morning|evening|afternoon|noon|midnight|week|weekend|month|year|mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|eid|ramadan|birthday|anniversary|remind|later|next|after|before)/i;
const MAYBE_TIME_AR = /اليوم|الليلة|بكرة|بكره|غدا|غداً|بعد|قبل|الساعة|الساعه|صباح|مساء|العصر|الظهر|المغرب|العشاء|الفجر|أسبوع|اسبوع|شهر|سنة|عيد|رمضان|الأحد|الاحد|الإثنين|الاثنين|الثلاثاء|الأربعاء|الاربعاء|الخميس|الجمعة|الجمعه|السبت|ذكرني|فكرني|نبهني|موعد|ميلاد/;
export const worthAsking = (text: string) => { const t = text.trim(); return t.length >= 6 && t.length <= 600 && (MAYBE_TIME.test(t) || MAYBE_TIME_AR.test(t)); };

/** A ceiling on model calls a day for reminders, whatever happens (THIKRA_AI_REMINDERS_DAILY, default 1000). */
let budget = { day: '', used: 0 };
const takeBudget = () => {
  const day = new Date().toISOString().slice(0, 10), cap = Number(process.env.THIKRA_AI_REMINDERS_DAILY) || 1000;
  if (budget.day !== day) budget = { day, used: 0 };
  if (budget.used >= cap) return false;
  budget.used++; return true;
};
export const resetReminderBudget = () => { budget = { day: '', used: 0 }; };

interface ModelPlan { plan: boolean; title?: string; when?: string | null; hasTime?: boolean; repeat?: string | null }
const PROMPT = `You read one message from a family chat and decide whether it names a plan or task that a person would want a reminder for (an appointment, a visit, a call, a dinner, a payment, a birthday, "remind me…"). Messages are in Arabic (any dialect) or English.
Answer with a JSON object only:
{"plan": true|false, "title": "a short label of the plan, 2-6 words, in the message's language, without the date or time", "when": "YYYY-MM-DD HH:mm" or null, "hasTime": true|false, "repeat": "daily"|"weekly"|"monthly"|"yearly"|null}
"when" is the local date and time in the zone given, resolved against "now" (for example "tomorrow" or "يوم الخميس" means the coming one). If only a day is named, use 09:00 and hasTime false. If the time has already passed, or nothing in the message names a time, use null. A message that only mentions a past event, a greeting, or a general question is not a plan.`;

/**
 * The model's reading of one message, then: the rules' suggestion gets the model's short title, or is withdrawn when the
 * model says it is no plan (only while it is still a suggestion); a plan the rules missed becomes a suggestion with the
 * same checks as above. Anything unexpected from the model leaves the rules' result as it is.
 */
export async function refineWithModel(circleId: number, senderId: number, text: string, messageId: number, fetchFn: typeof fetch = fetch) {
  if (!takeBudget()) return;
  const tz = tzOf(senderId), now = new Date(), w = wall(tz, now);
  const nowText = `${w.y}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')} ${String(w.h).padStart(2, '0')}:${String(w.min).padStart(2, '0')}`;
  const turn = await callModel({
    system: PROMPT, json: true, maxTokens: 300,
    messages: [{ role: 'user', text: `Zone: ${tz}\nNow: ${nowText} (${new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: tz }).format(now)})\nMessage: ${text.slice(0, 600)}` }],
  }, fetchFn);
  const m = jsonFromText<ModelPlan>(turn.text);
  if (typeof m?.plan !== 'boolean') return;
  const title = typeof m.title === 'string' ? m.title.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  const made = all("SELECT id, owner_id, state, due_at FROM reminders WHERE message_id = ? AND source = 'ai' AND state IN ('suggested','scheduled')", messageId);
  const told = new Set<number>();
  const p = m.plan && typeof m.when === 'string' ? /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(m.when.trim()) : null;
  const modelAt = p ? fromWall(tz, +p[1], +p[2], +p[3], +p[4], +p[5]) : null;   // the writer's wall clock: the moment is the same for everyone
  const inRange = (at: Date) => { const ahead = at.getTime() - Date.now(); return ahead > 60_000 && ahead < 366 * 86_400_000; };
  if (made.length) {
    // The rules got there first. The model's words are better, and so is its time when it read one: the rules put a day
    // without an hour at 9:00, and "Thursday evening around 6" is 18:00.
    const betterAt = m.hasTime === true && modelAt && inRange(modelAt) ? modelAt.toISOString() : null;
    for (const r of made) {
      if (!m.plan && r.state === 'suggested' && !explicitAsk(text)) run("UPDATE reminders SET state = 'dismissed', updated_at = datetime('now') WHERE id = ?", r.id);
      else if (m.plan && (title || (betterAt && betterAt !== r.due_at))) {
        const at = betterAt && betterAt !== r.due_at ? betterAt : r.due_at;
        run("UPDATE reminders SET title = COALESCE(NULLIF(?, ''), title), due_at = ?, updated_at = datetime('now') WHERE id = ?", title, at, r.id);
      }
      else continue;
      told.add(r.owner_id as number);
    }
  } else if (p && modelAt) {
    {
      const repeat = (REPEATS as readonly string[]).includes(String(m.repeat)) ? m.repeat as Repeat : repeatIn(text);
      for (const uid of eligible(circleId, senderId, messageId)) {
        const at = modelAt;
        if (!inRange(at)) continue;
        if (one(`SELECT 1 FROM reminders WHERE owner_id = ? AND circle_id = ? AND state IN ('suggested','scheduled') AND due_at = ?`, uid, circleId, at.toISOString())) continue;
        const state = explicitAsk(text) && uid === senderId ? 'scheduled' : 'suggested';
        const r = run(`INSERT OR IGNORE INTO reminders (owner_id, title, due_at, tz, repeat, state, source, circle_id, message_id)
                       VALUES (?, ?, ?, ?, ?, ?, 'ai', ?, ?)`, uid, title || text.replace(/\s+/g, ' ').trim().slice(0, 120), at.toISOString(), tzOf(uid), repeat, state, circleId, messageId);
        if (r.changes) told.add(uid);
      }
    }
  }
  if (told.size) live.publishTo([...told], { t: 'reminders' });
}

// ---- reading and changing ------------------------------------------------------------------------------------------
/** SQL: reminder `r` is `me`'s, or shared with `me`. */
export const mineSql = (me: number) => `(r.owner_id = ${Math.trunc(me)} OR EXISTS (SELECT 1 FROM reminder_people rp WHERE rp.reminder_id = r.id AND rp.user_id = ${Math.trunc(me)}))`;

/** A reminder as the apps draw it, for `me`. */
export function shape(r: Row, me: number) {
  const people = all('SELECT user_id FROM reminder_people WHERE reminder_id = ?', r.id).map(x => x.user_id as number);
  let circleName: string | null = null;
  if (r.circle_id) {
    const c = one('SELECT kind, name FROM circles WHERE id = ?', r.circle_id);
    circleName = c?.kind === 'direct'
      ? (one('SELECT u.name FROM circle_members m JOIN users u ON u.id = m.user_id WHERE m.circle_id = ? AND m.user_id != ? LIMIT 1', r.circle_id, me)?.name as string | undefined) ?? null
      : (c?.name as string | undefined) ?? null;
  }
  // The words it came from, for someone who can still read them there.
  let quote: string | null = null;
  if (r.message_id && r.circle_id && one('SELECT 1 FROM circle_members WHERE circle_id = ? AND user_id = ? AND request = 0', r.circle_id, me)) {
    const m = one('SELECT body FROM messages WHERE id = ? AND deleted_at IS NULL AND view_once = 0 AND enc_kind IS NULL', r.message_id);
    if (m?.body) quote = String(m.body).replace(/\s+/g, ' ').trim().slice(0, 120);
  }
  return {
    id: r.id as number, title: r.title as string, notes: (r.notes as string | null) ?? null, dueAt: r.due_at as string, tz: r.tz as string,
    repeat: (r.repeat as Repeat | null) ?? null, state: r.state as string, snoozedUntil: (r.snoozed_until as string | null) ?? null,
    source: r.source as string, circleId: (r.circle_id as number | null) ?? null, circleName, messageId: (r.message_id as number | null) ?? null, quote,
    shared: !!r.shared, recipients: people, mine: r.owner_id === me, createdAt: `${String(r.created_at).replace(' ', 'T')}Z`, updatedAt: `${String(r.updated_at).replace(' ', 'T')}Z`,
  };
}

/** Everyone a reminder concerns: its owner and the people it is shared with. */
export const involved = (id: number) => {
  const r = one('SELECT owner_id FROM reminders WHERE id = ?', id);
  return r ? [r.owner_id as number, ...all('SELECT user_id FROM reminder_people WHERE reminder_id = ?', id).map(x => x.user_id as number)] : [];
};

/** The next time a repeating reminder comes round after `from`, at the same local time in its zone. */
export function nextTime(dueIso: string, repeat: Repeat, tz: string, after = new Date()): string {
  let at = new Date(dueIso);
  for (let guard = 0; guard < 2000 && at.getTime() <= after.getTime(); guard++) {
    const w = wall(tz, at);
    const y = repeat === 'yearly' ? w.y + 1 : w.y, m = repeat === 'monthly' ? w.m + 1 : w.m;
    const d = repeat === 'daily' ? w.d + 1 : repeat === 'weekly' ? w.d + 7 : w.d;
    const n = new Date(Date.UTC(y, m - 1, d));
    at = fromWall(tz, n.getUTCFullYear(), n.getUTCMonth() + 1, n.getUTCDate(), w.h, w.min);
  }
  return at.toISOString();
}

// ---- delivery --------------------------------------------------------------------------------------------------------
/** Reminders that are due now: each person is told (push, and a live frame for an open app), once per occurrence. */
export async function deliverDue(now = new Date()): Promise<number> {
  const due = all(`SELECT * FROM reminders WHERE state = 'scheduled' AND due_at <= ? AND (fired_at IS NULL OR fired_at < due_at)`, now.toISOString());
  for (const r of due) {
    const who = involved(r.id as number);
    run('UPDATE reminders SET fired_at = ?, snoozed_until = NULL WHERE id = ?', now.toISOString(), r.id);
    if (r.repeat) run("UPDATE reminders SET due_at = ?, fired_at = NULL, updated_at = datetime('now') WHERE id = ?", nextTime(r.due_at as string, r.repeat as Repeat, r.tz as string, now), r.id);
    live.publishTo(who, { t: 'reminder_due', id: r.id });
    live.publishTo(who, { t: 'reminders' });
    for (const uid of who) void pushToUser(uid, { title: 'Tamtim', body: String(r.title), circle: (r.circle_id as number | null) ?? 0, tag: `reminder-${r.id}`, url: '/#/reminders' }).catch(() => 0);
  }
  return due.length;
}

// ---- the morning summary (TAM-05) -------------------------------------------------------------------------------------
/** The hour, in each person's own zone, the summary goes out. */
export const SUMMARY_HOUR = 8;
/** To each person who turned it on, once a day from 8:00 their time: what is due today. Nothing is sent on a day with nothing. */
export async function sendSummaries(now = new Date()): Promise<number> {
  let sent = 0;
  for (const u of all('SELECT id, tz, lang, daily_summary_day FROM users WHERE daily_summary = 1')) {
    const tz = validTz(u.tz) ? (u.tz as string) : DEFAULT_TZ;
    const w = wall(tz, now);
    if (w.h < SUMMARY_HOUR) continue;
    const day = `${w.y}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`;
    if (u.daily_summary_day === day) continue;
    run('UPDATE users SET daily_summary_day = ? WHERE id = ?', day, u.id);
    const next = new Date(Date.UTC(w.y, w.m - 1, w.d + 1));
    const from = fromWall(tz, w.y, w.m, w.d, 0, 0).toISOString();
    const to = fromWall(tz, next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0).toISOString();
    const rows = all(`SELECT title FROM reminders WHERE state = 'scheduled'
                        AND (owner_id = ? OR id IN (SELECT reminder_id FROM reminder_people WHERE user_id = ?))
                        AND COALESCE(snoozed_until, due_at) >= ? AND COALESCE(snoozed_until, due_at) < ?
                      ORDER BY COALESCE(snoozed_until, due_at)`, u.id, u.id, from, to);
    if (!rows.length) continue;
    const ar = u.lang === 'ar';
    const titles = rows.slice(0, 3).map(r => String(r.title)).join(ar ? '، ' : ', ') + (rows.length > 3 ? (ar ? ` و${rows.length - 3} غيرها` : ` and ${rows.length - 3} more`) : '');
    const head = ar ? (rows.length === 1 ? 'تذكير واحد اليوم' : `${rows.length} تذكيرات اليوم`) : (rows.length === 1 ? '1 reminder today' : `${rows.length} reminders today`);
    void pushToUser(u.id as number, { title: head, body: titles, circle: 0, tag: `summary-${day}`, url: '/#/reminders' }).catch(() => 0);
    sent++;
  }
  return sent;
}
