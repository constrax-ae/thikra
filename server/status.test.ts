process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
// Status: who may see one (family, friends or both), the feed's family/friend tags, views (for the poster only),
// the file behind a photo status, taking one down, and the 24 hours.

process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_BACKUP = '0';

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-blobs-'));

import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { app, startServer } = await import('./index.ts');
const { run, one } = await import('./db.ts');
const { sweepStatuses } = await import('./routes/status.ts');
const server = startServer(0);
await new Promise(r => server.once('listening', r));
after(() => { server.close(); server.closeAllConnections?.(); });

const call = async (cookie: string, path: string, method = 'GET', body?: unknown) => {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => ({})) as any };
};
let n = 0;
async function person(name: string) {
  const phone = `+96653${String(Date.now() % 100000).padStart(5, '0')}${String(n++).padStart(2, '0')}`;
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  const res = await post('/api/auth/verify', { phone, code: devCode, name });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const id = (await call(cookie, '/api/me')).json.id as number;
  return { cookie, name, id, phone };
}
/** A family circle with `owner` and the others in it. */
async function family(owner: { cookie: string }, ...others: Array<{ cookie: string }>) {
  const id = (await call(owner.cookie, '/api/circles', 'POST', { name: 'Family', kind: 'circle' })).json.id as number;
  const code = (await call(owner.cookie, `/api/circles/${id}`)).json.inviteCode as string;
  for (const o of others) await call(o.cookie, '/api/circles/join', 'POST', { code });
  return id;
}
/** A one-to-one chat both have accepted: friends. */
async function friends(a: { cookie: string }, b: { cookie: string; phone: string }) {
  const id = (await call(a.cookie, '/api/direct', 'POST', { phone: b.phone })).json.id as number;
  await call(a.cookie, `/api/circles/${id}/messages`, 'POST', { body: 'hi', client_msg_id: `m${n++}` });
  await call(b.cookie, `/api/requests/${id}/accept`, 'POST', {});
  return id;
}
const feedOf = async (p: { cookie: string }) => (await call(p.cookie, '/api/status')).json as { mine: any[]; feed: any[] };
const seesFrom = async (viewer: { cookie: string }, poster: { id: number }) => (await feedOf(viewer)).feed.find(f => f.user.id === poster.id);
const text = (p: { cookie: string }, body: string, audience: string) => call(p.cookie, '/api/status', 'POST', { kind: 'text', body, bg: 'teal', audience });

test('a family status reaches the family only; a friends status the friends only; "all" reaches both and never a stranger', async () => {
  const me = await person('Poster'), mum = await person('Mum'), pal = await person('Pal'), stranger = await person('Stranger');
  await family(me, mum);
  await friends(me, pal);

  assert.equal((await text(me, 'For the family', 'family')).status, 201);
  assert.ok(await seesFrom(mum, me), 'family sees a family status');
  assert.equal(await seesFrom(pal, me), undefined, 'a friend does not');
  assert.equal(await seesFrom(stranger, me), undefined, 'a stranger does not');

  await text(me, 'For my friends', 'friends');
  assert.deepEqual((await seesFrom(pal, me)).items.map((i: any) => i.body), ['For my friends'], 'the friend sees only the friends one');
  assert.deepEqual((await seesFrom(mum, me)).items.map((i: any) => i.body), ['For the family'], 'and the family still only theirs');

  await text(me, 'For everyone', 'all');
  assert.deepEqual((await seesFrom(mum, me)).items.map((i: any) => i.body), ['For the family', 'For everyone']);
  assert.deepEqual((await seesFrom(pal, me)).items.map((i: any) => i.body), ['For my friends', 'For everyone']);
  assert.equal(await seesFrom(stranger, me), undefined, 'nothing for a stranger, whatever the audience');
  assert.equal((await feedOf(me)).mine.length, 3, 'the poster sees all three as their own');
});

