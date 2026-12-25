import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createPrivateKey } from 'node:crypto';
import { normalPem } from './apns.ts';

const pem = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s/g, '');

for (const [name, raw] of [
  ['as Apple gives it', pem],
  ['line breaks turned into spaces (a one-line panel field)', pem.replace(/\n/g, ' ')],
  ['line breaks written as \\n', pem.replace(/\n/g, '\\n')],
  ['line breaks removed', pem.replace(/\n/g, '')],
  ['the base64 body only', body],
  ['Windows line ends', pem.replace(/\n/g, '\r\n')],
] as const) {
  test(`the Apple push key is read when stored ${name}`, () => {
    assert.equal(createPrivateKey(normalPem(raw)).asymmetricKeyType, 'ec');
  });
}
