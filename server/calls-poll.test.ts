process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
// Voice calls over plain HTTP (TAM-08), for hosts that refuse WebSockets: a device keeps GET /api/calls/events waiting
// and sends its frames with POST /api/calls/frame. The same rules as the socket: ringing, answer, ICE, hang up, the chat line,
// and, as WhatsApp, a call to a phone that is not listening waits ("Calling…") and rings when it comes back; a phone that stops asking counts as gone.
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
/** Keeps asking, as a phone does, until a frame like this arrives; returns everything that came. */
async function until(cookie: string, client: string, want: (e: any) => boolean, first?: Promise<any[]>) {
  const seen: any[] = [];
  for (let i = 0; i < 6; i++) {
    seen.push(...await (i === 0 && first ? first : events(cookie, client)));
    if (seen.some(want)) break;
  }
  return seen;
}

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
  const toA = await until(a.cookie, ca, e => e.t === 'call_answer', aWaits);
  assert.ok(toA.some(e => e.t === 'call_ringing' && e.call === call), 'A was told it rings ("Ringing…")');
  assert.ok(!toA.some(e => e.t === 'call_waiting'), 'never "Calling…": B was there');
  assert.ok(toA.some(e => e.t === 'call_answer'), 'A hears the answer');
  assert.ok((await events(b.cookie, cb)).some(e => e.t === 'call_ice' && e.candidate.candidate === 'cand-a'), 'B gets A\'s held candidate');
  await frame(b.cookie, cb, { t: 'call_ice', call, candidate: { candidate: 'cand-b', sdpMid: '0' } });
  assert.ok((await events(a.cookie, ca)).some(e => e.t === 'call_ice' && e.candidate.candidate === 'cand-b'), 'A gets B\'s candidate');
  await frame(a.cookie, ca, { t: 'call_end', call });
  assert.ok((await events(b.cookie, cb)).some(e => e.t === 'call_end' && e.reason === 'ended'));
  assert.ok(notices(circle).includes('callEnded'));
});

test('nobody listening on the other phone: the caller sees "Calling…", and with nobody back before the ring ends it is a missed call', async () => {
  const { a, circle } = await pair();
  const ca = 'lonely-' + n, call = `call-off-${n}`;
  assert.equal((await frame(a.cookie, ca, { t: 'call_offer', call, circle, sdp: SDP })).status, 200);
  const got = await until(a.cookie, ca, e => e.t === 'call_end');
  assert.ok(got.some(e => e.t === 'call_waiting' && e.call === call), '"Calling…" while nobody is there');
  assert.ok(!got.some(e => e.t === 'call_ringing'), 'never "Ringing…"');
  assert.ok(got.some(e => e.t === 'call_end' && e.reason !== 'offline'), 'not refused at once: it ends when the ring time runs out');
  assert.ok(notices(circle).includes('callMissed'));
});

test('the other phone comes back while it waits: it is rung, the caller sees "Ringing…", and it can be answered', async () => {
  const { a, b, circle } = await pair();
  const ca = 'earlyphone-' + n, cb = 'latephone-' + n, call = `call-late-${n}`;
  await frame(a.cookie, ca, { t: 'call_offer', call, circle, sdp: SDP });
  assert.ok((await until(a.cookie, ca, e => e.t === 'call_waiting')).length, '"Calling…" first');
  const inc = (await until(b.cookie, cb, e => e.t === 'call_incoming')).find(e => e.t === 'call_incoming');
  assert.equal(inc?.call, call, 'B is rung as soon as its phone asks');
  assert.ok(inc.ring_ms <= 1500, 'only for what is left of the ring');
  assert.ok((await until(a.cookie, ca, e => e.t === 'call_ringing')).some(e => e.t === 'call_ringing'), 'A now sees "Ringing…"');
  await frame(b.cookie, cb, { t: 'call_answer', call, sdp: SDP });
  assert.ok((await until(a.cookie, ca, e => e.t === 'call_answer')).some(e => e.t === 'call_answer'));
  await frame(a.cookie, ca, { t: 'call_end', call });
});

test('a phone that stops asking is gone: a ringing call to it goes back to "Calling…" for the caller, and it is no longer "busy"', async () => {
  const { a, b, circle } = await pair();
  const ca = 'callerA-' + n, cb = 'quietB-' + n, call = `call-gone-${n}`;
  const bRung = events(b.cookie, cb);
  await new Promise(r => setTimeout(r, 30));
  await frame(a.cookie, ca, { t: 'call_offer', call, circle, sdp: SDP });
  const first = await events(a.cookie, ca);        // "Ringing…": B is there
  assert.ok(first.some(e => e.t === 'call_ringing'));
  const aWaits = events(a.cookie, ca);            // the caller's phone keeps listening while it rings
  await bRung;                                    // B's request returns with the ring, and B never asks again
  await new Promise(r => setTimeout(r, 400));     // longer than THIKRA_CALL_GONE_MS
  assert.ok(sweepPollClients() >= 1, 'B is gone');
  assert.ok((await until(a.cookie, ca, e => e.t === 'call_waiting', aWaits)).some(e => e.t === 'call_waiting'), 'the caller is told at once: back to "Calling…"');
  assert.ok((await until(a.cookie, ca, e => e.t === 'call_end')).some(e => e.t === 'call_end'), 'and the call ends when the ring time runs out');
  // B is not left "busy": a new call to B is not refused as busy.
  const again = `call-again-${n}`;
  await frame(a.cookie, ca, { t: 'call_offer', call: again, circle, sdp: SDP });
  const after = await until(a.cookie, ca, e => e.call === again && (e.t === 'call_waiting' || e.t === 'call_end'));
  assert.ok(!after.some(e => e.call === again && e.t === 'call_end' && e.reason === 'busy'));
  await frame(a.cookie, ca, { t: 'call_end', call: again });
});

