process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
// Event memories, phases 2–4 of Nabeel's spec: the family tree (parents and spouses set by a person, relatives on each
// memory, suggestions for a new person, filters), photos and merging by hand, plans waiting to be confirmed, the agent's
// questions, memories restricted to some members, and each person's choice to keep their photos after deleting a message.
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
const { refineMemory, resetMemoryBudget } = await import('./lib/memory.ts');
const { one, run } = await import('./db.ts');
const { setFlag } = await import('./lib/ops.ts');

const pad = (head: number[], n = 64) => Buffer.concat([Buffer.from(head), Buffer.alloc(n, Math.floor(Math.random() * 250))]);
const jpeg = () => pad([0xff, 0xd8, 0xff, 0xe0]);
const bytes = (b: Buffer) => new Uint8Array(b) as unknown as BlobPart;

let n = 0;
async function login(name: string) {
  const phone = `+9665${String(4_500_000 + n++).padStart(8, '0')}`;
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  const res = await post('/api/auth/verify', { phone, code: devCode, name });
  return res.headers.get('set-cookie')!.split(';')[0];
}
const call = async (cookie: string, path: string, method = 'GET', body?: unknown) => {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) as any };
};
async function photo(cookie: string, circle: number, caption?: string) {
  const fd = new FormData();
  fd.append('file', new Blob([bytes(jpeg())], { type: 'application/octet-stream' }), 'p.jpg');
  fd.append('thumb', new Blob([]), 'none'); fd.append('w', '1200'); fd.append('h', '800'); fd.append('duration', '');
  if (caption) fd.append('caption', caption);
  const res = await app.request(`/api/circles/${circle}/attachments`, { method: 'POST', headers: { cookie }, body: fd });
  assert.equal(res.status, 201);
  return (await res.json() as any).id as number;
}
const say = async (cookie: string, circle: number, body: string) => (await call(cookie, `/api/circles/${circle}/messages`, 'POST', { body })).json;
const archive = async (cookie: string, circle: number, q = '') => (await call(cookie, `/api/circles/${circle}/archive${q}`)).json as any[];
const day = (offset: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };

async function family() {
  const owner = await login('Mona'), member = await login('Khalid'), other = await login('Huda');
  const circle = (await call(owner, '/api/circles', 'POST', { name: 'Family' })).json.id as number;
  const code = (await call(owner, `/api/circles/${circle}`)).json.inviteCode;
  await call(member, '/api/circles/join', 'POST', { code });
  await call(other, '/api/circles/join', 'POST', { code });
  await call(owner, `/api/circles/${circle}`, 'PATCH', { agentActive: true });
  const person = async (name: string) => (await call(owner, `/api/circles/${circle}/persons`, 'POST', { name })).json.id as number;
  const ahmed = await person('Ahmed'), sara = await person('Sara'), omar = await person('Omar');
  // Everyone who joins the family is in its tree already, linked to their account.
  const tree = (await call(owner, `/api/circles/${circle}/persons`)).json as any[];
  const mona = tree.find(p => p.name === 'Mona').id as number;
  return { owner, member, other, circle, ahmed, sara, omar, mona };
}

