// The nightly review, step 1 (docs/FAMILY-AGENT-NIGHTLY-DESIGN.md): a circle can work "nightly": during the day the agent only flags,
// after the circle's local midnight and a quiet hour the day is counted and reviewed (or closed without any reading).
process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-nightly-'));

import { test } from 'node:test';
import assert from 'node:assert/strict';
const { app } = await import('./index.ts');
const { one, all, run } = await import('./db.ts');
const { runNightlyReviews } = await import('./lib/nightly.ts');

let n = 0;
async function login(name: string) {
  const phone = `+9665${String(8_100_000 + n++).padStart(8, '0')}`;
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  const res = await post('/api/auth/verify', { phone, code: devCode, name });
  return res.headers.get('set-cookie')!.split(';')[0];
}
const api = async (cookie: string, path: string, method = 'GET', body?: unknown) => {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) as any };
};
async function family(mode: 'live' | 'nightly' = 'nightly') {
  const owner = await login('المالك'), a = await login('خالد'), b = await login('سعد');
  const id = (await api(owner, '/api/circles', 'POST', { name: 'عائلة' })).json.id as number;
  const code = (await api(owner, `/api/circles/${id}`)).json.inviteCode;
  for (const c of [a, b]) await api(c, '/api/circles/join', 'POST', { code });
  await api(owner, `/api/circles/${id}`, 'PATCH', { agentActive: true, sensitivity: 'lenient', agentMode: mode, timezone: 'Asia/Dubai' });
  return { id, owner, a, b };
}
const say = (cookie: string, id: number, body: string) => api(cookie, `/api/circles/${id}/messages`, 'POST', { body });
const entries = async (cookie: string, id: number) => (await api(cookie, `/api/circles/${id}/archive`)).json as any[];
const NEWS = 'رزقنا بمولود اليوم، ألف مبروك لأخوي';
/** Put every message of the circle at one UTC time (as if the day had happened then). */
const place = (id: number, utc: string) => run('UPDATE messages SET created_at = ? WHERE circle_id = ?', utc, id);
/** One circle's part of a run (every test shares one database, so a run also touches the others'). */
const runFor = async (id: number, now: Date) => (await runNightlyReviews(now)).filter(x => x.circleId === id);
const NOW = new Date('2026-12-30T05:00:00Z');   // 09:00 in the Gulf: the day before is 2026-12-29 there

test('a manager sets the mode and the time zone, and an invalid one is refused', async () => {
  const { id, owner, a } = await family('live');
  assert.equal(one('SELECT agent_mode m, timezone t FROM circles WHERE id = ?', id)!.m, 'live');
  assert.equal((await api(owner, `/api/circles/${id}`, 'PATCH', { agentMode: 'nightly', timezone: 'America/New_York' })).status, 200);
  const d = (await api(owner, `/api/circles/${id}`)).json;
  assert.deepEqual([d.agentMode, d.timezone], ['nightly', 'America/New_York']);
  assert.equal((await api(owner, `/api/circles/${id}`, 'PATCH', { agentMode: 'sometimes' })).json.error, 'invalid_value');
  assert.equal((await api(owner, `/api/circles/${id}`, 'PATCH', { timezone: 'Mars/Olympus' })).json.error, 'invalid_value');
  // a member who is not a manager changes nothing
  await api(a, `/api/circles/${id}`, 'PATCH', { agentMode: 'live', timezone: 'UTC' });
  const after = (await api(owner, `/api/circles/${id}`)).json;
  assert.deepEqual([after.agentMode, after.timezone], ['nightly', 'America/New_York']);
});

test('in a nightly circle the agent only flags during the day; in a live circle it documents at once, as before', async () => {
  const night = await family('nightly');
  await say(night.a, night.id, NEWS);
  assert.equal((await entries(night.owner, night.id)).length, 0, 'no entry is written during the day');
  assert.equal(one("SELECT COUNT(*) c FROM messages WHERE circle_id = ? AND archive_status = 'flagged'", night.id)!.c, 1);
  const live = await family('live');
  await say(live.a, live.id, NEWS);
  assert.equal((await entries(live.owner, live.id)).length, 1);
});

test('a manual request is documented at once, in either mode', async () => {
  const { id, owner, a } = await family('nightly');
  const m = (await say(a, id, 'اليوم عيد ميلاد ابني الصغير')).json;
  assert.equal((await api(a, `/api/messages/${m.id}/archive`, 'POST', {})).status, 200);
  assert.equal((await entries(owner, id)).length, 1);
});

test('after the circle\'s midnight and a quiet hour, a day with a flagged message is reviewed, and the rules write its entry', async () => {
  const { id, owner, a } = await family('nightly');
  await say(a, id, NEWS);
  place(id, '2026-12-29 08:00:00');                       // 12:00 in the Gulf, the day being reviewed
  const r = await runFor(id, NOW);
  assert.deepEqual(r.map(x => [x.circleId, x.day, x.status, x.reason, x.entries]), [[id, '2026-12-29', 'reviewed', 'flagged', 1]]);
  const list = await entries(owner, id);
  assert.equal(list.length, 1);
  assert.equal(list[0].eventDate, '2026-12-29', 'the event date is the day it happened');
  assert.equal(one("SELECT archive_status s FROM messages WHERE circle_id = ? AND body = ?", id, NEWS)!.s, 'archived');
  assert.deepEqual(await runFor(id, NOW), [], 'a day is reviewed once');
});

