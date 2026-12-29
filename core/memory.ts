// Event memory (Nabeel's "Temtem – Intelligent Event Memory & Family Tree", phase 1). The rules half of the family
// historian: whether a message tells of something that HAPPENED (not a plan, not a "what if"), which day it happened,
// which people from the family tree it names, what to call the memory, and whether it is the same event as a memory
// that already exists. Pure functions, no database: the server wires them in (server/lib/memory.ts), and a language
// model can improve on them where one is configured. Nothing here invents a fact: what the text does not say stays empty.

import { normalize, type Category } from './agent.ts';

export type Tense = 'past' | 'planned' | 'hypothetical' | 'unknown';

const words = (list: string[]) => list.map(normalize);

// "What if", "imagine", "لو": the spec's hypothetical examples. Matched as whole words.
const HYPOTHETICAL_EN = /\b(what if|imagine|suppose|supposing|hypothetically|for example|for instance|if (we|i|you|he|she|they) (had|were|could|would|ever))\b/;
const HYPOTHETICAL_AR = words(['لو', 'تخيل', 'تخيلوا', 'تخيلي', 'افترض', 'افترضوا', 'مثلا', 'فرضا']);

// Words that put the event in the past. Past wins over a plan ("got engaged, the wedding is next month" is a confirmed engagement).
const PAST_EN = /\b(yesterday|last (night|week|weekend|month|year|friday|saturday|sunday|monday|tuesday|wednesday|thursday)|\d+ (days?|weeks?|months?|years?) ago|celebrated|was born|were born|got married|got engaged|graduated|passed away|has died|had a baby|had her baby|had his baby|gave birth|welcomed|arrived|landed|went to|came back|returned|we had|we were|we went|we got|moved to|moved into|won the|got the job|got promoted|was promoted|passed (the|his|her)|finished|here are the (pictures|photos|videos)|here are (some )?(pictures|photos|videos)|were at|has graduated|have graduated|just (got|had|graduated|arrived|moved))\b/;
const PAST_AR = words([
  'امس', 'البارحه', 'البارح', 'اول امس', 'الاسبوع الماضي', 'الشهر الماضي', 'السنه الماضيه', 'العام الماضي', 'الاسبوع اللي فات', 'الشهر اللي فات',
  'احتفلنا', 'احتفلوا', 'احتفل', 'احتفلت', 'ولدت', 'ولد', 'انولد', 'رزق', 'رزقنا', 'رزقت', 'تزوج', 'تزوجت', 'تخرج', 'تخرجت', 'توفي', 'توفيت',
  'وصلنا', 'وصل', 'وصلت', 'رجعنا', 'سافرنا', 'سافر', 'سافرت', 'انتقلنا', 'اجتمعنا', 'تجمعنا', 'رحنا', 'كنا', 'كانت', 'نجح', 'نجحت', 'فاز', 'فازت',
  'هذي الصور', 'هذه الصور', 'هاي الصور', 'صور الحفل', 'صور الحفله', 'صور اليوم',
]);
const PAST_AR_AGO = /قبل (يوم|يومين|اسبوع|اسبوعين|شهر|شهرين|سنه|سنتين|\d+ (ايام|اسابيع|اشهر|سنوات|يوم))/;

