process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
// Reminders kept by the server (TAM-03..05), the call log (TAM-08 Calls tab) and mentions in a status (TAM-10).

process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_BACKUP = '0';

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-blobs-'));

import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { app, startServer } = await import('./index.ts');
const { run, one } = await import('./db.ts');
const server = startServer(0);
await new Promise(r => server.once('listening', r));
after(() => { server.close(); server.closeAllConnections?.(); });

const call = async (cookie: string, path: string, method = 'GET', body?: unknown) => {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => ({})) as any };
};
let n = 0;
async function person(name: string) {
  const phone = `+96653${String(Date.now() % 100000).padStart(5, '0')}${String(n++).padStart(2, '0')}`;
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  const res = await post('/api/auth/verify', { phone, code: devCode, name });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const id = (await call(cookie, '/api/me')).json.id as number;
  return { cookie, name, id, phone };
}
/** A family circle with `owner` and the others in it. */
async function family(owner: { cookie: string }, ...others: Array<{ cookie: string }>) {
  const id = (await call(owner.cookie, '/api/circles', 'POST', { name: 'Family', kind: 'circle' })).json.id as number;
  const code = (await call(owner.cookie, `/api/circles/${id}`)).json.inviteCode as string;
  for (const o of others) await call(o.cookie, '/api/circles/join', 'POST', { code });
  return id;
}
/** A one-to-one chat both have accepted: friends. */
async function friends(a: { cookie: string }, b: { cookie: string; phone: string }) {
  const id = (await call(a.cookie, '/api/direct', 'POST', { phone: b.phone })).json.id as number;
  await call(a.cookie, `/api/circles/${id}/messages`, 'POST', { body: 'hi', client_msg_id: `m${n++}` });
  await call(b.cookie, `/api/requests/${id}/accept`, 'POST', {});
  return id;
}

const { whenIn, deliverDue, nextTime, fromWall, wall } = await import('./lib/reminders.ts');
const { callFrame, attachCalls } = await import('./lib/calls.ts');
const DUBAI = 'Asia/Dubai';
const at = (iso: string) => new Date(iso);

test('a time is found in English and Arabic, in the person\'s zone, and only in the future', () => {
  const now = at('2026-12-21T06:00:00Z');   // 10:00 in Dubai, a Monday
  const w = (s: string) => { const r = whenIn(s, DUBAI, now); return r && { ...wall(DUBAI, r.at), hasTime: r.hasTime }; };
  assert.deepEqual(w('call grandma tomorrow at 5pm'), { y: 2026, m: 12, d: 22, h: 17, min: 0, wd: 2, hasTime: true });
  assert.equal(w('dinner on friday')?.d, 25);
  assert.equal(w('dinner on friday')?.h, 9);   // no clock time: 9 in the morning that day
  assert.deepEqual(w('نتغدى بكرة الساعة ٢'), { y: 2026, m: 12, d: 22, h: 14, min: 0, wd: 2, hasTime: true });
  assert.equal(w('العشاء يوم الجمعة الساعة 8 مساء')?.d, 25);
  assert.equal(w('العشاء يوم الجمعة الساعة 8 مساء')?.h, 20);
  assert.equal(w('موعد الطبيب الساعة 10 صباحا')?.d, 22);   // 10 this morning has passed: tomorrow
  const later = whenIn('ذكرني بعد ساعتين', DUBAI, now)!;
  assert.equal(later.at.getTime() - now.getTime(), 2 * 3600_000);
  assert.equal(whenIn('we met yesterday at 5', DUBAI, now), null);
  assert.equal(whenIn('how are you', DUBAI, now), null);
  assert.equal(whenIn('كيف حالك', DUBAI, now), null);
});

