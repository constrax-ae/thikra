process.env.THIKRA_DEV = '1';
// Group voice calls (TAM-09): ringing a group, joining, leaving, declining, adding people, the chat line and the call log.
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_BACKUP = '0';
process.env.THIKRA_CALL_RING_MS = '300';
process.env.THIKRA_GCALL_STALE_MS = '200';
process.env.AGORA_APP_ID = '0123456789abcdef0123456789abcdef';           // test values, not a real project
process.env.AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-blobs-'));

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { app } = await import('./index.ts');
const { attachCalls } = await import('./lib/calls.ts');
const { sweepGroupCalls } = await import('./lib/groupCalls.ts');

let n = 0;
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function person(name: string, online = true) {
  const phone = `+96656${String(Date.now() % 100000).padStart(5, '0')}${String(n++).padStart(2, '0')}`;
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
  if (online) attachCalls(id, e => events.push(e));   // a device waiting for calls
  return { phone, id, call, events, name };
}
type P = Awaited<ReturnType<typeof person>>;
async function group(owner: P, others: P[], kind: 'group' | 'circle' = 'group') {
  for (const o of others) await o.call('/api/direct', { phone: owner.phone });   // people who know each other are added straight away (not invited)
  const id = (await owner.call('/api/circles', { name: 'Cousins', kind })).json.id as number;
  const r = await owner.call(`/api/circles/${id}/members`, { phones: others.map(o => o.phone) });
  assert.ok(r.status < 300 && r.json.added.length === others.length, JSON.stringify(r.json));
  return id;
}
const newId = () => `g-${Math.random().toString(36).slice(2)}-${Date.now()}`;
const lastOf = (p: P, t: string) => [...p.events].reverse().find(e => e.t === t);
const sysIn = async (p: P, circle: number) => (await p.call(`/api/circles/${circle}/messages`)).json;