test('the feed says whether a poster is family, a friend or both, so the screen can filter', async () => {
  const me = await person('Viewer'), aunt = await person('Aunt'), pal = await person('Pal'), cousin = await person('Cousin');
  await family(aunt, me, cousin);
  await friends(pal, me);
  await friends(cousin, me);
  await text(aunt, 'a', 'all'); await text(pal, 'b', 'all'); await text(cousin, 'c', 'all');
  const f = await feedOf(me);
  const tag = (p: { id: number }) => { const e = f.feed.find(x => x.user.id === p.id); return [e.family, e.friend]; };
  assert.deepEqual(tag(aunt), [true, false]);
  assert.deepEqual(tag(pal), [false, true]);
  assert.deepEqual(tag(cousin), [true, true]);
});

test('a block hides statuses both ways, and an unanswered message request is not a friendship', async () => {
  const me = await person('Me'), them = await person('Them'), asker = await person('Asker');
  await family(me, them);
  await text(me, 'hello', 'all');
  assert.ok(await seesFrom(them, me));
  await call(them.cookie, `/api/users/${me.id}/block`, 'POST', {});
  const blockedRow = one('SELECT 1 AS x FROM blocks WHERE user_id = ? AND blocked_id = ?', them.id, me.id);
  if (!blockedRow) run('INSERT INTO blocks (user_id, blocked_id) VALUES (?, ?)', them.id, me.id);
  assert.equal(await seesFrom(them, me), undefined, 'the one who blocked no longer sees it');

  // A message request nobody answered: the asker is no friend yet, and sees nothing.
  await call(asker.cookie, '/api/direct', 'POST', { phone: me.phone });
  const dm = one("SELECT c.id FROM circles c JOIN circle_members a ON a.circle_id = c.id AND a.user_id = ? JOIN circle_members b ON b.circle_id = c.id AND b.user_id = ? WHERE c.kind = 'direct'", asker.id, me.id)!.id as number;
  await call(asker.cookie, `/api/circles/${dm}/messages`, 'POST', { body: 'hi?', client_msg_id: `r${n++}` });
  await text(me, 'friends only', 'friends');
  assert.equal(await seesFrom(asker, me), undefined);
});

test('views are counted once per person, never the poster\'s own, and only the poster may see who looked', async () => {
  const me = await person('Poster'), a = await person('A'), b = await person('B');
  await family(me, a, b);
  const id = (await text(me, 'look', 'family')).json.id as number;
  await call(a.cookie, `/api/status/${id}/view`, 'POST', {});
  await call(a.cookie, `/api/status/${id}/view`, 'POST', {});
  await call(me.cookie, `/api/status/${id}/view`, 'POST', {});
  assert.equal((await feedOf(me)).mine[0].views, 1);
  assert.equal((await seesFrom(a, me)).items[0].viewed, true, 'A has seen it');
  assert.equal((await seesFrom(b, me)).unseen, 1, 'B not yet');
  const viewers = await call(me.cookie, `/api/status/${id}/viewers`);
  assert.deepEqual(viewers.json.map((v: any) => v.name), ['A']);
  assert.equal((await call(a.cookie, `/api/status/${id}/viewers`)).status, 404, 'a viewer cannot see who else looked');
});

test('a photo status: its file only for those who may see it; taking it down removes it for everyone', async () => {
  const me = await person('Poster'), mum = await person('Mum'), stranger = await person('Stranger');
  await family(me, mum);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5b0000000049454e44ae426082', 'hex');
  const form = new FormData();
  form.append('file', new File([png], 'p.png', { type: 'image/png' }));
  form.append('caption', 'Eid morning');
  form.append('audience', 'family');
  const up = await app.request('/api/status/media', { method: 'POST', headers: { cookie: me.cookie }, body: form });
  assert.equal(up.status, 201);
  const id = (await up.json() as any).id as number;
  assert.equal((await seesFrom(mum, me)).items[0].body, 'Eid morning');
  assert.equal((await app.request(`/api/status/${id}/media`, { headers: { cookie: mum.cookie } })).status, 200);
  assert.equal((await app.request(`/api/status/${id}/media`, { headers: { cookie: stranger.cookie } })).status, 404, 'a stranger cannot fetch the file');

  assert.equal((await call(mum.cookie, `/api/status/${id}`, 'DELETE')).status, 404, 'only the poster takes it down');
  assert.equal((await call(me.cookie, `/api/status/${id}`, 'DELETE')).status, 200);
  assert.equal(await seesFrom(mum, me), undefined);
  assert.equal((await app.request(`/api/status/${id}/media`, { headers: { cookie: mum.cookie } })).status, 404);
});

