process.env.THIKRA_DEV = '1';
// TAM-09, capacity: a group call at its agreed size (32 people). Everyone joins at the same moment, beats, some drop out
// and reconnect, one more is refused, and every person's device ends with the same view of who is in the call.
// The voice itself goes through Agora (its own capacity); this measures Tamtim's own part: the call's state and its messages.
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_BACKUP = '0';
process.env.THIKRA_CALL_RING_MS = '60000';
process.env.THIKRA_GCALL_STALE_MS = '60000';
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
const { MAX_IN_CALL } = await import('./lib/groupCalls.ts');
const { run } = await import('./db.ts');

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
  return { phone, id, call, events, name };
}
const lastState = (p: { events: any[] }) => [...p.events].reverse().find(e => e.t === 'gcall_state')?.call;
const ms = (t: number) => Math.round(performance.now() - t);

test(`a group call at its full size (${MAX_IN_CALL}): all join at once, beat, drop and reconnect; the next is refused; every device agrees`, async () => {
  assert.equal(MAX_IN_CALL, 32, 'the agreed size');
  const people = [];
  for (let i = 0; i < MAX_IN_CALL + 1; i++) people.push(await person(`P${i}`));
  const [owner, ...others] = people;
  const circle = (await owner.call('/api/circles', { name: 'Big family', kind: 'group' })).json.id as number;
  // Put everyone in the group directly (adding 32 people through invitations is not what this measures).
  for (const p of others) run('INSERT OR IGNORE INTO circle_members (circle_id, user_id, role, request) VALUES (?, ?, ?, 0)', circle, p.id, 'member');

  const id = `load-${Date.now()}`;
  let t = performance.now();
  const started = await owner.call('/api/groupcalls', { circle, id });
  assert.equal(started.status, 200, JSON.stringify(started.json));
  const tStart = ms(t);
  const rung = others.filter(p => p.events.some(e => e.t === 'gcall_ring')).length;

  // 31 more join at the same moment: 32 in the call.
  const joiners = others.slice(0, MAX_IN_CALL - 1);
  t = performance.now();
  const joins = await Promise.all(joiners.map(p => p.call(`/api/groupcalls/${id}/join`, {})));
  const tJoin = ms(t);
  assert.deepEqual(joins.map(j => j.status).filter(s => s !== 200), [], 'every join accepted');

  // The 33rd is refused: the call is full.
  const extra = others[others.length - 1];
  const refused = await extra.call(`/api/groupcalls/${id}/join`, {});
  assert.notEqual(refused.status, 200);
  assert.equal(refused.json.error, 'call_full');

  // Five rounds of beats from all 32 at once (a beat every ~10 s each in real life).
  t = performance.now();
  for (let r = 0; r < 5; r++) {
    const beats = await Promise.all([owner, ...joiners].map(p => p.call(`/api/groupcalls/${id}/beat`, { muted: r % 2 === 0 })));
    assert.deepEqual(beats.map(b => b.status).filter(s => s !== 200), [], 'every beat accepted');
  }
  const tBeat = ms(t) / 5;

  // Eight drop out (network lost) and come back at once.
  const flaky = joiners.slice(0, 8);
  await Promise.all(flaky.map(p => p.call(`/api/groupcalls/${id}/leave`, {})));
  t = performance.now();
  const back = await Promise.all(flaky.map(p => p.call(`/api/groupcalls/${id}/join`, {})));
  const tRejoin = ms(t);
  assert.deepEqual(back.map(b => b.status).filter(s => s !== 200), [], 'everyone who dropped got back in');

  // Every device in the call ends with the same, full list.
  const inCall = [owner, ...joiners];
  const views = inCall.map(p => lastState(p));
  for (const v of views) {
    assert.ok(v, 'each device was told who is in the call');
    assert.equal(v.participants.length, MAX_IN_CALL);
  }
  const ids = (v: any) => v.participants.map((x: any) => x.id).sort().join(',');
  assert.equal(new Set(views.map(ids)).size, 1, 'everyone sees the same people');
  const active = await owner.call(`/api/groupcalls/active?circle=${circle}`);
  assert.equal(active.status, 200);

  // Everyone leaves: the call ends, once, for everyone.
  await Promise.all(inCall.map(p => p.call(`/api/groupcalls/${id}/leave`, {})));
  const ended = inCall.filter(p => p.events.some(e => e.t === 'gcall_end')).length;
  const frames = people.reduce((s, p) => s + p.events.length, 0);

  console.log(`[capacity] ${MAX_IN_CALL} people: start ${tStart} ms (rang ${rung}), ${MAX_IN_CALL - 1} joins at once ${tJoin} ms, a round of ${MAX_IN_CALL} beats ${Math.round(tBeat)} ms, 8 rejoins ${tRejoin} ms, ${frames} messages to devices, call ended for ${ended}`);
  assert.equal(rung, others.length, 'every member with a device was rung');
  assert.ok(tJoin < 5000, `joins took ${tJoin} ms`);
  assert.ok(tBeat < 2000, `a round of beats took ${tBeat} ms`);
});
