process.env.THIKRA_DEV = '1';
// WhatsApp's chat list: a call is the newest line ("Voice call", "Missed voice call" in red for the one who missed it),
// not the older text before it; and a call note is not an unread message.
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-blobs-'));
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { app } = await import('./index.ts');
const { one } = await import('./db.ts');
const { systemMessage } = await import('./lib/helpers.ts');

const post = (path: string, body: unknown, cookie = '') => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
async function login(phone: string, name: string) {
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  return (await post('/api/auth/verify', { phone, code: devCode, name })).headers.get('set-cookie')!.split(';')[0];
}
const list = async (cookie: string) => (await (await app.request('/api/circles', { headers: { cookie } })).json()) as any[];
const uid = (phone: string) => one('SELECT id FROM users WHERE phone = ?', phone)!.id as number;

test('a call is the chat list\'s last line; missed is marked for the one who missed it only; it is not unread', async () => {
  const a = '+966511200001', b = '+966511200002';
  const ca = await login(a, 'A'), cb = await login(b, 'B');
  const { id: circle } = await (await post('/api/direct', { phone: b }, ca)).json() as any;
  await post(`/api/circles/${circle}/messages`, { body: 'no no', client_msg_id: 'x1' }, ca);
  const unreadBefore = (await list(cb)).find(c => c.id === circle).unread;
  systemMessage(circle, 'callMissed', { name: 'A', caller: uid(a) });
  const forB = (await list(cb)).find(c => c.id === circle);
  assert.equal(forB.lastKind, 'call');
  assert.match(forB.lastText, /^sys:\{"k":"callMissed"/, 'the note as stored, each app words it');
  assert.equal(forB.lastCallMissed, true, 'red for the one who missed it');
  assert.equal(forB.unread, unreadBefore, 'a call note is not an unread message');
  assert.equal(forB.lastMessage, null, 'older apps get no raw note text');
  const forA = (await list(ca)).find(c => c.id === circle);
  assert.equal(forA.lastKind, 'call');
  assert.equal(forA.lastCallMissed, false, 'the caller did not miss it');
  systemMessage(circle, 'callEnded', { secs: 100, caller: uid(a) });
  assert.equal((await list(cb)).find(c => c.id === circle).lastCallMissed, false, 'an answered call is not red');
  // Other notes (a name change) still do not become the last line.
  systemMessage(circle, 'nameChanged', { name: 'x' });
  assert.match((await list(cb)).find(c => c.id === circle).lastText, /callEnded/);
});
