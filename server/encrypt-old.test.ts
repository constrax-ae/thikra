// Chats made before encryption was on switch to it in place (server/lib/encrypt-old.ts): one-to-one chats and ordinary groups only, one way, with a notice.
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_BACKUP = '0';
process.env.THIKRA_E2EE = '1';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-blobs-'));

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { one, run } = await import('./db.ts');
const { directChat } = await import('./lib/circles.ts');
const { insertMessage } = await import('./lib/helpers.ts');
const { oldChats, encryptOldChat, encryptOldChats } = await import('./lib/encrypt-old.ts');

const user = (n: number) => Number(run("INSERT INTO users (phone, name) VALUES (?, ?)", `+96650077${String(n).padStart(4, '0')}`, `P${n}`).lastInsertRowid);
const group = (kind: 'group' | 'circle', owner: number, others: number[]) => {
  const id = Number(run("INSERT INTO circles (name, owner_id, invite_code, kind, region) VALUES ('G', ?, ?, ?, 'me')", owner, `code${owner}${kind}${others.join('')}`, kind).lastInsertRowid);
  [owner, ...others].forEach((u, i) => run('INSERT INTO circle_members (circle_id, user_id, role) VALUES (?, ?, ?)', id, u, i === 0 ? 'owner' : 'member'));
  return id;
};
const enc = (id: number) => ({ ...one('SELECT encrypted, e2ee_epoch AS e FROM circles WHERE id = ?', id) }) as { encrypted: number; e: number };

const [a, b, c, d, e] = [1, 2, 3, 4, 5].map(user);
const plainDirect = directChat(a, b).id;
insertMessage({ circleId: plainDirect, userId: a, kind: 'text', body: 'written before encryption' });
const plainGroup = group('group', a, [b, c]);
const family = group('circle', a, [b]);
const pairBoth = directChat(c, d).id;
directChat(c, d, true);                          // these two already have an encrypted chat
const sealedPair = directChat(a, e).id;
run("INSERT INTO sealed_messages (circle_id, author_id, recipient_id, body, unlock_at, status, sealed_on, kind) VALUES (?, ?, ?, 'later', datetime('now', '+1 year'), 'sealed', datetime('now'), 'text')", family, a, e);

test('the list says which chats can switch, and why the others stay', () => {
  const list = new Map(oldChats().map(x => [x.id, x.skip]));
  assert.equal(list.get(plainDirect), null);
  assert.equal(list.get(plainGroup), null);
  assert.equal(list.has(family), false, 'a family circle is never offered');
  assert.equal(list.get(pairBoth), 'has_encrypted_pair');
  assert.equal(list.get(sealedPair), 'sealed_waiting', 'a sealed letter for this pair still opens into their chat');
});

test('switching: encrypted from now on, keys not started, a notice, old messages kept, readable text refused', () => {
  assert.equal(encryptOldChat(plainDirect), true);
  assert.deepEqual(enc(plainDirect), { encrypted: 1, e: 0 });
  const note = one("SELECT body FROM messages WHERE circle_id = ? AND kind = 'system' ORDER BY id DESC LIMIT 1", plainDirect)!.body as string;
  assert.equal(note, 'sys:{"k":"encrypted","a":{}}');
  assert.equal(one("SELECT body FROM messages WHERE circle_id = ? AND kind = 'text'", plainDirect)!.body, 'written before encryption');
  assert.throws(() => insertMessage({ circleId: plainDirect, userId: a, kind: 'text', body: 'readable now?' }), /encrypted_chat/);
  assert.equal(directChat(a, b, true).id, plainDirect, 'opening the pair as encrypted finds the same chat, not a second one');
  assert.equal(encryptOldChat(plainDirect), false, 'only once');
});

test('everything else that may switch does; the rest stays readable', () => {
  const r = encryptOldChats();
  assert.deepEqual(r.switched, [plainGroup]);
  assert.deepEqual(r.left.map(x => x.id).sort(), [pairBoth, sealedPair].sort());
  assert.equal(enc(family).encrypted, 0);
  assert.equal(enc(pairBoth).encrypted, 0);
  assert.equal(encryptOldChat(family), false);
});

test('nothing switches on a server with encryption off', () => {
  const f = user(9);
  const id = directChat(a, f).id;
  process.env.THIKRA_E2EE = '0';
  try { assert.equal(encryptOldChat(id), false); assert.deepEqual(encryptOldChats().switched, []); }
  finally { process.env.THIKRA_E2EE = '1'; }
  assert.equal(enc(id).encrypted, 0);
});

test('chats the owner listed stay readable for now', () => {
  const g = user(10), h = user(11);
  const keep = directChat(g, h).id, go = directChat(g, a).id;
  const r = encryptOldChats([keep]);
  assert.ok(r.switched.includes(go));
  assert.ok(r.left.some(x => x.id === keep && x.why === 'kept'));
  assert.equal(enc(keep).encrypted, 0);
});
