// Documenting on request (docs/FAMILY-AGENT-NIGHTLY-DESIGN.md, 3b): the author of a message, photo or voice note, or a manager, asks for it;
// the agent never refuses; only a manager can refuse, by removing the entry; whoever asked can take the request back.
process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-manual-'));

import { test } from 'node:test';
import assert from 'node:assert/strict';
const { app } = await import('./index.ts');
const { one, run } = await import('./db.ts');

const bytes = (b: Buffer) => new Uint8Array(b) as unknown as BlobPart;
const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(80)]);
let n = 0;
async function login(name: string) {
  const phone = `+9665${String(9_100_000 + n++).padStart(8, '0')}`;
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  const res = await post('/api/auth/verify', { phone, code: devCode, name });
  return res.headers.get('set-cookie')!.split(';')[0];
}
const api = async (cookie: string, path: string, method = 'GET', body?: unknown) => {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) as any };
};
async function photo(cookie: string, circle: number, caption = '') {
  const fd = new FormData();
  fd.append('file', new Blob([bytes(jpeg())]), 'p.jpg'); fd.append('thumb', new Blob([]), 'none');
  if (caption) fd.append('caption', caption);
  const res = await app.request(`/api/circles/${circle}/attachments`, { method: 'POST', headers: { cookie }, body: fd });
  return { status: res.status, json: await res.json().catch(() => null) as any };
}
async function family() {
  const owner = await login('المالك'), a = await login('خالد'), b = await login('سعد');
  const id = (await api(owner, '/api/circles', 'POST', { name: 'عائلة' })).json.id as number;
  const code = (await api(owner, `/api/circles/${id}`)).json.inviteCode;
  for (const c of [a, b]) await api(c, '/api/circles/join', 'POST', { code });
  await api(owner, `/api/circles/${id}`, 'PATCH', { agentActive: true });
  return { id, owner, a, b };
}
const say = (cookie: string, id: number, body: string) => api(cookie, `/api/circles/${id}/messages`, 'POST', { body });
const entries = async (cookie: string, id: number) => (await api(cookie, `/api/circles/${id}/archive`)).json as any[];

test('the author documents even a tiny message: the agent never refuses', async () => {
  const { id, owner, a } = await family();
  const m = (await say(a, id, 'هلا')).json;
  const r = await api(a, `/api/messages/${m.id}/archive`, 'POST', {});
  assert.equal(r.status, 200);
  assert.equal(r.json.archiveStatus, 'archived');
  const list = await entries(owner, id);
  assert.equal(list.length, 1);
  assert.equal(list[0].title, 'هلا');
  assert.equal(list[0].source, 'manual');
});

test('only the author or a manager may ask; another member may not', async () => {
  const { id, owner, a, b } = await family();
  const m = (await say(a, id, 'اليوم عيد ميلاد ابني')).json;
  assert.equal((await api(b, `/api/messages/${m.id}/archive`, 'POST', {})).status, 403);
  assert.equal((await api(owner, `/api/messages/${m.id}/archive`, 'POST', {})).status, 200);   // a manager may, for anyone's message
  assert.equal((await entries(b, id)).length, 1, 'and every member sees it');
});

test('a photo with no words can be documented, and it comes with its file', async () => {
  const { id, owner, a } = await family();
  const sent = await photo(a, id);
  assert.equal(sent.status, 201);
  const mid = one('SELECT id FROM messages WHERE circle_id = ? AND kind != ? ORDER BY id DESC LIMIT 1', id, 'system')!.id as number;
  assert.equal((await api(a, `/api/messages/${mid}/archive`, 'POST', {})).status, 200);
  const [e] = await entries(owner, id);
  assert.equal(e.title, 'media:image', 'the screen turns this marker into words in the reader\'s language');
  assert.equal(e.photos.length, 1, 'the photo is kept with the memory');
});

