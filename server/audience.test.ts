process.env.THIKRA_DEV = '1';
// WhatsApp parity, privacy: who sees your photo and about line, and who may add you to groups.

process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_BACKUP = '0';

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-aud-'));

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { app } = await import('./index.ts');

const call = async (cookie: string, path: string, method = 'GET', body?: unknown) => {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => ({})) as any };
};
const upload = async (cookie: string, path: string, blob: Blob) => {
  const form = new FormData();
  form.append('file', blob, 'w.png');
  const res = await app.request(path, { method: 'POST', headers: { cookie }, body: form });
  return { status: res.status, json: await res.json().catch(() => ({})) as any };
};
const PNG = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' });

let n = 0;
async function person(name: string) {
  const phone = `+96657${String(Date.now() % 100000).padStart(5, '0')}${String(n++).padStart(2, '0')}`;
  const post = (p: string, b: unknown) => app.request(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  const res = await post('/api/auth/verify', { phone, code: devCode, name });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  return { cookie, name, phone, id: (await call(cookie, '/api/me')).json.id as number };
}
/** A group both of them are in, so one can send and the other can count. */
async function pair() {
  const a = await person('ناصر'), b = await person('سارة');
  const id = (await call(a.cookie, '/api/circles', 'POST', { name: 'الشلة', kind: 'group' })).json.id as number;
  const code = (await call(a.cookie, `/api/circles/${id}`)).json.inviteCode as string;
  await call(b.cookie, '/api/circles/join', 'POST', { code });
  return { a, b, id };
}

type P = Awaited<ReturnType<typeof person>>;
/** a and b share an ordinary group; with `kind: 'circle'` they share a family circle. */
async function share(a: P, b: P, kind: 'group' | 'circle') {
  const id = (await call(a.cookie, '/api/circles', 'POST', { name: 'معاً', kind })).json.id as number;
  const code = (await call(a.cookie, `/api/circles/${id}`)).json.inviteCode as string;
  assert.equal((await call(b.cookie, '/api/circles/join', 'POST', { code })).status, 200);
  return id;
}
const set = (p: P, body: object) => call(p.cookie, '/api/me', 'PATCH', body);
const photo = async (viewer: P, of: P) => (await app.request(`/api/users/${of.id}/avatar`, { headers: { cookie: viewer.cookie } })).status;

test('everything starts open to everyone, and an unknown value changes nothing', async () => {
  const a = await person('ناصر');
  const me = (await call(a.cookie, '/api/me')).json;
  assert.deepEqual([me.photo_privacy, me.about_privacy, me.group_add_privacy], ['everyone', 'everyone', 'everyone']);
  assert.equal((await set(a, { photo_privacy: 'friends' })).json.photo_privacy, 'everyone');
  assert.equal((await set(a, { photo_privacy: 'family' })).json.photo_privacy, 'family');
  assert.equal((await call(a.cookie, '/api/me')).json.photo_privacy, 'family', 'and it is remembered');
});

test('a photo and about line are seen only by whom their owner chose, on every screen that shows them', async () => {
  const a = await person('ناصر'), friend = await person('سارة'), family = await person('ليلى');
  const gid = await share(a, friend, 'group'), cid = await share(a, family, 'circle');
  assert.equal((await upload(a.cookie, '/api/me/avatar', PNG)).status, 200);
  await set(a, { about: 'في العمل' });
  const direct = (await call(friend.cookie, '/api/direct', 'POST', { phone: a.phone })).json.id;

  const seenBy = async (v: P, circle: number) => {
    const m = (await call(v.cookie, `/api/circles/${circle}`)).json.members.find((x: any) => x.id === a.id);
    const listed = (await call(v.cookie, '/api/people')).json.find((x: any) => x.id === a.id);
    return { file: await photo(v, a), member: !!m.avatarAt, people: !!listed.avatarAt, about: m.about };
  };
  const open = { file: 200, member: true, people: true, about: 'في العمل' }, closed = { file: 404, member: false, people: false, about: null };
  assert.deepEqual([await seenBy(friend, gid), await seenBy(family, cid)], [open, open]);

  await set(a, { photo_privacy: 'family', about_privacy: 'family' });
  assert.deepEqual([await seenBy(friend, gid), await seenBy(family, cid)], [closed, open]);
  const row = (await call(friend.cookie, '/api/circles')).json.find((c: any) => c.id === direct);
  assert.equal(row.peerAvatarAt, null, 'nor in the chat list');
  const found = (await call(friend.cookie, '/api/contacts/lookup', 'POST', { phones: [a.phone] })).json.contacts[0];
  assert.deepEqual([found.onTamtim, found.avatarAt], [true, null], 'nor when looked up by number');
  const again = (await call(friend.cookie, '/api/direct', 'POST', { phone: a.phone })).json.user;
  assert.deepEqual([again.avatarAt, again.about], [null, null], 'nor when a chat is started');

  await set(a, { photo_privacy: 'nobody', about_privacy: 'nobody' });
  assert.deepEqual([await seenBy(friend, gid), await seenBy(family, cid)], [closed, closed]);
  assert.equal(await photo(a, a), 200, 'always your own');
  assert.equal((await call(a.cookie, `/api/circles/${cid}`)).json.members.find((x: any) => x.id === a.id).about, 'في العمل');
});

test('someone who limits who may add them gets an invitation instead of being put in the group', async () => {
  const a = await person('ناصر'), friend = await person('سارة'), family = await person('ليلى');
  await share(a, friend, 'group'); await share(a, family, 'circle');
  const add = async (by: P) => {
    const id = (await call(by.cookie, '/api/circles', 'POST', { name: 'جديدة', kind: 'group' })).json.id;
    const r = (await call(by.cookie, `/api/circles/${id}/members`, 'POST', { userIds: [a.id] })).json;
    return [r.added.length, r.invited.length];
  };
  assert.deepEqual(await add(friend), [1, 0]);
  await set(a, { group_add_privacy: 'family' });
  assert.deepEqual([await add(friend), await add(family)], [[0, 1], [1, 0]]);
  await set(a, { group_add_privacy: 'nobody' });
  assert.deepEqual([await add(friend), await add(family)], [[0, 1], [0, 1]]);
});

test('the chat list says how far my own last message got: sent, delivered, read, and read only if both share it', async () => {
  const a = await person('ناصر'), b = await person('سارة');
  const id = await share(a, b, 'group');
  const row = async (p: P) => (await call(p.cookie, '/api/circles')).json.find((c: any) => c.id === id);
  assert.equal((await row(a)).lastTick, null, 'nothing of mine yet');
  const mid = (await call(a.cookie, `/api/circles/${id}/messages`, 'POST', { body: 'مرحبا', client_msg_id: `t${n++}` })).json.id;
  assert.equal((await row(a)).lastTick, 'sent');
  assert.equal((await row(b)).lastTick, null, 'someone else’s message has no ticks');
  const seq = (await call(b.cookie, `/api/circles/${id}/messages?after_seq=0`)).json.find((m: any) => m.id === mid).seq;
  await call(b.cookie, `/api/circles/${id}/read`, 'POST', { seq });
  assert.equal((await row(a)).lastTick, 'read');
  await set(b, { read_receipts: false });
  assert.equal((await row(a)).lastTick, 'delivered', 'b no longer shares it');
  await set(b, { read_receipts: true }); await set(a, { read_receipts: false });
  assert.equal((await row(a)).lastTick, 'delivered', 'and a who hides theirs sees nobody’s');
});

test('the groups two people share: only those both are in, never a locked one, and nothing for a stranger', async () => {
  const a = await person('ناصر'), b = await person('سارة'), stranger = await person('غريب');
  const gid = await share(a, b, 'group'), cid = await share(a, b, 'circle');
  await call(a.cookie, '/api/circles', 'POST', { name: 'لي وحدي', kind: 'group' });
  const common = async (v: P, o: P) => ((await call(v.cookie, `/api/users/${o.id}/common`)).json as any[]).map(x => x.id).sort();
  assert.deepEqual(await common(a, b), [gid, cid].sort());
  assert.deepEqual(await common(stranger, a), []);
  assert.deepEqual(await common(a, a), []);
  await call(a.cookie, `/api/circles/${gid}/prefs`, 'PATCH', { locked: true });
  assert.deepEqual(await common(a, b), [cid], 'a chat a locked is not shown to a');
  assert.deepEqual(await common(b, a), [gid, cid].sort(), 'b did not lock it');
});
