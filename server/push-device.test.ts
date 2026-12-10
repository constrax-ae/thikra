process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const work = mkdtempSync(join(tmpdir(), 'thikra-pushdev-'));
process.env.THIKRA_BLOBS = join(work, 'blobs');
process.env.THIKRA_BACKUPS = join(work, 'backups');

import { test } from 'node:test';
import assert from 'node:assert/strict';
const { app } = await import('./index.ts');
const { one, run } = await import('./db.ts');
const { setPhoneTransport, GoneToken } = await import('./push.ts');

const call = async (cookie: string | undefined, path: string, body?: unknown, method?: string) => {
  const res = await app.request(path, { method: method ?? (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => ({})), cookie: res.headers.get('set-cookie')?.split(';')[0] };
};
async function signUp(phone: string, name: string) {
  const code = (await call(undefined, '/api/auth/request', { phone })).json.devCode as string;
  const v = await call(undefined, '/api/auth/verify', { phone, code, name });
  return { cookie: v.cookie!, id: (await call(v.cookie, '/api/me')).json.id as number };
}
const amal = await signUp('+971500550001', 'Amal');
const badr = await signUp('+971500550002', 'Badr');
const circle = (await call(amal.cookie, '/api/circles', { name: 'Home', kind: 'group' })).json.id as number;
const code = one('SELECT invite_code FROM circles WHERE id = ?', circle)!.invite_code as string;
await call(badr.cookie, '/api/circles/join', { code });
const TOKEN = 'ab'.repeat(32);   // an iPhone token: 32 bytes as hex
const IOS = { token: TOKEN, platform: 'ios', env: 'production' };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
type Got = { kind: string; token: string; title: string; body: string; circle: number };

test('a phone token is checked, stored, and woken for a new message like a browser is', async () => {
  assert.equal((await call(badr.cookie, '/api/push/device', { token: 'ExponentPushToken[abcdefghijklmnop]' })).status, 400, 'an Expo token is no longer taken');
  assert.equal((await call(badr.cookie, '/api/push/device', { token: 'xyz', platform: 'ios' })).status, 400, 'not hex');
  assert.equal((await call(badr.cookie, '/api/push/device', { token: 'short', platform: 'android' })).status, 400);
  assert.equal((await call(badr.cookie, '/api/push/device', IOS)).status, 200);
  assert.equal((await call(badr.cookie, '/api/push/status')).json.devices, 1);
  const got: Got[] = [];
  setPhoneTransport(async (d, p) => { got.push({ kind: d.kind, token: d.token, title: p.title, body: p.body, circle: p.circle }); return d; });
  assert.equal((await call(amal.cookie, `/api/circles/${circle}/messages`, { body: 'Dinner at *eight*', client_msg_id: 'm1' })).status, 201);
  await sleep(50);
  assert.equal(got.length, 1, 'Badr\'s phone was woken; Amal, the sender, was not');
  assert.deepEqual(got[0], { kind: 'apns', token: TOKEN, title: 'Home', body: 'Amal: Dinner at eight', circle });
});

test('a muted chat stays quiet on the phone too', async () => {
  const got: string[] = [];
  setPhoneTransport(async d => { got.push(d.token); return d; });
  await call(badr.cookie, `/api/circles/${circle}/prefs`, { muted: true }, 'PATCH');
  await call(amal.cookie, `/api/circles/${circle}/messages`, { body: 'Quiet one', client_msg_id: 'm2' });
  await sleep(50);
  assert.equal(got.length, 0);
  await call(badr.cookie, `/api/circles/${circle}/prefs`, { muted: false }, 'PATCH');
});

test('an iPhone that turns out to be on Apple\'s other service is remembered there; the same token is one phone', async () => {
  setPhoneTransport(async d => d.kind === 'apns' ? { ...d, env: 'sandbox' } : d);
  await call(amal.cookie, `/api/circles/${circle}/messages`, { body: 'Moved?', client_msg_id: 'm4' });
  await sleep(50);
  assert.equal(one('SELECT endpoint FROM push_subscriptions WHERE user_id = ?', badr.id)!.endpoint, `apns:sandbox:${TOKEN}`);
  await call(badr.cookie, '/api/push/device', IOS);   // the app sends it again as production
  assert.equal((await call(badr.cookie, '/api/push/status')).json.devices, 1, 'still one row for one phone');
});

test('a token Apple or Google says is gone is removed; the app can also remove its own', async () => {
  setPhoneTransport(async () => 'gone');
  await call(amal.cookie, `/api/circles/${circle}/messages`, { body: 'Anyone there?', client_msg_id: 'm3' });
  await sleep(50);
  assert.equal((await call(badr.cookie, '/api/push/status')).json.devices, 0, 'the dead token was dropped');
  await call(badr.cookie, '/api/push/device', IOS);
  assert.equal((await call(badr.cookie, '/api/push/device', IOS, 'DELETE')).status, 200);
  assert.equal((await call(badr.cookie, '/api/push/status')).json.devices, 0);
  const android = { token: 'fcm-token_' + 'x'.repeat(140), platform: 'android' };
  assert.equal((await call(badr.cookie, '/api/push/device', android)).status, 200);
  assert.equal(one('SELECT endpoint FROM push_subscriptions WHERE user_id = ?', badr.id)!.endpoint, `fcm:${android.token}`);
  setPhoneTransport(null);
  run('DELETE FROM push_subscriptions');
});

test('an old Expo token left in the table is dropped instead of sent', async () => {
  run("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, ua) VALUES (?, 'expo:ExponentPushToken[old]', '', '', '')", badr.id);
  setPhoneTransport(async () => { throw new Error('must not be called'); });
  await call(amal.cookie, `/api/circles/${circle}/messages`, { body: 'Clean up', client_msg_id: 'm5' });
  await sleep(50);
  assert.equal((await call(badr.cookie, '/api/push/status')).json.devices, 0);
  setPhoneTransport(null);
});
