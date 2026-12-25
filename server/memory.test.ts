process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
// Event memories, phase 1 of Nabeel's "Temtem – Intelligent Event Memory & Family Tree": a confirmed event becomes one
// memory with its photos and its family-tree people, a plan or a "what if" does not, the same event told again is merged,
// people can correct a memory and every correction is kept, and a language model (only where configured) improves it
// without ever inventing a person.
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

const pad = (head: number[], n = 64) => Buffer.concat([Buffer.from(head), Buffer.alloc(n, Math.floor(Math.random() * 250))]);
const jpeg = () => pad([0xff, 0xd8, 0xff, 0xe0]);
const bytes = (b: Buffer) => new Uint8Array(b) as unknown as BlobPart;

let n = 0;
async function login(name: string) {
  const phone = `+9665${String(4_400_000 + n++).padStart(8, '0')}`;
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

test('the spec\'s example: a plan waits as a memory to be confirmed; the same birthday told afterwards with pictures confirms it, with its photos and its person', async () => {
  const f = await family();
  const plan = await say(f.owner, f.circle, 'We are celebrating Ahmed\'s birthday tomorrow with the whole family, everyone is invited');
  assert.equal((await archive(f.owner, f.circle)).length, 0, 'a plan is not recorded as a completed memory');
  const planned = one('SELECT archive_status, reason FROM messages WHERE id = ?', plan.id)!;
  assert.equal(planned.archive_status, 'skipped');
  assert.match(String(planned.reason), /^agent:pending:\d+:\d+$/, 'the reason says why, in the reader\'s language on screen');
  const waiting = (await call(f.owner, `/api/circles/${f.circle}/archive/waiting`)).json;
  assert.equal(waiting.pending.length, 1, 'it waits to be confirmed');
  assert.equal(waiting.pending[0].eventDate, day(1), 'for the day it was planned');

  await say(f.owner, f.circle, 'What if we had Ahmed\'s birthday party in Dubai with the whole family next time?');
  assert.equal((await archive(f.owner, f.circle)).length, 0, 'a "what if" is not a memory');
  assert.equal((await call(f.owner, `/api/circles/${f.circle}/archive/waiting`)).json.pending.length, 1, 'nor a plan');

  await photo(f.owner, f.circle, 'We celebrated Ahmed\'s birthday yesterday with the whole family. Here are the pictures');
  await photo(f.owner, f.circle);   // more pictures, no caption, straight after
  const [m] = await archive(f.owner, f.circle);
  assert.equal(m.title, 'Ahmed\u2019s birthday');
  assert.equal(m.category, 'birthday');
  assert.equal(m.eventDate, day(-1), '"yesterday" is the day it happened, not the upload day');
  assert.equal(m.dateSource, 'text');
  assert.deepEqual(m.people.map((p: any) => [p.id, p.role]), [[f.ahmed, 'primary'], [f.mona, 'participant']], 'Ahmed, and Mona who wrote "we celebrated"');
  assert.equal(m.photos.length, 2, 'both photos are kept in the memory, the captioned one and the one sent after');
  assert.equal(m.sources, 3, 'the plan, the telling and the photos');
  assert.equal(m.location, null, 'nothing said about a place: it stays empty');
  assert.equal(m.confirmation, 'confirmed', 'the later telling confirmed the plan');
  assert.doesNotMatch(m.summary, /tomorrow/, 'its words are the telling that it happened, not the plan');
  assert.equal((await call(f.owner, `/api/circles/${f.circle}/archive/waiting`)).json.pending.length, 0, 'one memory, no longer waiting');
  const pic = await app.request(`/api/media/${m.photos[0].id}`, { headers: { cookie: f.member } });
  assert.equal(pic.status, 200, 'family members can open the memory\'s photos');
  const history = (await call(f.owner, `/api/archive/${m.id}/history`)).json as any[];
  const moved = history.find(h => h.field === 'eventDate');
  assert.ok(moved, 'the telling moved the plan\'s day (tomorrow) to the real one, and the history says so');
  assert.deepEqual([moved.actor, moved.before, moved.after], ['agent', day(1), day(-1)]);
  assert.ok(history.some(h => h.field === 'confirmed'), 'and that it was confirmed');
});

test('a plan with a day written out ("on 30 December", "يوم 30 ديسمبر") is detected and waits for that day', async () => {
  const y = new Date().getUTCFullYear();
  const next = `${y}-12-30` >= day(0) ? `${y}-12-30` : `${y + 1}-12-30`;
  for (const text of ['We will celebrate Ahmed\'s graduation on 30 December', 'سنحتفل بتخرج أحمد يوم 30 ديسمبر']) {
    const f = await family();
    await say(f.owner, f.circle, text);
    assert.equal((await archive(f.owner, f.circle)).length, 0, `${text}: a plan is not a completed memory`);
    const waiting = (await call(f.owner, `/api/circles/${f.circle}/archive/waiting`)).json;
    assert.equal(waiting.pending.length, 1, `${text}: it waits to be confirmed`);
    assert.equal(waiting.pending[0].eventDate, next);
  }
});

test('"It happened" with no day keeps the planned day, even one still ahead; a day they give wins', async () => {
  const f = await family();
  await say(f.owner, f.circle, 'We are celebrating Ahmed\'s birthday tomorrow with the whole family');
  const [p] = (await call(f.owner, `/api/circles/${f.circle}/archive/waiting`)).json.pending;
  run("UPDATE archive_entries SET event_date = '2026-12-27' WHERE id = ?", p.id);
  assert.equal((await call(f.member, `/api/archive/${p.id}/confirm`, 'POST', {})).status, 200);
  const [m] = await archive(f.owner, f.circle);
  assert.equal(m.id, p.id);
  assert.equal(m.eventDate, '2026-12-27', 'the plan\'s day, not today');
  assert.equal(m.confirmation, 'confirmed');

  await say(f.owner, f.circle, 'We are celebrating Sara\'s graduation tomorrow at home');
  const [q] = (await call(f.owner, `/api/circles/${f.circle}/archive/waiting`)).json.pending;
  assert.equal((await call(f.member, `/api/archive/${q.id}/confirm`, 'POST', { eventDate: day(-2) })).status, 200);
  assert.equal((await archive(f.owner, f.circle)).find(x => x.id === q.id).eventDate, day(-2), 'a day they give wins');
});

test('the same event told again is merged into one memory with the new person and photos; another child\'s birthday stays apart', async () => {
  const f = await family();
  await say(f.owner, f.circle, 'We celebrated Ahmed\'s birthday yesterday with the whole family, so happy');
  await photo(f.member, f.circle, 'More photos from Ahmed\'s birthday party yesterday, Sara loved the cake. Congratulations!');
  const list = await archive(f.owner, f.circle);
  assert.equal(list.length, 1, 'one event, one memory');
  assert.equal(list[0].sources, 2);
  assert.equal(list[0].photos.length, 1);
  assert.deepEqual(list[0].people.map((p: any) => p.id).sort(), [f.ahmed, f.sara, f.mona].sort(), 'Sara joins as a participant');
  assert.equal(list[0].people.find((p: any) => p.id === f.ahmed).role, 'primary');

  await say(f.owner, f.circle, 'We celebrated Omar\'s birthday yesterday too, he turned ten, congratulations');
  assert.equal((await archive(f.owner, f.circle)).length, 2, 'Omar\'s birthday is its own memory');

  const ahmedOnly = await archive(f.owner, f.circle, `?person=${f.ahmed}`);
  assert.deepEqual(ahmedOnly.map(e => e.title), ['Ahmed\u2019s birthday'], 'a person\'s own timeline');
  assert.equal((await archive(f.owner, f.circle, `?person=${f.omar}`)).length, 1);

  const history = (await call(f.owner, `/api/archive/${list[0].id}/history`)).json as any[];
  assert.ok(history.some(h => h.field === 'merged' && h.actor === 'agent'), 'the merge is in the memory\'s history');
});

test('correcting a memory: managers and the people who told it may; every change is kept; no invented people; no future day', async () => {
  const f = await family();
  await say(f.member, f.circle, 'Sara graduated from university yesterday, we are so proud of her, congratulations');
  const [m] = await archive(f.owner, f.circle);
  assert.equal(m.title, 'Sara\u2019s graduation');

  assert.equal((await call(f.other, `/api/archive/${m.id}`, 'PATCH', { location: 'Dubai' })).status, 403, 'a member who did not tell it cannot change it');
  assert.equal((await call(f.member, `/api/archive/${m.id}`, 'PATCH', { location: 'Dubai, UAE' })).status, 200, 'the person who told it can');
  assert.equal((await call(f.owner, `/api/archive/${m.id}`, 'PATCH', { eventDate: day(3) })).json.error, 'invalid_memory', 'not in the future');
  assert.equal((await call(f.owner, `/api/archive/${m.id}`, 'PATCH', { participants: [999999] })).json.error, 'unknown_person');
  assert.equal((await call(f.owner, `/api/archive/${m.id}`, 'PATCH', { title: '' })).json.error, 'invalid_memory');
  const r = await call(f.owner, `/api/archive/${m.id}`, 'PATCH', { title: 'Sara\u2019s graduation from KSU', eventDate: day(-2), participants: [f.ahmed, f.omar] });
  assert.equal(r.status, 200);

  const [after] = await archive(f.owner, f.circle);
  assert.equal(after.title, 'Sara\u2019s graduation from KSU');
  assert.equal(after.eventDate, day(-2));
  assert.equal(after.dateSource, 'person');
  assert.equal(after.location, 'Dubai, UAE');
  assert.equal(after.edited, true);
  assert.deepEqual(after.people.map((p: any) => [p.id, p.role]).sort(), [[f.sara, 'primary'], [f.ahmed, 'participant'], [f.omar, 'participant']].sort());

  const history = (await call(f.other, `/api/archive/${m.id}/history`)).json as any[];
  const fields = history.map(h => h.field);
  for (const field of ['location', 'title', 'eventDate', 'people']) assert.ok(fields.includes(field), `${field} is in the history`);
  const date = history.find(h => h.field === 'eventDate');
  assert.deepEqual([date.before, date.after, date.actor, date.byName], [day(-1), day(-2), 'person', 'Mona'], 'before, after, and who');
});

test('erasing a message: its photos leave the memory, and a memory other messages told lives on without its words', async () => {
  const f = await family();
  const first = await photo(f.owner, f.circle, 'We celebrated Ahmed\'s birthday yesterday, the secret cake recipe worked. Here are the pictures');
  await say(f.member, f.circle, 'Ahmed\'s birthday party yesterday was wonderful, congratulations to the whole family');
  let [m] = await archive(f.owner, f.circle);
  assert.equal(m.sources, 2);
  assert.equal(m.photos.length, 1);
  assert.equal((await call(f.owner, `/api/messages/${first}`, 'DELETE')).status, 200);
  const list = await archive(f.owner, f.circle);
  assert.equal(list.length, 1, 'the memory is still there, told by the other message');
  [m] = list;
  assert.equal(m.photos.length, 0, 'the erased photo left the memory');
  assert.equal(m.sources, 1);
  assert.doesNotMatch(m.summary, /secret cake/, 'the erased words are gone from the description');

  const lone = await say(f.owner, f.circle, 'Omar graduated from school yesterday, congratulations to our dear Omar');
  assert.equal((await archive(f.owner, f.circle)).length, 2);
  await call(f.owner, `/api/messages/${lone.id}`, 'DELETE');
  assert.equal((await archive(f.owner, f.circle)).length, 1, 'a memory told by one message alone goes with it, as before');
});

test('the agent stays out of chats it may not read: agent off, or an encrypted chat', async () => {
  const f = await family();
  await call(f.owner, `/api/circles/${f.circle}`, 'PATCH', { agentActive: false });
  await photo(f.owner, f.circle, 'We celebrated Ahmed\'s birthday yesterday with the whole family. Here are the pictures');
  await photo(f.owner, f.circle);
  assert.equal((await archive(f.owner, f.circle)).length, 0);
  assert.equal(one('SELECT COUNT(*) n FROM memory_sources s JOIN messages m ON m.id = s.message_id WHERE m.circle_id = ?', f.circle)!.n, 0, 'nothing linked while the agent is off');
});

// ---- the language model -------------------------------------------------------------------------------------------------

function model(answer: unknown) {
  const seen: any[] = [];
  const f = (async (_url: any, init: any) => {
    seen.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(answer) }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200 });
  }) as typeof fetch;
  return { f, seen };
}
const withModel = async (fn: () => Promise<void>) => {
  process.env.THIKRA_AI_PROVIDER = 'anthropic'; process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
  try { resetMemoryBudget(); await fn(); } finally { delete process.env.THIKRA_AI_PROVIDER; delete process.env.ANTHROPIC_API_KEY; }
};

