process.env.THIKRA_DEV = '1';
// The second grey tick without a socket (tamtim.com): a person whose app or page is open on ANY tab keeps the calls poll
// waiting, so a message sent to them is delivered at once, not only once their chat list happens to be fetched.
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_CALL_POLL_MS = '800';
process.env.THIKRA_CALL_GONE_MS = '300';

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-blobs-'));

import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { app } = await import('./index.ts');
const { one } = await import('./db.ts');
const { resetPollClients, sweepPollClients } = await import('./lib/call-poll.ts');
after(() => resetPollClients());

const post = (path: string, body: unknown, cookie = '') => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
async function login(phone: string, name: string) {
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  return (await post('/api/auth/verify', { phone, code: devCode, name })).headers.get('set-cookie')!.split(';')[0];
}
const delivered = (circle: number, phone: string) => one('SELECT cm.delivered_seq AS d FROM circle_members cm JOIN users u ON u.id = cm.user_id WHERE cm.circle_id = ? AND u.phone = ?', circle, phone)!.d as number;
let k = 0;
const send = async (circle: number, cookie: string, text: string) => {
  const r = await post(`/api/circles/${circle}/messages`, { body: text, client_msg_id: `t${++k}` }, cookie);
  assert.equal(r.status < 300, true, 'sent');
  return { seq: one('SELECT MAX(seq) AS s FROM messages WHERE circle_id = ?', circle)!.s as number };
};
const poll = (cookie: string, client: string) => app.request(`/api/calls/events?client=${client}`, { headers: { cookie } });

test('a message to someone whose app is open (polling, any tab) is delivered at once', async () => {
  const a = '+966511100001', b = '+966511100002';
  const ca = await login(a, 'A'), cb = await login(b, 'B');
  const { id: circle } = await (await post('/api/direct', { phone: b }, ca)).json() as any;
  const waiting = poll(cb, 'phoneB-open1');           // B's app is open on the Status tab: only the calls poll runs
  await new Promise(r => setTimeout(r, 50));
  const m = await send(circle, ca, 'hello');
  assert.equal(delivered(circle, b), m.seq, 'two grey ticks straight away, without B opening the chat list');
  await waiting;
});

test('a closed app is not counted: the tick waits until it is back, and then comes on its first poll', async () => {
  const a = '+966511100011', b = '+966511100012';
  const ca = await login(a, 'A'), cb = await login(b, 'B');
  const { id: circle } = await (await post('/api/direct', { phone: b }, ca)).json() as any;
  await poll(cb, 'phoneB-gone1');                     // was open once, then left
  await new Promise(r => setTimeout(r, 400)); sweepPollClients();
  const before = delivered(circle, b);
  const m = await send(circle, ca, 'are you there');
  assert.equal(delivered(circle, b), before, 'one tick while B is away');
  const back = poll(cb, 'phoneB-gone1');             // B opens the app again, on any tab
  await new Promise(r => setTimeout(r, 50));
  assert.equal(delivered(circle, b), m.seq, 'delivered as soon as the app is back');
  await back;
});
