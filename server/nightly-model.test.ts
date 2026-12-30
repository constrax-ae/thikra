// The nightly review with a language model (docs/FAMILY-AGENT-NIGHTLY-DESIGN.md, step 3 and 4). The network is replaced by a fake: what these tests
// prove is what the SERVER does with a model's answer (it only proposes; the server checks and writes), what it sends, what it spends,
// and that any failure falls back to the free rules without losing the day.
process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_AI_PROVIDER = 'anthropic';
process.env.ANTHROPIC_API_KEY = 'test-key-not-real';
process.env.THIKRA_AI_REVIEW = 'on';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-nightly-model-'));

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
const { app } = await import('./index.ts');
const { one, all, run } = await import('./db.ts');
const { runNightlyReviews, setReviewFetch } = await import('./lib/nightly.ts');
const { setFlag } = await import('./lib/ops.ts');
// Only the night review's own (faked) call is under test: the per-message memory agent stays off, and nothing may reach a real provider.
setFlag('memory_ai', false);
globalThis.fetch = (async () => { throw new Error('no network in tests'); }) as typeof fetch;

let n = 0;
async function login(name: string) {
  const phone = `+9665${String(8_700_000 + n++).padStart(8, '0')}`;
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  const res = await post('/api/auth/verify', { phone, code: devCode, name });
  return res.headers.get('set-cookie')!.split(';')[0];
}
const api = async (cookie: string, path: string, method = 'GET', body?: unknown) => {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) as any };
};
async function family() {
  const owner = await login('المالك'), a = await login('خالد'), b = await login('سعد');
  const id = (await api(owner, '/api/circles', 'POST', { name: 'عائلة' })).json.id as number;
  const code = (await api(owner, `/api/circles/${id}`)).json.inviteCode;
  for (const c of [a, b]) await api(c, '/api/circles/join', 'POST', { code });
  await api(owner, `/api/circles/${id}`, 'PATCH', { agentActive: true, sensitivity: 'lenient', agentMode: 'nightly', timezone: 'Asia/Dubai' });
  return { id, owner, a, b };
}
const say = async (cookie: string, id: number, body: string) => (await api(cookie, `/api/circles/${id}/messages`, 'POST', { body })).json;
const entries = async (cookie: string, id: number) => (await api(cookie, `/api/circles/${id}/archive`)).json as any[];
const NEWS = 'رزقنا بمولود اليوم، ألف مبروك لأخوي';
const place = (id: number, utc: string) => run('UPDATE messages SET created_at = ? WHERE circle_id = ?', utc, id);
const runFor = async (id: number, now: Date) => (await runNightlyReviews(now)).filter(x => x.circleId === id);
const NOW = new Date('2026-12-30T05:00:00Z');   // 09:00 in the Gulf: the day before is 2026-12-29 there
const note = (id: number) => String(one('SELECT note n FROM agent_reviews WHERE circle_id = ? AND day = ?', id, '2026-12-29')?.n);

// ---- the fake model ----
let sent: any[] = [];
let answer: unknown = { decisions: [] };
let usage = { input_tokens: 1200, output_tokens: 150 };
beforeEach(() => { sent = []; answer = { decisions: [] }; usage = { input_tokens: 1200, output_tokens: 150 }; delete process.env.THIKRA_REVIEW_MONTH_TOKENS; process.env.THIKRA_AI_REVIEW = 'on';
  setReviewFetch((async (_url: unknown, init: any) => {
    sent.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: typeof answer === 'string' ? answer : JSON.stringify(answer) }], usage }) } as Response;
  }) as typeof fetch); });
const sentDay = () => JSON.parse(sent[0].messages[0].content);

async function birthDay() {
  const f = await family();
  const first = await say(f.b, f.id, 'صباح الخير');
  const news = await say(f.a, f.id, NEWS);
  const wish = await say(f.b, f.id, 'ألف مبروك يا خالد');
  const last = await say(f.owner, f.id, 'الله يبارك لهم');
  place(f.id, '2026-12-29 08:00:00');
  return { ...f, first, news, wish, last };
}
const create = (over: Record<string, unknown>) => ({ action: 'create', category: 'birth', title: 'مولود جديد لخالد', eventDate: '2026-12-29', people: ['خالد'], explanation: 'رزق خالد بمولود', confidence: 0.9, sensitivity: 'normal', mediaMessageIds: [], ...over });

