process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
// Calls to an iPhone whose app is closed (TAM-08): rung by VoIP push (Apple PushKit, faked here), the call waits for the
// phone to wake and connect, and a call that ended meanwhile is told to it so its CallKit screen stops ringing.
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_CALL_POLL_MS = '1500';
process.env.THIKRA_CALL_GONE_MS = '300';
process.env.THIKRA_CALL_RING_MS = '1500';   // a short ring, so an unanswered call ends inside the test

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-blobs-'));

import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { app } = await import('./index.ts');
const { all } = await import('./db.ts');
const { resetPollClients } = await import('./lib/call-poll.ts');
const { setPushRinger } = await import('./lib/calls.ts');
after(() => resetPollClients());

let n = 0;
async function login(phone: string, name: string) {
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  const res = await post('/api/auth/verify', { phone, code: devCode, name });
  return res.headers.get('set-cookie')!.split(';')[0];
}
const api = async (path: string, cookie: string, body?: unknown) => {
  const res = await app.request(path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json() as any };
};
async function pair() {
  const tag = String(1000000 + ++n * 7919 + Math.floor(Math.random() * 1000)).slice(-7);
  const a = { phone: `+9665${tag}1`, cookie: '' }, b = { phone: `+9665${tag}2`, cookie: '' };
  a.cookie = await login(a.phone, 'ناصر'); b.cookie = await login(b.phone, 'سارة');
  const { json: d } = await api('/api/direct', a.cookie, { phone: b.phone });
  return { a, b, circle: (d.id ?? d.circleId) as number };
}
const notices = (circle: number) => all("SELECT body FROM messages WHERE circle_id = ? AND kind = 'system' ORDER BY id", circle).map(r => JSON.parse(String(r.body).slice(4)).k as string);
const SDP = 'v=0\r\na=fingerprint:sha-256 AA:BB\r\n';
const frame = (cookie: string, client: string, f: unknown) => api('/api/calls/frame', cookie, { client, frame: f });
const events = async (cookie: string, client: string) => (await api(`/api/calls/events?client=${client}`, cookie)).json.events as any[];
/** Keeps asking, as a phone does, until a frame like this arrives; returns everything that came. */
async function until(cookie: string, client: string, want: (e: any) => boolean, first?: Promise<any[]>) {
  const seen: any[] = [];
  for (let i = 0; i < 6; i++) {
    seen.push(...await (i === 0 && first ? first : events(cookie, client)));
    if (seen.some(want)) break;
  }
  return seen;
}


const pushes: Array<{ userId: number; payload: Record<string, unknown> }> = [];
let canPush = true;
setPushRinger({ can: () => canPush, ring: async (userId, payload) => { pushes.push({ userId, payload }); return 1; } });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

test('the VoIP token is accepted only in its right shape', async () => {
  const { a } = await pair();
  const tok = 'ab'.repeat(32);
  assert.equal((await api('/api/push/voip', a.cookie, { token: tok, env: 'sandbox' })).status, 200);
  assert.equal((await api('/api/push/voip', a.cookie, { token: 'nope', env: 'sandbox' })).status, 400);
  assert.equal((await api('/api/push/voip', a.cookie, { token: tok, env: 'staging' })).status, 400);
  assert.equal(all('SELECT COUNT(*) AS n FROM voip_tokens WHERE token = ?', tok)[0].n, 1);
});

test('a closed app is rung by push; when it wakes it gets the call and can answer it', async () => {
  const { a, b, circle } = await pair();
  const ca = 'callerA-' + n, cb = 'wokenPhoneB-' + n, call = `call-push-${n}`;
  pushes.length = 0;
  await frame(a.cookie, ca, { t: 'call_offer', call, circle, sdp: SDP });
  await sleep(20);
  assert.equal(pushes.length, 1, 'B is rung by push');
  assert.equal(pushes[0].payload.call, call);
  assert.equal(pushes[0].payload.name, 'ناصر');
  assert.equal(pushes[0].payload.sdp, undefined, 'no offer in the push: the phone fetches it');
  // B's phone wakes and connects: it is handed the waiting call, offer included.
  const woke = await events(b.cookie, cb);
  const inc = woke.find(e => e.t === 'call_incoming');
  assert.ok(inc && inc.call === call && inc.sdp === SDP, 'the woken phone gets the call');
  const aWaits = events(a.cookie, ca);
  await frame(b.cookie, cb, { t: 'call_answer', call, sdp: SDP });
  assert.ok((await until(a.cookie, ca, e => e.t === 'call_answer', aWaits)).some(e => e.t === 'call_answer'), 'A hears the answer');
  await frame(a.cookie, ca, { t: 'call_end', call });
  assert.ok(notices(circle).includes('callEnded'));
});

