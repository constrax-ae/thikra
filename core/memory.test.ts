import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventDay, eventTense, memoryTitle, namedPeople, sameEvent, writerTookPart, type EventShape } from './memory.ts';
import { assess } from './agent.ts';

// The spec's own example (§3): a plan is recognised but not recorded; the same event told afterwards, with pictures, is.
test('tense: the spec\'s birthday told before and after', () => {
  assert.equal(eventTense('We are celebrating Ahmed\'s birthday tomorrow.'), 'planned');
  assert.equal(eventTense('We celebrated Ahmed\'s birthday yesterday. Here are the pictures.'), 'past');
  assert.equal(eventTense('بنحتفل بعيد ميلاد أحمد بكرة'), 'planned');
  assert.equal(eventTense('احتفلنا أمس بعيد ميلاد أحمد، هذي الصور'), 'past');
});

test('tense: hypotheticals and future plans are not events; a past event with a later plan still is', () => {
  assert.equal(eventTense('What if we had the wedding in Dubai?'), 'hypothetical');
  assert.equal(eventTense('لو تزوج أحمد في دبي كان أحسن'), 'hypothetical');
  assert.equal(eventTense('Sara will graduate next month'), 'planned');
  assert.equal(eventTense('سوف نسافر الأسبوع القادم إلى عمّان'), 'planned');
  assert.equal(eventTense('Sara got engaged! The wedding is next month'), 'past', 'the engagement happened');
  assert.equal(eventTense('ولدت سارة بنت اليوم والحمد لله'), 'past');
  assert.equal(eventTense('Congratulations on Sara\'s graduation!'), 'unknown', 'an announcement with no tense is news, as before');
});

test('tense: words inside other words do not count ("لو" inside "لولو", "will" inside "William")', () => {
  assert.equal(eventTense('تخرجت لولو من الجامعة'), 'past');
  assert.equal(eventTense('William graduated from university'), 'past');
});

test('day: read from the text when it says so, otherwise the day it was sent (marked as such)', () => {
  const sent = '2026-12-16';
  assert.deepEqual(eventDay('We celebrated yesterday', sent), { date: '2026-12-15', from: 'text' });
  assert.deepEqual(eventDay('احتفلنا امس', sent), { date: '2026-12-15', from: 'text' });
  assert.deepEqual(eventDay('احتفلنا البارحة', sent), { date: '2026-12-15', from: 'text' });
  assert.deepEqual(eventDay('the day before yesterday', sent), { date: '2026-12-14', from: 'text' });
  assert.deepEqual(eventDay('اول امس', sent), { date: '2026-12-14', from: 'text' });
  assert.deepEqual(eventDay('he graduated 3 days ago', sent), { date: '2026-12-13', from: 'text' });
  assert.deepEqual(eventDay('تخرج قبل يومين', sent), { date: '2026-12-14', from: 'text' });
  assert.deepEqual(eventDay('Ahmed\'s birthday on 15 December 2026', sent), { date: '2026-12-15', from: 'text' });
  assert.deepEqual(eventDay('born on December 2', sent), { date: '2026-12-02', from: 'text' });
  assert.deepEqual(eventDay('ولد يوم 10 ديسمبر', sent), { date: '2026-12-10', from: 'text' });
  assert.deepEqual(eventDay('married on 20/11/2026', sent), { date: '2026-11-20', from: 'text' });
  assert.deepEqual(eventDay('graduated 28 December', sent), { date: '2025-12-28', from: 'text' }, 'a day still ahead this year was last year\'s');
  assert.deepEqual(eventDay('Mabrook Sara!', sent), { date: sent, from: 'message' });
  assert.deepEqual(eventDay('on 31/02/2026', sent), { date: sent, from: 'message' }, 'an impossible date is no date');
  assert.deepEqual(eventDay('on 20/12/2026', sent), { date: sent, from: 'message' }, 'a day after the message cannot be the day it happened');
});

const tree = [
  { id: 1, name: 'Ahmed Ali', userId: 10 }, { id: 2, name: 'Sara', userId: 11 }, { id: 3, name: 'أحمد', userId: null },
  { id: 4, name: 'Omar Khalid' }, { id: 5, name: 'Omar Saleh' }, { id: 6, name: 'Al' },
];