test('a status lasts 24 hours: after that it is out of every list, and the sweep deletes it', async () => {
  const me = await person('Poster'), mum = await person('Mum');
  await family(me, mum);
  const id = (await text(me, 'yesterday', 'family')).json.id as number;
  run("UPDATE statuses SET expires_at = datetime('now', '-1 minute') WHERE id = ?", id);
  assert.equal(await seesFrom(mum, me), undefined);
  assert.equal((await feedOf(me)).mine.length, 0);
  assert.ok((await sweepStatuses()) >= 1);
  assert.equal(one('SELECT 1 AS x FROM statuses WHERE id = ?', id), undefined);
});

test('bad input is refused: empty words, too many words, a file that is not a photo or video', async () => {
  const me = await person('Poster');
  assert.equal((await call(me.cookie, '/api/status', 'POST', { kind: 'text', body: '   ' })).status, 400);
  assert.equal((await call(me.cookie, '/api/status', 'POST', { kind: 'text', body: 'x'.repeat(701) })).status, 413);
  const form = new FormData();
  form.append('file', new File([Buffer.from('%PDF-1.4 not a picture at all')], 'a.pdf', { type: 'application/pdf' }));
  assert.equal((await app.request('/api/status/media', { method: 'POST', headers: { cookie: me.cookie }, body: form })).status, 400);
});

test('deleting an account takes its statuses and their files with it', async () => {
  const me = await person('Leaving'), mum = await person('Mum');
  await family(mum, me);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c636000000200015500005b0000000049454e44ae426082', 'hex');
  const form = new FormData();
  form.append('file', new File([png], 'p.png', { type: 'image/png' }));
  form.append('audience', 'family');
  const up = await app.request('/api/status/media', { method: 'POST', headers: { cookie: me.cookie }, body: form });
  assert.equal(up.status, 201);
  const id = (await up.json() as any).id as number;
  const hash = one('SELECT blob_hash FROM statuses WHERE id = ?', id)!.blob_hash as string;
  await text(me, 'bye', 'all');
  assert.equal((await call(me.cookie, '/api/me', 'DELETE')).status, 200);
  assert.equal(one('SELECT COUNT(*) AS n FROM statuses WHERE user_id = ?', me.id)!.n, 0, 'no status left');
  assert.equal(one('SELECT 1 AS x FROM blobs WHERE hash = ?', hash), undefined, 'and its file is gone');
  assert.equal(await seesFrom(mum, me), undefined);
});

