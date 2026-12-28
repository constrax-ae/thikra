process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
// Rakan's feedback on the family memory (Dec 2026): the memory holds real events only (a birthday, a trip or outing, a new
// baby, a wedding), never the talk around them. "Tomorrow I will travel to USA" is a trip that waits to be confirmed, in
// English and Arabic; a trip told afterwards is a memory; an argument, a "see you" or a question is nothing to keep; and
// the conversation "moments" (funny, debate, conflict) are no longer written into the archive, old ones no longer shown.
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-blobs-'));
for (const k of ['THIKRA_AI_PROVIDER', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY']) delete process.env[k];

import { test } from 'node:test';
import assert from 'node:assert/strict';
const { app } = await import('./index.ts');
const { one, run } = await import('./db.ts');

let n = 0;
async function login(name: string) {
  const phone = `+9665${String(4_700_000 + n++).padStart(8, '0')}`;
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  const res = await post('/api/auth/verify', { phone, code: devCode, name });
  return res.headers.get('set-cookie')!.split(';')[0];
}
const call = async (cookie: string, path: string, method = 'GET', body?: unknown) => {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) as any };
};
const say = async (cookie: string, circle: number, body: string) => (await call(cookie, `/api/circles/${circle}/messages`, 'POST', { body })).json;
const archive = async (cookie: string, circle: number, q = '') => (await call(cookie, `/api/circles/${circle}/archive${q}`)).json as any[];
const waiting = async (cookie: string, circle: number) => (await call(cookie, `/api/circles/${circle}/archive/waiting`)).json as { pending: any[]; questions: any[] };
const day = (offset: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };
/** The next Friday after today (a week on when today is a Friday), as "on Friday" means. */
const nextFriday = () => { const now = new Date().getUTCDay(); return day(((5 - now + 6) % 7) + 1); };

async function family() {
  const owner = await login('Mona'), member = await login('Khalid');
  const circle = (await call(owner, '/api/circles', 'POST', { name: 'Family' })).json.id as number;
  const code = (await call(owner, `/api/circles/${circle}`)).json.inviteCode;
  await call(member, '/api/circles/join', 'POST', { code });
  await call(owner, `/api/circles/${circle}`, 'PATCH', { agentActive: true });
  const tree = (await call(owner, `/api/circles/${circle}/persons`)).json as any[];
  return { owner, member, circle, khalid: tree.find(p => p.name === 'Khalid').id as number };
}

test('a trip someone is about to take waits as their trip, to be confirmed: English and Arabic', async () => {
  const cases: Array<[string, string, string | null, string | null]> = [   // text, title, place, day
    ['tomorrow I will travel to USA', 'Khalid\u2019s trip', 'USA', day(1)],
    ['I\'m travelling to London next week', 'Khalid\u2019s trip', 'London', null],
    ['we are flying to Dubai on Friday', 'Khalid\u2019s trip', 'Dubai', nextFriday()],
    ['we\'re going for Umrah next week', 'Khalid\u2019s trip', null, null],
    ['سأسافر إلى أمريكا بكرة', 'رحلة Khalid', 'أمريكا', day(1)],
    ['مسافر لندن الأسبوع الجاي', 'رحلة Khalid', 'لندن', null],
    ['رايحين العمرة الأسبوع القادم', 'رحلة Khalid', null, null],
  ];
  for (const [text, title, place, when] of cases) {
    const f = await family();
    const sent = await say(f.member, f.circle, text);
    assert.equal((await archive(f.owner, f.circle)).length, 0, `${text}: a plan is not a memory that happened`);
    const { pending } = await waiting(f.owner, f.circle);
    assert.equal(pending.length, 1, `${text}: it waits to be confirmed`);
    const [p] = pending;
    assert.equal(p.category, 'travel', text);
    assert.equal(p.title, title, `${text}: the writer said "I"/"we", so it is their trip`);
    assert.deepEqual(p.people.map((x: any) => [x.id, x.role]), [[f.khalid, 'primary']], text);
    assert.equal(p.location, place, `${text}: the place it names`);
    if (when) assert.equal(p.eventDate, when, `${text}: for the day it says`);
    assert.match(String(one('SELECT reason FROM messages WHERE id = ?', sent.id)!.reason), /^agent:pending:/, text);
  }
});