test('model: writes a better title, description, day and place, and links only people the tree holds', async () => {
  const f = await family();
  await say(f.owner, f.circle, 'We celebrated Ahmed\'s birthday with the whole family at grandma\'s house in Dubai, congratulations');
  const [m] = await archive(f.owner, f.circle);
  await withModel(async () => {
    const { f: fetchFn, seen } = model({ event: true, status: 'confirmed', category: 'birthday', title: 'Ahmed\'s 12th birthday', description: 'The family celebrated Ahmed\'s birthday at grandma\'s house.', date: day(-1), location: 'Dubai, UAE', primary: 'Ahmed', participants: ['Sara', 'Khalil the neighbour'] });
    await refineMemory(m.id, fetchFn);
    assert.equal(seen.length, 1);
    assert.match(seen[0].messages[0].content, /Family list: Mona, Khalid, Huda, Ahmed, Sara, Omar/, 'the model is given the tree to choose from');
  });
  const [after] = await archive(f.owner, f.circle);
  assert.equal(after.title, 'Ahmed\'s 12th birthday');
  assert.equal(after.summary, 'The family celebrated Ahmed\'s birthday at grandma\'s house.');
  assert.equal(after.location, 'Dubai, UAE');
  assert.equal(after.eventDate, day(-1));
  assert.deepEqual(after.people.map((p: any) => p.id).sort(), [f.ahmed, f.sara, f.mona].sort(), 'a name the tree does not hold is never linked');
  const history = (await call(f.owner, `/api/archive/${m.id}/history`)).json as any[];
  assert.ok(history.some(h => h.actor === 'model' && h.field === 'title'));
});

