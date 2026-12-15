import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shareOrCopy } from './src/share.ts';

const copies: string[] = [];
const copy = async (s: string) => { copies.push(s); };

test('invite: a phone opens its share sheet; closing it is not an error and copies nothing', async () => {
  copies.length = 0;
  assert.equal(await shareOrCopy('hi', { phone: true, share: async () => {}, copy }), 'shared');
  const abort = Object.assign(new Error('x'), { name: 'AbortError' });
  assert.equal(await shareOrCopy('hi', { phone: true, share: async () => { throw abort; }, copy }), 'cancelled');
  assert.deepEqual(copies, []);
});
test('invite: a desktop copies the link and says so; a refused share sheet falls back to copying', async () => {
  copies.length = 0;
  assert.equal(await shareOrCopy('link', { phone: false, share: async () => { throw new Error('never asked'); }, copy }), 'copied');
  const refused = Object.assign(new Error('x'), { name: 'NotAllowedError' });
  assert.equal(await shareOrCopy('link2', { phone: true, share: async () => { throw refused; }, copy }), 'copied');
  assert.equal(await shareOrCopy('link3', { phone: true, share: null, copy }), 'copied');
  assert.deepEqual(copies, ['link', 'link2', 'link3']);
  assert.equal(await shareOrCopy('x', { phone: false, share: null, copy: async () => { throw new Error('no clipboard'); } }), 'failed');
});