test('bad requests are refused: a malformed client id, or a frame that is not a call frame', async () => {
  const { a } = await pair();
  assert.equal((await api('/api/calls/events?client=x', a.cookie)).status, 400);
  assert.equal((await frame(a.cookie, 'short', { t: 'call_offer' })).status, 400);
  assert.equal((await frame(a.cookie, 'goodclient1', { t: 'send' })).status, 400);
});

test('without a socket, the same channel carries "online" and "typing": a page on screen is online, one that goes away is not', async () => {
  const { a, b, circle } = await pair();
  const ca = 'pageOfA-' + n, cb = 'pageOfB-' + n;
  const live = (cookie: string, client: string, f: unknown) => api('/api/live/frame', cookie, { client, frame: f });
  const idOf = async (cookie: string) => (await api('/api/me', cookie)).json.id as number;
  const aid = await idOf(a.cookie), bid = await idOf(b.cookie);
  const online = async (cookie: string, id: number) => (await api(`/api/presence?ids=${id}`, cookie)).json[0]?.online;
  await api(`/api/requests/${circle}/accept`, b.cookie, {});   // presence is only between people who share an accepted chat
  // B's page keeps its events request waiting; A's page says it is on screen.
  const bWaits = events(b.cookie, cb);
  await new Promise(r => setTimeout(r, 30));
  assert.equal((await live(a.cookie, ca, { t: 'visible', on: true })).status, 200);
  assert.equal(await online(b.cookie, aid), true, 'A is online');
  assert.ok((await until(b.cookie, cb, e => e.t === 'presence' && e.user === aid, bWaits)).some(e => e.t === 'presence' && e.online === true), 'B is told at once');
  // A types: B's page hears it on the same request.
  const bWaits2 = events(b.cookie, cb);
  await new Promise(r => setTimeout(r, 30));
  assert.equal((await live(a.cookie, ca, { t: 'typing', circle, on: true, kind: 'text' })).status, 200);
  const typing = (await until(b.cookie, cb, e => e.t === 'typing', bWaits2)).find(e => e.t === 'typing');
  assert.equal(typing?.user, aid); assert.equal(typing?.circle, circle);
  // Typing in a chat that is not yours is refused.
  assert.equal((await live(a.cookie, ca, { t: 'typing', circle: 999999, on: true })).status, 404);
  // A's page closes: A is no longer online (after the short grace time).
  await api('/api/calls/leave', a.cookie, { client: ca });
  await new Promise(r => setTimeout(r, 4300));
  assert.equal(await online(b.cookie, aid), false, 'gone');
  void bid;
});

test('a hang-up that overtakes its own offer: the late offer rings nobody; the same offer sent twice is not an error', async () => {
  const { a, b, circle } = await pair();
  const ca = 'phoneA-late-' + n, cb = 'phoneB-late-' + n, call = `call-late-${n}`;
  // The caller gave up before the server saw the offer: the end comes first, the offer later.
  await frame(a.cookie, ca, { t: 'call_end', call });
  await frame(a.cookie, ca, { t: 'call_offer', call, circle, sdp: SDP });
  const toA = await events(a.cookie, ca);
  assert.equal(toA.find(e => e.call === call)?.reason, 'cancelled');
  const bQuiet = events(b.cookie, cb);
  await new Promise(r => setTimeout(r, 50));
  // A second, normal call: its offer sent twice by a phone that retried.
  const call2 = `call-twice-${n}`;
  await frame(a.cookie, ca, { t: 'call_offer', call: call2, circle, sdp: SDP });
  await frame(a.cookie, ca, { t: 'call_offer', call: call2, circle, sdp: SDP });
  const toB = await bQuiet;
  assert.ok(!toB.some(e => e.call === call), 'the cancelled call never rang B');
  assert.ok(toB.some(e => e.t === 'call_incoming' && e.call === call2), 'the real call rings B');
  const toA2 = await events(a.cookie, ca);
  assert.ok(!toA2.some(e => e.t === 'call_end' && e.call === call2), 'the repeat was not refused');
  await frame(a.cookie, ca, { t: 'call_end', call: call2 });
});
