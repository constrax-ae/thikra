process.env.THIKRA_DEV = '1';
// Voice Calling Migration V2.1: calls move from Agora to WebRTC peer to peer with Cloudflare TURN as the fallback.
// The provider switch, Cloudflare credentials (made on the server, never its token on a device), relay-only mode,
// group calls peer to peer (mesh) with their set-up relay, and the call-quality reports for the Ops page.
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_BACKUP = '0';
process.env.THIKRA_CALL_RING_MS = '2000';
process.env.THIKRA_GCALL_MESH_MAX = '3';
process.env.AGORA_APP_ID = '0123456789abcdef0123456789abcdef';           // test values, not a real project
process.env.AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-blobs-'));

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const { app } = await import('./index.ts');
const { attachCalls } = await import('./lib/calls.ts');
const { callProvider, setTurnFetch } = await import('./lib/callProvider.ts');
const { callQualitySummary, rememberCall } = await import('./lib/callQuality.ts');
const { resetGroupCalls } = await import('./lib/groupCalls.ts');
const { one } = await import('./db.ts');

let n = 0;
async function person(name: string) {
  const phone = `+96657${String(Date.now() % 100000).padStart(5, '0')}${String(n++).padStart(2, '0')}`;
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  const res = await post('/api/auth/verify', { phone, code: devCode, name });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const call = async (path: string, body?: unknown) => {
    const r = await app.request(path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json().catch(() => ({})) as any };
  };
  const id = (await call('/api/me')).json.id as number;
  const events: any[] = [];
  attachCalls(id, e => events.push(e));
  return { phone, id, call, events };
}
type P = Awaited<ReturnType<typeof person>>;
async function group(owner: P, others: P[]) {
  for (const o of others) await o.call('/api/direct', { phone: owner.phone });
  const id = (await owner.call('/api/circles', { name: 'Cousins', kind: 'group' })).json.id as number;
  const r = await owner.call(`/api/circles/${id}/members`, { phones: others.map(o => o.phone) });
  assert.ok(r.status < 300, JSON.stringify(r.json));
  return id;
}
const newId = () => `g-${Math.random().toString(36).slice(2)}-${Date.now()}`;

const CF = { iceServers: [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443'] },
  { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:3478?transport=tcp', 'turns:turn.cloudflare.com:443?transport=tcp'], username: 'opaque-user', credential: 'short-lived-pass' },
] };
let asked: Array<{ url: string; init: any }> = [];
function cloudflareOn(answer: () => Response | Promise<Response> = () => new Response(JSON.stringify(CF), { status: 201 })) {
  process.env.CLOUDFLARE_TURN_KEY_ID = 'turnkey123';
  process.env.CLOUDFLARE_TURN_KEY_TOKEN = 'k1-test-token-not-real';
  asked = [];
  setTurnFetch((async (url: any, init: any) => { asked.push({ url: String(url), init }); return answer(); }) as typeof fetch);
}
afterEach(() => {
  delete process.env.CLOUDFLARE_TURN_KEY_ID; delete process.env.CLOUDFLARE_TURN_KEY_TOKEN;
  delete process.env.THIKRA_CALL_PROVIDER; delete process.env.THIKRA_ICE_RELAY_ONLY;
  setTurnFetch(null);
  resetGroupCalls();
});

test('the provider: Agora while only its keys are set; WebRTC once Cloudflare TURN is set; THIKRA_CALL_PROVIDER decides', async () => {
  assert.equal(callProvider(), 'agora');
  const a = await person('Ana');
  assert.equal((await a.call('/api/calls/agora')).json.configured, true);
  cloudflareOn();
  assert.equal(callProvider(), 'webrtc');
  assert.equal((await a.call('/api/calls/agora')).json.configured, false, 'apps stop using Agora for one-to-one calls');
  process.env.THIKRA_CALL_PROVIDER = 'agora';
  assert.equal(callProvider(), 'agora', 'the way back, without removing the Cloudflare keys');
  process.env.THIKRA_CALL_PROVIDER = 'webrtc';
  delete process.env.CLOUDFLARE_TURN_KEY_ID;
  assert.equal(callProvider(), 'webrtc', 'WebRTC can be chosen without a relay (STUN only)');
});

test('ICE credentials come from Cloudflare for each request; the device never gets the Cloudflare token', async () => {
  const a = await person('Badr');
  cloudflareOn();
  const r = await a.call('/api/calls/ice-credentials', {});
  assert.equal(r.status, 200);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].url, 'https://rtc.live.cloudflare.com/v1/turn/keys/turnkey123/credentials/generate-ice-servers');
  assert.equal(asked[0].init.method, 'POST');
  assert.equal(asked[0].init.headers.authorization, 'Bearer k1-test-token-not-real');
  assert.equal(JSON.parse(asked[0].init.body).ttl, 14_400);
  assert.equal(r.json.turn, true);
  assert.equal(r.json.provider, 'webrtc');
  assert.deepEqual(r.json.iceServers, CF.iceServers);
  assert.ok(!JSON.stringify(r.json).includes('k1-test-token'), 'the token stays on the server');
  assert.equal(r.json.iceTransportPolicy, undefined, 'direct is preferred: the relay is only the fallback');
  // The old GET (apps in the stores) answers the same.
  assert.deepEqual((await a.call('/api/calls/ice')).json.iceServers, CF.iceServers);
});

