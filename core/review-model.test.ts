import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskPrivate, fitMessages, validateDecisions, type DayMessage, type ReviewContext } from './review-model.ts';

const m = (id: number, author: string, text: string, extra: Partial<DayMessage> = {}): DayMessage =>
  ({ id, userId: author === 'خالد' ? 2 : 3, author, text, kinds: [], flagged: false, at: '10:00', ...extra });
const MESSAGES: DayMessage[] = [
  m(10, 'سعد', 'صباح الخير'),
  m(11, 'خالد', 'رزقنا بمولود اليوم الحمدلله، سميناه عمر', { flagged: true }),
  m(12, 'سعد', 'ألف مبروك يا خالد'),
  m(13, 'خالد', '', { kinds: ['image'] }),
  m(14, 'سعد', 'السعر 250 درهم'),
];
const ctx = (over: Partial<ReviewContext> = {}): ReviewContext => ({
  day: '2026-12-29',
  messages: new Map(MESSAGES.map(x => [x.id, x])),
  members: new Set(['خالد', 'سعد', 'المالك']),
  entries: new Map([[5, { id: 5, category: 'travel' }]]),
  categories: new Set(['birth', 'travel', 'graduation']),
  ...over,
});
const good = { action: 'create', category: 'birth', title: 'مولود جديد لخالد', eventDate: '2026-12-29', people: ['خالد', 'عمر'], explanation: 'رزق خالد بمولود وسماه عمر', firstMessageId: 11, lastMessageId: 13, anchorMessageId: 11, mediaMessageIds: [13], confidence: 0.9, sensitivity: 'normal' };

test('a well-formed decision is accepted as it is', () => {
  const r = validateDecisions({ decisions: [good] }, ctx());
  assert.equal(r.accepted.length, 1);
  assert.deepEqual([r.held, r.rejected], [0, 0]);
  assert.equal(r.accepted[0].action, 'create');
  assert.deepEqual(r.accepted[0].mediaMessageIds, [13]);
});

test('an answer that is not the agreed shape yields nothing, and "none" is a normal answer', () => {
  assert.equal(validateDecisions('hello', ctx()).accepted.length, 0);
  assert.equal(validateDecisions({ decisions: 'x' }, ctx()).accepted.length, 0);
  const r = validateDecisions({ decisions: [{ action: 'none' }] }, ctx());
  assert.deepEqual([r.accepted.length, r.held, r.rejected], [0, 0, 0]);
});

test('messages that do not belong to this day or this circle are refused', () => {
  assert.equal(validateDecisions({ decisions: [{ ...good, firstMessageId: 999 }] }, ctx()).rejected, 1);
  assert.equal(validateDecisions({ decisions: [{ ...good, lastMessageId: 10 }] }, ctx()).rejected, 1, 'last before first');
  assert.equal(validateDecisions({ decisions: [{ ...good, anchorMessageId: 14 }] }, ctx()).rejected, 1, 'anchor outside the range');
  assert.deepEqual(validateDecisions({ decisions: [{ ...good, mediaMessageIds: [13, 999, 12] }] }, ctx()).accepted[0].mediaMessageIds, [13], 'only real messages with files');
});

test('an unknown type, an empty title or an empty explanation is refused', () => {
  assert.equal(validateDecisions({ decisions: [{ ...good, category: 'party' }] }, ctx()).rejected, 1);
  assert.equal(validateDecisions({ decisions: [{ ...good, title: '  ' }] }, ctx()).rejected, 1);
  assert.equal(validateDecisions({ decisions: [{ ...good, explanation: '' }] }, ctx()).rejected, 1);
});

test('a number the conversation never said is refused (nothing invented); a number it did say is fine', () => {
  assert.equal(validateDecisions({ decisions: [{ ...good, explanation: 'رزق خالد بمولود وزنه 3500 غرام' }] }, ctx()).rejected, 1);
  assert.equal(validateDecisions({ decisions: [{ ...good, firstMessageId: 11, lastMessageId: 14, explanation: 'تحدثوا عن سعر 250 درهم' }] }, ctx()).accepted.length, 1);
});

test('a person nobody mentioned is dropped from the people, the rest stay', () => {
  const r = validateDecisions({ decisions: [{ ...good, people: ['خالد', 'عمر', 'فهد'] }] }, ctx());
  assert.deepEqual(r.accepted[0].people, ['خالد', 'عمر']);
});

test('the event date: a date in the future or far in the past becomes the day itself', () => {
  assert.equal(validateDecisions({ decisions: [{ ...good, eventDate: '2027-01-05' }] }, ctx()).accepted[0].eventDate, '2026-12-29');
  assert.equal(validateDecisions({ decisions: [{ ...good, eventDate: '2020-01-01' }] }, ctx()).accepted[0].eventDate, '2026-12-29');
  assert.equal(validateDecisions({ decisions: [{ ...good, eventDate: '2026-12-28' }] }, ctx()).accepted[0].eventDate, '2026-12-28', 'yesterday is a fair event date');
  assert.equal(validateDecisions({ decisions: [{ ...good, eventDate: 'سبت' }] }, ctx()).accepted[0].eventDate, '2026-12-29');
});

test('low confidence or a sensitive subject is held, not written', () => {
  const r = validateDecisions({ decisions: [{ ...good, confidence: 0.3 }, { ...good, sensitivity: 'sensitive' }] }, ctx());
  assert.deepEqual([r.accepted.length, r.held], [0, 2]);
});

test('an update must name an event of this circle; it brings only an explanation and files', () => {
  const upd = { action: 'update', entryId: 5, explanation: 'وصلوا بالسلامة', firstMessageId: 12, lastMessageId: 13, mediaMessageIds: [13], confidence: 0.8, sensitivity: 'normal' };
  const r = validateDecisions({ decisions: [upd, { ...upd, entryId: 77 }] }, ctx());
  assert.equal(r.accepted.length, 1);
  assert.equal(r.accepted[0].entryId, 5);
  assert.equal(r.rejected, 1);
});

test('no more than ten decisions are taken from one answer, and long texts are cut', () => {
  const many = Array.from({ length: 15 }, () => good);
  assert.equal(validateDecisions({ decisions: many }, ctx()).accepted.length, 10);
  const long = validateDecisions({ decisions: [{ ...good, title: 'ع'.repeat(500), explanation: 'ب'.repeat(2000) }] }, ctx()).accepted[0];
  assert.ok(long.title.length <= 80 && long.explanation.length <= 400);
});

test('phone numbers and addresses are masked before anything leaves the server', () => {
  assert.equal(maskPrivate('كلمني على 0501234567 أو +971 50 123 4567'), 'كلمني على [رقم] أو [رقم]');
  assert.equal(maskPrivate('بريدي ali@example.com'), 'بريدي [بريد]');
  assert.equal(maskPrivate('ولدنا سنة 2026 والسعر 250'), 'ولدنا سنة 2026 والسعر 250', 'short numbers are left: they are the content');
});

test('a day too long to send is cut: chatter goes first, flagged and media lines stay', () => {
  const long: DayMessage[] = Array.from({ length: 400 }, (_, i) => m(1000 + i, 'سعد', i % 50 === 0 ? 'رزقنا بمولود اليوم الحمدلله وهذا خبر طويل جدا' : 'تمام', { flagged: i === 200 }));
  const fit = fitMessages(long, 3000);
  assert.ok(fit.messages.length < long.length && fit.truncated);
  assert.ok(fit.messages.some(x => x.flagged), 'the flagged line is kept');
  assert.ok(JSON.stringify(fit.messages).length <= 3600);
  assert.equal(fitMessages(MESSAGES, 100000).truncated, false);
});