test('a repeat keeps its local time; delivery tells everyone once and moves a repeat on', async () => {
  const due = fromWall(DUBAI, 2026, 1, 31, 8, 30).toISOString();
  assert.equal(nextTime(due, 'daily', DUBAI, at(due)), fromWall(DUBAI, 2026, 2, 1, 8, 30).toISOString());
  assert.equal(nextTime(due, 'weekly', DUBAI, at(due)), fromWall(DUBAI, 2026, 2, 7, 8, 30).toISOString());
  const a = await person('Mona'), b = await person('Sami');
  const fam = await family(a, b);
  const past = new Date(Date.now() - 60_000).toISOString();
  const once = (await call(a.cookie, '/api/reminders', 'POST', { title: 'Pick up the cake', dueAt: past, circleId: fam, recipients: [b.id] })).json.id;
  const daily = (await call(a.cookie, '/api/reminders', 'POST', { title: 'Medicine', dueAt: past, repeat: 'daily' })).json.id;
  assert.ok(await deliverDue() >= 2);
  assert.equal(await deliverDue(), 0, 'each occurrence is delivered once');
  const r1 = one('SELECT * FROM reminders WHERE id = ?', once)!;
  assert.ok(r1.fired_at);
  assert.equal(r1.state, 'scheduled');
  const r2 = one('SELECT * FROM reminders WHERE id = ?', daily)!;
  assert.ok(String(r2.due_at) > new Date().toISOString(), 'a daily reminder moved on to tomorrow');
  // The shared one is Sami's to see (overdue, from the family), and not a stranger's.
  const sami = (await call(b.cookie, '/api/reminders?view=overdue')).json as any[];
  assert.equal(sami.find(r => r.id === once)?.circleName, 'Family');
  assert.equal(sami.find(r => r.id === once)?.mine, false);
  const c = await person('Stranger');
  assert.equal((await call(c.cookie, '/api/reminders?view=all')).json.length, 0);
  assert.equal((await call(c.cookie, `/api/reminders/${once}/complete`, 'POST', {})).status, 404);
  // Sami can mark it done; only Mona can delete it.
  assert.equal((await call(b.cookie, `/api/reminders/${once}`, 'DELETE')).status, 404);
  assert.equal((await call(b.cookie, `/api/reminders/${once}/complete`, 'POST', {})).json.state, 'done');
  assert.equal((await call(a.cookie, '/api/reminders/counts')).json.overdue, 0);
  assert.equal((await call(a.cookie, `/api/reminders/${once}`, 'DELETE')).status, 200);
});

test('a reminder is created once per clientId, and bad input is refused', async () => {
  const a = await person('Huda');
  const body = { title: 'Call Ali', dueAt: new Date(Date.now() + 3600_000).toISOString(), clientId: 'web-abc123' };
  const one1 = await call(a.cookie, '/api/reminders', 'POST', body);
  const one2 = await call(a.cookie, '/api/reminders', 'POST', body);
  assert.equal(one1.status, 201);
  assert.equal(one2.status, 200);
  assert.equal(one1.json.id, one2.json.id);
  assert.equal((await call(a.cookie, '/api/reminders', 'POST', { title: '', dueAt: body.dueAt })).status, 400);
  assert.equal((await call(a.cookie, '/api/reminders', 'POST', { title: 'x', dueAt: 'soon' })).status, 400);
  assert.equal((await call(a.cookie, '/api/reminders', 'POST', { title: 'x', dueAt: body.dueAt, repeat: 'hourly' })).status, 400);
  assert.equal((await call(a.cookie, '/api/reminders?view=bogus')).status, 400);
  const snooze = await call(a.cookie, `/api/reminders/${one1.json.id}/snooze`, 'POST', { minutes: 10 });
  assert.equal(snooze.status, 200);
  assert.equal((await call(a.cookie, '/api/me/timezone', 'POST', { tz: 'Not/AZone' })).status, 400);
  assert.equal((await call(a.cookie, '/api/me/timezone', 'POST', { tz: 'Asia/Karachi' })).status, 200);
});

test('a chat message naming a time becomes a suggestion for both people in a one-to-one chat, confirmable and dismissable', async () => {
  const a = await person('Rana'), b = await person('Omar');
  const chat = await friends(a, b);
  await call(a.cookie, `/api/circles/${chat}/messages`, 'POST', { body: 'see you tomorrow at 6pm at the park', client_msg_id: `m${n++}` });
  const sa = (await call(a.cookie, '/api/reminders?view=suggested')).json as any[];
  const sb = (await call(b.cookie, '/api/reminders?view=suggested')).json as any[];
  assert.equal(sa.length, 1);
  assert.equal(sb.length, 1);
  assert.match(sa[0].quote, /tomorrow at 6pm/);
  assert.equal(sa[0].source, 'ai');
  assert.equal((await call(a.cookie, '/api/reminders/counts')).json.suggested, 1);
  assert.equal((await call(a.cookie, `/api/reminders/${sa[0].id}/confirm`, 'POST', { title: 'Park with Omar' })).json.state, 'scheduled');
  assert.equal((await call(b.cookie, `/api/reminders/${sb[0].id}/dismiss`, 'POST', {})).status, 200);
  assert.equal((await call(b.cookie, '/api/reminders?view=suggested')).json.length, 0);
  // Someone who turned suggestions off gets none.
  await call(b.cookie, '/api/reminders/suggestions', 'POST', { on: false });
  await call(a.cookie, `/api/circles/${chat}/messages`, 'POST', { body: 'lunch on saturday at 1pm', client_msg_id: `m${n++}` });
  assert.equal((await call(b.cookie, '/api/reminders?view=suggested')).json.length, 0);
  assert.equal((await call(a.cookie, '/api/reminders?view=suggested')).json.length, 1);
  // Nothing from a disappearing chat.
  run('UPDATE circles SET disappear_seconds = 86400 WHERE id = ?', chat);
  await call(a.cookie, `/api/circles/${chat}/messages`, 'POST', { body: 'dentist on monday at 9am', client_msg_id: `m${n++}` });
  assert.equal((await call(a.cookie, '/api/reminders?view=suggested')).json.length, 1);
});