test('the entry written at night keeps the whole conversation of the day around it, replies included', async () => {
  const { id, owner, a } = await family('nightly');
  await say(a, id, NEWS);
  await say(owner, id, 'ألف مبروك');
  await say(a, id, 'الله يبارك فيك');
  place(id, '2026-12-29 08:00:00');
  await runFor(id, NOW);
  const [e] = await entries(owner, id);
  const lines = (await api(owner, `/api/archive/${e.id}/excerpt`)).json;
  assert.deepEqual(lines.map((l: any) => l.body), [NEWS, 'ألف مبروك', 'الله يبارك فيك']);
  assert.equal(lines[0].anchor, true);
});

test('an ordinary day is closed without anyone reading it', async () => {
  const { id, owner, a, b } = await family('nightly');
  await say(a, id, 'صباح الخير'); await say(b, id, 'الله يسعد صباحك');
  place(id, '2026-12-29 08:00:00');
  const r = await runFor(id, NOW);
  assert.deepEqual(r.map(x => [x.status, x.reason, x.entries]), [['closed', 'quiet', 0]]);
  assert.equal((await entries(owner, id)).length, 0);
});

test('it waits for the circle to be quiet after midnight, and goes ahead at the cut-off hour whatever', async () => {
  const { id, a } = await family('nightly');
  await say(a, id, NEWS);
  place(id, '2026-12-29 19:50:00');                       // 23:50 in the Gulf
  assert.deepEqual(await runFor(id, new Date('2026-12-29T20:30:00Z')), [], '00:30 local, only 40 minutes since the last message');
  assert.equal((await runFor(id, new Date('2026-12-29T21:00:00Z'))).length, 1, '01:00 local, 70 minutes quiet');
  // a circle that is still chatting at 03:30 is left alone, and at 04:00 local the review goes ahead whatever
  const busy = await family('nightly');
  await say(busy.a, busy.id, NEWS);
  place(busy.id, '2026-12-29 19:50:00');
  const late = await say(busy.a, busy.id, 'ما زلنا نتكلم');
  run('UPDATE messages SET created_at = ? WHERE id = ?', '2026-12-29 23:50:00', late.json.id);   // 03:50 local
  assert.deepEqual(await runFor(busy.id, new Date('2026-12-29T23:59:00Z')), [], '03:59 local, the last message was 9 minutes ago');
  assert.equal((await runFor(busy.id, new Date('2026-12-30T00:00:00Z'))).length, 1, '04:00 local: the cut-off');
});

test('a day far above the circle\'s own normal is reviewed even with nothing flagged', async () => {
  const { id, a } = await family('nightly');
  place(id, '2026-12-01 08:00:00');
  run("UPDATE circles SET created_at = '2026-12-01 08:00:00' WHERE id = ?", id);
  const uid = one('SELECT user_id u FROM messages WHERE circle_id = ? AND user_id IS NOT NULL LIMIT 1', id)?.u ?? one('SELECT owner_id u FROM circles WHERE id = ?', id)!.u;
  const put = (at: string, k: number) => { for (let i = 0; i < k; i++) run("INSERT INTO messages (circle_id, user_id, kind, body, created_at) VALUES (?, ?, 'text', 'x', ?)", id, uid, at); };
  for (let d = 15; d <= 28; d++) put(`2026-12-${String(d).padStart(2, '0')} 08:00:00`, 5);   // the circle's normal: about five a day
  put('2026-12-29 08:00:00', 45);                                                           // yesterday: forty-five
  void a;
  const r = await runFor(id, NOW);
  assert.deepEqual(r.map(x => [x.status, x.reason, x.entries]), [['reviewed', 'unusual', 0]]);
  assert.equal(one('SELECT note n FROM agent_reviews WHERE circle_id = ? AND day = ?', id, '2026-12-29')!.n, 'no_provider');
});

test('circles that are live, switched off or encrypted are left alone', async () => {
  const live = await family('live');
  await say(live.a, live.id, NEWS); place(live.id, '2026-12-29 08:00:00');
  const off = await family('nightly');
  await api(off.owner, `/api/circles/${off.id}`, 'PATCH', { agentActive: false });
  await say(off.a, off.id, NEWS); place(off.id, '2026-12-29 08:00:00');
  const reviewed = (await runNightlyReviews(NOW)).map(x => x.circleId);
  assert.ok(!reviewed.includes(live.id) && !reviewed.includes(off.id));
  assert.equal(all('SELECT 1 FROM agent_reviews WHERE circle_id IN (?, ?)', live.id, off.id).length, 0);
});
