import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_REVIEW_PHONES = '+966500000100,+966500000101';
process.env.THIKRA_REVIEW_CODE = '731904';
const { checkOtp, setSmsProvider } = await import('./lib/auth.ts');
const { app } = await import('./index.ts');

let sent = 0;
setSmsProvider({ name: 'fake', send: async () => { sent++; } } as never);
const request = (phone: string) => app.request('/api/auth/request', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone }) });

test('a review number signs in with the fixed review code, no SMS is sent and no code is shown', async () => {
  const r = await request('+966500000100');
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.devCode, undefined);
  assert.equal(sent, 0);
  assert.equal(checkOtp('+966500000100', '000000'), 'wrong_code');
  assert.equal(checkOtp('+966500000100', '731904'), 'ok');
});

test('the second review number works too', async () => {
  assert.equal((await request('+966500000101')).status, 200);
  assert.equal(checkOtp('+966500000101', '731904'), 'ok');
});

test('other numbers cannot use the review code', async () => {
  await request('+971500880001');
  assert.equal(checkOtp('+971500880001', '731904'), 'wrong_code');
});

test('without a requested code the review code does nothing, and 5 wrong tries lock it', async () => {
  assert.equal(checkOtp('+966500000100', '731904'), 'code_expired');
  await request('+966500000100');
  for (let i = 0; i < 5; i++) checkOtp('+966500000100', '111111');
  assert.equal(checkOtp('+966500000100', '731904'), 'code_expired');
});
