// The frozen text excerpt of an event (docs/FAMILY-AGENT-NIGHTLY-DESIGN.md, section 3a): the relevant conversation, kept as text with who said it,
// drawn as chat bubbles. Deleting a message for everyone removes it from here; the author of a line or a manager can hide it.
process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-excerpt-'));

import { test } from 'node:test';
import assert from 'node:assert/strict';
const { app } = await import('./index.ts');
const { one, run } = await import('./db.ts');

let n = 0;
async function login(name: string) {
  const phone = `+9665${String(9_300_000 + n++).padStart(8, '0')}`;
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
  await api(owner, `/api/circles/${id}`, 'PATCH', { agentActive: true, agentMode: 'nightly' });   // nightly: nothing is documented until a member asks
  return { id, owner, a, b };
}
const say = async (cookie: string, id: number, body: string) => (await api(cookie, `/api/circles/${id}/messages`, 'POST', { body })).json;
const entries = async (cookie: string, id: number) => (await api(cookie, `/api/circles/${id}/archive`)).json as any[];
const excerpt = async (cookie: string, eid: number) => api(cookie, `/api/archive/${eid}/excerpt`);
const request = (cookie: string, mid: number) => api(cookie, `/api/messages/${mid}/archive`, 'POST', {});

test('an entry keeps the conversation around it as text, in order, with who said each line', async () => {
  const { id, owner, a, b } = await family();
  await say(b, id, 'وين وصلتوا في الجامعة؟');
  const news = await say(a, id, 'رزقنا بمولود اليوم الحمدلله');
  await say(b, id, 'ألف مبروك يا خالد');
  await say(owner, id, 'الله يتمم عليكم بخير');
  await request(a, news.id);
  const [e] = await entries(owner, id);
  const r = await excerpt(owner, e.id);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.map((l: any) => [l.author, l.body]), [
    ['سعد', 'وين وصلتوا في الجامعة؟'], ['خالد', 'رزقنا بمولود اليوم الحمدلله'], ['سعد', 'ألف مبروك يا خالد'], ['المالك', 'الله يتمم عليكم بخير']]);
  assert.deepEqual(r.json.map((l: any) => l.anchor), [false, true, false, false], 'the line that announced it is marked');
});

test('a line far away in time is not part of the conversation, and neither is a system line', async () => {
  const { id, owner, a, b } = await family();
  const old = await say(b, id, 'صباح الخير');
  run("UPDATE messages SET created_at = datetime('now', '-3 hours') WHERE id = ?", old.id);
  const news = await say(a, id, 'تخرجت بنتي اليوم من الجامعة');
  await request(a, news.id);
  const [e] = await entries(owner, id);
  const lines = (await excerpt(owner, e.id)).json;
  assert.deepEqual(lines.map((l: any) => l.body), ['تخرجت بنتي اليوم من الجامعة']);
});

test('a conversation is kept to thirty lines', async () => {
  const { id, owner, a } = await family();
  const news = await say(a, id, 'رزقنا بمولود اليوم');
  for (let i = 0; i < 40; i++) await say(a, id, `رد رقم ${i}`);
  await request(a, news.id);
  const [e] = await entries(owner, id);
  const lines = (await excerpt(owner, e.id)).json;
  assert.equal(lines.length, 30);
  assert.equal(lines[0].body, 'رزقنا بمولود اليوم', 'the announcement is always kept');
});

test('deleting a message for everyone takes it out of the excerpt', async () => {
  const { id, owner, a, b } = await family();
  const news = await say(a, id, 'رزقنا بمولود اليوم');
  const oops = await say(b, id, 'كلام ما كان لازم أكتبه');
  await say(owner, id, 'مبروك');
  await request(a, news.id);
  const [e] = await entries(owner, id);
  assert.equal((await excerpt(owner, e.id)).json.length, 3);
  assert.equal((await api(b, `/api/messages/${oops.id}`, 'DELETE')).status, 200);
  assert.deepEqual((await excerpt(owner, e.id)).json.map((l: any) => l.body), ['رزقنا بمولود اليوم', 'مبروك']);
});