test('"remind me" makes it at once; "every month" repeats; a plan that moves or is cancelled updates the one reminder', async () => {
  const { repeatIn, explicitAsk } = await import('./lib/reminders.ts');
  assert.equal(repeatIn('pay the rent every month on the 1st'), 'monthly');
  assert.equal(repeatIn('ادفع الإيجار كل شهر'), 'monthly');
  assert.equal(repeatIn('dinner friday'), null);
  assert.ok(explicitAsk('ذكرني أتصل بأمي بكرة الساعة 5'));
  const a = await person('Layla'), b = await person('Khalid');
  const fam = await family(a, b);
  const send = (p: { cookie: string }, body: string) => call(p.cookie, `/api/circles/${fam}/messages`, 'POST', { body, client_msg_id: `m${n++}` });
  await send(a, 'remind me to pay the electricity bill every month on monday at 10am');
  const sched = (await call(a.cookie, '/api/reminders?view=recurring')).json as any[];
  assert.equal(sched.length, 1);
  assert.equal(sched[0].repeat, 'monthly');
  assert.equal(sched[0].state, 'scheduled');
  await send(a, 'Family dinner on friday at 7pm');
  let sug = (await call(a.cookie, '/api/reminders?view=suggested')).json as any[];
  assert.equal(sug.length, 1);
  const first = sug[0];
  await send(a, 'Family dinner on friday at 7pm');   // said again: no second one
  assert.equal((await call(a.cookie, '/api/reminders?view=suggested')).json.length, 1);
  await send(a, 'the dinner moved to saturday at 8pm');
  sug = (await call(a.cookie, '/api/reminders?view=suggested')).json as any[];
  assert.equal(sug.length, 1, 'moved, not duplicated');
  assert.equal(sug[0].id, first.id);
  assert.notEqual(sug[0].dueAt, first.dueAt);
  assert.equal(new Date(sug[0].dueAt).getUTCDay() === 6 || new Date(sug[0].dueAt).getUTCDay() === 0, true);
  await send(a, 'sorry, the dinner is cancelled');
  assert.equal((await call(a.cookie, '/api/reminders?view=suggested')).json.length, 0, 'a cancelled plan is withdrawn');
  // Nothing for Khalid: in a group, only the one who wrote it is offered a reminder.
  assert.equal((await call(b.cookie, '/api/reminders?view=all')).json.length, 0);
});

test('the call log says who called whom and how it ended', async () => {
  const a = await person('Caller'), b = await person('Callee');
  const chat = await friends(a, b);
  const sinkA = () => {}, sinkB = () => {};
  attachCalls(a.id, sinkA); attachCalls(b.id, sinkB);
  await callFrame(a.id, sinkA, { t: 'call_offer', call: 'cl-test-0001', circle: chat, sdp: 'v=0' });
  await callFrame(a.id, sinkA, { t: 'call_end', call: 'cl-test-0001' });
  const ha = (await call(a.cookie, '/api/calls/history')).json as any[];
  const hb = (await call(b.cookie, '/api/calls/history')).json as any[];
  assert.equal(ha[0]?.direction, 'out');
  assert.equal(ha[0]?.peer.id, b.id);
  assert.equal(hb[0]?.direction, 'in');
  assert.equal(hb[0]?.outcome, 'missed');
});

test('people mentioned in a status are kept and shown on it', async () => {
  const a = await person('Poster'), b = await person('Friend');
  await friends(a, b);
  const r = await call(a.cookie, '/api/status', 'POST', { kind: 'text', body: 'with you!', bg: 'teal', mentions: [b.id, a.id, 999999] });
  assert.equal(r.status, 201);
  const mine = (await call(a.cookie, '/api/status')).json.mine as any[];
  assert.deepEqual(mine[0].mentions, [b.id]);
});