const PLANNED_EN = /\b(tomorrow|next (week|weekend|month|year|friday|saturday|sunday|monday|tuesday|wednesday|thursday)|will|we'll|i'll|they'll|going to|gonna|plan(ning)? to|planning|upcoming|this coming|in (two|three|a few|\d+) (days|weeks|months)|save the date|are celebrating|is celebrating|we are having|we're having|(on|this) (friday|saturday|sunday|monday|tuesday|wednesday|thursday)|(i am|i'm|im|we are|we're|they are|they're|he is|she is|he's|she's) (flying|travelling|traveling|going|leaving|heading|off))\b/;
const PLANNED_AR = words([
  'بكره', 'بكرا', 'غدا', 'بعد بكره', 'الاسبوع الجاي', 'الاسبوع القادم', 'الشهر الجاي', 'الشهر القادم', 'السنه الجايه', 'السنه القادمه',
  'سوف', 'راح نحتفل', 'رح نحتفل', 'بنحتفل', 'سنحتفل', 'ناوين', 'نخطط', 'نبي نسوي',
  // "I'm travelling / we're going": said of a trip, the present is the plan ("مسافر لندن الأسبوع الجاي").
  'سأسافر', 'سنسافر', 'بسافر', 'بنسافر', 'راح اسافر', 'رح اسافر', 'راح نسافر', 'رح نسافر', 'مسافر', 'مسافرة', 'مسافرين',
  'رايح', 'رايحة', 'رايحين', 'بنروح', 'سنذهب', 'سأذهب',
]);

/** Whole-word (or whole-phrase) presence of an already-normalised Arabic word in already-normalised text. */
const hasWord = (text: string, w: string) => new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'u').test(text);

/**
 * Did this message tell of something that happened, a plan, or a "what if"? `unknown` when it says neither
 * ("Congratulations on Sara's graduation!"): an announcement with no tense is treated as news, as the archive always has.
 */
export function eventTense(raw: string): Tense {
  const t = normalize(raw);
  if (HYPOTHETICAL_EN.test(t) || HYPOTHETICAL_AR.some(w => hasWord(t, w))) return 'hypothetical';
  if (PAST_EN.test(t) || PAST_AR.some(w => hasWord(t, w)) || PAST_AR_AGO.test(t)) return 'past';
  if (PLANNED_EN.test(t) || PLANNED_AR.some(w => hasWord(t, w))) return 'planned';
  return 'unknown';
}

// ---- the day it happened ----------------------------------------------------------------------------------------------

const MONTHS_EN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const WEEK_EN = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEK_AR = words(['الاحد', 'الاثنين', 'الثلاثاء', 'الاربعاء', 'الخميس', 'الجمعة', 'السبت']);
const MONTHS_AR = words(['يناير', 'فبراير', 'مارس', 'ابريل', 'مايو', 'يونيو', 'يوليو', 'اغسطس', 'سبتمبر', 'اكتوبر', 'نوفمبر', 'ديسمبر']);

const iso = (d: Date) => d.toISOString().slice(0, 10);
const shift = (day: string, days: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return iso(d); };
function valid(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1900 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 ? iso(dt) : null;
}
/** A day without a year is this year's, unless that is still ahead of the message: then it was last year's. */
const yearless = (m: number, d: number, sentDay: string) => {
  const y = Number(sentDay.slice(0, 4));
  const same = valid(y, m, d);
  return same && same > sentDay ? valid(y - 1, m, d) : same;
};

export interface EventDay { date: string; from: 'text' | 'message' }

/**
 * The day the event happened, read from the text where it says so ("yesterday", "3 days ago", "15 December",
 * "15/12/2026"). Otherwise the day the message was sent, marked as such: the upload day is only a fallback, never
 * taken for the event's own day when the text names another.
 */
export function eventDay(raw: string, sentDay: string): EventDay {
  const t = normalize(raw);
  const text = (date: string | null): EventDay | null => date && date <= sentDay ? { date, from: 'text' } : null;
  let m: RegExpExecArray | null;
  const found =
    (/\b(the day before yesterday)\b/.test(t) || hasWord(t, normalize('اول امس')) ? text(shift(sentDay, -2)) : null)
    // "today", "اليوم": the message's own day, said in the text (so nobody is asked which day it was).
    ?? (/\b(today|tonight|this (morning|afternoon|evening))\b/.test(t) || hasWord(t, normalize('اليوم')) || hasWord(t, normalize('الليله')) ? text(sentDay) : null)
    ?? (/\b(yesterday|last night)\b/.test(t) || hasWord(t, normalize('امس')) || hasWord(t, normalize('البارحه')) || hasWord(t, normalize('البارح')) ? text(shift(sentDay, -1)) : null)
    ?? ((m = /\b(\d{1,2}|a|one|two|three) days? ago\b/.exec(t)) ? text(shift(sentDay, -({ a: 1, one: 1, two: 2, three: 3 } as Record<string, number>)[m[1]] || -Number(m[1]))) : null)
    ?? (/قبل يومين/.test(t) ? text(shift(sentDay, -2)) : null)
    ?? ((m = /قبل (\d{1,2}) (ايام|يوم)/.exec(t)) ? text(shift(sentDay, -Number(m[1]))) : null)
    ?? ((m = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(t)) ? text(valid(+m[1], +m[2], +m[3])) : null)
    ?? ((m = /\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/.exec(t)) ? text(valid(+m[3], +m[2], +m[1])) : null)
    ?? ((m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTHS_EN.join('|')})(?: (\\d{4}))?\\b`).exec(t)) ? text(m[3] ? valid(+m[3], MONTHS_EN.indexOf(m[2]) + 1, +m[1]) : yearless(MONTHS_EN.indexOf(m[2]) + 1, +m[1], sentDay)) : null)
    ?? ((m = new RegExp(`\\b(${MONTHS_EN.join('|')}) (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?\\b`).exec(t)) ? text(m[3] ? valid(+m[3], MONTHS_EN.indexOf(m[1]) + 1, +m[2]) : yearless(MONTHS_EN.indexOf(m[1]) + 1, +m[2], sentDay)) : null)
    ?? ((m = new RegExp(`(\\d{1,2}) (${MONTHS_AR.join('|')})(?: (\\d{4}))?`).exec(t)) ? text(m[3] ? valid(+m[3], MONTHS_AR.indexOf(m[2]) + 1, +m[1]) : yearless(MONTHS_AR.indexOf(m[2]) + 1, +m[1], sentDay)) : null);
  return found ?? { date: sentDay, from: 'message' };
}

// ---- people from the family tree ----------------------------------------------------------------------------------------

export interface TreePerson { id: number; name: string; userId?: number | null }

const tokens = (s: string) => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
// Arabic joins و (and), ل (for), ب (with), ف (so) to the next word: "لأحمد" is "for Ahmed".
const PREFIX = /^[وفلب]/;

/**
 * The family-tree people this text names, in the order they first appear. A person is matched by their full name,
 * or by their first name when it is at least three letters and no one else in the tree shares it. Never by a guess:
 * a name the tree does not hold, or a first name two people share, names nobody.
 */
export function namedPeople(raw: string, people: TreePerson[]): number[] {
  const text = tokens(normalize(raw));
  if (!text.length) return [];
  const firstOf = (p: TreePerson) => tokens(normalize(p.name))[0] ?? '';
  const firsts = new Map<string, number>();
  for (const p of people) { const f = firstOf(p); firsts.set(f, (firsts.get(f) ?? 0) + 1); }
  const at = (needle: string[]) => {
    for (let i = 0; i + needle.length <= text.length; i++) {
      const ok = needle.every((w, j) => text[i + j] === w || (j === 0 && PREFIX.test(text[i]) && text[i].slice(1) === w));
      if (ok) return i;
    }
    return -1;
  };
  const hits: Array<{ id: number; pos: number }> = [];
  for (const p of people) {
    const full = tokens(normalize(p.name));
    if (!full.length) continue;
    let pos = at(full);
    if (pos < 0 && full.length > 1 && full[0].length >= 3 && firsts.get(full[0]) === 1) pos = at([full[0]]);
    if (pos < 0 && full.length === 1 && full[0].length < 3) continue;
    if (pos >= 0) hits.push({ id: p.id, pos });
  }
  return hits.sort((a, b) => a.pos - b.pos).map(h => h.id);
}

// "We celebrated", "احتفلنا": the writer says they were there. Their own tree entry then joins the memory.
const WE_EN = /\b(we|us)\b/;
const WE_AR = words(['احتفلنا', 'اجتمعنا', 'تجمعنا', 'سافرنا', 'رحنا', 'كنا', 'وصلنا', 'رجعنا', 'انتقلنا', 'نحن', 'احنا', 'حضرنا']);
export const writerTookPart = (raw: string) => { const t = normalize(raw); return WE_EN.test(t) || WE_AR.some(w => hasWord(t, w)); };

// "I'm travelling", "سأسافر": the writer tells of their own trip. Arabic drops the pronoun, so the verb's own form says it.
const SELF_EN = /\b(i|i'm|im|i'll|i've|me|my|we|we're|we'll|we've|us|our)\b/;
const SELF_AR = words(['انا', 'سأسافر', 'بسافر', 'اسافر', 'مسافر', 'مسافرة', 'رايح', 'رايحة', 'سافرت', 'رجعت', 'وصلت',
  'سنسافر', 'نسافر', 'بنسافر', 'رايحين', 'مسافرين', 'نروح', 'بنروح', 'رحت', 'طلعنا']);
/** The writer speaks of themselves ("I", "we", or an Arabic first-person verb): with nobody else named, the trip is theirs. */
export const writerSpeaksOfSelf = (raw: string) => { const t = normalize(raw); return SELF_EN.test(t) || writerTookPart(raw) || SELF_AR.some(w => hasWord(t, w)); };

// ---- the place --------------------------------------------------------------------------------------------------------------

const NOT_PLACE_EN = new Set(['I', ...['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', ...MONTHS_EN].map(w => w[0].toUpperCase() + w.slice(1))]);
const NOT_PLACE_AR = new Set(words(['بكره', 'بكرا', 'غدا', 'اليوم', 'امس', 'الاسبوع', 'الشهر', 'السنه', 'بعد', 'قبل', 'مع', 'عند', 'يوم', 'الليله', 'الحين', 'هالاسبوع', 'انا', 'احنا', 'نحن', 'كلنا', 'العمره', 'الحج']));
// On the text as written (the place keeps its own spelling), so each hamza and ta-marbuta form is spelled out.
const TRAVEL_VERB_AR = 'س[أا]سافر|سنسافر|بسافر|بنسافر|[أا]سافر|نسافر|سافرت|سافرنا|سافر|مسافرين|مسافر[ةه]|مسافر';
const TO_AR = '[إا]ل[ىي]';

/**
 * Where a trip goes, when the text names it: "to Turkey", "travel to USA", "إلى أمريكا", "مسافر لندن". Only a capitalised
 * name in English and a word after a travel verb or "إلى" in Arabic; never a day or a time word. `null` when it says none.
 */
export function travelPlace(raw: string): string | null {
  const en = /\b(?:to|in)\s+([A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+)?)/u.exec(raw);
  if (en) {
    const [first, second] = en[1].split(/\s+/);
    if (!NOT_PLACE_EN.has(first)) return (second && !NOT_PLACE_EN.has(second) ? `${first} ${second}` : first).slice(0, 80);
  }
  const ar = new RegExp(`(?:^|[^\\p{L}])(?:(?:${TRAVEL_VERB_AR})\\s+(?:${TO_AR}\\s+)?|${TO_AR}\\s+)([^\\s،,.!؟?]+)`, 'u').exec(raw);
  if (ar && !NOT_PLACE_AR.has(normalize(ar[1]))) {
    // "لأمريكا" / "للسعودية": the joined "to" comes off ("لندن" stays whole).
    const w = ar[1].startsWith('لل') ? 'ال' + ar[1].slice(2) : /^ل[أإآ]/.test(ar[1]) ? ar[1].slice(1) : ar[1];
    return w.slice(0, 80);
  }
  return null;
}

// ---- the memory's own words --------------------------------------------------------------------------------------------

/** A memory's kind: the rules' categories, plus the ones only the language model gives (the client's memory prompt, and
 *  retirement, moving house and completing the Quran from Naser's family-agent handover). */
export type MemoryCategory = Category | 'engagement' | 'pregnancy' | 'career' | 'gathering' | 'retirement' | 'relocation' | 'quran';
export const isArabic = (s: string) => /[\u0600-\u06FF]/.test(s);

const TITLES: Record<'ar' | 'en', Record<MemoryCategory, string>> = {
  ar: { birthday: 'عيد ميلاد {name}', birth: 'ولادة {name}', marriage: 'زواج {name}', graduation: 'تخرّج {name}', achievement: 'إنجاز {name}', travel: 'رحلة {name}', health: 'صحة {name}', passing: 'رحيل {name}', family_news: 'خبر عن {name}',
    engagement: 'خطوبة {name}', pregnancy: 'حمل {name}', career: 'محطة مهنية لـ{name}', gathering: 'تجمّع العائلة مع {name}',
    retirement: 'تقاعد {name}', relocation: 'انتقال {name} إلى بيت جديد', quran: 'ختم {name} للقرآن' },
  en: { birthday: '{name}\u2019s birthday', birth: 'Birth of {name}', marriage: '{name}\u2019s wedding', graduation: '{name}\u2019s graduation', achievement: '{name}\u2019s achievement', travel: '{name}\u2019s trip', health: '{name}\u2019s health', passing: 'Passing of {name}', family_news: 'News about {name}',
    engagement: '{name}\u2019s engagement', pregnancy: '{name}\u2019s pregnancy', career: '{name}\u2019s career milestone', gathering: 'Family gathering with {name}',
    retirement: '{name}\u2019s retirement', relocation: '{name}\u2019s new home', quran: '{name} completed the Quran' },
};
const ENGAGED = /\b(engaged|engagement|proposed)\b|خطوب|خطبه/;
const ANNIVERSARY = /\banniversary\b|ذكري زواج/;
const GATHERING = /\b(family gathering|family reunion|get together)\b|اجتماع العائله|تجمع العائله|لمه العائله/;
const OUTING = new RegExp(`\\b(picnic|family outing|camping|the beach)\\b|${words(['نزهة', 'كشتة', 'تخييم', 'طلعة عائلية', 'البحر']).join('|')}`);

const GENERIC: Record<'ar' | 'en', Record<MemoryCategory, string>> = {
  ar: { birthday: 'عيد ميلاد', birth: 'مولود جديد', marriage: 'زواج في العائلة', graduation: 'تخرّج', achievement: 'إنجاز', travel: 'رحلة', health: 'خبر صحي', passing: 'رحيل',
    family_news: 'خبر عائلي', engagement: 'خطوبة', pregnancy: 'حمل', career: 'محطة مهنية', gathering: 'تجمّع العائلة',
    retirement: 'تقاعد', relocation: 'انتقال إلى بيت جديد', quran: 'ختم القرآن' },
  en: { birthday: 'A birthday', birth: 'A new baby', marriage: 'A family wedding', graduation: 'A graduation', achievement: 'An achievement', travel: 'A trip', health: 'Health news', passing: 'A passing',
    family_news: 'Family news', engagement: 'An engagement', pregnancy: 'A pregnancy', career: 'A career milestone', gathering: 'A family gathering',
    retirement: 'A retirement', relocation: 'A move to a new home', quran: 'Completing the Quran' },
};
/** A title from the kind alone, for a memory whose person the rules could not name (never the message's raw words). */
export const genericTitle = (category: MemoryCategory | null, raw: string): string => GENERIC[isArabic(raw) ? 'ar' : 'en'][category ?? 'family_news'];

/**
 * A title for the memory, in the language the message was written in. With a person from the tree it is the event and
 * the name ("Ahmed's birthday", "عيد ميلاد أحمد"); without one there is no name to give, and `null` says so (the caller
 * keeps the message's own words as the title rather than make one up).
 */
export function memoryTitle(category: MemoryCategory | null, name: string | null, raw: string): string | null {
  const lang = isArabic(raw) ? 'ar' : 'en';
  const t = normalize(raw);
  if (category === 'family_news' && GATHERING.test(t)) return lang === 'ar' ? 'اجتماع العائلة' : 'Family gathering';
  if (category === 'travel' && OUTING.test(t)) return lang === 'ar' ? 'نزهة العائلة' : 'Family outing';
  if (!category || !name) return null;
  if (category === 'marriage' && ENGAGED.test(t)) return lang === 'ar' ? `خطوبة ${name}` : `${name}\u2019s engagement`;
  if (category === 'birthday' && ANNIVERSARY.test(t)) return lang === 'ar' ? `ذكرى زواج ${name}` : `${name}\u2019s anniversary`;
  return TITLES[lang][category].replace('{name}', name);
}

// ---- one event, told twice ---------------------------------------------------------------------------------------------

export interface EventShape { category: Category | null; date: string; people: number[]; primary: number | null; text: string }

/** How many days apart two tellings of the same event can be: a trip or a mourning lasts longer than a birthday. */
const WINDOW: Partial<Record<Category, number>> = { travel: 10, passing: 30, health: 14 };

const dayGap = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
const STOP = new Set(words(['the', 'and', 'a', 'of', 'to', 'in', 'on', 'we', 'our', 'his', 'her', 'is', 'was', 'for', 'with', 'من', 'في', 'على', 'الى', 'عن', 'مع', 'و', 'يا', 'الله', 'مبروك']));
function similarity(a: string, b: string) {
  const A = new Set(tokens(normalize(a)).filter(w => w.length > 2 && !STOP.has(w)));
  const B = new Set(tokens(normalize(b)).filter(w => w.length > 2 && !STOP.has(w)));
  if (!A.size || !B.size) return 0;
  let both = 0; for (const w of A) if (B.has(w)) both++;
  return both / (A.size + B.size - both);
}

/**
 * Is `next` the same event as `known`? Same kind of event, close in time, and about the same person: the same main
 * person, or (when neither names one) much the same words. Two birthdays of two different children on the same
 * day stay two memories.
 */
export function sameEvent(known: EventShape, next: EventShape): boolean {
  if (!known.category || known.category !== next.category) return false;
  if (dayGap(known.date, next.date) > (WINDOW[known.category] ?? 3)) return false;
  if (known.primary && next.primary) return known.primary === next.primary;
  if (known.primary || next.primary) {
    const one = known.primary ?? next.primary!;
    return (known.primary ? next.people : known.people).includes(one);
  }
  return similarity(known.text, next.text) >= 0.4;
}

// ---- plans (phase 3) ------------------------------------------------------------------------------------------------------

/**
 * The day a plan is for, when the text says it: "tomorrow", "the day after tomorrow", "in 3 days", "today/tonight", a
 * date that is still ahead, or a weekday ("on Friday"). `null` when it does not say ("next month", "soon"): a vague plan gets no made-up day.
 */
export function plannedDay(raw: string, sentDay: string): string | null {
  const t = normalize(raw);
  let m: RegExpExecArray | null;
  const ahead = (date: string | null) => date && date >= sentDay ? date : null;
  if (/\b(the day after tomorrow)\b/.test(t) || hasWord(t, normalize('بعد بكره')) || hasWord(t, normalize('بعد بكرا'))) return shift(sentDay, 2);
  if (/\btomorrow\b/.test(t) || hasWord(t, normalize('بكره')) || hasWord(t, normalize('بكرا')) || hasWord(t, normalize('غدا'))) return shift(sentDay, 1);
  if ((m = /\bin (\d{1,2}|two|three) days\b/.exec(t))) return shift(sentDay, ({ two: 2, three: 3 } as Record<string, number>)[m[1]] ?? Number(m[1]));
  if ((m = /بعد (\d{1,2}) (ايام|يوم)/.exec(t))) return shift(sentDay, Number(m[1]));
  if (/\b(tonight|this evening)\b/.test(t) || hasWord(t, normalize('الليله'))) return sentDay;
  if ((m = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(t))) return ahead(valid(+m[1], +m[2], +m[3]));
  if ((m = /\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/.exec(t))) return ahead(valid(+m[3], +m[2], +m[1]));
  const y = Number(sentDay.slice(0, 4));
  const nextOf = (mo: number, d: number) => ahead(valid(y, mo, d)) ?? valid(y + 1, mo, d);
  if ((m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTHS_EN.join('|')})\\b`).exec(t))) return nextOf(MONTHS_EN.indexOf(m[2]) + 1, +m[1]);
  if ((m = new RegExp(`\\b(${MONTHS_EN.join('|')}) (\\d{1,2})(?:st|nd|rd|th)?\\b`).exec(t))) return nextOf(MONTHS_EN.indexOf(m[1]) + 1, +m[2]);
  if ((m = new RegExp(`(\\d{1,2}) (${MONTHS_AR.join('|')})`).exec(t))) return nextOf(MONTHS_AR.indexOf(m[2]) + 1, +m[1]);
  // "on Friday", "this Friday", "يوم الجمعة": the next such day after the message (a week on when it is said on that day).
  const dayIdx = (i: number) => { const now = new Date(`${sentDay}T00:00:00Z`).getUTCDay(); return shift(sentDay, ((i - now + 6) % 7) + 1); };
  if ((m = /\b(?:on|this|next) (sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.exec(t))) return dayIdx(WEEK_EN.indexOf(m[1]));
  if ((m = new RegExp(`يوم (${WEEK_AR.join('|')})`).exec(t))) return dayIdx(WEEK_AR.indexOf(m[1]));
  return null;
}

