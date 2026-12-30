// What the night review asks of a language model and how its answer is checked (docs/FAMILY-AGENT-NIGHTLY-DESIGN.md, step 3).
// The model only PROPOSES. Nothing it says is written until this file has checked it against the day's real messages: a message it
// names must exist in this circle on this day, a name or a number it writes must have been said in the conversation, and it can never
// choose the circle, the author or a file that is not in the day. Pure functions only: no database, no network.

export interface DayMessage {
  id: number; userId: number | null; author: string; text: string;
  /** What files came with it: 'image' | 'video' | 'voice' | 'file'. */
  kinds: string[]; flagged: boolean; replyTo?: number | null; /** local time of day, HH:MM */ at: string;
}
export interface Decision {
  action: 'create' | 'update'; entryId?: number; category: string | null; title: string; eventDate: string; people: string[]; explanation: string;
  firstMessageId: number | null; lastMessageId: number | null; anchorMessageId: number | null; mediaMessageIds: number[]; confidence: number;
}
export interface ReviewContext {
  /** The local day being reviewed, YYYY-MM-DD. */
  day: string;
  messages: Map<number, DayMessage>;
  /** Names of the circle's members: always allowed in `people`. */
  members: Set<string>;
  /** Events of this circle that an update may add to. */
  entries: Map<number, { id: number; category: string | null }>;
  categories: Set<string>;
}
export interface Validated { accepted: Decision[]; held: number; rejected: number }

export const MAX_DECISIONS = 10;
export const MIN_CONFIDENCE = 0.5;
const TITLE_MAX = 80, EXPLANATION_MAX = 400, TEXT_MAX = 300;

export const REVIEW_SYSTEM = `You help a family keep an archive of its own life. You are given one day of a family chat (JSON) and the events already in the archive.
Decide what, if anything, deserves a place in the archive. NOTHING is a normal and good answer: most days have no event.

An event is something the family would want to find again: a birth, a wedding or engagement, a graduation, a trip, a gathering, a death and condolences, a health event, an achievement, news of the family.
Do NOT document: quarrels, gossip, rumours or news nobody confirmed, jokes and banter, greetings, daily routine, forwarded chain messages, stickers, or anything about a person's private shame.
A message flagged:true was matched by a keyword; that is only a hint and often wrong.

For every decision give "action": "create" (a new event), "update" (add to an existing event: give its "entryId") or "none".
Write "title" and "explanation" in the SAME language and dialect the family used, plainly, in one or two short factual sentences: who, what, when, as the messages say.
Never embellish, never explain feelings, never add a name, a number, a place or a reason that is not in the messages.
Point at the messages: "firstMessageId" and "lastMessageId" are the first and last message of the conversation about the event, "anchorMessageId" is the message that announced it, and "mediaMessageIds" are the messages with the photos, videos or voice notes that belong to it.
"confidence" is 0 to 1: lower it when only one person says it and nobody reacts. "sensitivity" is "sensitive" for anything that could hurt someone if kept (illness of a child, divorce, debt, a person's fault), otherwise "normal".

Answer with ONE JSON object and nothing else:
{"decisions":[{"action":"create","category":"birth|pregnancy|marriage|engagement|graduation|achievement|retirement|quran|travel|relocation|birthday|gathering|health|passing|family_news","title":"","eventDate":"YYYY-MM-DD","people":[""],"explanation":"","firstMessageId":0,"lastMessageId":0,"anchorMessageId":0,"mediaMessageIds":[0],"confidence":0.0,"sensitivity":"normal"}]}
An empty list {"decisions":[]} means nothing to document today.`;

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const asciiDigits = (s: string) => s.replace(/[٠-٩]/g, d => String(ARABIC_DIGITS.indexOf(d)));

/** Phone numbers and e-mail addresses never leave the server: a long run of digits and an address are replaced. Short numbers are the content and stay. */
export function maskPrivate(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[بريد]')
    .replace(/\+?[\d٠-٩][\d٠-٩\s-]{6,}[\d٠-٩]/g, '[رقم]');
}

