process.env.THIKRA_DEV = '1';
// QA #30: "Delete chat" as in WhatsApp: gone from my list (cleared for me only), back with the next message.
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as pjoin } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(pjoin(tmpdir(), 'thikra-blobs-'));

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { app } = await import('./index.ts');
const { run } = await import('./db.ts');

const post = (path: string, body: unknown, cookie = '') => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
async function user(phone: string, name: string) {
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  const cookie = (await post('/api/auth/verify', { phone, code: devCode, name })).headers.get('set-cookie')!.split(';')[0];
  const me = await (await app.request('/api/me', { headers: { cookie } })).json() as any;
  return { id: me.id as number, cookie };
}
const a = await user('+966550000201', 'Amal'), b = await user('+966550000202', 'Badr');
const chat = Number(run("INSERT INTO circles (name, owner_id, invite_code, kind) VALUES ('', ?, 'dc1', 'direct')", a.id).lastInsertRowid);
for (const u of [a, b]) run("INSERT INTO circle_members (circle_id, user_id, role) VALUES (?, ?, 'member')", chat, u.id);
const group = Number(run("INSERT INTO circles (name, owner_id, invite_code, kind) VALUES ('G', ?, 'dc2', 'group')", a.id).lastInsertRowid);
run("INSERT INTO circle_members (circle_id, user_id, role) VALUES (?, ?, 'owner')", group, a.id);

const ids = async (u: { cookie: string }) => ((await (await app.request('/api/circles', { headers: { cookie: u.cookie } })).json()) as Array<{ id: number }>).map(c => c.id);
const say = (u: { cookie: string }, body: string) => post(`/api/circles/${chat}/messages`, { body, client_msg_id: `m${Math.random()}` }, u.cookie);

test('deleted: out of my list and its messages gone for me, the other person keeps both', async () => {
  await say(a, 'one'); await say(b, 'two');
  assert.equal((await post(`/api/circles/${chat}/delete-chat`, {}, a.cookie)).status, 200);
  assert.ok(!(await ids(a)).includes(chat));
  assert.ok((await ids(b)).includes(chat));
  const mine = await (await app.request(`/api/circles/${chat}/messages`, { headers: { cookie: a.cookie } })).json() as unknown[];
  const theirs = await (await app.request(`/api/circles/${chat}/messages`, { headers: { cookie: b.cookie } })).json() as unknown[];
  assert.equal(mine.length, 0);
  assert.equal(theirs.length, 2);
});

test('the next message brings it back, with only that message in it', async () => {
  await say(b, 'three');
  assert.ok((await ids(a)).includes(chat));
  const mine = await (await app.request(`/api/circles/${chat}/messages`, { headers: { cookie: a.cookie } })).json() as Array<{ body: string }>;
  assert.deepEqual(mine.map(m => m.body), ['three']);
});

test('a group is left, not deleted, from here', async () => {
  assert.equal((await post(`/api/circles/${group}/delete-chat`, {}, a.cookie)).status, 409);
});
