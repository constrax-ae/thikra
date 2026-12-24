// ---- Storage plans bought in the iPhone app (TAM-15): Apple's signed transactions --------------------------------------------
// The phone buys through StoreKit and sends us the transaction Apple signed (a JWS). Apple's notifications (App Store Server
// Notifications v2) come signed the same way. Nothing the phone says about a purchase is believed unless Apple's signature
// checks out: the certificate chain in the JWS header must lead to Apple's root (Apple Root CA - G3), and the leaf certificate's
// key must have signed it. No key or secret is needed for that; the In-App Purchase key (THIKRA_APPLE_IAP_KEY) is only for asking
// Apple about a subscription later (status, refunds), which this file does not do yet.
import { createHash, createVerify, X509Certificate } from 'node:crypto';
import type { PlanId } from '../billing.ts';

export const BUNDLE_ID = (process.env.THIKRA_APNS_TOPIC || 'family.tamtim.app').trim();

/** Apple Root CA - G3, by its SHA-256 fingerprint (https://www.apple.com/certificateauthority/). Tests add their own root. */
const APPLE_ROOT_G3 = '63343ABFB89A6A03EBB57E9B3F5FA7BE7C4F5C756F3017B3A8C488C3653E9179';
let trustedRoots = new Set([APPLE_ROOT_G3]);
/**
 * Development only: Xcode's local StoreKit testing signs with its own one-certificate chain ("StoreKit Testing in Xcode").
 * THIKRA_APPLE_TEST_ROOTS (SHA-256 fingerprints, comma-separated) trusts it, and only with THIKRA_DEV=1; never in production.
 */
const testRoots = () => (process.env.THIKRA_DEV === '1' ? (process.env.THIKRA_APPLE_TEST_ROOTS ?? '').split(',').map(x => x.replace(/:/g, '').trim().toUpperCase()).filter(Boolean) : []);
/** Tests only: trust another root (a chain made with openssl), or put Apple's back with no argument. */
export const setTrustedRoots = (fps?: string[]) => { trustedRoots = new Set(fps ?? [APPLE_ROOT_G3]); };

/** The four subscriptions in App Store Connect, one group ("Tamtim Storage"). */
export const PRODUCTS: Record<string, { plan: Exclude<PlanId, 'free'>; interval: 'month' | 'year' }> = {
  [`${BUNDLE_ID}.family.monthly`]: { plan: 'family', interval: 'month' },
  [`${BUNDLE_ID}.family.yearly`]: { plan: 'family', interval: 'year' },
  [`${BUNDLE_ID}.heritage.monthly`]: { plan: 'heritage', interval: 'month' },
  [`${BUNDLE_ID}.heritage.yearly`]: { plan: 'heritage', interval: 'year' },
};
export const productFor = (plan: string, interval: string) => Object.entries(PRODUCTS).find(([, p]) => p.plan === plan && p.interval === interval)?.[0] ?? null;

const b64url = (s: string) => Buffer.from(s, 'base64url');
const fingerprint = (c: X509Certificate) => c.fingerprint256.replace(/:/g, '').toUpperCase();

/**
 * Checks one Apple JWS and returns its payload, or null. ES256 only; the chain is leaf → intermediate → root, each signed by
 * the next, each valid now, and the root one we trust.
 */
export function verifyAppleJws<T = Record<string, unknown>>(jws: unknown, now = Date.now()): T | null {
  if (typeof jws !== 'string' || jws.length > 64_000) return null;
  const parts = jws.split('.');
  if (parts.length !== 3) return null;
  try {
    const head = JSON.parse(b64url(parts[0]).toString('utf8')) as { alg?: string; x5c?: unknown };
    if (head.alg !== 'ES256' || !Array.isArray(head.x5c) || head.x5c.length < 1 || head.x5c.length > 4) return null;
    const chain = head.x5c.map(c => new X509Certificate(Buffer.from(String(c), 'base64')));
    // Xcode's local StoreKit testing: one certificate that is not a proper root, so only trusted when a development
    // server names its fingerprint; the signature below is still checked with its key.
    const xcodeTest = chain.length === 1 && testRoots().includes(fingerprint(chain[0]));
    for (let i = 0; i < chain.length && !xcodeTest; i++) {
      const c = chain[i];
      if (now < Date.parse(c.validFrom) || now > Date.parse(c.validTo)) return null;
      const issuer = chain[i + 1] ?? c;   // the root signs itself
      if (!c.checkIssued(issuer) || !c.verify(issuer.publicKey)) return null;
    }
    const root = fingerprint(chain[chain.length - 1]);
    // Apple's chains are always leaf → intermediate → root; a single self-signed certificate is only Xcode's test one.
    if (chain.length === 1 ? !testRoots().includes(root) : !(trustedRoots.has(root) || testRoots().includes(root))) {
      if (process.env.THIKRA_DEV === '1') console.warn(`[apple] untrusted certificate ${root}; for Xcode StoreKit testing set THIKRA_APPLE_TEST_ROOTS to it`);
      return null;
    }
    // A JWS signature for ES256 is r||s (64 bytes); Node wants it as IEEE P1363, which is that same layout.
    const ok = createVerify('SHA256').update(`${parts[0]}.${parts[1]}`).verify({ key: chain[0].publicKey, dsaEncoding: 'ieee-p1363' }, b64url(parts[2]));
    if (!ok) return null;
    return JSON.parse(b64url(parts[1]).toString('utf8')) as T;
  } catch { return null; }
}

/** What we use from a signed transaction (JWSTransactionDecodedPayload). */
export interface AppleTransaction {
  transactionId: string; originalTransactionId: string; bundleId: string; productId: string;
  expiresDate?: number; purchaseDate?: number; revocationDate?: number; appAccountToken?: string; environment?: string; type?: string;
}
export function readTransaction(jws: unknown, now = Date.now()): AppleTransaction | null {
  const t = verifyAppleJws<AppleTransaction>(jws, now);
  if (!t || typeof t.originalTransactionId !== 'string' || typeof t.productId !== 'string' || t.bundleId !== BUNDLE_ID) return null;
  return t;
}

/** The family's last paid day from a transaction's expiry (Apple sends milliseconds; we keep a date, as Stripe's path does). */
export const lastDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The family a purchase belongs to travels inside it as appAccountToken: a UUID made from the family's id and a server secret. */
export function accountTokenFor(circleId: number): string {
  const salt = process.env.THIKRA_APPLE_TOKEN_SALT || 'tamtim-apple-account-token';
  const h = createHash('sha256').update(`${salt}:${circleId}`).digest('hex');
  // Shaped as a version-4 UUID, which StoreKit requires.
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
