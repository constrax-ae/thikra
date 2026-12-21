process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
// Voice calls over plain HTTP (TAM-08), for hosts that refuse WebSockets: a device keeps GET /api/calls/events waiting
// and sends its frames with POST /api/calls/frame. The same rules as the socket: ringing, answer, ICE, hang up, the chat line,
// "offline" when the other phone is not listening, and a phone that stops asking counts as gone.
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_CALL_POLL_MS = '1500';
process.env.THIKRA_CALL_GONE_MS = '300';

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-blobs-'));

import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { app } = await import('./index.ts');
const { all } = await import('./db.ts');
const { sweepPollClients, resetPollClients } = await import('./lib/call-poll.ts');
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

test('a whole call over HTTP: ringing, answer, ICE both ways, hang up, and the chat line', async () => {
  const { a, b, circle } = await pair();
  const ca = 'phoneA-' + n, cb = 'phoneB-' + n, call = `call-poll-${n}`;
  const bRung = events(b.cookie, cb);   // B's phone is listening (one request waiting, as a phone keeps)
  await new Promise(r => setTimeout(r, 50));
  assert.equal((await frame(a.cookie, ca, { t: 'call_offer', call, circle, sdp: SDP })).status, 200);
  const aWaits = events(a.cookie, ca);   // A's phone waits for the answer
  const inc = (await bRung).find(e => e.t === 'call_incoming');
  assert.ok(inc, 'B is rung');
  assert.equal(inc.call, call);
  assert.equal(inc.sdp, SDP);
  // A sends a candidate while it is still ringing: held, then given to B with the answer.
  await frame(a.cookie, ca, { t: 'call_ice', call, candidate: { candidate: 'cand-a', sdpMid: '0' } });
  await frame(b.cookie, cb, { t: 'call_answer', call, sdp: SDP });
  const toA = await aWaits;
  assert.ok(toA.some(e => e.t === 'call_answer'), 'A hears the answer');
  assert.ok((await events(b.cookie, cb)).some(e => e.t === 'call_ice' && e.candidate.candidate === 'cand-a'), 'B gets A\'s held candidate');
  await frame(b.cookie, cb, { t: 'call_ice', call, candidate: { candidate: 'cand-b', sdpMid: '0' } });
  assert.ok((await events(a.cookie, ca)).some(e => e.t === 'call_ice' && e.candidate.candidate === 'cand-b'), 'A gets B\'s candidate');
  await frame(a.cookie, ca, { t: 'call_end', call });
  assert.ok((await events(b.cookie, cb)).some(e => e.t === 'call_end' && e.reason === 'ended'));
  assert.ok(notices(circle).includes('callEnded'));
});

test('nobody listening on the other phone: the caller is told "offline" at once and the chat says missed', async () => {
  const { a, circle } = await pair();
  const ca = 'lonely-' + n;
  await frame(a.cookie, ca, { t: 'call_offer', call: `call-off-${n}`, circle, sdp: SDP });
  const got = await events(a.cookie, ca);
  assert.ok(got.some(e => e.t === 'call_end' && e.reason === 'offline'));
  assert.ok(notices(circle).includes('callMissed'));
});

test('a phone that stops asking is gone: a ringing call to it ends for the caller, and it is no longer "busy"', async () => {
  const { a, b, circle } = await pair();
  const ca = 'callerA-' + n, cb = 'quietB-' + n, call = `call-gone-${n}`;
  const bRung = events(b.cookie, cb);
  await new Promise(r => setTimeout(r, 30));
  await frame(a.cookie, ca, { t: 'call_offer', call, circle, sdp: SDP });
  const aWaits = events(a.cookie, ca);            // the caller's phone keeps listening while it rings
  await bRung;                                    // B's request returns with the ring, and B never asks again
  await new Promise(r => setTimeout(r, 400));     // longer than THIKRA_CALL_GONE_MS
  assert.ok(sweepPollClients() >= 1, 'B is gone');
  assert.ok((await aWaits).some(e => e.t === 'call_end' && e.reason === 'offline'), 'the caller is told at once');
});

test('bad requests are refused: a malformed client id, or a frame that is not a call frame', async () => {
  const { a } = await pair();
  assert.equal((await api('/api/calls/events?client=x', a.cookie)).status, 400);
  assert.equal((await frame(a.cookie, 'short', { t: 'call_offer' })).status, 400);
  assert.equal((await frame(a.cookie, 'goodclient1', { t: 'send' })).status, 400);
});
