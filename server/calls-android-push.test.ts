// A call to an Android phone whose app is closed: Google gets a high-priority data push the app turns into its full-screen
// call (kind 'incoming_call', the same fields as a message notification), Decline on it works with the notification's
// token alone, and the end of the ring is pushed too ('call_ended') so the phone stops. Google itself is faked.
process.env.THIKRA_DEV = '1';
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_CALL_POLL_MS = '1500';
process.env.THIKRA_CALL_GONE_MS = '300';
process.env.THIKRA_CALL_RING_MS = '20000';
process.env.THIKRA_PUBLIC_URL = 'https://tamtim.test';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-blobs-'));
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
process.env.THIKRA_FCM_SERVICE_ACCOUNT = JSON.stringify({ project_id: 'tamtim-test', client_email: 'push@tamtim-test.iam', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
const { app } = await import('./index.ts');
const { all } = await import('./db.ts');
const { resetPollClients } = await import('./lib/call-poll.ts');
const { setFcmSend } = await import('./fcm.ts');
after(() => { resetPollClients(); setFcmSend(null); });

const sent: Array<{ token: string; data: Record<string, unknown>; ttl?: number }> = [];
setFcmSend(async (token, m) => { sent.push({ token, data: m.data, ttl: m.ttl }); return 'ok'; });

async function login(phone: string, name: string) {
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  return (await post('/api/auth/verify', { phone, code: devCode, name })).headers.get('set-cookie')!.split(';')[0];
}
const api = async (path: string, cookie: string | undefined, body?: unknown) => {
  const res = await app.request(path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json() as any };
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const SDP = 'v=0\r\na=fingerprint:sha-256 AA:BB\r\n';

const a = await login('+966500770001', 'Nasser'), b = await login('+966500770002', 'Sara');
const dj = (await api('/api/direct', a, { phone: '+966500770002' })).json; const circle = (dj.id ?? dj.circleId) as number;
const bId = (await api('/api/me', b)).json.id as number, aId = (await api('/api/me', a)).json.id as number;
await api('/api/push/device', b, { platform: 'android', token: 'fcm-token-for-sara-0123456789' });

test('a closed Android phone is rung by a data push; Decline on its notification ends the call as declined', async () => {
  await api('/api/calls/frame', a, { client: 'callerAndroid-1', frame: { t: 'call_offer', call: 'call-and-1', circle, sdp: SDP } });
  await sleep(80);
  const ring = sent.find(s => s.data.kind === 'incoming_call')!;
  assert.ok(ring, 'Google was asked to ring Sara\'s phone');
  assert.equal(ring.token, 'fcm-token-for-sara-0123456789');
  assert.equal(ring.data.category, 'call'); assert.equal(ring.data.call, 'call-and-1');
  assert.equal(ring.data.circleId, circle); assert.equal(ring.data.circle, circle, 'the old field too');
  assert.equal(ring.data.senderId, aId); assert.equal(ring.data.senderName, 'Nasser');
  assert.equal(ring.data.api, 'https://tamtim.test'); assert.equal(typeof ring.data.act, 'string');
  assert.equal(ring.ttl, 20, 'Google drops it once the ring time is over');

  const d = await api('/api/push/act/decline', undefined, { t: ring.data.act, call: 'call-and-1' });
  assert.equal(d.status, 200); assert.equal(d.json.declined, true);
  await sleep(50);
  const log = all('SELECT outcome FROM call_log WHERE circle_id = ? ORDER BY id DESC LIMIT 1', circle)[0];
  assert.equal(log?.outcome, 'declined');
  const stop = sent.find(s => s.data.kind === 'call_ended' && s.data.call === 'call-and-1');
  assert.ok(stop, 'the phone is told the ring is over'); assert.equal(stop!.data.reason, 'declined');
  assert.equal((await api('/api/push/act/decline', undefined, { t: ring.data.act })).json.declined, false, 'nothing left to decline');
  assert.equal((await api('/api/push/act/decline', undefined, { t: 'forged.token' })).status, 401);
});

test('the closed Android phone says its call notification is up: the caller goes from "Calling…" to "Ringing…"', async () => {
  sent.length = 0;
  await api('/api/calls/frame', a, { client: 'callerAndroid-1', frame: { t: 'call_offer', call: 'call-and-r', circle, sdp: SDP } });
  await sleep(80);
  const ring = sent.find(s => s.data.kind === 'incoming_call' && s.data.call === 'call-and-r')!;
  assert.ok(ring, 'the phone was rung by push');
  let seen = (await api('/api/calls/events?client=callerAndroid-1', a)).json.events as Array<{ t: string; call?: string }>;
  assert.ok(seen.some(e => e.t === 'call_waiting' && e.call === 'call-and-r'), '"Calling…" until the phone says it rings');
  const r = await api('/api/push/act/ringing', undefined, { t: ring.data.act, call: 'call-and-r' });
  assert.equal(r.status, 200); assert.equal(r.json.ringing, true);
  seen = (await api('/api/calls/events?client=callerAndroid-1', a)).json.events;
  assert.ok(seen.some(e => e.t === 'call_ringing' && e.call === 'call-and-r'), 'then "Ringing…"');
  assert.equal((await api('/api/push/act/ringing', undefined, { t: ring.data.act, call: 'other-call' })).json.ringing, false, 'only the call it was rung for');
  assert.equal((await api('/api/push/act/ringing', undefined, { t: 'forged.token' })).status, 401);
  await api('/api/calls/frame', a, { client: 'callerAndroid-1', frame: { t: 'call_end', call: 'call-and-r' } });
  await sleep(80);
});

test('a missed call reaches the Android phone as kind missed_call, in the message fields', async () => {
  sent.length = 0;
  await api('/api/calls/frame', a, { client: 'callerAndroid-1', frame: { t: 'call_offer', call: 'call-and-2', circle, sdp: SDP } });
  await sleep(50);
  await api('/api/calls/frame', a, { client: 'callerAndroid-1', frame: { t: 'call_end', call: 'call-and-2' } });   // the caller gives up: missed
  await sleep(80);
  const missed = sent.find(s => s.data.kind === 'missed_call')!;
  assert.ok(missed, 'a missed-call notification');
  assert.equal(missed.data.category, 'call'); assert.equal(missed.data.senderName, 'Nasser'); assert.equal(missed.data.circle, circle);
  assert.ok(sent.some(s => s.data.kind === 'call_ended' && s.data.call === 'call-and-2'), 'and the ringing stops');
  void bId;
});
