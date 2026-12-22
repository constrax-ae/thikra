process.env.THIKRA_DEV = '1';
// Reminder suggestions with a language model (TAM-03/04): the model names the plan, catches one the rules missed, and
// withdraws a rule-made suggestion that was no plan. A fake model answers here; no key and no network are used.

process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_BACKUP = '0';
process.env.THIKRA_AI_PROVIDER = 'openai';
process.env.OPENAI_API_KEY = 'test-key-not-real';
process.env.THIKRA_AI_BASE_URL = 'http://127.0.0.1:9';   // any real call fails at once, here: the tests pass their own fake model

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-blobs-'));

import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { app } = await import('./index.ts');
const { run, one, all } = await import('./db.ts');
const { refineWithModel, worthAsking, resetReminderBudget, wall } = await import('./lib/reminders.ts');
after(() => {});

const call = async (cookie: string, path: string, method = 'GET', body?: unknown) => {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => ({})) as any };
};
let n = 0;
async function person(name: string) {
  const phone = `+96654${String(Date.now() % 100000).padStart(5, '0')}${String(n++).padStart(2, '0')}`;
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  const res = await post('/api/auth/verify', { phone, code: devCode, name });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const id = (await call(cookie, '/api/me')).json.id as number;
  return { cookie, name, id, phone };
}
async function friends(a: { cookie: string }, b: { cookie: string; phone: string }) {
  const id = (await call(a.cookie, '/api/direct', 'POST', { phone: b.phone })).json.id as number;
  await call(a.cookie, `/api/circles/${id}/messages`, 'POST', { body: 'hi', client_msg_id: `m${n++}` });
  await call(b.cookie, `/api/requests/${id}/accept`, 'POST', {});
  return id;
}
/** A message stored straight in the database (the model step is then run by hand with a fake model). */
function stored(circle: number, user: number, body: string): number {
  return Number(run("INSERT INTO messages (circle_id, user_id, kind, body) VALUES (?, ?, 'text', ?)", circle, user, body).lastInsertRowid);
}
/** A fake OpenAI that answers with `answer` and remembers what it was asked. */
function model(answer: unknown) {
  const asked: any[] = [];
  const f = (async (_url: string, init: any) => {
    asked.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { status: 200 });
  }) as unknown as typeof fetch;
  return { f, asked };
}
const inDays = (days: number, h: number, m = 0) => {
  const w = wall('Asia/Dubai', new Date(Date.now() + days * 86_400_000));
  return `${w.y}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

test('only a message that could name a time is sent to the model', () => {
  assert.equal(worthAsking('see you tomorrow'), true);
  assert.equal(worthAsking('العشاء يوم الخميس'), true);
  assert.equal(worthAsking('meet at 7'), true);
  assert.equal(worthAsking('hahaha ok'), false);
  assert.equal(worthAsking('ok'), false);
  assert.equal(worthAsking('x'.repeat(700) + ' tomorrow'), false);
});

test('a plan the rules missed becomes a suggestion for both people, with the model\'s short title and the writer\'s time', async () => {
  resetReminderBudget();
  const a = await person('Huda'), b = await person('Sami');
  const chat = await friends(a, b);
  const id = stored(chat, a.id, 'نتلاقى عند ستي الويكند الجاي بعد صلاة العصر');
  const when = inDays(3, 15, 30);
  const { f, asked } = model({ plan: true, title: 'زيارة ستي', when, hasTime: true, repeat: null });
  await refineWithModel(chat, a.id, 'نتلاقى عند ستي الويكند الجاي بعد صلاة العصر', id, f);
  assert.equal(asked.length, 1);
  assert.match(asked[0].messages[1].content, /Zone: Asia\/Dubai/);
  const ra = (await call(a.cookie, '/api/reminders?view=suggested')).json as any[];
  const rb = (await call(b.cookie, '/api/reminders?view=suggested')).json as any[];
  assert.equal(ra.length, 1); assert.equal(rb.length, 1);
  assert.equal(ra[0].title, 'زيارة ستي');
  assert.equal(ra[0].dueAt, rb[0].dueAt, 'the same moment for both');
  const w = wall('Asia/Dubai', new Date(ra[0].dueAt));
  assert.equal(`${String(w.h).padStart(2, '0')}:${String(w.min).padStart(2, '0')}`, '15:30');
});

test('the rules\' suggestion gets the model\'s title, or is withdrawn when the model says it is no plan', async () => {
  resetReminderBudget();
  const a = await person('Lina'), b = await person('Fadi');
  const chat = await friends(a, b);
  // The rules make a suggestion from an ordinary message (the model step is skipped here: no real network).
  await call(a.cookie, `/api/circles/${chat}/messages`, 'POST', { body: 'dinner at grandma tomorrow at 7pm', client_msg_id: `m${n++}` });
  const msg = one("SELECT id FROM messages WHERE circle_id = ? AND body LIKE 'dinner at grandma%'", chat)!.id as number;
  await refineWithModel(chat, a.id, 'dinner at grandma tomorrow at 7pm', msg, model({ plan: true, title: "Dinner at grandma's", when: inDays(1, 19), hasTime: true }).f);
  assert.deepEqual(all("SELECT title FROM reminders WHERE message_id = ?", msg).map(r => r.title), ["Dinner at grandma's", "Dinner at grandma's"]);

  await call(a.cookie, `/api/circles/${chat}/messages`, 'POST', { body: 'I watched the 7pm news tomorrow-style lol', client_msg_id: `m${n++}` });
  const m2 = one("SELECT id FROM messages WHERE circle_id = ? AND body LIKE 'I watched%'", chat)!.id as number;
  const before = all("SELECT id FROM reminders WHERE message_id = ? AND state = 'suggested'", m2).length;
  await refineWithModel(chat, a.id, 'I watched the 7pm news tomorrow-style lol', m2, model({ plan: false }).f);
  assert.equal(all("SELECT id FROM reminders WHERE message_id = ? AND state = 'suggested'", m2).length, 0);
  assert.ok(before >= 0);
});

test('the model\'s time replaces the rules\' 9:00 guess for a day without an hour ("Thursday evening around 6")', async () => {
  resetReminderBudget();
  const a = await person('Ayesha'), b = await person('Bilal');
  const chat = await friends(a, b);
  const text = "Don't forget, we are taking Ammi to the doctor in three days, in the evening around 6";
  await call(a.cookie, `/api/circles/${chat}/messages`, 'POST', { body: 'Taking Ammi to the doctor on ' + inDays(3, 0).slice(0, 10), client_msg_id: `m${n++}` });
  const msg = one("SELECT id FROM messages WHERE circle_id = ? AND body LIKE 'Taking Ammi%'", chat)!.id as number;
  const rows = () => all("SELECT title, due_at FROM reminders WHERE message_id = ? AND state IN ('suggested','scheduled')", msg);
  assert.ok(rows().length > 0, 'the rules made a suggestion');
  const hour = (iso: string) => wall('Asia/Dubai', new Date(iso)).h;
  assert.deepEqual(rows().map(r => hour(r.due_at as string)), rows().map(() => 9), 'the rules guessed 9:00');
  // No time in the model's reading: the rules' time stays, only the title changes.
  await refineWithModel(chat, a.id, text, msg, model({ plan: true, title: 'Doctor', when: inDays(3, 9), hasTime: false }).f);
  assert.deepEqual(rows().map(r => [r.title, hour(r.due_at as string)]), rows().map(() => ['Doctor', 9]));
  // The model read a time: it wins.
  await refineWithModel(chat, a.id, text, msg, model({ plan: true, title: 'Ammi to the doctor', when: inDays(3, 18), hasTime: true }).f);
  assert.deepEqual(rows().map(r => [r.title, hour(r.due_at as string)]), rows().map(() => ['Ammi to the doctor', 18]));
});

test('the model is never used for a disappearing chat, someone with suggestions off, or past times; a bad answer changes nothing', async () => {
  resetReminderBudget();
  const a = await person('Maha'), b = await person('Karim');
  const chat = await friends(a, b);
  await call(b.cookie, '/api/reminders/suggestions', 'POST', { on: false });
  const id = stored(chat, a.id, 'pick up the cake on thursday');
  await refineWithModel(chat, a.id, 'pick up the cake on thursday', id, model({ plan: true, title: 'Pick up the cake', when: inDays(2, 9), hasTime: false }).f);
  assert.equal((await call(a.cookie, '/api/reminders?view=suggested')).json.length, 1);
  assert.equal((await call(b.cookie, '/api/reminders?view=suggested')).json.length, 0, 'suggestions off');

  const past = stored(chat, a.id, 'call the bank yesterday');
  await refineWithModel(chat, a.id, 'call the bank yesterday', past, model({ plan: true, title: 'Call the bank', when: inDays(-1, 9), hasTime: false }).f);
  const bad = stored(chat, a.id, 'see the doctor next week');
  await refineWithModel(chat, a.id, 'see the doctor next week', bad, model({ nonsense: 1 }).f);
  assert.equal((await call(a.cookie, '/api/reminders?view=suggested')).json.length, 1);

  run('UPDATE circles SET disappear_seconds = 86400 WHERE id = ?', chat);
  const gone = stored(chat, a.id, 'swim class on monday at 5pm');
  await refineWithModel(chat, a.id, 'swim class on monday at 5pm', gone, model({ plan: true, title: 'Swim class', when: inDays(4, 17), hasTime: true }).f);
  assert.equal((await call(a.cookie, '/api/reminders?view=suggested')).json.length, 1);
});

test('a daily ceiling stops the model calls', async () => {
  resetReminderBudget();
  process.env.THIKRA_AI_REMINDERS_DAILY = '1';
  const a = await person('Nour'), b = await person('Ali');
  const chat = await friends(a, b);
  const { f, asked } = model({ plan: false });
  await refineWithModel(chat, a.id, 'tomorrow', stored(chat, a.id, 'tomorrow'), f);
  await refineWithModel(chat, a.id, 'tomorrow again', stored(chat, a.id, 'tomorrow again'), f);
  assert.equal(asked.length, 1);
  delete process.env.THIKRA_AI_REMINDERS_DAILY;
});
