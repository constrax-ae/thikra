import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Message } from '../core/chat-types.ts';
import { chatText, fetchAll, messageText, stamp } from './src/exportChat.ts';

const w = { you: 'You', deleted: 'This message was deleted', photo: 'Photo', video: 'Video', voice: 'Voice message', file: 'Document',
  omitted: 'attachment not included', location: 'Location', contact: 'Contact', poll: 'Poll' };
const msg = (o: Partial<Message>): Message => ({ id: 1, seq: 1, userId: 2, author: 'Sara', kind: 'text', body: 'hi', transcript: null, hasAudio: 0,
  archiveStatus: '', score: null, category: null, reason: null, createdAt: '2026-12-21 09:05:00', deleted: 0, deletedBy: null, ...o });

test('a chat exports oldest first as "date, time - name: words", me as You, notices left out', () => {
  const text = chatText([
    msg({ id: 1, body: 'Dinner Friday?' }),
    msg({ id: 2, userId: 1, author: 'Ali', body: 'Yes, 7 PM' }),
    msg({ id: 3, kind: 'system', body: '{"t":"joined"}' }),
  ], 1, w);
  const lines = text.trimEnd().split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^\d\d\/12\/2026, \d\d:\d\d - Sara: Dinner Friday\?$/);
  assert.match(lines[1], / - You: Yes, 7 PM$/);
});

test('files are named, not included; deleted, voice, location, contact and poll read as words', () => {
  assert.equal(messageText(msg({ deleted: 1, body: 'secret' }), w), 'This message was deleted');
  assert.equal(messageText(msg({ body: 'look', attachments: [{ id: 9, kind: 'image', mime: 'image/jpeg', name: 'cake.jpg', size: 1, w: 1, h: 1, thumb: null }] }), w),
    '<Photo: cake.jpg, attachment not included>\nlook');
  assert.equal(messageText(msg({ kind: 'voice', body: '', transcript: 'call me' }), w), '<Voice message, attachment not included>\n"call me"');
  assert.equal(messageText(msg({ body: '', card: { type: 'location', lat: 25.2, lng: 55.3, accuracy: null, label: null } }), w), 'Location: https://maps.google.com/?q=25.2,55.3');
  assert.equal(messageText(msg({ body: 'Mum', card: { type: 'contact', name: 'Mum', phones: ['+971500000000'] } }), w), 'Contact: Mum (+971500000000)');
  assert.equal(messageText(msg({ body: 'Where?', poll: { multiple: false, closed: false, voters: 1, options: [{ id: 1, text: 'Home', voters: [2] }, { id: 2, text: 'Out', voters: [] }] } }), w),
    'Poll: Where?\n- Home (1)\n- Out (0)');
  assert.equal(messageText(msg({ undecryptable: true }), w), null);
  assert.equal(chatText([], 1, w), '');
});

test('the date stamp is day/month/year, 24-hour', () => {
  assert.equal(stamp(new Date(2026, 0, 5, 7, 3)), '05/01/2026, 07:03');
});

test('every page is fetched backwards until a short page, and joined oldest first', async () => {
  const seqs = Array.from({ length: 450 }, (_, i) => i + 1);
  const asked: string[] = [];
  const all = await fetchAll(async path => {
    asked.push(path);
    const before = Number(/before_seq=(\d+)/.exec(path)![1]);
    return seqs.filter(s => s < before).slice(-200).map(s => msg({ id: s, seq: s }));
  }, 7);
  assert.equal(asked.length, 3);
  assert.deepEqual(all.map(m => m.seq), seqs);
});

test('a message that disappeared, and a view-once photo or voice note, are left out of the export', () => {
  assert.equal(messageText(msg({ expired: true }), w), null);
  assert.equal(messageText(msg({ expiresAt: '2020-01-01 00:00:00' }), w), null);
  assert.equal(messageText(msg({ viewOnce: { openedBy: [] }, kind: 'voice', hasAudio: 1 }), w), null);
  assert.equal(messageText(msg({ expiresAt: '2999-01-01 00:00:00', body: 'still here' }), w), 'still here');
});