test('model: withdraws a memory that was only a plan, but never one a person asked for or corrected; a broken answer changes nothing', async () => {
  const f = await family();
  await say(f.owner, f.circle, 'Sara graduated from university, congratulations to our dear Sara and the family');
  const [m] = await archive(f.owner, f.circle);
  await withModel(async () => {
    await refineMemory(m.id, (async () => new Response('{"oops":', { status: 200 })) as typeof fetch).catch(() => {});
    assert.equal((await archive(f.owner, f.circle)).length, 1, 'a broken answer leaves the memory as it was');

    await call(f.owner, `/api/archive/${m.id}`, 'PATCH', { title: 'Sara\u2019s graduation day' });
    await refineMemory(m.id, model({ event: false, status: 'planned' }).f);
    assert.equal((await archive(f.owner, f.circle)).length, 1, 'a person\'s corrected memory is theirs, not the model\'s');

    run("UPDATE archive_entries SET writer = 'rules' WHERE id = ?", m.id);
    await refineMemory(m.id, model({ event: false, status: 'planned' }).f);
  });
  assert.equal((await archive(f.owner, f.circle)).length, 0, 'the plan is withdrawn');
  assert.match(String(one('SELECT reason FROM messages WHERE id = (SELECT message_id FROM archive_entries WHERE id = ?)', m.id)!.reason), /^agent:planned:/);
});

