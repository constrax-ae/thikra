process.env.THIKRA_DEV = '1';
// QA #10: a message written without a connection keeps the time it was written (the device says how long ago), as in WhatsApp.
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as pjoin } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(pjoin(tmpdir(), 'thikra-blobs-'));

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { app } = await import('./index.ts');
const { one, run } = await import('./db.ts');

const post = (path: string, body: unknown, cookie = '') => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
const phone = '+966550000123';
const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
const cookie = (await post('/api/auth/verify', { phone, code: devCode, name: 'Writer' })).headers.get('set-cookie')!.split(';')[0];
const me = await (await app.request('/api/me', { headers: { cookie } })).json() as any;
const circle = Number(run("INSERT INTO circles (name, owner_id, invite_code) VALUES ('t', ?, 'wt1')", me.id).lastInsertRowid);
run("INSERT INTO circle_members (circle_id, user_id, role) VALUES (?, ?, 'owner')", circle, me.id);

/** Seconds between now and the stored time of the message sent with these extras. */
async function ageOf(extra: object): Promise<number> {
  const res = await post(`/api/circles/${circle}/messages`, { body: 'hi', client_msg_id: `c${Math.random()}`, ...extra }, cookie);
  assert.equal(res.status, 201);
  const { id } = await res.json() as { id: number };
  return Number(one("SELECT CAST(strftime('%s', 'now') - strftime('%s', created_at) AS INTEGER) AS s FROM messages WHERE id = ?", id)!.s);
}

test('written ten minutes ago offline: shown at the time it was written', async () => {
  const age = await ageOf({ written_ago: 10 * 60_000 });
  assert.ok(age >= 599 && age <= 601, `age ${age}`);
});

test('the ordinary trip (a few seconds), nothing, nonsense and more than a week: the time it arrived', async () => {
  for (const extra of [{ written_ago: 5_000 }, {}, { written_ago: 'soon' }, { written_ago: -60_000 }, { written_ago: 30 * 24 * 3600_000 }]) {
    const age = await ageOf(extra);
    assert.ok(age >= 0 && age <= 1, `${JSON.stringify(extra)}: age ${age}`);
  }
});