test('starting a group call rings every member with a device open, and gives the starter a pass and a key', async () => {
  const a = await person('Ana'), b = await person('Badr'), c = await person('Carla'), off = await person('Offline', false);
  const circle = await group(a, [b, c, off]);
  const id = newId();
  const r = await a.call('/api/groupcalls', { circle, id });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.call.id, id);
  assert.match(r.json.key, /^[0-9a-f]{32}$/);
  assert.equal(r.json.agora.channel, id);
  assert.equal(r.json.agora.uid, a.id);
  assert.deepEqual(r.json.call.participants.map((x: any) => x.id), [a.id]);
  assert.deepEqual(new Set(r.json.call.ringing), new Set([b.id, c.id]), 'the member with nothing open is not rung');
  const ring = lastOf(b, 'gcall_ring');
  assert.equal(ring.call, id); assert.equal(ring.circle, circle); assert.equal(ring.title, 'Cousins'); assert.equal(ring.from.id, a.id);
  assert.ok(!lastOf(a, 'gcall_ring'), 'the starter is not rung');

  // The chat shows the call going on, to members only.
  assert.equal((await c.call(`/api/groupcalls/active?circle=${circle}`)).json.call.id, id);
  const stranger = await person('Stranger');
  assert.equal((await stranger.call(`/api/groupcalls/active?circle=${circle}`)).json.call, null);
  assert.equal((await stranger.call(`/api/groupcalls/${id}/join`, {})).status, 404);

  // Badr answers: same key, his own pass; everyone in the call hears who is in it; his ringing stops.
  const j = await b.call(`/api/groupcalls/${id}/join`, {});
  assert.equal(j.status, 200);
  assert.equal(j.json.key, r.json.key);
  assert.equal(j.json.agora.uid, b.id);
  assert.equal(lastOf(b, 'gcall_stop').reason, 'answered');
  assert.deepEqual(lastOf(a, 'gcall_state').call.participants.map((x: any) => x.id).sort(), [a.id, b.id].sort());

  // Carla declines; the call goes on.
  await c.call(`/api/groupcalls/${id}/decline`, {});
  assert.equal(lastOf(c, 'gcall_stop').reason, 'declined');
  assert.deepEqual(lastOf(a, 'gcall_state').call.ringing, []);

  // Muting shows to the others.
  await b.call(`/api/groupcalls/${id}/beat`, { muted: true });
  assert.equal(lastOf(a, 'gcall_state').call.participants.find((x: any) => x.id === b.id).muted, true);

  // Ana leaves: Badr is still in it. Badr leaves: it ends, with one line in the chat and a row per person in the log.
  await a.call(`/api/groupcalls/${id}/leave`, {});
  assert.equal(lastOf(a, 'gcall_end').reason, 'left');
  assert.deepEqual(lastOf(b, 'gcall_state').call.participants.map((x: any) => x.id), [b.id]);
  await b.call(`/api/groupcalls/${id}/leave`, {});
  assert.equal((await b.call(`/api/groupcalls/active?circle=${circle}`)).json.call, null);
  const msgs = await sysIn(a, circle);
  const list = Array.isArray(msgs) ? msgs : msgs.messages;
  const line = list.find((m: any) => typeof m.body === 'string' && m.body.includes('groupCallEnded'));
  assert.ok(line, 'a "group call ended" line in the chat');
  assert.equal(JSON.parse(line.body.slice(4)).a.caller, a.id);

  const histA = (await a.call('/api/calls/history')).json, histB = (await b.call('/api/calls/history')).json;
  const histC = (await c.call('/api/calls/history')).json, histOff = (await off.call('/api/calls/history')).json;
  assert.equal(histA.length, 1, 'the starter sees one row, not one per member');
  assert.equal(histA[0].group.name, 'Cousins'); assert.equal(histA[0].direction, 'out'); assert.equal(histA[0].outcome, 'answered');
  assert.equal(histB[0].outcome, 'answered'); assert.equal(histB[0].direction, 'in');
  assert.equal(histC[0].outcome, 'declined');
  assert.equal(histOff[0].outcome, 'missed', 'a member who could not be rung still sees the missed call');
});

test('starting when a call is already going on in the chat joins it; one call per person', async () => {
  const a = await person('A'), b = await person('B'), c = await person('C');
  const circle = await group(a, [b, c]);
  const first = (await a.call('/api/groupcalls', { circle, id: newId() })).json.call.id;
  const again = await b.call('/api/groupcalls', { circle, id: newId() });
  assert.equal(again.json.call.id, first, 'B joined the running call instead of starting another');
  // A one-to-one call to someone in a group call is busy.
  const other = await group(c, [a], 'circle');
  assert.equal((await c.call('/api/groupcalls', { circle: other, id: newId() })).json.call.ringing.includes(a.id), false, 'A is in a call: not rung');
  for (const p of [a, b, c]) await p.call(`/api/groupcalls/${first}/leave`, {});
});

test('nobody answers: the call ends by itself and the chat says it was missed', async () => {
  const a = await person('Alone'), b = await person('Busy');
  const circle = await group(a, [b]);
  const id = newId();
  await a.call('/api/groupcalls', { circle, id });
  await wait(450);   // the ring (300 ms in this test) runs out
  assert.equal(lastOf(b, 'gcall_stop').reason, 'timeout');
  assert.equal(lastOf(a, 'gcall_end').reason, 'no_answer');
  const list = await sysIn(a, circle);
  assert.ok((Array.isArray(list) ? list : list.messages).some((m: any) => String(m.body).includes('groupCallMissed')));
});

