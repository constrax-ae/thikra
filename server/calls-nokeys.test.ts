process.env.THIKRA_DEV = '1';
// Calls on WebRTC need nothing from Agora: with THIKRA_CALL_PROVIDER=webrtc and no AGORA_* (nor Cloudflare) keys at all,
// the clients' Agora probe says "not configured", the ICE servers still come (STUN only), and a group call starts as a
// peer-to-peer mesh with no Agora pass. Guards against a path that quietly comes to depend on the old keys again.
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_BACKUP = '0';
process.env.THIKRA_CALL_PROVIDER = 'webrtc';
for (const k of Object.keys(process.env)) if (/^(AGORA_|CLOUDFLARE_)/.test(k)) delete process.env[k];

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-blobs-'));

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { app } = await import('./index.ts');

let n = 0;
async function person(name: string) {
  const phone = `+96658${String(Date.now() % 100000).padStart(5, '0')}${String(n++).padStart(2, '0')}`;
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  const res = await post('/api/auth/verify', { phone, code: devCode, name });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const call = async (path: string, body?: unknown) => {
    const r = await app.request(path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json().catch(() => ({})) as any };
  };
  return { phone, call };
}

test('no Agora keys, provider webrtc: the Agora probe is off and the ICE servers come from STUN', async () => {
  const a = await person('Amal');
  const probe = await a.call('/api/calls/agora');
  assert.equal(probe.status, 200);
  assert.equal(probe.json.configured, false);
  const ice = await a.call('/api/calls/ice');
  assert.equal(ice.status, 200);
  assert.equal(ice.json.provider, 'webrtc');
  assert.equal(ice.json.turn, false);
  assert.ok(Array.isArray(ice.json.iceServers) && ice.json.iceServers.length > 0, 'STUN servers are offered');
});

test('no Agora keys, provider webrtc: a group call starts as a mesh with no Agora pass', async () => {
  const owner = await person('Badr');
  const other = await person('Dana');
  await other.call('/api/direct', { phone: owner.phone });
  const id = (await owner.call('/api/circles', { name: 'Cousins', kind: 'group' })).json.id as number;
  assert.ok((await owner.call(`/api/circles/${id}/members`, { phones: [other.phone] })).status < 300);
  const r = await owner.call('/api/groupcalls', { circle: id, id: `g-${Math.random().toString(36).slice(2)}-${Date.now()}` });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.mode, 'mesh');
  assert.equal(r.json.agora ?? null, null);
});
