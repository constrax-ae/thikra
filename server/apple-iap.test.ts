process.env.THIKRA_DEV = '1';   // sign-in with the on-screen code, development mode only
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_ADMIN_PHONES = '+971500440201';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createPrivateKey, createSign, X509Certificate } from 'node:crypto';
const work = mkdtempSync(join(tmpdir(), 'thikra-apple-'));
process.env.THIKRA_BLOBS = join(work, 'blobs');
process.env.THIKRA_BACKUPS = join(work, 'backups');

import { test } from 'node:test';
import assert from 'node:assert/strict';
const { app } = await import('./index.ts');
const { one } = await import('./db.ts');
const { subscription } = await import('./billing.ts');
const { setTrustedRoots, accountTokenFor, verifyAppleJws, BUNDLE_ID } = await import('./lib/appleIap.ts');

// A stand-in for Apple's chain (root → intermediate → leaf), made with openssl, EC P-256 as Apple's is.
const ssl = (...a: string[]) => execFileSync('openssl', a, { cwd: work, stdio: 'pipe' });
const ext = join(work, 'ca.ext'); writeFileSync(ext, 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n');
for (const n of ['root', 'inter', 'leaf']) ssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', `${n}.key`);
ssl('req', '-x509', '-new', '-key', 'root.key', '-subj', '/CN=Test Root', '-days', '30', '-out', 'root.pem', '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign');
ssl('req', '-new', '-key', 'inter.key', '-subj', '/CN=Test Intermediate', '-out', 'inter.csr');
ssl('x509', '-req', '-in', 'inter.csr', '-CA', 'root.pem', '-CAkey', 'root.key', '-CAcreateserial', '-days', '30', '-extfile', ext, '-out', 'inter.pem');
ssl('req', '-new', '-key', 'leaf.key', '-subj', '/CN=Test Leaf', '-out', 'leaf.csr');
ssl('x509', '-req', '-in', 'leaf.csr', '-CA', 'inter.pem', '-CAkey', 'inter.key', '-CAcreateserial', '-days', '30', '-out', 'leaf.pem');
const der = (f: string) => new X509Certificate(readFileSync(join(work, f))).raw.toString('base64');
const x5c = [der('leaf.pem'), der('inter.pem'), der('root.pem')];
const leafKey = createPrivateKey(readFileSync(join(work, 'leaf.key')));
setTrustedRoots([new X509Certificate(readFileSync(join(work, 'root.pem'))).fingerprint256.replace(/:/g, '')]);

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function jws(payload: unknown, key = leafKey, chain = x5c) {
  const head = b64({ alg: 'ES256', x5c: chain });
  const body = b64(payload);
  const sig = createSign('SHA256').update(`${head}.${body}`).sign({ key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `${head}.${body}.${sig}`;
}
const DAY = 86_400_000;
const tx = (o: Record<string, unknown> = {}) => ({ transactionId: 't1', originalTransactionId: 'orig-1', bundleId: BUNDLE_ID, productId: `${BUNDLE_ID}.family.monthly`,
  purchaseDate: Date.now(), expiresDate: Date.now() + 30 * DAY, environment: 'Sandbox', type: 'Auto-Renewable Subscription', ...o });
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const call = async (cookie: string | undefined, path: string, body?: unknown) => {
  const res = await app.request(path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => ({})) as any };
};
async function signUp(phone: string, name: string) {
  const code = (await call(undefined, '/api/auth/request', { phone })).json.devCode as string;
  const v = await app.request('/api/auth/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone, code, name }) });
  return v.headers.get('set-cookie')!.split(';')[0];
}
await signUp('+971500440201', 'Owner');
const alice = await signUp('+971500440202', 'Alice');
const bob = await signUp('+971500440203', 'Bob');
const fam = (await call(alice, '/api/circles', { name: 'Alice family', kind: 'circle' })).json.id as number;
const fam2 = (await call(bob, '/api/circles', { name: 'Bob family', kind: 'circle' })).json.id as number;
await call(bob, '/api/circles/join', { code: one('SELECT invite_code FROM circles WHERE id = ?', fam)!.invite_code });

test('only a transaction signed down a trusted chain is believed', () => {
  assert.ok(verifyAppleJws(jws(tx())));
  const other = createPrivateKey(execFileSync('openssl', ['ecparam', '-name', 'prime256v1', '-genkey', '-noout'], { stdio: 'pipe' }));
  assert.equal(verifyAppleJws(jws(tx(), other)), null, 'signed with a key that is not the leaf');
  const forged = jws(tx()).split('.'); forged[1] = b64(tx({ productId: `${BUNDLE_ID}.heritage.yearly` }));
  assert.equal(verifyAppleJws(forged.join('.')), null, 'payload changed after signing');
  assert.equal(verifyAppleJws(jws(tx(), leafKey, [x5c[0], x5c[1]])), null, 'chain stops short of the root');
  setTrustedRoots(); assert.equal(verifyAppleJws(jws(tx())), null, 'a root that is not Apple’s');
  setTrustedRoots([new X509Certificate(readFileSync(join(work, 'root.pem'))).fingerprint256.replace(/:/g, '')]);
});

test('a manager buys a plan in the app: the family is on it until Apple’s expiry; members cannot, other families cannot reuse it', async () => {
  const tok = (await call(alice, `/api/circles/${fam}/apple/token`)).json;
  assert.equal(tok.token, accountTokenFor(fam));
  assert.equal(tok.managedElsewhere, false);
  assert.equal((await call(bob, `/api/circles/${fam}/apple/token`)).status, 403, 'a member is not a manager');
  const t = tx({ appAccountToken: accountTokenFor(fam) });
  assert.equal((await call(alice, `/api/circles/${fam}/apple/purchase`, { signedTransaction: 'not.a.jws' })).status, 400);
  const r = await call(alice, `/api/circles/${fam}/apple/purchase`, { signedTransaction: jws(t) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(subscription(fam).plan, 'family');
  assert.equal(subscription(fam).periodEnd, day(t.expiresDate as number));
  // The same purchase sent for Bob's own family: refused (its token names Alice's family).
  assert.equal((await call(bob, `/api/circles/${fam2}/apple/purchase`, { signedTransaction: jws(t) })).json.error, 'wrong_family');
  // Even without a token, a subscription already paying for one family is not moved to another.
  assert.equal((await call(bob, `/api/circles/${fam2}/apple/purchase`, { signedTransaction: jws(tx()) })).json.error, 'wrong_family');
  assert.equal(subscription(fam2).plan, 'free');
  // Another app's purchase is not ours.
  assert.equal((await call(alice, `/api/circles/${fam}/apple/purchase`, { signedTransaction: jws(tx({ bundleId: 'com.other.app' })) })).status, 400);
});

test('Apple’s notifications: a renewal moves the paid day on, a refund ends it today, a repeat is applied once, a forgery is refused', async () => {
  const later = Date.now() + 60 * DAY;
  const note = (type: string, t: Record<string, unknown>, uuid: string) => ({ signedPayload: jws({ notificationType: type, notificationUUID: uuid, data: { bundleId: BUNDLE_ID, signedTransactionInfo: jws(tx(t)) } }) });
  let r = await call(undefined, '/api/apple/notifications', note('DID_RENEW', { expiresDate: later, productId: `${BUNDLE_ID}.heritage.monthly` }, 'n1'));
  assert.equal(r.status, 200);
  assert.equal(subscription(fam).plan, 'heritage', 'an upgrade at renewal');
  assert.equal(subscription(fam).periodEnd, day(later));
  r = await call(undefined, '/api/apple/notifications', note('DID_RENEW', { expiresDate: later }, 'n1'));
  assert.equal(r.json.duplicate, true);
  assert.equal(subscription(fam).plan, 'heritage');
  r = await call(undefined, '/api/apple/notifications', note('EXPIRED', { expiresDate: later, productId: `${BUNDLE_ID}.heritage.monthly` }, 'n2'));
  assert.equal(subscription(fam).plan, 'heritage', 'an expiry changes nothing: the paid day passes, then grace');
  r = await call(undefined, '/api/apple/notifications', note('REFUND', { expiresDate: later, revocationDate: Date.now(), productId: `${BUNDLE_ID}.heritage.monthly` }, 'n3'));
  assert.equal(subscription(fam).periodEnd, day(Date.now()), 'refunded: paid until today');
  assert.equal((await call(undefined, '/api/apple/notifications', { signedPayload: 'x.y.z' })).status, 400);
  // A first notification that arrives before the phone reported the purchase: the account token names the family.
  r = await call(undefined, '/api/apple/notifications', note('SUBSCRIBED', { originalTransactionId: 'orig-2', appAccountToken: accountTokenFor(fam2), expiresDate: later }, 'n4'));
  assert.equal(subscription(fam2).plan, 'family');
});

test('a family paying through Stripe on the web is told so on the phone, not offered a second subscription', async () => {
  const { setSubscription } = await import('./billing.ts');
  const fam3 = (await call(alice, '/api/circles', { name: 'Third', kind: 'circle' })).json.id as number;
  setSubscription(fam3, 'family', null, day(Date.now() + 10 * DAY), { provider: 'stripe' });
  assert.equal((await call(alice, `/api/circles/${fam3}/apple/token`)).json.managedElsewhere, true);
});

test('Xcode’s one-certificate test chain is refused unless a development server names it', () => {
  const rootKey = createPrivateKey(readFileSync(join(work, 'root.key')));
  const fp = new X509Certificate(readFileSync(join(work, 'root.pem'))).fingerprint256;
  const single = jws(tx(), rootKey, [x5c[2]]);
  assert.equal(verifyAppleJws(single), null, 'a lone self-signed certificate, even a trusted root, is not Apple’s chain');
  process.env.THIKRA_APPLE_TEST_ROOTS = fp;
  assert.ok(verifyAppleJws(single), 'named by the development server');
  process.env.THIKRA_DEV = '0';
  assert.equal(verifyAppleJws(single), null, 'never outside development mode');
  process.env.THIKRA_DEV = '1'; delete process.env.THIKRA_APPLE_TEST_ROOTS;
});
