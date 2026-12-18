import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDeviceIdentity, newKeyPackages, createGroup, addDevices, join, groupInfoOf, groupInfoEpoch, joinExternal, processCommit, encryptText, decryptText, members, epochOf } from './e2ee.ts';
test('a reinstalled phone joins by itself and both sides talk at once', async () => {
  const ida = await newDeviceIdentity(), idb1 = await newDeviceIdentity(), idb2 = await newDeviceIdentity();
  const [ka] = await newKeyPackages(1, 1, 1, ida), [kb1] = await newKeyPackages(2, 2, 1, idb1), [kb2] = await newKeyPackages(2, 3, 1, idb2);
  let a = await createGroup('chat-7', ka);
  const h = await addDevices(a, [kb1.publicBytes]); a = h.group;
  let b1 = await join(h.welcome!, kb1);
  const info = await groupInfoOf(a);
  assert.equal(groupInfoEpoch(info), epochOf(a));
  const { group: b2g, commit } = await joinExternal(info, kb2);   // nobody else is online
  let b2 = b2g;
  a = await processCommit(a, commit); b1 = await processCommit(b1, commit);
  assert.deepEqual(members(a).map(m => m.identity).sort(), ['u1.d1', 'u2.d2', 'u2.d3']);
  const m1 = await encryptText(b2, 'from the new phone'); b2 = m1.group;
  const r1 = await decryptText(a, m1.ciphertext); a = r1.group; assert.equal(r1.text, 'from the new phone');
  const m2 = await encryptText(a, 'reply'); a = m2.group;
  assert.equal((await decryptText(b2, m2.ciphertext)).text, 'reply');
  assert.equal((await decryptText(b1, m2.ciphertext)).text, 'reply');
});
test('a stranger is refused by the members when the trust rule says no', async () => {
  const ida = await newDeviceIdentity(), idx = await newDeviceIdentity();
  const [ka] = await newKeyPackages(1, 1, 1, ida), [kx] = await newKeyPackages(9, 9, 1, idx);
  const trust = async (identity: string) => !identity.startsWith('u9.');
  let a = await createGroup('chat-8', ka, trust);
  const { commit } = await joinExternal(await groupInfoOf(a), kx);
  await assert.rejects(processCommit(a, commit));
});