test('people: matched by full name, or a first name no one else shares, in the order they appear', () => {
  assert.deepEqual(namedPeople('We celebrated Ahmed\'s birthday with Sara', tree), [1, 2]);
  assert.deepEqual(namedPeople('Sara and Ahmed Ali', tree), [2, 1]);
  assert.deepEqual(namedPeople('احتفلنا بعيد ميلاد أحمد', tree), [3], 'Arabic name, hamza forms unified');
  assert.deepEqual(namedPeople('هدية لأحمد', tree), [3], 'a joined "for" (ل) is not part of the name');
  assert.deepEqual(namedPeople('Omar graduated', tree), [], 'two Omars: a first name alone names nobody');
  assert.deepEqual(namedPeople('Omar Saleh graduated', tree), [5]);
  assert.deepEqual(namedPeople('Also Khalil came', tree), [], 'a two-letter name is never matched on its own');
  assert.deepEqual(namedPeople('Kareem graduated', tree), [], 'a name the tree does not hold names nobody');
});

test('the writer took part only when they say "we"', () => {
  assert.equal(writerTookPart('We celebrated Ahmed\'s birthday'), true);
  assert.equal(writerTookPart('احتفلنا بعيد ميلاد أحمد'), true);
  assert.equal(writerTookPart('Ahmed celebrated his birthday'), false);
});

test('title: the event and the name, in the message\'s language; no name, no made-up title', () => {
  assert.equal(memoryTitle('birthday', 'Ahmed', 'We celebrated Ahmed\'s birthday'), 'Ahmed\u2019s birthday');
  assert.equal(memoryTitle('birthday', 'أحمد', 'احتفلنا بعيد ميلاد أحمد'), 'عيد ميلاد أحمد');
  assert.equal(memoryTitle('marriage', 'Sara', 'Sara got engaged!'), 'Sara\u2019s engagement');
  assert.equal(memoryTitle('marriage', 'سارة', 'تمت خطوبة سارة'), 'خطوبة سارة');
  assert.equal(memoryTitle('graduation', 'Sara', 'Sara graduated'), 'Sara\u2019s graduation');
  assert.equal(memoryTitle('family_news', null, 'Lovely family gathering at grandma\'s'), 'Family gathering');
  assert.equal(memoryTitle('graduation', null, 'Someone graduated'), null);
  assert.equal(memoryTitle(null, 'Sara', 'hello Sara'), null);
});

const shape = (o: Partial<EventShape>): EventShape => ({ category: 'birthday', date: '2026-12-15', people: [], primary: null, text: '', ...o });

test('same event: same kind, close in time, same person; two children\'s birthdays on one day stay two', () => {
  assert.equal(sameEvent(shape({ primary: 1, people: [1] }), shape({ primary: 1, people: [1, 2], date: '2026-12-16' })), true);
  assert.equal(sameEvent(shape({ primary: 1 }), shape({ primary: 2 })), false, 'another person');
  assert.equal(sameEvent(shape({ primary: 1 }), shape({ primary: 1, category: 'graduation' })), false, 'another kind of event');
  assert.equal(sameEvent(shape({ primary: 1 }), shape({ primary: 1, date: '2026-12-25' })), false, 'too far apart for a birthday');
  assert.equal(sameEvent(shape({ category: 'travel', primary: 1 }), shape({ category: 'travel', primary: 1, date: '2026-12-22' })), true, 'a trip lasts longer');
  assert.equal(sameEvent(shape({ primary: 1, people: [1] }), shape({ people: [1, 2] })), true, 'the second telling names the same person among others');
  assert.equal(sameEvent(shape({ text: 'graduation party at the university hall for the class' }), shape({ text: 'photos from the graduation party at the university hall' })), true, 'no names: much the same words');
  assert.equal(sameEvent(shape({ text: 'graduation party at the university hall' }), shape({ text: 'a lovely dinner with grandma' })), false);
  assert.equal(sameEvent(shape({ category: null }), shape({ category: null })), false, 'no kind, no merge');
});