test('relay-only mode: every call goes through TURN, so neither side sees the other\u2019s IP address', async () => {
  const a = await person('Carla');
  cloudflareOn();
  process.env.THIKRA_ICE_RELAY_ONLY = '1';
  const r = await a.call('/api/calls/ice-credentials', {});
  assert.equal(r.json.iceTransportPolicy, 'relay');
  assert.equal(r.json.relayOnly, true);
});

test('Cloudflare down or refusing: the call still gets STUN, and the failure is not passed to the device', async () => {
  const a = await person('Dana');
  cloudflareOn(() => new Response('{"error":"bad key"}', { status: 401 }));
  const r = await a.call('/api/calls/ice-credentials', {});
  assert.equal(r.status, 200);
  assert.equal(r.json.turn, false);
  assert.ok(r.json.iceServers.every((s: any) => s.urls.every((u: string) => u.startsWith('stun:'))));
  cloudflareOn(() => { throw new Error('network'); });
  assert.equal((await a.call('/api/calls/ice-credentials', {})).json.turn, false);
});

test('group calls without Agora go peer to peer: no Agora pass, a small cap, and the set-up messages reach only people in the call', async () => {
  cloudflareOn();
  const a = await person('Eli'), b = await person('Fay'), c = await person('Gus'), d = await person('Hoda'), out = await person('Out');
  const circle = await group(a, [b, c, d]);
  const id = newId();
  const s = await a.call('/api/groupcalls', { circle, id });
  assert.equal(s.status, 200, JSON.stringify(s.json));
  assert.equal(s.json.mode, 'mesh');
  assert.equal(s.json.agora, null);
  assert.equal(s.json.call.max, 3);
  assert.equal((await a.call(`/api/groupcalls/${id}/agora`)).status, 404, 'no Agora tokens for a mesh call');

  assert.equal((await b.call(`/api/groupcalls/${id}/join`, {})).json.mode, 'mesh');
  // Badr joined later, so he offers to Eli; Eli answers; candidates go both ways.
  assert.equal((await b.call(`/api/groupcalls/${id}/signal`, { to: a.id, sig: { kind: 'offer', sdp: 'v=0\r\n' } })).status, 200);
  const got = [...a.events].reverse().find(e => e.t === 'gcall_sig');
  assert.deepEqual(got, { t: 'gcall_sig', call: id, from: b.id, sig: { kind: 'offer', sdp: 'v=0\r\n' } });
  assert.equal((await a.call(`/api/groupcalls/${id}/signal`, { to: b.id, sig: { kind: 'ice', candidate: { candidate: 'candidate:1 1 udp 1 1.2.3.4 5 typ host' } } })).status, 200);
  assert.equal([...b.events].reverse().find(e => e.t === 'gcall_sig').sig.kind, 'ice');

  // Not to someone who has not joined, not from outside, not a made-up kind.
  assert.equal((await a.call(`/api/groupcalls/${id}/signal`, { to: c.id, sig: { kind: 'offer', sdp: 'x' } })).status, 404);
  assert.equal((await out.call(`/api/groupcalls/${id}/signal`, { to: a.id, sig: { kind: 'offer', sdp: 'x' } })).status, 404);
  assert.equal((await a.call(`/api/groupcalls/${id}/signal`, { to: b.id, sig: { kind: 'shell', sdp: 'x' } })).status, 400);

  // Full at the cap.
  assert.equal((await c.call(`/api/groupcalls/${id}/join`, {})).status, 200);
  const full = await d.call(`/api/groupcalls/${id}/join`, {});
  assert.equal(full.status, 409); assert.equal(full.json.error, 'call_full');
});