/** The day as the model reads it, cut to fit: chatter is dropped first; lines that are flagged or carry files are the last to go. */
export function fitMessages(messages: DayMessage[], maxChars: number): { messages: DayMessage[]; truncated: boolean } {
  const cut = messages.map(x => ({ ...x, text: maskPrivate(x.text).slice(0, TEXT_MAX) }));
  const size = (xs: DayMessage[]) => JSON.stringify(xs).length;
  if (size(cut) <= maxChars) return { messages: cut, truncated: false };
  const keep = cut.filter(x => x.flagged || x.kinds.length > 0 || x.text.length >= 20);
  if (size(keep) <= maxChars) return { messages: keep, truncated: true };
  // still too long: the flagged lines and the lines with files first, then whatever fits, in the order they were said
  const must = keep.filter(x => x.flagged || x.kinds.length > 0);
  const chosen = new Set(must.map(x => x.id));
  let used = size(must);
  for (const x of keep) { if (chosen.has(x.id)) continue; const n = JSON.stringify(x).length + 1; if (used + n > maxChars) continue; chosen.add(x.id); used += n; }
  return { messages: keep.filter(x => chosen.has(x.id)), truncated: true };
}

const asNumber = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);
const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const validDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const daysBefore = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86400_000).toISOString().slice(0, 10);

/** Check a model's answer against the real day. Anything doubtful is refused (counted in `rejected`) or held back for a person (counted in `held`); only what survives is `accepted`. */
export function validateDecisions(raw: unknown, ctx: ReviewContext): Validated {
  const out: Validated = { accepted: [], held: 0, rejected: 0 };
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { decisions?: unknown }).decisions) ? (raw as { decisions: unknown[] }).decisions.slice(0, MAX_DECISIONS + 5) : [];
  for (const item of list) {
    if (out.accepted.length >= MAX_DECISIONS) break;
    if (!item || typeof item !== 'object') { out.rejected++; continue; }
    const d = item as Record<string, unknown>;
    if (d.action === 'none') continue;
    if (d.action !== 'create' && d.action !== 'update') { out.rejected++; continue; }

    const first = asNumber(d.firstMessageId), last = asNumber(d.lastMessageId);
    const hasRange = first !== null && last !== null;
    if (hasRange && (!ctx.messages.has(first!) || !ctx.messages.has(last!) || first! > last!)) { out.rejected++; continue; }
    if (d.action === 'create' && !hasRange) { out.rejected++; continue; }
    const anchor = asNumber(d.anchorMessageId) ?? first;
    if (d.action === 'create' && (anchor === null || !ctx.messages.has(anchor) || anchor < first! || anchor > last!)) { out.rejected++; continue; }

    const explanation = clip(d.explanation, EXPLANATION_MAX);
    const title = clip(d.title, TITLE_MAX);
    if (!explanation) { out.rejected++; continue; }
    let category: string | null = null, entryId: number | undefined;
    if (d.action === 'create') {
      if (!title || typeof d.category !== 'string' || !ctx.categories.has(d.category)) { out.rejected++; continue; }
      category = d.category;
    } else {
      entryId = asNumber(d.entryId) ?? undefined;
      if (entryId === undefined || !ctx.entries.has(entryId)) { out.rejected++; continue; }
    }

    // nothing invented: a number written in the title or explanation must have been said in the conversation it points at
    const range = hasRange ? [...ctx.messages.values()].filter(x => x.id >= first! && x.id <= last!) : [...ctx.messages.values()];
    const said = asciiDigits(range.map(x => x.text).join(' '));
    const numbers = asciiDigits(`${title} ${explanation}`).match(/\d{2,}/g) ?? [];
    if (numbers.some(n => !said.includes(n))) { out.rejected++; continue; }

    const confidence = typeof d.confidence === 'number' && Number.isFinite(d.confidence) ? Math.max(0, Math.min(1, d.confidence)) : 0.5;
    if (confidence < MIN_CONFIDENCE || d.sensitivity === 'sensitive') { out.held++; continue; }

    const spoken = range.map(x => x.text.toLowerCase()).join(' ');
    const people = (Array.isArray(d.people) ? d.people : []).map(p => clip(p, 60)).filter(p => p && (ctx.members.has(p) || spoken.includes(p.toLowerCase()))).slice(0, 12);
    const media = (Array.isArray(d.mediaMessageIds) ? d.mediaMessageIds : []).map(asNumber).filter((n): n is number => n !== null && !!ctx.messages.get(n)?.kinds.length);
    const date = validDate(d.eventDate) && d.eventDate <= ctx.day && d.eventDate >= daysBefore(ctx.day, 365) ? d.eventDate : ctx.day;

    out.accepted.push({ action: d.action, entryId, category, title, eventDate: date, people, explanation, firstMessageId: first, lastMessageId: last, anchorMessageId: d.action === 'create' ? anchor : null, mediaMessageIds: [...new Set(media)], confidence });
  }
  return out;
}