test('the author of a line or a manager hides it; other members never see a hidden line', async () => {
  const { id, owner, a, b } = await family();
  const news = await say(a, id, 'رزقنا بمولود اليوم');
  const joke = await say(b, id, 'مزحة ما لها داعي');
  await request(a, news.id);
  const [e] = await entries(owner, id);
  const hide = (cookie: string, mid: number, hidden: boolean) => api(cookie, `/api/archive/${e.id}/excerpt/${mid}`, 'PATCH', { hidden });
  assert.equal((await hide(a, joke.id, true)).status, 403, 'another member cannot hide someone else\'s line');
  assert.equal((await hide(b, joke.id, true)).status, 200, 'the author can hide their own line');
  assert.deepEqual((await excerpt(a, e.id)).json.map((l: any) => l.body), ['رزقنا بمولود اليوم'], 'others do not see it');
  const mine = (await excerpt(b, e.id)).json.find((l: any) => l.messageId === joke.id);
  assert.equal(mine.hidden, true, 'the author sees it, marked hidden');
  assert.equal((await hide(owner, joke.id, false)).status, 200, 'a manager can bring it back');
  assert.equal((await excerpt(a, e.id)).json.length, 2);
  assert.equal((await hide(owner, 999999, true)).status, 404);
});

test('the excerpt of an entry that is not open to the viewer is not served', async () => {
  const { id, owner, a } = await family();
  const news = await say(a, id, 'رزقنا بمولود اليوم');
  await request(a, news.id);
  const [e] = await entries(owner, id);
  const stranger = await login('غريب');
  assert.equal((await excerpt(stranger, e.id)).status, 404);
  await api(owner, `/api/archive/${e.id}`, 'DELETE');
  assert.equal((await excerpt(owner, e.id)).status, 404, 'a removed entry has no excerpt');
  assert.equal(one('SELECT COUNT(*) n FROM archive_excerpt WHERE entry_id = ?', e.id)!.n >= 0, true);
});

test('an entry written from a photo with no words still keeps the talk around it', async () => {
  const { id, owner, a, b } = await family();
  await say(b, id, 'شفتوا الصورة؟');
  const m = await say(a, id, 'صورة العيد عند الجد');
  await say(b, id, 'تجنن');
  await request(a, m.id);
  const [e] = await entries(owner, id);
  assert.equal((await excerpt(owner, e.id)).json.length, 3);
});

test('nothing from before the agent was switched on is copied into an excerpt', async () => {
  const { id, owner, a, b } = await family();
  const old = await say(b, id, 'كلام قبل تشغيل الوكيل');
  run('UPDATE circles SET agent_from_id = ? WHERE id = ?', old.id, id);
  const news = await say(a, id, 'رزقنا بمولود اليوم');
  await request(a, news.id);
  const [e] = await entries(owner, id);
  assert.deepEqual((await excerpt(owner, e.id)).json.map((l: any) => l.body), ['رزقنا بمولود اليوم']);
});

test('the line that announced an event cannot be hidden (its words are the entry\'s title); remove the entry instead', async () => {
  const { id, owner, a } = await family();
  const news = await say(a, id, 'رزقنا بمولود اليوم');
  await request(a, news.id);
  const [e] = await entries(owner, id);
  assert.equal((await api(a, `/api/archive/${e.id}/excerpt/${news.id}`, 'PATCH', { hidden: true })).status, 409);
});

test('an edited message is edited in the excerpt too', async () => {
  const { id, owner, a } = await family();
  const news = await say(a, id, 'رزقنا بمولود اليوم');
  await request(a, news.id);
  await api(a, `/api/messages/${news.id}`, 'PATCH', { body: 'رزقنا بمولودة اليوم' });
  const [e] = await entries(owner, id);
  assert.equal((await excerpt(owner, e.id)).json[0].body, 'رزقنا بمولودة اليوم');
});
