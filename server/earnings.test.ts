process.env.THIKRA_DEV = '1';
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_ADMIN_PHONES = '+971500661001';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const work = mkdtempSync(join(tmpdir(), 'thikra-earn-'));
process.env.THIKRA_BLOBS = join(work, 'blobs');
process.env.THIKRA_BACKUPS = join(work, 'backups');

import { test } from 'node:test';
import assert from 'node:assert/strict';
const { app } = await import('./index.ts');
const { run } = await import('./db.ts');

// The admin Overview's earnings: paid payments counted, refunded and failed ones not, and only the super admin may read it.
const call = async (cookie: string | undefined, path: string, body?: unknown) => {
  const res = await app.request(path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => ({})), cookie: res.headers.get('set-cookie')?.split(';')[0] };
};
async function signUp(phone: string) {
  const code = (await call(undefined, '/api/auth/request', { phone })).json.devCode as string;
  const v = await call(undefined, '/api/auth/verify', { phone, code, name: 'E' });
  return { cookie: v.cookie!, id: (await call(v.cookie, '/api/me')).json.id as number };
}

test('earnings: paid counted, refunded and failed left out; super admin only', async () => {
  const owner = await signUp('+971500661001');
  const mod = await signUp('+971500661002');
  assert.equal((await call(owner.cookie, `/api/admin/users/${mod.id}/role`, { role: 'moderator' })).status, 200);
  run("INSERT INTO payments (status, amount_cents, currency, plan) VALUES ('paid', 199, 'usd', 'family'), ('paid', 999, 'usd', 'heritage'), ('refunded', 199, 'usd', 'family'), ('failed', 1999, 'usd', 'heritage')");
  const r = await call(owner.cookie, '/api/admin/earnings');
  assert.equal(r.status, 200);
  const usd = r.json.total.find((x: { currency: string }) => x.currency === 'USD');
  assert.equal(usd.amount, 11.98);
  assert.equal(usd.count, 2);
  assert.equal(r.json.thisMonth[0].amount, 11.98);
  assert.equal(r.json.refunded[0].amount, 1.99);
  assert.equal(r.json.byPlan.length, 2);
  assert.equal(r.json.monthly.length, 1);
  assert.equal(r.json.apple.active, 0);
  assert.equal((await call(mod.cookie, '/api/admin/earnings')).status, 403);
});