test('add participant rings another member; a device that stops beating is taken out; direct chats and strangers are refused', async () => {
  const a = await person('Host'), b = await person('Guest'), late = await person('Late');
  const circle = await group(a, [b, late]);
  const id = newId();
  await a.call('/api/groupcalls', { circle, id });
  await b.call(`/api/groupcalls/${id}/join`, {});
  await late.call(`/api/groupcalls/${id}/decline`, {});
  const r = await b.call(`/api/groupcalls/${id}/ring`, { users: [late.id, 999999] });
  assert.deepEqual(r.json.rung, [late.id], 'only members of the chat are rung');
  assert.equal(lastOf(late, 'gcall_ring').from.id, b.id);

  // Host's tab is closed without saying goodbye: after the stale time it is taken out; Guest stays.
  await wait(250);
  await b.call(`/api/groupcalls/${id}/beat`, {});
  sweepGroupCalls();
  assert.equal(lastOf(a, 'gcall_end').reason, 'lost');
  assert.deepEqual(lastOf(b, 'gcall_state').call.participants.map((x: any) => x.id), [b.id]);
  await b.call(`/api/groupcalls/${id}/leave`, {});

  const d = (await a.call('/api/direct', { phone: b.phone })).json.id;
  assert.equal((await a.call('/api/groupcalls', { circle: d, id: newId() })).json.error, 'not_a_group');
  assert.equal((await a.call('/api/groupcalls', { circle, id: 'x' })).status, 400);
});

test('a member whose iPhone is closed is rung by VoIP push; the woken phone gets the ring, or the stop if it came too late', async () => {
  const { setPushRinger } = await import('./lib/calls.ts');
  const pushes: Array<{ userId: number; payload: Record<string, unknown> }> = [];
  const pushable = new Set<number>();
  setPushRinger({ can: u => pushable.has(u), ring: async (userId, payload) => { pushes.push({ userId, payload }); return 1; } });
  try {
    const a = await person('Amal'), b = await person('Bilal', false), c = await person('Closed', false);
    pushable.add(b.id); pushable.add(c.id);
    const circle = await group(a, [b, c]);
    const id = newId();
    const r = await a.call('/api/groupcalls', { circle, id });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(new Set(r.json.call.ringing), new Set([b.id, c.id]));
    const toB = pushes.find(p => p.userId === b.id)!;
    assert.equal(toB.payload.call, id);
    assert.equal(toB.payload.group, true);
    assert.equal(toB.payload.name, 'Cousins');
    assert.equal(toB.payload.caller_name, 'Amal');
    // Bilal's phone wakes and starts listening: it is handed the ring, and can join.
    const woke: any[] = [];
    attachCalls(b.id, e => woke.push(e));
    const ring = woke.find(e => e.t === 'gcall_ring');
    assert.equal(ring?.call, id);
    assert.equal(ring.title, 'Cousins');
    assert.ok(ring.ring_ms > 0);
    assert.equal((await b.call(`/api/groupcalls/${id}/join`, {})).status, 200);
    // Closed's ring times out before that phone wakes: when it connects it is told to stop (CallKit stops ringing).
    await wait(450);
    const late: any[] = [];
    attachCalls(c.id, e => late.push(e));
    assert.ok(!late.some(e => e.t === 'gcall_ring'));
    assert.deepEqual(late.find(e => e.t === 'gcall_stop'), { t: 'gcall_stop', call: id, reason: 'timeout' });
    await a.call(`/api/groupcalls/${id}/leave`, {}); await b.call(`/api/groupcalls/${id}/leave`, {});
  } finally { setPushRinger(null); }
});

test('a phone that cannot be pushed is not rung, and the push failing stops its ring', async () => {
  const { setPushRinger } = await import('./lib/calls.ts');
  setPushRinger({ can: () => true, ring: async () => 0 });   // Apple took nothing
  try {
    const a = await person('Aziz'), b = await person('Gone', false);
    const circle = await group(a, [b]);
    const id = newId();
    const r = await a.call('/api/groupcalls', { circle, id });
    assert.equal(r.status, 200);
    await wait(30);
    const s = await a.call(`/api/groupcalls/active?circle=${circle}`);
    assert.equal(s.json.call, null, 'nobody left to ring: the call ends as no answer');
  } finally { setPushRinger(null); }
});
