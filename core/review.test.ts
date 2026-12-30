import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, dayWindow, decideReview, isValidTimeZone, localDay, type DayCounts } from './review.ts';

const c = (o: Partial<DayCounts> = {}): DayCounts => ({ messages: 0, images: 0, videos: 0, voice: 0, replies: 0, flagged: 0, ...o });
const week = (n: number, o: Partial<DayCounts>) => Array.from({ length: n }, () => c(o));

// ---- the circle's own local day ---------------------------------------------------------

test('the local day follows the circle timezone, not the server clock', () => {
  const t = Date.parse('2026-12-29T21:30:00Z');             // 01:30 on the 30th in the Gulf, 16:30 on the 29th in New York
  assert.equal(localDay(t, 'Asia/Dubai'), '2026-12-30');
  assert.equal(localDay(t, 'America/New_York'), '2026-12-29');
  assert.equal(localDay(t, 'UTC'), '2026-12-29');
});

test('a day window runs from local midnight to the next local midnight, in UTC', () => {
  const w = dayWindow('2026-12-29', 'Asia/Dubai');
  assert.equal(new Date(w.startMs).toISOString(), '2026-12-28T20:00:00.000Z');
  assert.equal(new Date(w.endMs).toISOString(), '2026-12-29T20:00:00.000Z');
  const ny = dayWindow('2026-12-29', 'America/New_York');
  assert.equal(new Date(ny.startMs).toISOString(), '2026-12-29T05:00:00.000Z');
});

test('a day with a clock change is 23 or 25 hours long', () => {
  const spring = dayWindow('2026-03-08', 'America/New_York');   // clocks go forward
  assert.equal((spring.endMs - spring.startMs) / 3600_000, 23);
  const autumn = dayWindow('2026-11-01', 'America/New_York');   // clocks go back
  assert.equal((autumn.endMs - autumn.startMs) / 3600_000, 25);
});

test('days add across months and years', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('a timezone is valid only when the runtime knows it', () => {
  assert.equal(isValidTimeZone('Asia/Dubai'), true);
  assert.equal(isValidTimeZone('Mars/Olympus'), false);
  assert.equal(isValidTimeZone(''), false);
  assert.equal(isValidTimeZone(null), false);
});

// ---- whether a day is worth a review ------------------------------------------------------

test('an empty day is never reviewed', () => {
  assert.deepEqual(decideReview(c(), week(14, { messages: 100 })), { review: false, reason: 'empty' });
});

test('a day with a flagged message is reviewed, whatever the numbers', () => {
  assert.deepEqual(decideReview(c({ messages: 12, flagged: 1 }), week(14, { messages: 100 })), { review: true, reason: 'flagged' });
});

test('an ordinary day with no flag is closed without a review', () => {
  assert.deepEqual(decideReview(c({ messages: 110, images: 4 }), week(14, { messages: 100, images: 4 })), { review: false, reason: 'quiet' });
});

test('a day far above this circle\'s own normal is reviewed even with no flag', () => {
  assert.deepEqual(decideReview(c({ messages: 300 }), week(14, { messages: 100 })), { review: true, reason: 'unusual' });
  // the same 300 is normal for a circle that always writes that much
  assert.deepEqual(decideReview(c({ messages: 300 }), week(14, { messages: 280 })), { review: false, reason: 'quiet' });
});

test('many photos or videos or voice notes make a day unusual too', () => {
  assert.equal(decideReview(c({ messages: 20, images: 40 }), week(14, { messages: 20, images: 2 })).reason, 'unusual');
  assert.equal(decideReview(c({ messages: 20, videos: 6 }), week(14, { messages: 20, videos: 1 })).reason, 'unusual');
  assert.equal(decideReview(c({ messages: 20, voice: 12 }), week(14, { messages: 20, voice: 1 })).reason, 'unusual');
});

test('a small jump is not news: the numbers must also pass a small floor', () => {
  // 6 messages against a normal of 2 is three times the normal, but nobody would call it a busy day
  assert.deepEqual(decideReview(c({ messages: 6 }), week(14, { messages: 2 })), { review: false, reason: 'quiet' });
  assert.equal(decideReview(c({ messages: 1, images: 3 }), week(14, { messages: 1, images: 0 })).review, false);
});

test('a circle with under a week of history is reviewed when it is busy enough, until it has a normal', () => {
  assert.deepEqual(decideReview(c({ messages: 10 }), week(3, { messages: 10 })), { review: true, reason: 'cold_start' });
  assert.deepEqual(decideReview(c({ messages: 9 }), week(3, { messages: 10 })), { review: false, reason: 'quiet' });
  assert.deepEqual(decideReview(c({ messages: 10 }), []), { review: true, reason: 'cold_start' });
});

test('seven days of history are enough to have a normal', () => {
  assert.equal(decideReview(c({ messages: 12 }), week(7, { messages: 12 })).reason, 'quiet');
});

// ---- the circle's normal moves, and so does how much it swings --------------------------------------

const series = (key: keyof DayCounts, xs: number[]): DayCounts[] => xs.map(v => c({ [key]: v } as Partial<DayCounts>));
const SWINGING = [50, 300, 100, 250, 80, 320, 60, 280, 90, 310, 70, 290, 110, 260];   // a circle that is busy one day and quiet the next

test('a circle that swings widely is not alarmed by a day inside its swings', () => {
  assert.deepEqual(decideReview(c({ messages: 400 }), series('messages', SWINGING)), { review: false, reason: 'quiet' });
  assert.equal(decideReview(c({ messages: 1200 }), series('messages', SWINGING)).reason, 'unusual');
});

test('one huge day in the past does not hide the days after it', () => {
  const withWedding = [100, 100, 100, 800, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100];
  assert.equal(decideReview(c({ messages: 300 }), series('messages', withWedding)).reason, 'unusual');
});

test('the normal follows a circle into a busy season', () => {
  const ramadan = Array.from({ length: 14 }, (_, i) => 900 + (i % 3) * 50);
  assert.equal(decideReview(c({ messages: 1000 }), series('messages', ramadan)).reason, 'quiet');
});