// ---- the family around a person (phase 2) ----------------------------------------------------------------------------------

export interface PersonLink { person: number; related: number; kind: 'parent' | 'spouse' }
export interface Family { parents: number[]; children: number[]; siblings: number[]; spouses: number[] }

/** A person's parents, children, siblings (anyone sharing a parent) and spouses, from links a person set. Nothing is inferred beyond that. */
export function familyOf(id: number, links: PersonLink[]): Family {
  const parents = links.filter(l => l.kind === 'parent' && l.person === id).map(l => l.related);
  const children = links.filter(l => l.kind === 'parent' && l.related === id).map(l => l.person);
  const siblings = [...new Set(links.filter(l => l.kind === 'parent' && parents.includes(l.related) && l.person !== id).map(l => l.person))];
  const spouses = [...new Set(links.filter(l => l.kind === 'spouse' && (l.person === id || l.related === id)).map(l => l.person === id ? l.related : l.person))];
  return { parents: [...new Set(parents)], children: [...new Set(children)], siblings, spouses };
}

/** Would making `parent` a parent of `child` make someone their own ancestor? */
export function makesLoop(child: number, parent: number, links: PersonLink[]): boolean {
  if (child === parent) return true;
  const seen = new Set<number>(); const todo = [child];
  while (todo.length) {   // walk down from the child: the new parent must not be among its descendants
    const p = todo.pop()!;
    for (const l of links) if (l.kind === 'parent' && l.related === p && !seen.has(l.person)) { if (l.person === parent) return true; seen.add(l.person); todo.push(l.person); }
  }
  return false;
}

// ---- asking instead of guessing (phase 3) -----------------------------------------------------------------------------------

/** Events that are about one person: without one, the agent asks whose it was. */
const ABOUT_SOMEONE: Category[] = ['birthday', 'birth', 'marriage', 'graduation', 'achievement', 'passing'];

/**
 * The one short question the agent asks about a new memory, or null: "whose?" when an event that is about someone names
 * nobody in the tree (and the tree has people to choose from), else "which day?" when it plainly happened but the text
 * gives no day (the day it was sent then stands in).
 */
export function questionFor(category: Category | null, primary: number | null, treeSize: number, tense: Tense, dayFrom: 'text' | 'message'): 'who' | 'when' | null {
  if (category && ABOUT_SOMEONE.includes(category) && !primary && treeSize > 0) return 'who';
  if (tense === 'past' && dayFrom === 'message') return 'when';
  return null;
}
