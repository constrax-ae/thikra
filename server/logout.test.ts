process.env.THIKRA_DEV = '1';
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const work = mkdtempSync(join(tmpdir(), 'thikra-logout-'));
process.env.THIKRA_BLOBS = join(work, 'blobs');
process.env.THIKRA_BACKUPS = join(work, 'backups');

import { test } from 'node:test';
import assert from 'node:assert/strict';
const { app } = await import('./index.ts');

const req = (path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
async function signIn(phone: string) {
  const code = (await (await req('/api/auth/request', {}, { phone })).json()).devCode as string;
  const v = await req('/api/auth/verify', {}, { phone, code, name: 'Sami' });
  return v.headers.get('set-cookie')!.split(';')[0]!.split('=')[1]!;
}

test('signing out from the phone app ends the session it names in its header, even with a stale or missing cookie', async () => {
  const token = await signIn('+971500660001');
  assert.equal((await req('/api/me', { 'x-thikra-session': token })).status, 200);
  // iOS replaced the Cookie with an old one from its own store: only the header names this session.
  await req('/api/auth/logout', { cookie: 'thikra_session=stale-old-token', 'x-thikra-session': token }, {});
  assert.equal((await req('/api/me', { 'x-thikra-session': token })).status, 401, 'the session is gone on the server');
});

test('the web (cookie only) still signs out as before', async () => {
  const token = await signIn('+971500660002');
  await req('/api/auth/logout', { cookie: `thikra_session=${token}` }, {});
  assert.equal((await req('/api/me', { cookie: `thikra_session=${token}` })).status, 401);
});
