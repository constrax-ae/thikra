import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucket, firstView, fromDevice, snoozeTimes, type ServerReminder } from './src/reminderViews.ts';

const now = new Date(2026, 11, 21, 15, 0).getTime();
const at = (h: number, d = 21) => new Date(2026, 11, d, h, 0).toISOString();
const r = (id: number, o: Partial<ServerReminder>): ServerReminder => ({ id, title: `r${id}`, notes: null, dueAt: at(18), repeat: null, state: 'scheduled',
  snoozedUntil: null, source: 'manual', circleId: null, messageId: null, ...o });

test('reminders sort into overdue, today, upcoming, suggestions and done; dismissed ones are gone', () => {
  const b = bucket([
    r(1, { dueAt: at(20) }), r(2, { dueAt: at(9) }), r(3, { dueAt: at(9, 22) }), r(4, { dueAt: at(17) }),
    r(5, { state: 'suggested', dueAt: at(19, 26) }), r(6, { state: 'done' }), r(7, { state: 'dismissed' }),
    r(8, { dueAt: at(9), snoozedUntil: at(16) }),   // overdue, but snoozed to later today
  ], now);
  assert.deepEqual(b.overdue.map(x => x.id), [2]);
  assert.deepEqual(b.today.map(x => x.id), [8, 4, 1], 'soonest first');
  assert.deepEqual(b.upcoming.map(x => x.id), [3]);
  assert.deepEqual(b.suggested.map(x => x.id), [5]);
  assert.deepEqual(b.done.map(x => x.id), [6]);
  assert.equal(firstView(b), 'overdue');
  assert.equal(firstView(bucket([r(5, { state: 'suggested' })], now)), 'suggested');
  assert.equal(firstView(bucket([], now)), 'today');
});

test('a device reminder takes the server shape, named by its chat, and never carries words of the message', () => {
  const d = fromDevice({ id: '3:44', circleId: 3, messageId: 44, chat: 'QA Beta', at: now, created: now - 1000 });
  assert.equal(d.device, true);
  assert.equal(d.title, 'QA Beta');
  assert.equal(Date.parse(d.dueAt), now);
  assert.equal(d.circleId, 3); assert.equal(d.messageId, 44);
});

test('snooze: an hour from now, or tomorrow at 9', () => {
  const s = snoozeTimes(new Date(now));
  assert.equal(s.h1, now + 3600_000);
  assert.equal(new Date(s.tomorrow).getHours(), 9);
  assert.equal(new Date(s.tomorrow).getDate(), 22);
});