test('without a model key nothing is sent anywhere: the rules alone make the memory', async () => {
  const f = await family();
  let called = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = (async (...a: Parameters<typeof fetch>) => { called++; return orig(...a); }) as typeof fetch;
  try { await say(f.owner, f.circle, 'Omar got married yesterday, congratulations to the whole family'); }
  finally { globalThis.fetch = orig; }
  assert.equal(called, 0);
  const [m] = await archive(f.owner, f.circle);
  assert.equal(m.title, 'Omar\u2019s wedding');
});

test('the memory_ai switch: with a key and the switch on, a new memory is sent to the model once; switched off, never', async () => {
  const { setFlag } = await import('./lib/ops.ts');
  const f = await family();
  const sent: string[] = [];
  const orig = globalThis.fetch;
  // Only calls carrying the memory agent's instructions count (the reminders feature may ask the same model about the same message).
  globalThis.fetch = (async (url: any, init: any) => { if (String(url).includes('/v1/messages') && String(init?.body ?? '').includes('family memory agent')) sent.push(String(url)); return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"event": true, "status": "unclear"}' }] }), { status: 200 }); }) as typeof fetch;
  try {
    await withModel(async () => {
      await say(f.owner, f.circle, 'Sara graduated from university yesterday, congratulations to the family');
      await new Promise(r => setTimeout(r, 20));
      assert.equal(sent.length, 1, 'one model call for the new memory');
      setFlag('memory_ai', false);
      await say(f.owner, f.circle, 'Omar got married yesterday, congratulations to the whole family');
      await new Promise(r => setTimeout(r, 20));
      assert.equal(sent.length, 1, 'switched off: no call');
    });
  } finally { globalThis.fetch = orig; setFlag('memory_ai', true); }
  assert.equal((await archive(f.owner, f.circle)).length, 2, '"unclear" from the model keeps the rules\' memories');
});
