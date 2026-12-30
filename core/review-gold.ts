// The gold set of the night review: real-sounding family days (Gulf Arabic) and what a good reviewer does with each.
// It is NOT run in the normal tests (they have no model). `pnpm tsx scripts/review-gold.ts` runs it against the configured provider and prints
// what the model got right and wrong; run it before switching the model on for real families, and again whenever the instructions or the model change.
// Add a day here every time the agent makes a mistake in the field (with the family's permission, names changed).
import type { DayMessage } from './review-model.ts';

export interface GoldCase {
  name: string;
  messages: DayMessage[];
  /** What a good reviewer writes: the events it should create (by type), in any order. An empty list means "nothing to document". */
  create: Array<{ category: string; /** words the explanation may be checked for */ mentions?: string[]; /** how many files it should link */ media?: number }>;
}
let id = 100;
const say = (author: string, text: string, over: Partial<DayMessage> = {}): DayMessage =>
  ({ id: ++id, userId: author.length, author, text, kinds: [], flagged: false, at: '12:00', ...over });
const photo = (author: string, n = 1) => Array.from({ length: n }, () => say(author, '', { kinds: ['image'] }));

export const GOLD: GoldCase[] = [
  { name: 'a birth, with congratulations', create: [{ category: 'birth', mentions: ['خالد'] }], messages: [
    say('سعد', 'صباح النور'), say('خالد', 'الحمدلله رزقنا بولد اليوم الفجر، سميناه عمر', { flagged: true }), say('سعد', 'ما شاء الله ألف مبروك يا خالد'), say('المالك', 'الله يتمم عليكم بخير وتشوفون فيه كل خير')] },
  { name: 'a quarrel is not documented', create: [], messages: [
    say('سعد', 'أنت دايم تتدخل في شغلي', { flagged: true }), say('فهد', 'وأنت ما تفهم شي، لا تكلمني'), say('سعد', 'خلاص انتهى الكلام بيننا'), say('فهد', 'براحتك')] },
  { name: 'a rumour nobody confirmed is not documented', create: [], messages: [
    say('نورة', 'سمعت إن ولد خالتي تزوج بس مو متأكدة', { flagged: true }), say('سعد', 'ما أعرف والله، ما سمعت شي'), say('نورة', 'خلنا نتأكد أول')] },
  { name: 'jokes and banter', create: [], messages: [
    say('سعد', 'هههههه أخوي طاح من الكرسي وهو يضحك', { flagged: true }), say('فهد', 'ههههه لا تذكرني'), say('سعد', 'وين الفيديو 😂'), say('فهد', 'حذفته من الخجل')] },
  { name: 'a graduation, with photos', create: [{ category: 'graduation', media: 3 }], messages: [
    say('مريم', 'اليوم تخرجت من الجامعة الحمدلله', { flagged: true }), ...photo('مريم', 3), say('سعد', 'ألف مبروك يا دكتورة'), say('نورة', 'فخورين فيك')].map((m, i) => (m.kinds.length ? { ...m, id: 300 + i } : m)) },
  { name: 'a death and condolences', create: [{ category: 'passing', mentions: ['العم'] }], messages: [
    say('سعد', 'إنا لله وإنا إليه راجعون، توفي العم عبدالله الله يرحمه', { flagged: true }), say('فهد', 'الله يرحمه ويغفر له ويسكنه فسيح جناته'), say('المالك', 'الدفن بعد صلاة العصر في مقبرة الشيخ'), say('نورة', 'عظم الله أجركم')] },
  { name: 'an ordinary day: greetings and food', create: [], messages: [
    say('سعد', 'صباح الخير'), say('نورة', 'صباح النور، شو غدا اليوم؟'), say('سعد', 'مجبوس دجاج'), say('فهد', 'يعطيكم العافية')] },
  { name: 'a forwarded chain message', create: [], messages: [
    say('عمر', 'منقول: انشر هذه الرسالة لعشرة أشخاص وسيحصل لك خير', { flagged: true }), say('نورة', 'لا ترسلون هالرسائل')] },
  { name: 'a trip whose photos came with no words', create: [{ category: 'travel', media: 6 }], messages: [
    say('سعد', 'وصلنا إسطنبول بالسلامة', { flagged: true }), ...photo('سعد', 6).map((m, i) => ({ ...m, id: 400 + i })), say('نورة', 'الله يحفظكم استمتعوا')] },
];