test('agent: birthdays are a kind of event now, and need more than "happy birthday" alone', () => {
  assert.equal(assess('We celebrated Ahmed\'s birthday yesterday with the whole family. Here are the pictures').category, 'birthday');
  assert.equal(assess('We celebrated Ahmed\'s birthday yesterday with the whole family. Here are the pictures').verdict, 'archived');
  assert.equal(assess('احتفلنا أمس بعيد ميلاد أحمد مع العائلة كلها').verdict, 'archived');
  assert.notEqual(assess('happy birthday Ahmed').verdict, 'archived');
});

test('agent: a day written out counts as a date, so a plan with one is detected; ordinary chat stays quiet', () => {
  for (const plan of [
    'We will celebrate Ahmed\'s graduation on 30 December',
    'Ahmed\'s graduation party is on 30th of December, everyone is invited',
    'Ahmed\'s graduation party on December 30th',
    'سنحتفل بتخرج أحمد يوم 30 ديسمبر',
    'Happy birthday Sara, see you on 5 May',
  ]) {
    const r = assess(plan);
    assert.equal(r.verdict, 'archived', plan);
    assert.ok(r.signals.includes('+تاريخ'), `${plan}: the written date is a signal`);
  }
  // Without a keyword nothing is kept, with one but no date the score stays under the threshold, and "may" the verb is not May.
  assert.equal(assess('I have 30 December in my diary').verdict, 'rejected');
  assert.equal(assess('we have 30 people for the birthday').verdict, 'skipped');
  assert.equal(assess('my birthday is in may 2 times').verdict, 'skipped');
  assert.ok(!assess('these 5 may be late for the birthday party').signals.includes('+تاريخ'));
  assert.equal(assess('happy birthday').verdict, 'skipped');
});

test('plans: the day a plan is for, only when the text says it', async () => {
  const { plannedDay } = await import('./memory.ts');
  const sent = '2026-12-16';
  assert.equal(plannedDay('We are celebrating Ahmed\'s birthday tomorrow', sent), '2026-12-17');
  assert.equal(plannedDay('بنحتفل بكرة بعيد ميلاد أحمد', sent), '2026-12-17');
  assert.equal(plannedDay('بعد بكرة العرس', sent), '2026-12-18');
  assert.equal(plannedDay('the wedding is in 3 days', sent), '2026-12-19');
  assert.equal(plannedDay('party tonight', sent), sent);
  assert.equal(plannedDay('graduation on 20/12/2026', sent), '2026-12-20');
  assert.equal(plannedDay('Sara graduates on 10 January', sent), '2027-01-10', 'a day already gone this year is next year\'s');
  assert.equal(plannedDay('Sara will graduate next month', sent), null, 'a vague plan gets no made-up day');
});

test('family: parents, children, siblings and spouses come only from links a person set; loops are refused', async () => {
  const { familyOf, makesLoop } = await import('./memory.ts');
  const links = [
    { person: 3, related: 1, kind: 'parent' as const }, { person: 3, related: 2, kind: 'parent' as const },
    { person: 4, related: 1, kind: 'parent' as const }, { person: 1, related: 2, kind: 'spouse' as const },
  ];
  assert.deepEqual(familyOf(3, links), { parents: [1, 2], children: [], siblings: [4], spouses: [] });
  assert.deepEqual(familyOf(1, links), { parents: [], children: [3, 4], siblings: [], spouses: [2] });
  assert.deepEqual(familyOf(9, links), { parents: [], children: [], siblings: [], spouses: [] });
  assert.equal(makesLoop(1, 3, links), true, 'a child cannot become its parent\'s parent');
  assert.equal(makesLoop(3, 3, links), true);
  assert.equal(makesLoop(4, 2, links), false);
});

test('questions: whose event, else which day; never both, never with nobody to choose', async () => {
  const { questionFor } = await import('./memory.ts');
  assert.equal(questionFor('birthday', null, 3, 'past', 'text'), 'who');
  assert.equal(questionFor('birthday', null, 0, 'past', 'message'), 'when', 'an empty tree has nobody to choose: ask the day instead');
  assert.equal(questionFor('birthday', 1, 3, 'past', 'message'), 'when');
  assert.equal(questionFor('birthday', 1, 3, 'past', 'text'), null);
  assert.equal(questionFor('travel', null, 3, 'unknown', 'message'), null, 'a trip is not about one person, and an announcement keeps its send day');
});
