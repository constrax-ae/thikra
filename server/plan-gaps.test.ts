process.env.THIKRA_DEV = '1';
// The last gaps between the chat plan (Tamtim_Chat_Features_Plan.pdf) and the code:
// §15 a setting to turn link previews off · §22 a wallpaper of your own, and one for all chats · §24 the badge.

process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_BACKUP = '0';

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-plan-'));

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { app } = await import('./index.ts');
const { unreadTotal } = await import('./lib/push.ts');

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
const NOT_IMAGE = new Blob([Buffer.from('<script>alert(1)</script>')], { type: 'image/png' });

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
const send = (p: { cookie: string }, id: number, body: string, extra: object = {}) =>
  call(p.cookie, `/api/circles/${id}/messages`, 'POST', { body, client_msg_id: `m${n++}`, ...extra });

// ---- §15 link previews ---------------------------------------------------------------------------

test('previews are on to begin with, and turning them off stops the server looking at the page', async () => {
  const me = await person('عمر');
  assert.equal((await call(me.cookie, '/api/me')).json.link_previews, 1, 'on unless the person says otherwise');
  assert.equal((await call(me.cookie, '/api/me', 'PATCH', { link_previews: false })).json.link_previews, 0);
  assert.equal((await call(me.cookie, '/api/me')).json.link_previews, 0, 'and it stays off');
  // The fetch itself is refused: nothing about what this person links to leaves the server.
  const r = await call(me.cookie, '/api/link-preview', 'POST', { url: 'https://example.com', circle: 1 });
  assert.deepEqual([r.status, r.json.error], [409, 'previews_off']);
  assert.equal((await call(me.cookie, '/api/me', 'PATCH', { link_previews: true })).json.link_previews, 1, 'and back on again');
});

test('with previews off a link is sent as plain words, with no card', async () => {
  const { a, id } = await pair();
  await call(a.cookie, '/api/me', 'PATCH', { link_previews: false });
  const sent = await send(a, id, 'look at https://example.com', { preview: 'https://example.com' });
  assert.equal(sent.status, 201);
  const msgs = (await call(a.cookie, `/api/circles/${id}/messages?after_seq=0`)).json as any[];
  const mine = msgs.find(m => m.id === sent.json.id);
  assert.equal(mine.card ?? null, null, 'the words are sent, the card is not made');
  assert.match(String(mine.body), /example\.com/);
});

// ---- §22 wallpapers ------------------------------------------------------------------------------

test('a wallpaper of your own: upload, use it, and nobody else can reach it', async () => {
  const { a, b, id } = await pair();
  const up = await upload(a.cookie, '/api/me/wallpapers', PNG);
  assert.equal(up.status, 201);
  assert.equal(up.json.value, `photo:${up.json.id}`);
  assert.deepEqual(((await call(a.cookie, '/api/me/wallpapers')).json as any[]).map(w => w.value), [up.json.value]);
  // It can go behind one chat…
  assert.equal((await call(a.cookie, `/api/circles/${id}/prefs`, 'PATCH', { wallpaper: up.json.value })).status, 200);
  assert.equal((await call(a.cookie, `/api/circles/${id}`)).json.wallpaper, up.json.value);
  // …and it is theirs alone: another person may neither fetch it nor point a chat at it.
  assert.equal((await app.request(`/api/wallpapers/${up.json.id}`, { headers: { cookie: b.cookie } })).status, 404);
  assert.equal((await call(b.cookie, `/api/circles/${id}/prefs`, 'PATCH', { wallpaper: up.json.value })).status, 400);
  // The picture itself comes back to its owner.
  const img = await app.request(`/api/wallpapers/${up.json.id}`, { headers: { cookie: a.cookie } });
  assert.equal(img.status, 200);
  assert.match(img.headers.get('content-type') ?? '', /image\/png/);
});

test('a wallpaper for all chats, which one chat can still overrule', async () => {
  const { a, id } = await pair();
  assert.equal((await call(a.cookie, '/api/me', 'PATCH', { wallpaper: 'dunes' })).json.wallpaper, 'dunes');
  assert.equal((await call(a.cookie, '/api/me')).json.wallpaper, 'dunes');
  // This chat has chosen nothing, so it follows the default: the chat's own value stays null.
  assert.equal((await call(a.cookie, `/api/circles/${id}`)).json.wallpaper, null);
  // One chat overrules it, and 'none' is how a chat asks for nothing behind it.
  await call(a.cookie, `/api/circles/${id}/prefs`, 'PATCH', { wallpaper: 'none' });
  assert.equal((await call(a.cookie, `/api/circles/${id}`)).json.wallpaper, 'none');
  assert.equal((await call(a.cookie, '/api/me')).json.wallpaper, 'dunes', 'the default is untouched');
  assert.equal((await call(a.cookie, '/api/me', 'PATCH', { wallpaper: null })).json.wallpaper, null);
});

