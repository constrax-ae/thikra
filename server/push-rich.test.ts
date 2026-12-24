// WhatsApp-style notifications on the phones: who sent it, which chat, what kind, the sender's photo, and Reply / Mark as read
// straight from the notification (server/lib/pushActions.ts). The old fields stay for builds already installed.
process.env.THIKRA_DEV = '1';
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const work = mkdtempSync(join(tmpdir(), 'thikra-pushrich-'));
process.env.THIKRA_BLOBS = join(work, 'blobs');
process.env.THIKRA_BACKUPS = join(work, 'backups');
process.env.THIKRA_PUBLIC_URL = 'https://tamtim.test';

import { test } from 'node:test';
import assert from 'node:assert/strict';
const { app } = await import('./index.ts');
const { one, run } = await import('./db.ts');
const { setPhoneTransport, phoneData } = await import('./push.ts') as any;
const { apnsPayload } = await import('./apns.ts');
const { fcmBody } = await import('./fcm.ts');
const { actToken } = await import('./lib/pushActions.ts');
import type { PushPayload } from './push.ts';

const call = async (cookie: string | undefined, path: string, body?: unknown, method?: string) => {
  const res = await app.request(path, { method: method ?? (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => ({})), cookie: res.headers.get('set-cookie')?.split(';')[0], type: res.headers.get('content-type') };
};
async function signUp(phone: string, name: string) {
  const code = (await call(undefined, '/api/auth/request', { phone })).json.devCode as string;
  const v = await call(undefined, '/api/auth/verify', { phone, code, name });
  return { cookie: v.cookie!, id: (await call(v.cookie, '/api/me')).json.id as number };
}
const amal = await signUp('+971500660001', 'Amal');
const badr = await signUp('+971500660002', 'Badr');
const group = (await call(amal.cookie, '/api/circles', { name: 'Home', kind: 'group' })).json.id as number;
await call(badr.cookie, '/api/circles/join', { code: one('SELECT invite_code FROM circles WHERE id = ?', group)!.invite_code });
await call(badr.cookie, '/api/push/device', { token: 'cd'.repeat(32), platform: 'ios', env: 'production' });
// A tiny JPEG for Amal's photo, stored straight in the table as the avatar route would.
const { blobs } = await import('./storage.ts');
const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
const { hash, size } = await blobs.put(jpeg);
run('INSERT OR IGNORE INTO blobs (hash, size) VALUES (?, ?)', hash, size);
run("UPDATE users SET avatar_hash = ?, avatar_at = datetime('now') WHERE id = ?", hash, amal.id);

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function nextPush(send: () => Promise<unknown>): Promise<PushPayload> {
  const got: PushPayload[] = [];
  setPhoneTransport(async (d: any, p: PushPayload) => { got.push(p); return d; });
  await send(); await sleep(60);
  setPhoneTransport(null);
  assert.equal(got.length, 1, 'one notification');
  return got[0]!;
}

test('a group message: group name as title, "Sender: text" as body, and every field the phone draws it from', async () => {
  const p = await nextPush(() => call(amal.cookie, `/api/circles/${group}/messages`, { body: 'Dinner at *eight*', client_msg_id: 'r1' }));
  assert.equal(p.title, 'Home'); assert.equal(p.body, 'Amal: Dinner at eight');
  assert.equal(p.circle, group); assert.equal(p.tag, `circle-${group}`);
  assert.equal(p.category, 'message'); assert.equal(p.chatName, 'Home'); assert.equal(p.isGroup, true);
  assert.equal(p.senderId, amal.id); assert.equal(p.senderName, 'Amal'); assert.equal(p.kind, 'text'); assert.equal(p.preview, 'Dinner at eight');
  assert.equal(p.unread, 1); assert.equal(p.badge, 1);
  assert.ok(p.act && p.avatar?.startsWith(`/api/push/act/avatar/${amal.id}?`));
  const data = phoneData(p);
  assert.equal(data.circle, group, 'the old field stays');
  assert.equal(data.avatar, `https://tamtim.test${p.avatar}`, 'a full address for the extension');
  // Apple: the notification extension may redraw it, with the actions of the "message" category, grouped by chat.
  const aps = JSON.parse(apnsPayload({ title: p.title, body: p.body, threadId: p.tag, badge: p.badge, data, category: 'message', mutable: true })).aps;
  assert.equal(aps['mutable-content'], 1); assert.equal(aps.category, 'message'); assert.equal(aps['thread-id'], `circle-${group}`);
  // Google: data only, the same fields flat as strings, and the old JSON body.
  const fcm = fcmBody('tok', { title: p.title, body: p.body, tag: p.tag, data }).message.data as Record<string, string>;
  assert.equal(fcm.senderName, 'Amal'); assert.equal(fcm.isGroup, 'true'); assert.equal(fcm.messageId, String(p.messageId)); assert.equal(JSON.parse(fcm.body).circle, group);
});

test('the sender\'s photo is fetched with the signed link alone, and only with it', async () => {
  const p = await nextPush(() => call(amal.cookie, `/api/circles/${group}/messages`, { body: 'photo check', client_msg_id: 'r2' }));
  const ok = await call(undefined, p.avatar!);
  assert.equal(ok.status, 200); assert.equal(ok.type, 'image/jpeg');
  assert.equal((await call(undefined, p.avatar!.replace(/s=[^&]+/, 's=AAAA'))).status, 404, 'a changed signature');
  assert.equal((await call(undefined, p.avatar!.replace(`/avatar/${amal.id}?`, `/avatar/${badr.id}?`))).status, 404, 'another person\'s photo');
});

test('Reply from the notification sends as that person into that chat and reads it; Mark as read clears the count', async () => {
  const p = await nextPush(() => call(amal.cookie, `/api/circles/${group}/messages`, { body: 'Coming?', client_msg_id: 'r3' }));
  const r = await call(undefined, '/api/push/act/reply', { t: p.act, text: 'On my way', client_msg_id: 'n1' });
  assert.equal(r.status, 201);
  const sent = one('SELECT user_id, circle_id, body FROM messages WHERE id = ?', r.json.id)!;
  assert.deepEqual({ ...sent }, { user_id: badr.id, circle_id: group, body: 'On my way' });
  assert.equal(r.json.unread, 0, 'replying read the chat');
  assert.equal((await call(undefined, '/api/push/act/reply', { t: p.act, text: 'On my way', client_msg_id: 'n1' })).status, 200, 'a retry is not sent twice');

  const q = await nextPush(() => call(amal.cookie, `/api/circles/${group}/messages`, { body: 'Bring bread', client_msg_id: 'r4' }));
  assert.equal(q.unread, 1);
  const m = await call(undefined, '/api/push/act/read', { t: q.act });
  assert.equal(m.status, 200); assert.equal(m.json.unread, 0);
});

test('a token is refused when forged, expired, for a chat the person left, or after they signed out everywhere', async () => {
  assert.equal((await call(undefined, '/api/push/act/read', { t: 'nope.nope' })).status, 401);
  const old = actToken(badr.id, group, 1, Date.now() - 4 * 86400_000);
  assert.equal((await call(undefined, '/api/push/act/read', { t: old })).status, 401, 'older than three days');
  const forged = actToken(badr.id, group, 1).replace(/^[^.]+/, Buffer.from(JSON.stringify({ u: amal.id, c: group, s: 1, e: 9e9 })).toString('base64url'));
  assert.equal((await call(undefined, '/api/push/act/reply', { t: forged, text: 'x' })).status, 401, 'someone else\'s id in a token signed for Badr');
  const other = (await call(amal.cookie, '/api/circles', { name: 'Private', kind: 'group' })).json.id as number;
  assert.equal((await call(undefined, '/api/push/act/reply', { t: actToken(badr.id, other, 1), text: 'x' })).status, 401, 'not a member there');
  const t = actToken(badr.id, group, 1);
  run('DELETE FROM sessions WHERE user_id = ?', badr.id);
  assert.equal((await call(undefined, '/api/push/act/read', { t })).status, 401, 'signed out everywhere');
});

test('photo, voice, document and poll lines are WhatsApp\'s; a locked chat says only "New message" with no name or photo', async () => {
  const { preview } = await import('./lib/push.ts');
  const { insertMessage } = await import('./lib/helpers.ts');
  const voice = insertMessage({ circleId: group, userId: amal.id, kind: 'voice', body: '' }).id;
  run("INSERT INTO media (circle_id, message_id, uploader_id, blob_hash, kind, mime, size, duration_ms) VALUES (?, ?, ?, ?, 'audio', 'audio/mp4', 1, 12400)", group, voice, amal.id, hash);
  assert.equal(preview('en', { id: voice, body: '' }, 'voice'), '🎤 Voice message (0:12)');
  assert.equal(preview('ar', { id: voice, body: '' }, 'voice'), '🎤 رسالة صوتية (0:12)');
  assert.equal(preview('en', { id: 0, body: '' }, 'photo'), '📷 Photo');
  assert.equal(preview('en', { id: 0, body: 'At the beach' }, 'photo'), '📷 At the beach');
  assert.equal(preview('en', { id: 0, body: 'Lunch?' }, 'poll'), '📊 POLL: Lunch?');
  assert.equal(preview('en', { id: 0, body: '' }, 'location'), '📍 Location');

  const fresh = await signUp('+971500660003', 'Cyra');
  await call(fresh.cookie, '/api/circles/join', { code: one('SELECT invite_code FROM circles WHERE id = ?', group)!.invite_code });
  await call(fresh.cookie, '/api/push/device', { token: 'ef'.repeat(32), platform: 'ios', env: 'production' });
  run("UPDATE users SET lang = 'en' WHERE id = ?", fresh.id);
  run('INSERT INTO chat_prefs (user_id, circle_id, locked) VALUES (?, ?, 1) ON CONFLICT(user_id, circle_id) DO UPDATE SET locked = 1', fresh.id, group);
  const got: PushPayload[] = [];
  setPhoneTransport(async (d: any, p: PushPayload) => { got.push(p); return d; });
  await call(amal.cookie, `/api/circles/${group}/messages`, { body: 'secret plan', client_msg_id: 'r5' }); await sleep(60);
  setPhoneTransport(null);
  const hers = got.find(x => x.kind === 'hidden')!;
  assert.ok(hers, 'Cyra\'s locked chat');
  assert.equal(hers.title, 'Tamtim'); assert.equal(hers.body, 'New message');
  assert.equal(hers.senderName, undefined); assert.equal(hers.avatar, undefined); assert.equal(hers.chatName, undefined); assert.equal(hers.preview, undefined);
});
