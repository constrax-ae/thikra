process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
// Status, the rest of WhatsApp's (TAM-10): privacy (everyone except… / only share with…), muting a person's updates,
// a voice status, and forwarding one of my statuses into chats.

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


const form = (cookie: string, path: string, fields: Record<string, string | Blob>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return app.request(path, { method: 'POST', headers: { cookie }, body: f });
};
// A tiny real MP4 audio header is not needed: the voice route checks the declared type the way chat voice notes are checked.
const m4a = () => new Blob([new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20, 0, 0, 0, 0, 0x4d, 0x34, 0x41, 0x20, 0x69, 0x73, 0x6f, 0x6d])], { type: 'audio/m4a' });

test('status privacy: "everyone except" hides it from the people listed, "only share with" shows it to them alone; each status keeps the list it was posted with', async () => {
  const me = await person('Poster'), a = await person('A'), b = await person('B'), c = await person('C');
  await family(me, a, b, c);
  assert.equal((await call(me.cookie, '/api/status/privacy', 'PUT', { mode: 'except', except: [b.id], only: [c.id] })).status, 200);
  const got = (await call(me.cookie, '/api/status/privacy')).json;
  assert.equal(got.mode, 'except');
  assert.deepEqual(got.except.map((p: any) => p.id), [b.id]);
  assert.deepEqual(got.only.map((p: any) => p.id), [c.id]);
  await text(me, 'not for B', 'family');
  assert.ok(await seesFrom(a, me), 'A sees it');
  assert.equal(await seesFrom(b, me), undefined, 'B is excepted');
  assert.ok(await seesFrom(c, me), 'C sees it');
  // Now "only share with C": the next status reaches C alone; the one before keeps its own list.
  await call(me.cookie, '/api/status/privacy', 'PUT', { mode: 'only' });
  await text(me, 'only for C', 'family');
  const bodies = async (p: { cookie: string }) => ((await seesFrom(p, me))?.items ?? []).map((i: any) => i.body);
  assert.deepEqual(await bodies(a), ['not for B']);
  assert.deepEqual(await bodies(b), []);
  assert.deepEqual(await bodies(c), ['not for B', 'only for C']);
  // Someone not allowed by the audience is not let in by being on the "only" list.
  const stranger = await person('Stranger');
  await call(me.cookie, '/api/status/privacy', 'PUT', { mode: 'only', only: [c.id, stranger.id] });
  await text(me, 'still family only', 'family');
  assert.equal(await seesFrom(stranger, me), undefined);
  // A wrong mode is refused.
  assert.equal((await call(me.cookie, '/api/status/privacy', 'PUT', { mode: 'everyone' })).status, 400);
});

test('muting a person: their updates come last and say muted; unmuting brings them back; they are not told', async () => {
  const me = await person('Viewer'), x = await person('X'), y = await person('Y');
  await family(me, x, y);
  await text(x, 'from X', 'family');
  await text(y, 'from Y', 'family');
  assert.equal((await call(me.cookie, '/api/status/mute', 'POST', { userId: y.id })).status, 200);
  let feed = (await feedOf(me)).feed;
  assert.equal(feed.at(-1).user.id, y.id);
  assert.equal(feed.at(-1).muted, true);
  assert.equal(feed.find((f: any) => f.user.id === x.id).muted, false);
  await call(me.cookie, '/api/status/mute', 'POST', { userId: y.id, muted: false });
  feed = (await feedOf(me)).feed;
  assert.equal(feed.find((f: any) => f.user.id === y.id).muted, false);
  assert.equal((await call(me.cookie, '/api/status/mute', 'POST', { userId: me.id })).status, 400, 'not myself');
});

test('a voice status: posted with its length and colour, played back as audio by the people who may see it; over a minute is refused', async () => {
  const me = await person('Voice'), mum = await person('Mum');
  await family(me, mum);
  const res = await form(me.cookie, '/api/status/voice', { audio: m4a(), duration_ms: '12000', bg: 'purple', audience: 'family' });
  assert.equal(res.status, 201);
  const id = (await res.json() as any).id;
  const item = (await seesFrom(mum, me)).items[0];
  assert.equal(item.kind, 'voice');
  assert.equal(item.durationMs, 12000);
  assert.equal(item.bg, 'purple');
  const audio = await app.request(`/api/status/${id}/media`, { headers: { cookie: mum.cookie } });
  assert.equal(audio.status, 200);
  assert.match(String(audio.headers.get('content-type')), /^audio\//);
  assert.equal((await form(me.cookie, '/api/status/voice', { audio: m4a(), duration_ms: '75000' })).status, 413);
  assert.equal((await form(me.cookie, '/api/status/voice', { audio: new Blob(['x'], { type: 'text/plain' }), duration_ms: '5000' })).status, 400);
});

test('forwarding my own status into chats: words as a message, a voice status as a voice note; not someone else\'s', async () => {
  const me = await person('Fwd'), pal = await person('Pal');
  const chat = await friends(me, pal);
  const t = (await text(me, 'my status words', 'all')).json.id;
  assert.equal((await call(me.cookie, `/api/status/${t}/forward`, 'POST', { circles: [chat] })).status, 201);
  let rows = (await call(pal.cookie, `/api/circles/${chat}/messages`)).json as any[];
  assert.equal(rows.at(-1).body, 'my status words');
  const v = (await (await form(me.cookie, '/api/status/voice', { audio: m4a(), duration_ms: '3000', audience: 'all' })).json() as any).id;
  assert.equal((await call(me.cookie, `/api/status/${v}/forward`, 'POST', { circles: [chat] })).status, 201);
  rows = (await call(pal.cookie, `/api/circles/${chat}/messages`)).json as any[];
  assert.equal(rows.at(-1).kind, 'voice');
  assert.equal(rows.at(-1).audioMs, 3000);
  assert.equal((await call(pal.cookie, `/api/status/${t}/forward`, 'POST', { circles: [chat] })).status, 404, 'only the poster forwards a status');
  assert.equal((await call(me.cookie, `/api/status/${t}/forward`, 'POST', { circles: [] })).status, 400);
});