test('a voice note naming a time is written out by the server and becomes a suggestion (TAM-03); nothing when everyone turned suggestions off', async () => {
  const { setTranscriber } = await import('./lib/transcribe.ts');
  const { resetVoiceTextBudget } = await import('./lib/voiceText.ts');
  resetVoiceTextBudget();
  const heard: number[] = [];
  setTranscriber({ transcribe: async bytes => { heard.push(bytes.length); return 'call me tomorrow at 5pm please'; } });
  const voice = async (cookie: string, chat: number, extra: Array<[string, string]> = []) => {
    const fd = new FormData();
    fd.append('audio', new Blob([Buffer.from('fake-audio-bytes-for-a-voice-note')], { type: 'audio/webm' }), 'v.webm');
    fd.append('duration', '4000'); fd.append('client_msg_id', `v${n++}`);
    for (const [k, v] of extra) fd.append(k, v);
    const res = await app.request(`/api/circles/${chat}/voice`, { method: 'POST', headers: { cookie }, body: fd });
    return { status: res.status, json: await res.json() as any };
  };
  const settle = async () => { for (let i = 0; i < 50 && !heard.length; i++) await new Promise(r => setTimeout(r, 20)); await new Promise(r => setTimeout(r, 50)); };
  try {
    const a = await person('Huda'), b = await person('Karim');
    const chat = await friends(a, b);
    const sent = await voice(a.cookie, chat);
    assert.equal(sent.status, 201);
    await settle();
    assert.equal(heard.length, 1, 'written out once');
    assert.equal(one('SELECT transcript FROM messages WHERE id = ?', sent.json.id)!.transcript, 'call me tomorrow at 5pm please');
    const sb = (await call(b.cookie, '/api/reminders?view=suggested')).json as any[];
    assert.equal(sb.length, 1);
    assert.equal(sb[0].source, 'ai');
    assert.equal((await call(a.cookie, '/api/reminders?view=suggested')).json.length, 1);

    // View once: never written out.
    heard.length = 0;
    await voice(a.cookie, chat, [['view_once', '1']]);
    await settle();
    assert.equal(heard.length, 0);

    // Nobody wants suggestions: the note is not sent to the service at all.
    await call(a.cookie, '/api/reminders/suggestions', 'POST', { on: false });
    await call(b.cookie, '/api/reminders/suggestions', 'POST', { on: false });
    const quiet = await voice(a.cookie, chat);
    await settle();
    assert.equal(heard.length, 0);
    assert.equal(one('SELECT transcript FROM messages WHERE id = ?', quiet.json.id)!.transcript, null);
  } finally { setTranscriber(null); }
});

test('morning summary: off by default; once turned on, one push from 8:00 local on a day with reminders, never twice a day', async () => {
  const { sendSummaries } = await import('./lib/reminders.ts');
  const a = await person('Layla');
  await call(a.cookie, '/api/me/timezone', 'POST', { tz: DUBAI });
  assert.equal((await call(a.cookie, '/api/me')).json.daily_summary, 0, 'off unless turned on');
  const d = new Date(Date.now() + 3 * 86400_000), w = wall(DUBAI, d);
  const atDubai = (h: number, min = 0) => fromWall(DUBAI, w.y, w.m, w.d, h, min);
  await call(a.cookie, '/api/reminders', 'POST', { title: 'Pay rent', dueAt: atDubai(15).toISOString() });
  await call(a.cookie, '/api/reminders', 'POST', { title: 'Next day', dueAt: new Date(atDubai(23, 59).getTime() + 3600_000).toISOString() });   // tomorrow there: not in today's summary
  const mine = () => one('SELECT daily_summary_day FROM users WHERE id = ?', a.id)!.daily_summary_day;
  await sendSummaries(atDubai(8, 5));
  assert.equal(mine(), null, 'nothing while it is off');
  assert.equal((await call(a.cookie, '/api/reminders/summary', 'POST', { on: true })).json.on, true);
  assert.equal((await call(a.cookie, '/api/me')).json.daily_summary, 1);
  assert.equal(await sendSummaries(atDubai(7, 59)), 0, 'not before 8 in the morning, their time');
  assert.equal(await sendSummaries(atDubai(8, 5)), 1);
  assert.match(String(mine()), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(await sendSummaries(atDubai(12)), 0, 'once a day');
  // A day with nothing due: marked, nothing sent.
  const empty = new Date(atDubai(8, 5).getTime() + 2 * 86400_000);
  assert.equal(await sendSummaries(empty), 0);
  await call(a.cookie, '/api/reminders/summary', 'POST', { on: false });
  assert.equal((await call(a.cookie, '/api/me')).json.daily_summary, 0);
});