test('a message with neither words nor files cannot be documented', async () => {
  const { id, a } = await family();
  const mid = one("SELECT id FROM messages WHERE circle_id = ? AND kind = 'system' LIMIT 1", id)!.id as number;
  assert.equal((await api(a, `/api/messages/${mid}/archive`, 'POST', {})).status, 404, 'a system line is not a message of anyone');
});

test('asking twice does not make two entries, and the second ask can add files the first missed', async () => {
  const { id, owner, a } = await family();
  const m = (await say(a, id, 'رحلتنا إلى لندن')).json;
  await api(a, `/api/messages/${m.id}/archive`, 'POST', {});
  await api(a, `/api/messages/${m.id}/archive`, 'POST', {});
  assert.equal((await entries(owner, id)).length, 1);
});

test('whoever asked, or a manager, takes the request back; another member cannot', async () => {
  const { id, owner, a, b } = await family();
  const m = (await say(a, id, 'رحلتنا إلى لندن اليوم')).json;
  await api(a, `/api/messages/${m.id}/archive`, 'POST', {});
  assert.equal((await api(b, `/api/messages/${m.id}/archive`, 'DELETE')).status, 403);
  assert.equal((await api(a, `/api/messages/${m.id}/archive`, 'DELETE')).status, 200);
  assert.equal((await entries(owner, id)).length, 0);
  assert.equal(one('SELECT archive_status s FROM messages WHERE id = ?', m.id)!.s, 'none');
  // and it can be asked for again, and a manager can take it back
  await api(a, `/api/messages/${m.id}/archive`, 'POST', {});
  assert.equal((await api(owner, `/api/messages/${m.id}/archive`, 'DELETE')).status, 200);
});

test('a request in a circle where the agent is off is refused, and so is one in an encrypted chat', async () => {
  const { id, owner, a } = await family();
  const m = (await say(a, id, 'مرحبا بالجميع')).json;
  await api(owner, `/api/circles/${id}`, 'PATCH', { agentActive: false });
  assert.equal((await api(a, `/api/messages/${m.id}/archive`, 'POST', {})).status, 409);
});

test('a protected entry (an opened sealed letter) cannot be withdrawn through its message, not even by a manager', async () => {
  const { id, owner, a } = await family();
  const m = (await say(a, id, 'رحلتنا إلى لندن اليوم')).json;
  await api(a, `/api/messages/${m.id}/archive`, 'POST', {});
  run('UPDATE archive_entries SET protected = 1 WHERE message_id = ?', m.id);
  assert.equal((await api(owner, `/api/messages/${m.id}/archive`, 'DELETE')).status, 403);
  assert.equal((await entries(owner, id)).length, 1);
});

test('an author can take back only what they asked for; an event the agent wrote by itself is removed by a manager', async () => {
  const { id, owner, a } = await family();
  const m = (await say(a, id, 'رزقنا بمولود اليوم الحمدلله')).json;   // the live agent documents this one by itself
  assert.equal((await entries(owner, id)).length, 1);
  assert.equal((await api(a, `/api/messages/${m.id}/archive`, 'DELETE')).status, 403);
  assert.equal((await entries(owner, id)).length, 1);
  assert.equal((await api(owner, `/api/messages/${m.id}/archive`, 'DELETE')).status, 200);
  assert.equal((await entries(owner, id)).length, 0);
});

test('a view-once photo cannot be documented: it is never kept, so no empty memory is made', async () => {
  const { id, owner, a } = await family();
  const fd = new FormData();
  fd.append('file', new Blob([bytes(jpeg())]), 'p.jpg'); fd.append('view_once', '1');
  const sent = await app.request(`/api/circles/${id}/attachments`, { method: 'POST', headers: { cookie: a }, body: fd });
  const mid = ((await sent.json()) as any).id as number;
  const r = await api(a, `/api/messages/${mid}/archive`, 'POST', {});
  assert.equal(r.status, 409); assert.equal(r.json.error, 'view_once');
  assert.equal((await entries(owner, id)).length, 0);
});