test('a wallpaper is a pattern, a colour or your own picture, and nothing else', async () => {
  const me = await person('عمر');
  for (const good of ['dots', '#1a2b3c', 'none']) {
    assert.equal((await call(me.cookie, '/api/me', 'PATCH', { wallpaper: good })).json.wallpaper, good, good);
  }
  for (const bad of ['photo:999999', 'url(javascript:1)', 'red', '#12345', 7]) {
    assert.equal((await call(me.cookie, '/api/me', 'PATCH', { wallpaper: bad })).status, 400, String(bad));
  }
  assert.equal((await upload(me.cookie, '/api/me/wallpapers', NOT_IMAGE)).status, 400, 'bytes decide what a file is');
});

test('deleting a picture leaves the chats that used it on the app\'s own wallpaper', async () => {
  const { a, id } = await pair();
  const up = await upload(a.cookie, '/api/me/wallpapers', PNG);
  await call(a.cookie, `/api/circles/${id}/prefs`, 'PATCH', { wallpaper: up.json.value });
  await call(a.cookie, '/api/me', 'PATCH', { wallpaper: up.json.value });
  assert.equal((await call(a.cookie, `/api/me/wallpapers/${up.json.id}`, 'DELETE')).status, 200);
  assert.equal((await call(a.cookie, `/api/circles/${id}`)).json.wallpaper, null, 'the chat falls back');
  assert.equal((await call(a.cookie, '/api/me')).json.wallpaper, null, 'and so does the default');
  assert.equal((await call(a.cookie, `/api/me/wallpapers/${up.json.id}`, 'DELETE')).status, 404);
});

// ---- §24 the number on the app icon ---------------------------------------------------------------

test('the badge counts everything unread, and only what the chat list counts', async () => {
  const { a, b, id } = await pair();
  assert.equal(unreadTotal(b.id), 0);
  await send(a, id, 'one'); await send(a, id, 'two');
  assert.equal(unreadTotal(b.id), 2, 'two unread in one chat');
  assert.equal(unreadTotal(a.id), 0, 'your own messages are not unread');
  // A second chat adds to the same number.
  const direct = (await call(a.cookie, '/api/direct', 'POST', { phone: b.phone })).json.id as number;
  await call(b.cookie, `/api/requests/${direct}/accept`, 'POST', {});
  await send(a, direct, 'three');
  assert.equal(unreadTotal(b.id), 3);
  // Reading a chat takes its share off.
  const seq = (await call(b.cookie, `/api/circles/${id}`)).json.lastSeq as number;
  await call(b.cookie, `/api/circles/${id}/read`, 'POST', { seq });
  assert.equal(unreadTotal(b.id), 1);
});

test('an unanswered message request never shows on the app icon', async () => {
  const a = await person('ناصر'), stranger = await person('غريب');
  const chat = (await call(stranger.cookie, '/api/direct', 'POST', { phone: a.phone })).json.id as number;
  await send(stranger, chat, 'hello?');
  assert.equal(unreadTotal(a.id), 0, 'a stranger cannot put a number on your icon');
  await call(a.cookie, `/api/requests/${chat}/accept`, 'POST', {});
  assert.equal(unreadTotal(a.id), 1, 'accepting is what makes it count');
});

test('the badge goes to phones only: a browser still gets exactly what its service worker reads', async () => {
  const { setPhoneTransport } = await import('./push.ts');
  const { setTransport } = await import('./push.ts');
  const { a, b, id } = await pair();
  const web: any[] = [], phone: any[] = [];
  setTransport(async (_s, p) => { web.push(JSON.parse(p)); });
  setPhoneTransport(async (d, p) => { phone.push(p); return d; });
  await call(b.cookie, '/api/push/subscribe', 'POST', { endpoint: 'https://example.com/push/web-1', keys: { p256dh: 'k', auth: 'a' } });
  await call(b.cookie, '/api/push/device', 'POST', { token: 'ab'.repeat(32), platform: 'ios', env: 'sandbox' });
  await send(a, id, 'with a badge');
  await new Promise(r => setTimeout(r, 60));
  setTransport(null); setPhoneTransport(null);
  assert.deepEqual(Object.keys(web[0] ?? {}).sort(), ['body', 'circle', 'tag', 'title'], 'the browser gets no extra field');
  assert.equal(phone[0]?.badge, 1, 'the phone is told the whole unread count for its icon');
});
