// A chat that switched to encryption keeps its readable messages from before. Reactions made since (encrypted) show on them, and a reply quotes their words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainWithLedger } from './e2ee-device/engine.ts';
import { emptyLedger, render } from './e2ee-device/view.ts';
import type { Message } from './chat-types.ts';

const old = { id: 7, seq: 3, rev: 1, userId: 1, kind: 'text', body: 'written before', reactions: [{ u: 2, e: '👍' }, { u: 3, e: '😂' }] } as unknown as Message;

test('an encrypted reaction shows on a message from before the switch; the newer one per person wins; null takes it away', () => {
  const led = emptyLedger();
  led.react['7'] = { '2': { e: '❤️', s: 10, rv: 5 }, '3': { e: null, s: 11, rv: 6 }, '4': { e: '🙏', s: 12, rv: 7 } };
  const m = plainWithLedger(old, led);
  assert.deepEqual([...(m.reactions ?? [])].sort((a, b) => a.u - b.u), [{ u: 2, e: '❤️' }, { u: 4, e: '🙏' }]);
  assert.equal(m.rev, 7, 'the screen redraws it');
  assert.equal(m.body, 'written before');
});

test('nothing changes for a message no reaction is about, for an encrypted row, a notice or a deleted message', () => {
  const led = emptyLedger();
  assert.equal(plainWithLedger(old, led), old);
  led.react['7'] = { '2': { e: '❤️', s: 10, rv: 5 } };
  for (const m of [{ ...old, encKind: 'text' }, { ...old, kind: 'system' }, { ...old, deleted: 1 }] as unknown as Message[]) assert.equal(plainWithLedger(m, led), m);
});

test('a reply quotes a message from before the switch with the words the server has for it', () => {
  const row = { id: 9, seq: 4, userId: 2, createdAt: '2026-12-16 10:00:00', replyToId: 7, replyTo: { id: 7, author: 'A', kind: 'text', deleted: false, card: null, text: 'written before' } };
  const m = render(row, { t: 'text', text: 'my answer', from: 'u2.d1' } as any, emptyLedger(), undefined);
  assert.equal(m.replyTo?.text, 'written before');
  const enc = render({ ...row, replyTo: { ...row.replyTo, text: '' } }, { t: 'text', text: 'x', from: 'u2.d1' } as any, emptyLedger(), { text: 'from the device', card: null });
  assert.equal(enc.replyTo?.text, 'from the device', 'an encrypted message is quoted from this device');
});