test('the model\'s event is written with its own words, over the lines it pointed at, and its tokens are counted', async () => {
  const d = await birthDay();
  answer = { decisions: [create({ firstMessageId: d.news.id, lastMessageId: d.last.id, anchorMessageId: d.news.id })] };
  const r = await runFor(d.id, NOW);
  assert.deepEqual(r.map(x => [x.status, x.entries]), [['reviewed', 1]]);
  const [e] = await entries(d.owner, d.id);
  assert.equal(e.title, 'مولود جديد لخالد');
  assert.equal(e.summary, 'رزق خالد بمولود');
  assert.equal(e.category, 'birth');
  assert.equal(e.eventDate, '2026-12-29');
  const lines = (await api(d.owner, `/api/archive/${e.id}/excerpt`)).json;
  assert.deepEqual(lines.map((l: any) => l.body), [NEWS, 'ألف مبروك يا خالد', 'الله يبارك لهم'], 'only the conversation the model pointed at, not the greeting before it');
  assert.equal(lines[0].anchor, true);
  assert.equal(one('SELECT archive_status s FROM messages WHERE id = ?', d.news.id)!.s, 'archived');
  assert.equal(note(d.id), 'model');
  const row = one('SELECT input_tokens i, output_tokens o FROM agent_reviews WHERE circle_id = ? AND day = ?', d.id, '2026-12-29')!;
  assert.deepEqual([row.i, row.o], [1200, 150]);
  assert.ok(Number(one('SELECT COUNT(*) c FROM agent_usage WHERE input_tokens = 1200')!.c) >= 1, 'it also shows on the owner\'s monthly cost');
});

test('what is sent: the whole day, without system lines, phone numbers masked, nothing from before the agent was switched on', async () => {
  const f = await family();
  const old = await say(f.b, f.id, 'رسالة قديمة قبل التفعيل');
  run('UPDATE circles SET agent_from_id = ? WHERE id = ?', old.id, f.id);
  await say(f.a, f.id, NEWS);
  await say(f.b, f.id, 'اتصل علي على 0501234567');
  place(f.id, '2026-12-29 08:00:00');
  await runFor(f.id, NOW);
  assert.equal(sent.length, 1);
  const day = sentDay();
  assert.equal(day.day, '2026-12-29');
  const texts = day.messages.map((m: any) => m.text);
  assert.ok(texts.includes(NEWS));
  assert.ok(!texts.includes('رسالة قديمة قبل التفعيل'), 'nothing from before the agent was switched on');
  assert.ok(texts.includes('اتصل علي على [رقم]'), 'the phone number never leaves the server');
  assert.ok(day.messages.every((m: any) => m.id && m.author && 'flagged' in m && m.at), 'ids, authors and times');
  assert.ok(!JSON.stringify(sent[0]).includes('عائلة"'), 'the circle\'s name is not sent');
  assert.equal(day.messages.find((m: any) => m.text === NEWS).flagged, true, 'the rules\' flag is a hint');
  assert.ok(sent[0].system.includes('NOTHING is a normal'), 'the instructions are the agreed ones');
});

test('a day with nothing flagged and nothing unusual never reaches the model', async () => {
  const f = await family();
  await say(f.a, f.id, 'صباح الخير');
  place(f.id, '2026-12-29 08:00:00');
  const r = await runFor(f.id, NOW);
  assert.deepEqual(r.map(x => x.status), ['closed']);
  assert.equal(sent.length, 0);
});

test('"nothing today" is a normal answer: the day is reviewed, no entry, and the rules\' flag is cleared', async () => {
  const d = await birthDay();
  answer = { decisions: [] };
  const r = await runFor(d.id, NOW);
  assert.deepEqual(r.map(x => [x.status, x.entries]), [['reviewed', 0]]);
  assert.equal((await entries(d.owner, d.id)).length, 0);
  assert.equal(one('SELECT archive_status s FROM messages WHERE id = ?', d.news.id)!.s, 'none');
  assert.equal(note(d.id), 'model');
});

test('a model that points at a message that is not there writes nothing', async () => {
  const d = await birthDay();
  answer = { decisions: [create({ firstMessageId: 999999, lastMessageId: 999999 })] };
  await runFor(d.id, NOW);
  assert.equal((await entries(d.owner, d.id)).length, 0);
  assert.match(note(d.id), /rejected=1/);
});

test('a number the family never said, and a person nobody mentioned, do not get into the archive', async () => {
  const d = await birthDay();
  answer = { decisions: [
    create({ firstMessageId: d.news.id, lastMessageId: d.last.id, anchorMessageId: d.news.id, explanation: 'رزق خالد بمولود وزنه 3500 غرام' }),
    create({ firstMessageId: d.news.id, lastMessageId: d.last.id, anchorMessageId: d.news.id, title: 'مولود', people: ['خالد', 'فهد'] }),
  ] };
  await runFor(d.id, NOW);
  const list = await entries(d.owner, d.id);
  assert.equal(list.length, 1, 'the one with the invented number is refused');
  assert.match(note(d.id), /rejected=1/);
});

test('a low-confidence or sensitive proposal is held back, not written', async () => {
  const d = await birthDay();
  answer = { decisions: [create({ firstMessageId: d.news.id, lastMessageId: d.last.id, anchorMessageId: d.news.id, confidence: 0.2 })] };
  await runFor(d.id, NOW);
  assert.equal((await entries(d.owner, d.id)).length, 0);
  assert.match(note(d.id), /held=1/);
});

