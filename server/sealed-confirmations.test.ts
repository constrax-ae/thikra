// The writer of a sealed letter chooses how many different members must confirm in the chat that it happened (docs/FAMILY-AGENT-DECISIONS.md, section 2).
process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
import { mkdtempSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const work = mkdtempSync(join(tmpdir(), 'thikra-s3c-'));
process.env.THIKRA_BLOBS = join(work, 'blobs');
process.env.THIKRA_BACKUPS = join(work, 'backups');

import { test } from 'node:test';
import assert from 'node:assert/strict';
const { app, releaseDueSealed } = await import('./index.ts');
await (await import('./lib/ops.ts')).setFlag('sealed_after_death', true);   // these tests cover the after-death letters, which are off by default
const { run, one, all } = await import('./db.ts');

let n = 0;
async function login(name: string) {
  const phone = `+9665${String(3_500_000 + n++).padStart(8, '0')}`;
  const post = (p: string, b: unknown) => app.request(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  const res = await post('/api/auth/verify', { phone, code: devCode, name });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  return { cookie, id: (await (await app.request('/api/me', { headers: { cookie } })).json() as any).id as number };
}
const call = async (cookie: string, path: string, method = 'GET', body?: unknown) => {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) as any };
};
async function family(extra = 0, agent = true) {
  const dad = await login('ناصر الدوسري'), mom = await login('سلمى'), son = await login('خالد'), aunt = await login('هند');
  const circle = (await call(dad.cookie, '/api/circles', 'POST', { name: 'العائلة' })).json.id as number;
  const code = (await call(dad.cookie, `/api/circles/${circle}`)).json.inviteCode;
  const more: Array<{ cookie: string; id: number }> = [];
  for (let i = 0; i < extra; i++) more.push(await login(`قريب${i}`));
  for (const u of [mom, son, aunt, ...more]) await call(u.cookie, '/api/circles/join', 'POST', { code });
  if (agent) await call(dad.cookie, `/api/circles/${circle}`, 'PATCH', { agentActive: true });
  return { dad, mom, son, aunt, more, circle };
}
const say = (u: { cookie: string }, circle: number, text: string) => call(u.cookie, `/api/circles/${circle}/messages`, 'POST', { body: text });
const envelopes = async (u: { cookie: string }, circle: number) => (await call(u.cookie, `/api/circles/${circle}/sealed-envelopes`)).json;
const letter = (u: { cookie: string }, circle: number, extra: object) => call(u.cookie, `/api/circles/${circle}/sealed`, 'POST', { body: 'رسالتي', trigger: 'death', ...extra });
const status = (id: number) => one('SELECT status FROM sealed_messages WHERE id = ?', id)!.status;

test('the number of confirmations is chosen by the writer, checked, and shown as what the agent needs', async () => {
  const { dad, son, circle } = await family();   // three others
  assert.equal((await letter(dad, circle, { confirmations: 0 })).json.error, 'invalid_value');
  assert.equal((await letter(dad, circle, { confirmations: 6 })).json.error, 'invalid_value');
  assert.equal((await letter(dad, circle, { confirmations: 'x' })).json.error, 'invalid_value');
  const tooMany = await letter(dad, circle, { confirmations: 4 });
  assert.equal(tooMany.status, 400);
  assert.deepEqual([tooMany.json.error, tooMany.json.max], ['confirmations_exceed_members', 3], 'it could never open: refused');
  assert.equal((await letter(dad, circle, { confirmations: 3 })).status, 201);
  assert.equal((await envelopes(son, circle)).deaths[0].evidence.needMembers, 3);
});

test('two confirmations: one member says it, another answers, and the waiting period starts; one alone never does', async () => {
  const { dad, mom, son, circle } = await family();
  const l = await letter(dad, circle, { confirmations: 2 });
  await say(mom, circle, 'توفي ناصر الدوسري رحمه الله');
  assert.equal(status(l.json.id), 'sealed', 'one member alone is not enough, whatever she writes');
  await say(mom, circle, 'إنا لله وإنا إليه راجعون ناصر الدوسري');
  assert.equal(status(l.json.id), 'sealed', 'nor is the same member again');
  await say(son, circle, 'البقاء لله، ناصر الدوسري رحمه الله');
  assert.equal(status(l.json.id), 'waiting', 'a second member confirms');
  assert.ok(((await call(son.cookie, `/api/circles/${circle}/messages?after_seq=0`)).json as any[]).some(m => m.body?.includes('"k":"deathAgent"')));
});

test('each letter has its own number: the one whose number is reached starts waiting, the other keeps waiting for more', async () => {
  const { dad, mom, son, aunt, circle } = await family();
  const two = await letter(dad, circle, { confirmations: 2, body: 'بعد تأكيدين' });
  const three = await letter(dad, circle, { confirmations: 3, body: 'بعد ثلاثة' });
  await say(mom, circle, 'توفي ناصر الدوسري رحمه الله');
  await say(son, circle, 'البقاء لله، ناصر الدوسري رحمه الله');
  assert.deepEqual([status(two.json.id), status(three.json.id)], ['waiting', 'sealed']);
  assert.equal((await envelopes(aunt, circle)).deaths[0].evidence.needMembers, 3, 'what is shown is what the letter still sealed needs');
  await say(aunt, circle, 'عظم الله أجركم في ناصر الدوسري');
  assert.equal(status(three.json.id), 'waiting');
});

test('a letter written without a number keeps the earlier automatic rule, and a date letter ignores the field', async () => {
  const { dad, mom, son, circle } = await family();   // three others: two members and four messages
  const auto = await letter(dad, circle, {});
  assert.equal(one('SELECT confirmations FROM sealed_messages WHERE id = ?', auto.json.id)!.confirmations, null);
  await say(mom, circle, 'توفي ناصر الدوسري رحمه الله');
  await say(son, circle, 'البقاء لله، ناصر الدوسري رحمه الله');
  assert.equal(status(auto.json.id), 'sealed', 'two messages are not yet enough for the automatic rule');
  const dated = await call(dad.cookie, `/api/circles/${circle}/sealed`, 'POST', { body: 'x', unlockAt: new Date(Date.now() + 1e7).toISOString(), confirmations: 9 });
  assert.equal(dated.status, 201);
});