test('the tree: parents and spouses are set by a manager, never guessed; a birthday belongs to the child, the parents and the siblings', async () => {
  const f = await family();
  const dad = (await call(f.owner, `/api/circles/${f.circle}/persons`, 'POST', { name: 'Yousef' })).json.id as number;
  assert.equal((await call(f.member, `/api/persons/${f.ahmed}`, 'PATCH', { name: 'Ahmed', parents: [dad] })).status, 403, 'only managers set the tree');
  assert.equal((await call(f.owner, `/api/persons/${f.ahmed}`, 'PATCH', { name: 'Ahmed', parents: [dad, f.mona] })).status, 200);
  assert.equal((await call(f.owner, `/api/persons/${f.sara}`, 'PATCH', { name: 'Sara', parents: [dad, f.mona] })).status, 200);
  assert.equal((await call(f.owner, `/api/persons/${dad}`, 'PATCH', { name: 'Yousef', spouses: [f.mona] })).status, 200);
  assert.equal((await call(f.owner, `/api/persons/${dad}`, 'PATCH', { name: 'Yousef', parents: [f.ahmed] })).json.error, 'family_loop', 'nobody is their own grandparent');
  assert.equal((await call(f.owner, `/api/persons/${f.ahmed}`, 'PATCH', { name: 'Ahmed', parents: [999999] })).json.error, 'invalid_person');
  const tree = (await call(f.owner, `/api/circles/${f.circle}/persons`)).json as any[];
  assert.deepEqual(tree.find(p => p.id === f.ahmed).parents.sort(), [dad, f.mona].sort());
  assert.deepEqual(tree.find(p => p.id === dad).spouses, [f.mona]);

  await say(f.member, f.circle, 'Ahmed\'s birthday was yesterday, happy birthday dear Ahmed');
  const [m] = await archive(f.owner, f.circle);
  const roles = Object.fromEntries(m.people.map((p: any) => [p.name, p.role]));
  assert.deepEqual(roles, { Ahmed: 'primary', Yousef: 'relative', Mona: 'relative', Sara: 'relative' });
  assert.equal((await archive(f.owner, f.circle, `?person=${dad}`)).length, 1, 'the father\'s timeline holds his son\'s birthday');
  assert.equal((await archive(f.owner, f.circle, `?person=${f.omar}`)).length, 0, 'not someone unrelated');
  assert.equal((await call(f.owner, `/api/circles/${f.circle}/persons`)).json.find((p: any) => p.id === dad).memories, 1);

  await call(f.owner, `/api/persons/${f.sara}`, 'PATCH', { name: 'Sara', parents: [] });
  const [again] = await archive(f.owner, f.circle);
  assert.equal(again.people.some((p: any) => p.name === 'Sara'), false, 'a link taken away takes the relative off the memory');
});

test('a person added later: memories that name them are offered, and linked only when a manager picks them', async () => {
  const f = await family();
  await say(f.owner, f.circle, 'Layla graduated from university yesterday, congratulations to our dear Layla');
  const [m] = await archive(f.owner, f.circle);
  assert.equal(m.people.length, 0);
  assert.equal(m.question, 'who', 'the agent did not know whose graduation it was');
  const add = (await call(f.owner, `/api/circles/${f.circle}/persons`, 'POST', { name: 'Layla' })).json;
  assert.equal(add.suggestions, 1, 'adding her says one memory names her');
  const offered = (await call(f.owner, `/api/persons/${add.id}/memory-suggestions`)).json as any[];
  assert.deepEqual(offered.map(e => e.id), [m.id]);
  assert.equal((await call(f.member, `/api/persons/${add.id}/memory-suggestions`)).status, 403);
  assert.equal((await call(f.owner, `/api/persons/${add.id}/link-memories`, 'POST', { entryIds: [m.id, 424242] })).json.linked, 1, 'only what was offered');
  const [after] = await archive(f.owner, f.circle);
  assert.equal(after.people[0].name, 'Layla');
  assert.equal(after.people[0].role, 'primary');
  assert.equal(after.question, null, 'and the question is answered');
  assert.equal((await call(f.owner, `/api/persons/${add.id}/memory-suggestions`)).json.length, 0);
});

test('filters: by year, kind of event and with photos only', async () => {
  const f = await family();
  await photo(f.owner, f.circle, 'We celebrated Ahmed\'s birthday yesterday with the whole family. Here are the pictures');
  await say(f.owner, f.circle, 'Omar graduated from school yesterday, congratulations to our dear Omar');
  const year = day(-1).slice(0, 4);
  assert.equal((await archive(f.owner, f.circle, `?year=${year}`)).length, 2);
  assert.equal((await archive(f.owner, f.circle, '?year=1990')).length, 0);
  assert.equal((await archive(f.owner, f.circle, '?category=graduation')).length, 1);
  const withPhotos = await archive(f.owner, f.circle, '?photos=1');
  assert.equal(withPhotos.length, 1);
  assert.equal(withPhotos[0].category, 'birthday');
});

