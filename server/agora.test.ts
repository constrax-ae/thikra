process.env.THIKRA_DEV = '1';
// Agora tokens for call audio: only the two people in a call, only while it rings or goes on, never without keys.
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_BACKUP = '0';
process.env.AGORA_APP_ID = '0123456789abcdef0123456789abcdef';           // test values, not a real project
process.env.AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-blobs-'));

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { app } = await import('./index.ts');
const { agoraPass } = await import('./lib/agora.ts');

let n = 0;
async function person(name: string) {
  const phone = `+96655${String(Date.now() % 100000).padStart(5, '0')}${String(n++).padStart(2, '0')}`;
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  const res = await post('/api/auth/verify', { phone, code: devCode, name });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const call = async (path: string, body?: unknown) => {
    const r = await app.request(path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json().catch(() => ({})) as any };
  };
  const id = (await call('/api/me')).json.id as number;
  return { phone, cookie, id, call };
}
const SDP = 'v=0\r\na=fingerprint:sha-256 AA:BB\r\n';

test('the token is a signed Agora token for this call and this person', () => {
  const p = agoraPass('call-abcdefgh', 42)!;
  assert.equal(p.appId, process.env.AGORA_APP_ID);
  assert.equal(p.channel, 'call-abcdefgh');
  assert.equal(p.uid, 42);
  assert.match(p.token, /^007[A-Za-z0-9+/=]+$/);   // AccessToken2
  assert.ok(Date.parse(p.expiresAt) > Date.now() + 3500_000);
  assert.ok(!p.token.includes(process.env.AGORA_APP_CERTIFICATE!), 'the certificate itself never leaves the server');
});

test('the caller and the callee get a token while it rings and once answered; nobody else, and not after the end', async () => {
  const a = await person('Caller'), b = await person('Callee'), stranger = await person('Stranger');
  const circle = (await a.call('/api/direct', { phone: b.phone })).json.id as number;
  assert.equal((await a.call('/api/calls/agora')).json.configured, true);
  // Both devices are listening on the long poll, as on tamtim.com.
  const ca = 'web-caller-1234', cb = 'web-callee-1234';
  void a.call(`/api/calls/events?client=${ca}`); void b.call(`/api/calls/events?client=${cb}`);
  await new Promise(r => setTimeout(r, 50));
  const id = `call-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  assert.equal((await a.call('/api/calls/frame', { client: ca, frame: { t: 'call_offer', call: id, circle, sdp: SDP } })).status, 200);
  await new Promise(r => setTimeout(r, 50));

  const mine = await a.call(`/api/calls/${id}/agora`);
  assert.equal(mine.status, 200);
  assert.equal(mine.json.channel, id); assert.equal(mine.json.uid, a.id);
  // The callee joins the channel while it rings (silently; neither side sends before the answer), so answering is instant.
  const early = await b.call(`/api/calls/${id}/agora`);
  assert.equal(early.status, 200); assert.equal(early.json.uid, b.id); assert.equal(early.json.channel, id);
  assert.notEqual(early.json.token, mine.json.token, 'each person has their own token');
  assert.equal((await stranger.call(`/api/calls/${id}/agora`)).status, 404);
  assert.equal((await a.call('/api/calls/nope!/agora')).status, 404);

  void b.call(`/api/calls/events?client=${cb}`);
  assert.equal((await b.call('/api/calls/frame', { client: cb, frame: { t: 'call_answer', call: id, sdp: SDP } })).status, 200);
  await new Promise(r => setTimeout(r, 50));
  const theirs = await b.call(`/api/calls/${id}/agora`);
  assert.equal(theirs.status, 200); assert.equal(theirs.json.uid, b.id); assert.equal(theirs.json.channel, id);

  await a.call('/api/calls/frame', { client: ca, frame: { t: 'call_end', call: id, reason: 'hangup' } });
  await new Promise(r => setTimeout(r, 50));
  assert.equal((await a.call(`/api/calls/${id}/agora`)).status, 404, 'a finished call has no channel');
});

test('a call that was declined has no token for either side any more', async () => {
  const a = await person('Caller'), b = await person('Callee');
  const circle = (await a.call('/api/direct', { phone: b.phone })).json.id as number;
  const ca = 'web-caller-5678', cb = 'web-callee-5678';
  void a.call(`/api/calls/events?client=${ca}`); void b.call(`/api/calls/events?client=${cb}`);
  await new Promise(r => setTimeout(r, 50));
  const id = `call-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  assert.equal((await a.call('/api/calls/frame', { client: ca, frame: { t: 'call_offer', call: id, circle, sdp: SDP } })).status, 200);
  await new Promise(r => setTimeout(r, 50));
  assert.equal((await b.call(`/api/calls/${id}/agora`)).status, 200);
  assert.equal((await b.call('/api/calls/frame', { client: cb, frame: { t: 'call_end', call: id, reason: 'decline' } })).status, 200);
  await new Promise(r => setTimeout(r, 50));
  assert.equal((await b.call(`/api/calls/${id}/agora`)).status, 404);
  assert.equal((await a.call(`/api/calls/${id}/agora`)).status, 404);
});
