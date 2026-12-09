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
const TOKEN = 'ExponentPushToken[abcdefghijklmnop]';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

test('a phone token is checked, stored, and woken for a new message like a browser is', async () => {
  assert.equal((await call(badr.cookie, '/api/push/device', { token: 'not-a-token' })).status, 400);
  assert.equal((await call(badr.cookie, '/api/push/device', { token: TOKEN })).status, 200);
  assert.equal((await call(badr.cookie, '/api/push/status')).json.devices, 1);
  const got: Array<{ token: string; title: string; body: string; circle: number }> = [];
  setPhoneTransport(async (token, p) => { got.push({ token, title: p.title, body: p.body, circle: p.circle }); });
  assert.equal((await call(amal.cookie, `/api/circles/${circle}/messages`, { body: 'Dinner at *eight*', client_msg_id: 'm1' })).status, 201);
  await sleep(50);
  assert.equal(got.length, 1, 'Badr\'s phone was woken; Amal, the sender, was not');
  assert.deepEqual(got[0], { token: TOKEN, title: 'Home', body: 'Amal: Dinner at eight', circle });
});

test('a muted chat stays quiet on the phone too', async () => {
  const got: string[] = [];
  setPhoneTransport(async t => { got.push(t); });
  await call(badr.cookie, `/api/circles/${circle}/prefs`, { muted: true }, 'PATCH');
  await call(amal.cookie, `/api/circles/${circle}/messages`, { body: 'Quiet one', client_msg_id: 'm2' });
  await sleep(50);
  assert.equal(got.length, 0);
  await call(badr.cookie, `/api/circles/${circle}/prefs`, { muted: false }, 'PATCH');
});

test('a token the push service says is gone is removed; the app can also remove its own', async () => {
  setPhoneTransport(async () => { throw new GoneToken(); });
  await call(amal.cookie, `/api/circles/${circle}/messages`, { body: 'Anyone there?', client_msg_id: 'm3' });
  await sleep(50);
  assert.equal((await call(badr.cookie, '/api/push/status')).json.devices, 0, 'the dead token was dropped');
  await call(badr.cookie, '/api/push/device', { token: TOKEN });
  assert.equal((await call(badr.cookie, '/api/push/device', { token: TOKEN }, 'DELETE')).status, 200);
  assert.equal((await call(badr.cookie, '/api/push/status')).json.devices, 0);
  setPhoneTransport(null);
  run('DELETE FROM push_subscriptions');
});