test('a group call started while Agora is the provider stays on Agora, with its pass, and has no mesh relay', async () => {
  const a = await person('Ida'), b = await person('Jad');
  const circle = await group(a, [b]);
  const id = newId();
  const s = await a.call('/api/groupcalls', { circle, id });
  assert.equal(s.json.mode, 'agora');
  assert.equal(s.json.agora.channel, id);
  await b.call(`/api/groupcalls/${id}/join`, {});
  assert.equal((await a.call(`/api/groupcalls/${id}/signal`, { to: b.id, sig: { kind: 'offer', sdp: 'x' } })).json.error, 'not_mesh');
});

test('call reports: one per device per call, checked, and summed for the Ops page with relay cost against Agora', async () => {
  const a = await person('Kim'), b = await person('Lia'), x = await person('Stranger');
  rememberCall('call-aaaaaaaa1', [a.id, b.id]); rememberCall('call-bbbbbbbb2', [a.id]);
  const before = callQualitySummary(30);
  assert.equal((await x.call('/api/calls/report', { call: 'call-aaaaaaaa1', platform: 'ios', path: 'relay', outcome: 'ok', secs: 60, relayBytes: 1e12 })).status, 400, 'only someone who was in the call reports it');
  assert.equal((await a.call('/api/calls/report', { call: 'call-zzzzzzzz9', platform: 'ios', path: 'direct', outcome: 'ok' })).status, 400, 'a call the server never saw');
  assert.equal((await a.call('/api/calls/report', { call: 'call-aaaaaaaa1', platform: 'ios', path: 'direct', outcome: 'ok', setupMs: 900, secs: 600, rttMs: 80, jitterMs: 10, lossPct: 0.5 })).status, 200);
  assert.equal((await b.call('/api/calls/report', { call: 'call-aaaaaaaa1', platform: 'android', path: 'relay', proto: 'udp', outcome: 'ok', setupMs: 2500, secs: 600, relayBytes: 4_000_000, reconnects: 1, reconnectsOk: 1 })).status, 200);
  assert.equal((await a.call('/api/calls/report', { call: 'call-bbbbbbbb2', platform: 'web', path: 'none', outcome: 'failed', setupMs: 15000 })).status, 200);
  assert.equal((await a.call('/api/calls/report', { call: 'call-aaaaaaaa1', platform: 'ios', path: 'direct', outcome: 'ok', secs: 9999 })).status, 200, 'a repeat is accepted but not counted twice');
  assert.equal((await a.call('/api/calls/report', { call: 'bad id!', platform: 'ios', path: 'direct', outcome: 'ok' })).status, 400);
  assert.equal((await a.call('/api/calls/report', { call: 'call-cccccccc3', platform: 'tv', path: 'direct', outcome: 'ok' })).status, 400);
  const s = callQualitySummary(30);
  assert.equal(s.calls - before.calls, 2);
  assert.equal(s.reports - before.reports, 3);
  assert.equal(s.failed - before.failed, 1);
  assert.equal(s.directPct, 50); assert.equal(s.relayPct, 50);
  assert.equal(s.relayByProto.udp, 1);
  assert.equal(s.reconnectPct, 100);
  assert.equal(s.minutes, 10, 'a call counts once, by its longest side');
  assert.ok(s.agoraUSD > s.turnUSD && s.savedUSD > 0);
  // Relay traffic is bounded by the call's length (64 kB a second), so a report cannot invent a large bill.
  rememberCall('call-dddddddd4', [b.id]);
  const g0 = callQualitySummary(30).relayGB;
  assert.equal((await b.call('/api/calls/report', { call: 'call-dddddddd4', platform: 'web', path: 'relay', proto: 'tcp', outcome: 'ok', secs: 10, relayBytes: 1e12 })).status, 200);
  assert.ok(callQualitySummary(30).relayGB - g0 <= 0.001, '10 s may carry at most 640 kB, not 1 TB');
  assert.ok(s.setupP95Ms! >= 15000);
  // Someone who leaves a group call and joins again reports each stretch: both are counted, not only the first.
  rememberCall('call-eeeeeeee5', [b.id]);
  await b.call('/api/calls/report', { call: 'call-eeeeeeee5', group: true, platform: 'ios', path: 'direct', outcome: 'ok', secs: 7, reconnects: 1, reconnectsOk: 1 });
  await b.call('/api/calls/report', { call: 'call-eeeeeeee5', group: true, platform: 'ios', path: 'direct', outcome: 'ok', secs: 41 });
  const row = one('SELECT secs, reconnects FROM call_quality WHERE call_id = ? AND user_id = ?', 'call-eeeeeeee5', b.id)!;
  assert.equal(row.secs, 48); assert.equal(row.reconnects, 1);
});