test('a trip told after it happened is a confirmed memory, on the day it says', async () => {
  const f = await family();
  await say(f.member, f.circle, 'we came back from our trip to Turkey yesterday');
  const [m, ...rest] = await archive(f.owner, f.circle);
  assert.equal(rest.length, 0);
  assert.equal(m.category, 'travel');
  assert.equal(m.confirmation, 'confirmed');
  assert.equal(m.title, 'Khalid\u2019s trip');
  assert.equal(m.eventDate, day(-1));
  assert.equal(m.location, 'Turkey');
  assert.deepEqual(m.people.map((x: any) => x.id), [f.khalid]);
  const khalidUser = (await call(f.member, '/api/me')).json.id as number;
  assert.deepEqual(m.tellers, [khalidUser], 'the person who told it is named as its teller');
  assert.equal((await waiting(f.owner, f.circle)).pending.length, 0);
});

test('a trip planned and then told as happened is one memory, confirmed', async () => {
  const f = await family();
  await say(f.member, f.circle, 'tomorrow I will travel to USA');
  const [p] = (await waiting(f.owner, f.circle)).pending;
  run('UPDATE archive_entries SET event_date = ? WHERE id = ?', day(-3), p.id);   // the plan's day has come and gone
  await say(f.member, f.circle, 'I arrived in USA yesterday, the flight was long');
  const all = await archive(f.owner, f.circle);
  assert.equal(all.length, 1);
  assert.equal(all[0].id, p.id, 'the plan itself became the memory');
  assert.equal(all[0].confirmation, 'confirmed');
  assert.equal(all[0].eventDate, day(-1));
  assert.equal((await waiting(f.owner, f.circle)).pending.length, 0);
});

test('a family outing is kept: one that happened, and one that is planned', async () => {
  const f = await family();
  await say(f.member, f.circle, 'we went to the beach together yesterday');
  const [m] = await archive(f.owner, f.circle);
  assert.ok(m, 'the outing is a memory');
  assert.equal(m.category, 'travel');
  assert.equal(m.title, 'Family outing');
  assert.equal(m.eventDate, day(-1));
  // The everyday Arabic way of saying it.
  const h = await family();
  await say(h.member, h.circle, 'رحنا البحر مع العائلة أمس');
  const [ar] = await archive(h.owner, h.circle);
  assert.ok(ar, 'the Arabic outing is a memory');
  assert.equal(ar.category, 'travel');
  assert.equal(ar.eventDate, day(-1));

  const g = await family();
  await say(g.owner, g.circle, 'family picnic tomorrow');
  await say(g.member, g.circle, 'طلعة عائلية بكرة');
  const { pending } = await waiting(g.owner, g.circle);
  assert.equal((await archive(g.owner, g.circle)).length, 0);
  assert.deepEqual(pending.map(p => p.title).sort(), ['Family outing', 'نزهة العائلة'].sort());
  assert.ok(pending.every(p => p.eventDate === day(1) && p.category === 'travel'));
});