test('by hand: photos added and taken out, two memories merged into one, each step in the history', async () => {
  const f = await family();
  await say(f.owner, f.circle, 'Omar graduated from school yesterday, congratulations to our dear Omar');
  const pic = await photo(f.member, f.circle);   // a photo with no words: no memory
  const media = one('SELECT id FROM media WHERE message_id = ? AND thumb_of IS NULL', pic)!.id as number;
  const [m] = await archive(f.owner, f.circle);
  assert.equal((await call(f.other, `/api/archive/${m.id}/media`, 'POST', { mediaIds: [media] })).status, 403, 'someone who did not tell it may not');
  assert.equal((await call(f.owner, `/api/archive/${m.id}/media`, 'POST', { mediaIds: [media, 999999] })).json.added, 1);
  assert.deepEqual((await archive(f.owner, f.circle))[0].photos.map((p: any) => p.id), [media]);
  assert.equal((await call(f.owner, `/api/archive/${m.id}/media/${media}`, 'DELETE')).status, 200);
  assert.equal((await archive(f.owner, f.circle))[0].photos.length, 0);

  // The same graduation told so differently the agent kept two: a manager makes them one.
  run("INSERT INTO archive_entries (circle_id, title, summary, category, event_date, source, kind) VALUES (?, 'Omar\u2019s big day', 'Khalid: the ceremony', 'graduation', ?, 'manual', 'event')", f.circle, day(-1));
  const other = (await archive(f.owner, f.circle)).find(e => e.id !== m.id)!;
  assert.equal((await call(f.owner, `/api/archive/${other.id}/merge`, 'POST', { into: m.id })).json.id, m.id);
  const list = await archive(f.owner, f.circle);
  assert.equal(list.length, 1);
  const fields = ((await call(f.owner, `/api/archive/${m.id}/history`)).json as any[]).map(h => h.field);
  for (const x of ['mergedFrom', 'mediaRemoved', 'mediaAdded']) assert.ok(fields.includes(x), x);
  assert.equal((await call(f.owner, `/api/archive/${m.id}/merge`, 'POST', { into: m.id })).status, 400);
});

test('plans: confirmed by a family member, or dropped; a plan nobody confirms goes quietly; reminders are untouched', async () => {
  const f = await family();
  await say(f.member, f.circle, 'We will celebrate Sara\'s graduation tomorrow at home, everyone come');
  let w = (await call(f.other, `/api/circles/${f.circle}/archive/waiting`)).json;
  assert.equal(w.pending.length, 1);
  const p = w.pending[0];
  assert.equal(p.people[0].name, 'Sara');
  assert.equal((await call(f.other, `/api/archive/${p.id}/confirm`, 'POST', { eventDate: day(3) })).json.error, 'invalid_memory', 'not a day still to come');
  assert.equal((await call(f.other, `/api/archive/${p.id}/confirm`, 'POST', {})).status, 200, 'any family member may say it happened');
  const [m] = await archive(f.owner, f.circle);
  assert.equal(m.id, p.id);
  assert.equal(m.eventDate, day(1), 'no day given: the planned day stays, even before it has come');
  assert.equal(m.confirmation, 'confirmed');

  await say(f.member, f.circle, 'We are celebrating Omar\'s graduation tomorrow at home');
  w = (await call(f.owner, `/api/circles/${f.circle}/archive/waiting`)).json;
  assert.equal((await call(f.other, `/api/archive/${w.pending[0].id}/not-happened`, 'POST')).status, 403, 'only the teller or a manager says it did not happen');
  assert.equal((await call(f.member, `/api/archive/${w.pending[0].id}/not-happened`, 'POST')).status, 200);
  assert.equal((await call(f.owner, `/api/circles/${f.circle}/archive/waiting`)).json.pending.length, 0);

  await say(f.member, f.circle, 'We are celebrating Ahmed\'s birthday tomorrow at home');
  w = (await call(f.owner, `/api/circles/${f.circle}/archive/waiting`)).json;
  run("UPDATE archive_entries SET pending_until = date('now', '-1 day') WHERE id = ?", w.pending[0].id);
  assert.equal((await call(f.owner, `/api/circles/${f.circle}/archive/waiting`)).json.pending.length, 0, 'gone quietly');
  assert.equal(((await call(f.owner, `/api/archive/${w.pending[0].id}/history`)).status), 404);
  assert.equal(one("SELECT field FROM memory_history WHERE entry_id = ? ORDER BY id DESC LIMIT 1", w.pending[0].id)!.field, 'expired');
  assert.equal((await archive(f.owner, f.circle)).length, 1, 'only the confirmed one is a memory');
});

