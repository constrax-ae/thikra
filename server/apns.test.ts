// The direct Apple sender: the signed token, the payload's shape, and what Apple's answers mean. Apple itself is faked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { apnsConfig, apnsPayload, apnsSend, apnsToken, resetApnsConfig, setApnsSend, type ApnsEnv } from './apns.ts';
import { fcmBody } from './fcm.ts';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
process.env.THIKRA_APNS_KEY_ID = 'ABCDE12345';
process.env.THIKRA_APNS_TEAM_ID = 'TEAM123456';
// As pasted into a one-line setting: the line breaks written as \n.
process.env.THIKRA_APNS_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().replace(/\n/g, '\\n');
resetApnsConfig();

test('the settings are read, and the signed token is one Apple accepts (ES256, the key id, the team)', () => {
  const c = apnsConfig();
  assert.ok(c);
  assert.equal(c!.topic, 'family.tamtim.app');
  const t = apnsToken(c!, 1_700_000_000_000);
  const [h, p, sig] = t.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h!, 'base64url').toString()), { alg: 'ES256', kid: 'ABCDE12345' });
  assert.deepEqual(JSON.parse(Buffer.from(p!, 'base64url').toString()), { iss: 'TEAM123456', iat: 1_700_000_000 });
  const ok = createVerify('sha256').update(`${h}.${p}`).verify({ key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig!, 'base64url'));
  assert.ok(ok, 'the signature checks out with the public half of the key');
  assert.equal(apnsToken(c!, 1_700_000_000_000 + 10 * 60_000), t, 'kept for a while, not signed again for every notification');
});

test('without the settings nothing is sent and the reason is clear', async () => {
  const keep = process.env.THIKRA_APNS_KEY;
  delete process.env.THIKRA_APNS_KEY; resetApnsConfig();
  assert.equal(apnsConfig(), null);
  setApnsSend(null);
  await assert.rejects(apnsSend('production', 'ab'.repeat(32), { title: 't', body: 'b', threadId: 'c1', data: {} }), /apns_not_configured/);
  process.env.THIKRA_APNS_KEY = keep; resetApnsConfig();
});

test('the payload: the alert, its thread, and the data where the app reads it ("body")', () => {
  const p = JSON.parse(apnsPayload({ title: 'Home', body: 'Amal: hi', threadId: 'c7', data: { circle: 7, enc: 1 } }));
  assert.deepEqual(p, { aps: { alert: { title: 'Home', body: 'Amal: hi' }, sound: 'default', 'thread-id': 'c7' }, body: { circle: 7, enc: 1 } });
});

test('Apple\'s answers: delivered, the other service, and dead tokens', async () => {
  const m = { title: 't', body: 'b', threadId: 'c1', data: {} };
  const calls: ApnsEnv[] = [];
  setApnsSend(async env => { calls.push(env); return { ok: true }; });
  assert.equal(await apnsSend('production', 'ab'.repeat(32), m), 'production');
  // A development phone sent as production: Apple says BadDeviceToken there and takes it on sandbox.
  calls.length = 0;
  setApnsSend(async env => { calls.push(env); return env === 'sandbox' ? { ok: true } : { ok: false, status: 400, reason: 'BadDeviceToken' }; });
  assert.equal(await apnsSend('production', 'ab'.repeat(32), m), 'sandbox');
  assert.deepEqual(calls, ['production', 'sandbox']);
  setApnsSend(async () => ({ ok: false, status: 400, reason: 'BadDeviceToken' }));
  assert.equal(await apnsSend('production', 'ab'.repeat(32), m), 'gone', 'bad on both: gone');
  setApnsSend(async () => ({ ok: false, status: 410, reason: 'Unregistered' }));
  assert.equal(await apnsSend('production', 'ab'.repeat(32), m), 'gone', 'the app was removed');
  setApnsSend(async () => ({ ok: false, status: 403, reason: 'InvalidProviderToken' }));
  await assert.rejects(apnsSend('production', 'ab'.repeat(32), m), /apns_403_InvalidProviderToken/, 'a wrong key is an error, not a dead phone');
  setApnsSend(null);
});

test('Android: a data message in the shape the app shows by itself, with the chat in "body"', () => {
  const b = fcmBody('tok', { title: 'Home', body: 'Amal: hi', tag: 'c7', data: { circle: 7 } });
  assert.equal(b.message.token, 'tok');
  assert.equal(b.message.android.priority, 'HIGH');
  assert.deepEqual(JSON.parse(b.message.data.body), { circle: 7 });
  assert.equal(b.message.data.title, 'Home');
  assert.equal(b.message.data.message, 'Amal: hi');
  assert.equal(b.message.data.channelId, 'messages');
});