test('a call that ends before the woken phone connects is told to it (its CallKit screen stops ringing)', async () => {
  const { a, b, circle } = await pair();
  const ca = 'callerA2-' + n, cb = 'latePhoneB-' + n, call = `call-gone-${n}`;
  await frame(a.cookie, ca, { t: 'call_offer', call, circle, sdp: SDP });
  await frame(a.cookie, ca, { t: 'call_end', call });   // the caller gave up
  const lateRes = await api(`/api/calls/events?client=${cb}`, b.cookie);
  assert.equal(lateRes.status, 200, JSON.stringify(lateRes.json));
  const late = lateRes.json.events as any[];
  assert.ok(late.some(e => e.t === 'call_end' && e.call === call), 'the late phone hears the call is over');
  assert.ok(!late.some(e => e.t === 'call_incoming'), 'and is not rung');
  assert.ok(notices(circle).includes('callMissed'));
});

test('an app that went to the background (left) is rung by push, not left to ring nowhere', async () => {
  const { a, b, circle } = await pair();
  const ca = 'callerA3-' + n, cb = 'awayPhoneB-' + n, call = `call-away-${n}`;
  const bWaits = events(b.cookie, cb);   // B was open and listening…
  await sleep(30);
  assert.equal((await api('/api/calls/leave', b.cookie, { client: cb })).status, 200);   // …then went to the background
  await bWaits;
  pushes.length = 0;
  await frame(a.cookie, ca, { t: 'call_offer', call, circle, sdp: SDP });
  await sleep(20);
  assert.equal(pushes.length, 1, 'rung by push');
  await frame(a.cookie, ca, { t: 'call_end', call });
});

test('no iPhone to push to: "Calling…" until the ring ends, then a missed call (as WhatsApp; no longer refused at once)', async () => {
  const { a, circle } = await pair();
  canPush = false;
  try {
    const ca = 'callerA4-' + n;
    await frame(a.cookie, ca, { t: 'call_offer', call: `call-nopush-${n}`, circle, sdp: SDP });
    const got = await until(a.cookie, ca, e => e.t === 'call_end');
    assert.ok(got.some(e => e.t === 'call_waiting'), '"Calling…"');
    assert.ok(got.some(e => e.t === 'call_end' && e.reason !== 'offline'), 'ends when the ring runs out');
    assert.ok(notices(circle).includes('callMissed'));
  } finally { canPush = true; }
});

test('a closed iPhone: "Calling…" while it is out of reach, "Ringing…" the moment the push wakes it and it asks', async () => {
  const { a, b, circle } = await pair();
  const ca = 'callerA5-' + n, cb = 'wokenPhoneB-' + n, call = `call-woken-${n}`;
  await frame(a.cookie, ca, { t: 'call_offer', call, circle, sdp: SDP });
  const first = await events(a.cookie, ca);
  assert.ok(first.some(e => e.t === 'call_waiting' && e.call === call), 'Apple took the push, but no phone has the call yet: "Calling…"');
  assert.ok(!first.some(e => e.t === 'call_ringing'), 'not "Ringing…" for a phone that may be offline');
  // The push woke B's phone (it has internet): it asks the server and is given the call.
  const got = await until(b.cookie, cb, e => e.t === 'call_incoming');
  assert.ok(got.some(e => e.t === 'call_incoming' && e.call === call), 'the woken phone gets the call');
  const now = await until(a.cookie, ca, e => e.t === 'call_ringing');
  assert.ok(now.some(e => e.t === 'call_ringing' && e.call === call), 'the caller now sees "Ringing…"');
  await frame(a.cookie, ca, { t: 'call_end', call });
});