test('reconnecting an answered call: the caller re-offers with an ICE restart, the callee re-answers or asks for one; nobody else can', async () => {
  const a = await person('Mo'), b = await person('Nur'), x = await person('Other');
  const circle = (await a.call('/api/direct', { phone: b.phone })).json.id as number;
  const SDP = 'v=0\r\na=fingerprint:sha-256 AA:BB\r\n';
  const ca = 'web-re-caller-1', cb = 'web-re-callee-1';
  const poll = (p: P, client: string) => p.call(`/api/calls/events?client=${client}`).then(r => r.json.events as any[]);
  void poll(a, ca); void poll(b, cb);
  await new Promise(r => setTimeout(r, 50));
  const id = `call-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  await a.call('/api/calls/frame', { client: ca, frame: { t: 'call_offer', call: id, circle, sdp: SDP } });
  await new Promise(r => setTimeout(r, 50));
  // A re-offer before the answer goes nowhere.
  let bEvents = poll(b, cb);
  await a.call('/api/calls/frame', { client: ca, frame: { t: 'call_reoffer', call: id, sdp: SDP } });
  await b.call('/api/calls/frame', { client: cb, frame: { t: 'call_answer', call: id, sdp: SDP } });
  assert.ok(!(await bEvents).some(e => e.t === 'call_reoffer'), 'no restart while it still rings');
  assert.ok((await poll(a, ca)).some(e => e.t === 'call_answer'), 'the caller has the answer (and nothing else waits in its queue)');

  bEvents = poll(b, cb);
  await a.call('/api/calls/frame', { client: ca, frame: { t: 'call_reoffer', call: id, sdp: SDP + 'a=ice-options:trickle\r\n' } });
  const got = (await bEvents).find(e => e.t === 'call_reoffer');
  assert.equal(got.call, id); assert.match(got.sdp, /trickle/);

  let aEvents = poll(a, ca);
  await b.call('/api/calls/frame', { client: cb, frame: { t: 'call_reanswer', call: id, sdp: SDP } });
  assert.ok((await aEvents).some(e => e.t === 'call_reanswer' && e.call === id));

  aEvents = poll(a, ca);
  await b.call('/api/calls/frame', { client: cb, frame: { t: 'call_restart', call: id } });
  assert.ok((await aEvents).some(e => e.t === 'call_restart' && e.call === id));

  // Someone else, or another device of the callee, cannot.
  void poll(x, 'web-other-1');
  bEvents = poll(b, cb);
  await x.call('/api/calls/frame', { client: 'web-other-1', frame: { t: 'call_reoffer', call: id, sdp: SDP } });
  await b.call('/api/calls/frame', { client: 'web-callee-2', frame: { t: 'call_reoffer', call: id, sdp: SDP } });
  await a.call('/api/calls/frame', { client: ca, frame: { t: 'call_end', call: id } });
  const last = await bEvents;
  assert.ok(!last.some(e => e.t === 'call_reoffer'), JSON.stringify(last));
});
