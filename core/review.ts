// The nightly review (docs/FAMILY-AGENT-NIGHTLY-DESIGN.md): which local day a circle is on, and whether that day is worth a review.
// Pure functions, no database and no model: the server counts the day, this file decides.

export interface DayCounts { messages: number; images: number; videos: number; voice: number; replies: number; flagged: number }
export type ReviewReason = 'empty' | 'flagged' | 'unusual' | 'cold_start' | 'quiet';

/** How many past days make up a circle's own normal, and how few are enough to have one. */
export const BASELINE_DAYS = 14;
export const MIN_HISTORY_DAYS = 7;
/** A day counts as unusual when a counter is more than this many times the circle's own normal (tune). */
export const UNUSUAL_FACTOR = 2;
/** ...and above the normal by this many times the circle's own usual swing, so a circle that varies a lot needs a bigger jump (tune). */
export const SWING_FACTOR = 3;
/** ...and also reaches a small floor, so 6 messages against a normal of 2 is not "a busy day" (tune). */
export const FLOORS = { messages: 30, images: 10, videos: 3, voice: 5, replies: 20 } as const;
/** A circle with no normal yet is reviewed when it wrote at least this many messages (tune). */
export const COLD_START_MESSAGES = 10;

const COUNTERS = ['messages', 'images', 'videos', 'voice', 'replies'] as const;

/** Is this a time zone the runtime knows? (An IANA name such as "Asia/Dubai".) */
export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function parts(ms: number, tz: string) {
  let f = fmtCache.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }); fmtCache.set(tz, f); }
  const o: Record<string, number> = {};
  for (const p of f.formatToParts(new Date(ms))) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return o;
}
/** How far the zone is ahead of UTC at this instant, in milliseconds. */
function offsetMs(ms: number, tz: string) {
  const p = parts(ms, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/** The calendar day (YYYY-MM-DD) it is in that zone at this instant. */
export function localDay(ms: number, tz: string): string {
  const p = parts(ms, tz);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** The hour (0-23) it is in that zone at this instant. */
export const localHour = (ms: number, tz: string): number => parts(ms, tz).hour;

/** The day before or after, as YYYY-MM-DD. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** The UTC instants where a local day starts and ends (its end is the next local midnight, so a clock-change day is 23 or 25 hours). */
export function dayWindow(day: string, tz: string): { startMs: number; endMs: number } {
  const at = (d: string) => {
    const [y, m, dd] = d.split('-').map(Number);
    const wall = Date.UTC(y, m - 1, dd);
    let guess = wall - offsetMs(wall, tz);
    guess = wall - offsetMs(guess, tz);   // once more: the offset can differ at the real instant when a clock change is near
    return guess;
  };
  return { startMs: at(day), endMs: at(addDays(day, 1)) };
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
/** The circle's normal for one counter and how widely it swings: the median of its recent days, and the median distance from it (scaled to match a standard deviation). */
export function normalOf(xs: number[]): { normal: number; spread: number } {
  const normal = median(xs);
  return { normal, spread: 1.4826 * median(xs.map(x => Math.abs(x - normal))) };
}

/**
 * Is this day worth a review? `history` is the same counters for the days before it that the circle existed (at most BASELINE_DAYS).
 * A day with nothing, or nothing unusual and no flagged message, is closed without anyone reading it.
 */
export function decideReview(day: DayCounts, history: DayCounts[]): { review: boolean; reason: ReviewReason } {
  if (day.messages + day.images + day.videos + day.voice === 0) return { review: false, reason: 'empty' };
  if (day.flagged > 0) return { review: true, reason: 'flagged' };
  if (history.length < MIN_HISTORY_DAYS) return day.messages >= COLD_START_MESSAGES ? { review: true, reason: 'cold_start' } : { review: false, reason: 'quiet' };
  // Unusual = above the larger of: twice the normal, or the normal plus three times how much this circle usually swings.
  // The normal is the median of the recent days, so it follows the circle into a busy season and one huge day does not distort it.
  for (const k of COUNTERS) {
    const { normal, spread } = normalOf(history.map(h => h[k]));
    if (day[k] >= FLOORS[k] && day[k] > Math.max(UNUSUAL_FACTOR * normal, normal + SWING_FACTOR * spread)) return { review: true, reason: 'unusual' };
  }
  return { review: false, reason: 'quiet' };
}