test('plans: a plan told after the event is already a confirmed memory never joins it or moves its day into the future', async () => {
  const f = await family();
  // A past telling with no day in the words: the memory has the day it was sent, marked as such, and the agent asks which day.
  await say(f.member, f.circle, 'Mashallah Omar graduated with his master degree, congratulations to the whole family, we are so proud');
  const [before] = await archive(f.owner, f.circle);
  assert.equal(before.title, 'Omar\u2019s graduation');
  assert.equal(before.dateSource, 'message');
  assert.equal(before.eventDate, day(0));
  const sourcesBefore = before.sources;

  await say(f.owner, f.circle, 'We will celebrate Omar\'s graduation tomorrow, congratulations to him');
  const [after, ...rest] = await archive(f.owner, f.circle);
  assert.equal(rest.length, 0, 'the plan is not a memory in the archive');
  assert.equal(after.id, before.id);
  assert.equal(after.eventDate, day(0), 'the confirmed memory keeps its day: a plan does not make it a memory of tomorrow');
  assert.equal(after.dateSource, 'message');
  assert.equal(after.sources, sourcesBefore, 'the plan\'s words are not a source of the memory that already happened');
  const waiting = (await call(f.owner, `/api/circles/${f.circle}/archive/waiting`)).json;
  assert.equal(waiting.pending.length, 1, 'the plan waits on its own, to be confirmed');
  assert.equal(waiting.pending[0].eventDate, day(1));
  assert.equal(waiting.questions.length, 1, 'the question about the first memory\'s day is still open');
});

test('plans: a plan told twice is one waiting memory', async () => {
  const f = await family();
  await say(f.member, f.circle, 'We will celebrate Sara\'s graduation tomorrow at home, everyone come');
  await say(f.owner, f.circle, 'Sara\'s graduation party is tomorrow, we are celebrating at home');
  const waiting = (await call(f.owner, `/api/circles/${f.circle}/archive/waiting`)).json;
  assert.equal(waiting.pending.length, 1);
  assert.equal(waiting.pending[0].sources, 2);
});

test('plans: the memory_pending switch off keeps no plans, as before', async () => {
  const f = await family();
  setFlag('memory_pending', false);
  try {
    const plan = await say(f.owner, f.circle, 'We are celebrating Ahmed\'s birthday tomorrow with the whole family');
    assert.equal((await call(f.owner, `/api/circles/${f.circle}/archive/waiting`)).json.pending.length, 0);
    assert.match(String(one('SELECT reason FROM messages WHERE id = ?', plan.id)!.reason), /^agent:planned:/);
  } finally { setFlag('memory_pending', true); }
});

test('questions: the agent asks once in the chat whose event it was or which day; the family answers or skips', async () => {
  const f = await family();
  await say(f.owner, f.circle, 'Congratulations on the graduation, we are all so proud of you');
  const [m] = await archive(f.owner, f.circle);
  assert.equal(m.question, 'who');
  const asks = () => Number(one("SELECT COUNT(*) n FROM messages WHERE circle_id = ? AND kind = 'system' AND body LIKE '%memoryAsk%'", f.circle)!.n);
  assert.equal(asks(), 1, 'asked in the chat, once');
  const w = (await call(f.other, `/api/circles/${f.circle}/archive/waiting`)).json;
  assert.deepEqual(w.questions.map((e: any) => e.id), [m.id]);
  assert.equal((await call(f.other, `/api/archive/${m.id}/answer`, 'POST', { primary: 999999 })).json.error, 'unknown_person');
  assert.equal((await call(f.other, `/api/archive/${m.id}/answer`, 'POST', { primary: f.sara })).status, 200, 'anyone in the family may answer');
  const [after] = await archive(f.owner, f.circle);
  assert.equal(after.question, null);
  assert.equal(after.people[0].name, 'Sara');

  await say(f.owner, f.circle, 'Omar got engaged, congratulations to Omar and the whole family');
  const q = (await archive(f.owner, f.circle)).find(e => e.question)!;
  assert.equal(q.question, 'when', 'it said nothing of the day');
  assert.equal((await call(f.owner, `/api/archive/${q.id}/answer`, 'POST', { eventDate: day(-4) })).status, 200);
  const done = (await archive(f.owner, f.circle)).find(e => e.id === q.id)!;
  assert.equal(done.eventDate, day(-4));
  assert.equal(done.question, null);

  for (let i = 0; i < 5; i++) await say(f.owner, f.circle, `Congratulations on the graduation number ${i}, we are proud`);
  assert.ok(asks() <= 3 + 1, 'a few questions a day at most');
  const skip = (await archive(f.owner, f.circle)).find(e => e.question)!;
  assert.equal((await call(f.owner, `/api/archive/${skip.id}/answer`, 'POST', { skip: true })).status, 200);
  assert.equal((await archive(f.owner, f.circle)).find(e => e.id === skip.id)!.question, null);
});