test('a model that fails or talks nonsense never loses the day: the free rules write what they flagged', async () => {
  const d = await birthDay();
  answer = 'sorry, I cannot help with that';
  const r = await runFor(d.id, NOW);
  assert.deepEqual(r.map(x => [x.status, x.entries]), [['reviewed', 1]]);
  assert.equal(note(d.id), 'model_error');
  const [e] = await entries(d.owner, d.id);
  assert.equal(e.category, 'birth');
});

test('when the circle has used up its monthly share of tokens the model is not called and the rules are used', async () => {
  const d = await birthDay();
  process.env.THIKRA_REVIEW_MONTH_TOKENS = '50';
  const r = await runFor(d.id, NOW);
  assert.equal(sent.length, 0);
  assert.equal(note(d.id), 'over_budget');
  assert.equal(r[0].entries, 1, 'still documented by the rules');
});

test('the model is not used unless the deployment switched the review on, and then the rules do the work', async () => {
  delete process.env.THIKRA_AI_REVIEW;
  const d = await birthDay();
  await runFor(d.id, NOW);
  assert.equal(sent.length, 0);
  assert.equal(note(d.id), 'rules');
});

test('an update adds to an existing event: its explanation is appended and the new lines join the excerpt', async () => {
  const f = await family();
  const news = await say(f.a, f.id, NEWS);
  await api(f.a, `/api/messages/${news.id}/archive`, 'POST', {});
  const [e0] = await entries(f.owner, f.id);
  const later = await say(f.b, f.id, 'شفنا الصور وهو شبه أبوه');
  await say(f.owner, f.id, 'تخرجت بنتي اليوم من الجامعة، ألف مبروك');   // something flagged, so the day is read at all
  place(f.id, '2026-12-29 08:00:00');
  answer = { decisions: [{ action: 'update', entryId: e0.id, explanation: 'الأهل شافوا صور المولود', firstMessageId: later.id, lastMessageId: later.id, mediaMessageIds: [], confidence: 0.8, sensitivity: 'normal' }] };
  await runFor(f.id, NOW);
  const list = await entries(f.owner, f.id);
  assert.equal(list.length, 1, 'no second entry');
  assert.ok(list[0].summary.includes('الأهل شافوا صور المولود'));
  assert.ok(list[0].summary.includes('خالد'), 'and the first text is still there');
  const lines = (await api(f.owner, `/api/archive/${e0.id}/excerpt`)).json;
  assert.ok(lines.some((l: any) => l.body === 'شفنا الصور وهو شبه أبوه'));
});

test('an event that is protected (an opened sealed letter) is never offered to the model nor changed by it', async () => {
  const f = await family();
  const news = await say(f.a, f.id, NEWS);
  await api(f.a, `/api/messages/${news.id}/archive`, 'POST', {});
  const [e0] = await entries(f.owner, f.id);
  run('UPDATE archive_entries SET protected = 1 WHERE id = ?', e0.id);
  await say(f.owner, f.id, 'تخرجت بنتي اليوم من الجامعة، ألف مبروك');
  place(f.id, '2026-12-29 08:00:00');
  const later = await say(f.b, f.id, 'تعليق');   // after place(): not in the day, only to have an id
  void later;
  answer = { decisions: [{ action: 'update', entryId: e0.id, explanation: 'تغيير من النموذج', confidence: 0.9, sensitivity: 'normal', mediaMessageIds: [] }] };
  await runFor(f.id, NOW);
  assert.equal(sentDay().entries.length, 0, 'not even offered');
  assert.ok(!(await entries(f.owner, f.id))[0].summary.includes('تغيير من النموذج'));
});

test('the model gets no internal user numbers', async () => {
  const d = await birthDay();
  await runFor(d.id, NOW);
  assert.ok(sentDay().messages.every((m: any) => !('userId' in m) && !('replyTo' in m)));
});

test('flagged messages are not lost: switching a circle back to live documents them, and a missed day is caught up', async () => {
  const f = await family();
  await say(f.a, f.id, NEWS);                                   // flagged during the day
  await api(f.owner, `/api/circles/${f.id}`, 'PATCH', { agentMode: 'live' });
  assert.equal((await entries(f.owner, f.id)).length, 1, 'documented by the rules at the switch');
  delete process.env.THIKRA_AI_REVIEW;                         // here the rules do the work
  const g = await family();                                     // a second circle: the server was down for days
  await say(g.a, g.id, NEWS);
  place(g.id, '2026-12-26 08:00:00');                           // three days before the run
  const r = await runFor(g.id, NOW);
  assert.ok(r.some(x => x.day === '2026-12-26' && x.entries === 1), 'the old day is reviewed too');
  assert.equal((await entries(g.owner, g.id)).length, 1);
});

test('two runs at the same time do not review a day twice', async () => {
  const d = await birthDay();
  answer = { decisions: [] };
  await Promise.all([runNightlyReviews(NOW), runNightlyReviews(NOW)]);
  assert.equal(sent.length, 1, 'the model was asked once');
  assert.equal(Number(one('SELECT COUNT(*) c FROM agent_reviews WHERE circle_id = ? AND day = ?', d.id, '2026-12-29')!.c), 1);
});