test('ordinary chat and arguments make no memory at all, nor a plan or a question', async () => {
  const f = await family();
  const chat: Array<[string, 'owner' | 'member']> = [
    ['why did you say that, I disagree', 'owner'], ['No you are wrong, that is not what happened at all', 'member'],
    ['I never said that, stop twisting my words every single time we talk', 'owner'], ['Fine, whatever, I am done arguing with you', 'member'],
    ['ok see you', 'owner'], ['what time is dinner', 'member'], ['I\'m tired today', 'owner'], ['I will call you tomorrow', 'member'],
    ['are you going to the airport?', 'owner'], ['I will go to the shop', 'member'],
    ['ليش قلت كذا؟ انا مو موافق', 'owner'], ['انت غلطان في كل شي وما تسمع لاحد ابدا يا اخي وهذا كلام معروف عنك', 'member'],
    ['كذاب والله ما قلت كذا ابدا وانت دايم تقلب الكلام علي في القروب', 'owner'], ['اسكت وخلاص ما عاد ابغى اسمع منك شي في هذا الموضوع كله يا اخي', 'member'],
    ['طيب نشوفك', 'owner'], ['متى العشا؟', 'member'], ['تعبان اليوم', 'owner'], ['هههههه والله ضحكتني', 'member'], ['😂😂😂', 'owner'], ['هههه مت ضحك', 'member'],
  ];
  for (const [text, who] of chat) await say(who === 'owner' ? f.owner : f.member, f.circle, text);
  assert.equal((await archive(f.owner, f.circle)).length, 0, 'nothing in the archive');
  const w = await waiting(f.owner, f.circle);
  assert.equal(w.pending.length, 0, 'nothing waiting');
  assert.equal(w.questions.length, 0, 'no questions');
  assert.equal(one('SELECT COUNT(*) n FROM archive_entries WHERE circle_id = ?', f.circle)!.n, 0, 'and nothing stored: no conflict, debate or funny moment');
});

test('conversation moments recorded before stay out of every view: the archive, a search, the Memory tab, a memory by id, today', async () => {
  const f = await family();
  const add = (title: string, kind: string, date = day(0), extra = '') =>
    Number(run(`INSERT INTO archive_entries (circle_id, title, summary, category, event_date, source, kind${extra ? ', status, visible_after, parties' : ''})
                VALUES (?, ?, 'moment words', NULL, ?, 'auto', ?${extra})`, f.circle, title, date, kind).lastInsertRowid);
  const lastYear = `${Number(day(0).slice(0, 4)) - 1}${day(0).slice(4)}`;
  const ids = [add('Funny moment', 'funny', lastYear), add('Heated debate', 'debate', lastYear), add('A quarrel', 'conflict', lastYear, ", 'resolved', datetime('now', '-1 day'), '[]'")];
  run("INSERT INTO archive_entries (circle_id, title, summary, category, event_date, source) VALUES (?, 'Sara\u2019s wedding', 'moment words', 'marriage', ?, 'manual')", f.circle, lastYear);
  for (const who of [f.owner, f.member]) {
    assert.deepEqual((await archive(who, f.circle)).map(e => e.title), ['Sara\u2019s wedding']);
    assert.deepEqual((await archive(who, f.circle, '?q=moment')).map(e => e.title), ['Sara\u2019s wedding'], 'a search does not find them');
    assert.deepEqual(((await call(who, '/api/me/memory')).json as any[]).map(e => e.title), ['Sara\u2019s wedding']);
    for (const id of ids) assert.equal((await call(who, `/api/archive/${id}/history`)).status, 404, 'a moment is not a memory, even by id');
  }
  const today = (await call(f.owner, `/api/circles/${f.circle}/today`)).json.items as any[];
  assert.deepEqual(today.filter(i => i.type === 'memory').map(i => i.title), ['Sara\u2019s wedding'], 'a year ago today shows only the real event');
});

test('a travel verb with no destination, family outing or family person is not a trip: no memory, no plan', async () => {
  for (const text of ['I will travel to work by bus tomorrow', 'I mean the trip to the mall']) {
    const f = await family();
    await say(f.member, f.circle, text);
    assert.equal((await archive(f.owner, f.circle)).length, 0, `${text}: nothing in the archive`);
    assert.equal((await waiting(f.owner, f.circle)).pending.length, 0, `${text}: nothing waiting`);
  }
});