test('restricted memories: only the members chosen, managers and its tellers see it; nowhere else either', async () => {
  const f = await family();
  await say(f.member, f.circle, 'Omar graduated from school yesterday, congratulations to our dear Omar');
  const [m] = await archive(f.owner, f.circle);
  const users = (await call(f.owner, `/api/circles/${f.circle}`)).json.members as any[];
  const huda = users.find(u => u.name === 'Huda').id as number;
  const mona = users.find(u => u.name === 'Mona').id as number;
  assert.equal((await call(f.other, `/api/archive/${m.id}/access`, 'PUT', { userIds: [mona] })).status, 403);
  assert.equal((await call(f.member, `/api/archive/${m.id}/access`, 'PUT', { userIds: [999999] })).json.error, 'invalid_value', 'only members of the family');
  assert.equal((await call(f.member, `/api/archive/${m.id}/access`, 'PUT', { userIds: [mona] })).status, 200);
  assert.equal((await archive(f.other, f.circle)).length, 0, 'Huda is not among them');
  assert.equal((await call(f.other, `/api/archive/${m.id}/history`)).status, 404);
  assert.equal((await call(f.other, `/api/archive/${m.id}`, 'DELETE')).status, 404, 'a memory she may not see is not found (not forbidden: that would say it is there)');
  assert.equal(((await call(f.other, '/api/me/memory')).json as any[]).length, 0);
  assert.equal((await archive(f.owner, f.circle)).length, 1, 'the manager still sees it');
  assert.equal((await archive(f.member, f.circle)).length, 1, 'the teller too');
  assert.equal((await archive(f.owner, f.circle))[0].restricted, true);
  await call(f.member, `/api/archive/${m.id}/access`, 'PUT', { userIds: [huda] });
  assert.equal((await archive(f.other, f.circle)).length, 1, 'now shared with her');
  assert.equal((await call(f.other, `/api/archive/${m.id}`, 'DELETE')).status, 403, 'she sees it, but only a manager removes it');
  assert.equal((await archive(f.owner, f.circle)).length, 1, 'the refused deletes removed nothing');
  await call(f.member, `/api/archive/${m.id}/access`, 'PUT', { userIds: [] });
  assert.equal((await archive(f.other, f.circle))[0].restricted, false, 'an empty list is the whole family again');
});

test('keeping photos after deleting the message: off by default; a person who turns it on keeps them in the memory', async () => {
  const f = await family();
  assert.deepEqual((await call(f.owner, '/api/me/memory-prefs')).json, { keepPhotos: false, keepPhotosDefault: false });
  const gone = await photo(f.owner, f.circle, 'We celebrated Ahmed\'s birthday yesterday with the whole family. Here are the pictures');
  await call(f.owner, `/api/messages/${gone}`, 'DELETE');
  assert.equal((await archive(f.owner, f.circle)).length, 0, 'by default the memory goes with its only message, photos and all');

  assert.equal((await call(f.member, '/api/me/memory-prefs', 'PUT', { keepPhotos: 'yes' })).status, 400);
  assert.deepEqual((await call(f.member, '/api/me/memory-prefs', 'PUT', { keepPhotos: true })).json, { keepPhotos: true });
  const kept = await photo(f.member, f.circle, 'Omar graduated from school yesterday, the secret speech was great. Here are the pictures');
  const [before] = await archive(f.owner, f.circle);
  assert.equal(before.photos.length, 1);
  await call(f.member, `/api/messages/${kept}`, 'DELETE');
  const [after] = await archive(f.owner, f.circle);
  assert.ok(after, 'the memory stays, living on its photos');
  assert.equal(after.photos.length, 1, 'the photo stays with it');
  assert.doesNotMatch(after.summary, /secret speech/, 'but the deleted words are gone');
  assert.equal((await app.request(`/api/media/${after.photos[0].id}`, { headers: { cookie: f.other } })).status, 200, 'and the family can still open it');
});

test('model: a plan the rules took for an event waits to be confirmed rather than being withdrawn', async () => {
  const f = await family();
  await say(f.owner, f.circle, 'Sara graduated from university, congratulations to our dear Sara and the family');
  const [m] = await archive(f.owner, f.circle);
  process.env.THIKRA_AI_PROVIDER = 'anthropic'; process.env.ANTHROPIC_API_KEY = 'test-key';
  resetMemoryBudget();
  try {
    const f2 = (async () => new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ event: true, status: 'planned' }) }] }), { status: 200 })) as typeof fetch;
    await refineMemory(m.id, f2);
  } finally { delete process.env.THIKRA_AI_PROVIDER; delete process.env.ANTHROPIC_API_KEY; }
  assert.equal((await archive(f.owner, f.circle)).length, 0);
  assert.equal((await call(f.owner, `/api/circles/${f.circle}/archive/waiting`)).json.pending.length, 1);
});