test('a reply to a status reaches its poster in their one-to-one chat, quoting the status; strangers and the poster cannot', async () => {
  const me = await person('Poster'), mum = await person('Mum'), stranger = await person('Stranger');
  await family(me, mum);
  const id = (await text(me, 'Eid Mubarak to everyone', 'family')).json.id as number;
  const r = await call(mum.cookie, `/api/status/${id}/reply`, 'POST', { body: 'Khair Mubarak 😍' });
  assert.equal(r.status, 201);
  const msgs = (await call(me.cookie, `/api/circles/${r.json.circleId}/messages?after=0`)).json as any[];
  const last = msgs[msgs.length - 1];
  assert.equal(last.body, 'Khair Mubarak 😍', 'the words, as they were typed');
  assert.deepEqual(last.card, { type: 'status', owner: me.id, name: 'Poster', kind: 'text', text: 'Eid Mubarak to everyone', bg: 'teal', thumb: null },
    'the status quoted above them, made by the server from the status itself (it stays after the 24 hours)');
  // A photo status: the small picture comes from the phone, and only a small JPEG is taken.
  const form = new FormData();
  form.append('file', new File([Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5b0000000049454e44ae426082', 'hex')], 'p.png', { type: 'image/png' }));
  form.append('audience', 'family');
  const pic = { json: await (await app.request('/api/status/media', { method: 'POST', headers: { cookie: me.cookie }, body: form })).json() as any };
  const tiny = 'data:image/jpeg;base64,' + Buffer.from('jpeg').toString('base64');
  await call(mum.cookie, `/api/status/${pic.json.id}/reply`, 'POST', { body: 'Lovely', thumb: tiny });
  await call(mum.cookie, `/api/status/${pic.json.id}/reply`, 'POST', { body: 'Again', thumb: '<svg onload=alert(1)>' });
  const two = ((await call(me.cookie, `/api/circles/${r.json.circleId}/messages?after=0`)).json as any[]).slice(-2);
  assert.equal(two[0].card.kind, 'image'); assert.equal(two[0].card.thumb, tiny);
  assert.equal(two[1].card.thumb, null, 'anything but a small JPEG is dropped');
  assert.equal((await call(stranger.cookie, `/api/status/${id}/reply`, 'POST', { body: 'hi' })).status, 404, 'a stranger cannot answer what they cannot see');
  assert.equal((await call(me.cookie, `/api/status/${id}/reply`, 'POST', { body: 'me' })).status, 404, 'nor the poster their own');
  assert.equal((await call(mum.cookie, `/api/status/${id}/reply`, 'POST', { body: '  ' })).status, 400);
  const again = await call(mum.cookie, `/api/status/${id}/reply`, 'POST', { body: '👍' });
  assert.equal(again.json.circleId, r.json.circleId, 'the same chat every time');
});

test('a like: the poster sees a heart in the viewers list and is told once; others see no count; it can be taken back', async () => {
  const { setTransport } = await import('./push.ts');
  const pushed: string[] = [];
  setTransport(async (_sub, payload) => { pushed.push(JSON.parse(payload).body); });
  const me = await person('Poster'), mum = await person('Mum'), aunt = await person('Aunt');
  await family(me, mum, aunt);
  run('INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?)', me.id, `push:${me.id}`, 'k', 'a');
  const id = (await text(me, 'like me', 'family')).json.id as number;
  assert.equal((await call(mum.cookie, `/api/status/${id}/like`, 'POST', { on: true })).status, 200);
  await call(mum.cookie, `/api/status/${id}/like`, 'POST', { on: true });
  await new Promise(r => setTimeout(r, 80));
  assert.equal(pushed.filter(b => /liked your status|بحالتك/.test(b)).length, 1, 'the poster is told once');
  const viewers = (await call(me.cookie, `/api/status/${id}/viewers`)).json as any[];
  assert.deepEqual(viewers.map(v => [v.name, v.liked]), [['Mum', true]], 'a like counts as a view, with its heart');
  assert.equal((await feedOf(me)).mine[0].likes, 1);
  const auntSees = (await seesFrom(aunt, me)).items[0];
  assert.equal(auntSees.likes, undefined, 'no counter for anyone else');
  assert.equal((await seesFrom(mum, me)).items[0].liked, true, 'Mum sees her own heart filled');
  await call(mum.cookie, `/api/status/${id}/like`, 'POST', { on: false });
  assert.equal(((await call(me.cookie, `/api/status/${id}/viewers`)).json as any[])[0].liked, false);
  assert.equal((await call(me.cookie, `/api/status/${id}/like`, 'POST', { on: true })).status, 404, 'not one\'s own');
  setTransport(null);
});
