import { one, run } from '../db.ts';
import { app } from '../app.ts';
import { audit } from '../lib/admin.ts';
import { circleAccess, isManager, limited } from '../lib/helpers.ts';
import { setSubscription, subscription } from '../billing.ts';
import { PRODUCTS, accountTokenFor, lastDay, readTransaction, verifyAppleJws, type AppleTransaction } from '../lib/appleIap.ts';

// Storage plans bought in the iPhone app (TAM-15). Apple does not allow the app to send people to Stripe for this, so on the
// iPhone a family manager subscribes through Apple; on the web Stripe stays. Either way it is the same family plan, so a plan
// paid on one side counts on every device. Only a transaction Apple signed changes a plan (lib/appleIap.ts checks it).

const today = () => new Date().toISOString().slice(0, 10);

/** Writes what an Apple transaction says onto its family. Returns the plan the family is on afterwards. */
function apply(circleId: number, t: AppleTransaction, userId: number | null) {
  const product = PRODUCTS[t.productId];
  if (!product) return null;
  const revoked = !!t.revocationDate;
  const expires = typeof t.expiresDate === 'number' ? lastDay(t.expiresDate) : null;
  run(`INSERT INTO apple_subscriptions (original_transaction_id, circle_id, user_id, product_id, expires_at, environment, revoked) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(original_transaction_id) DO UPDATE SET product_id = excluded.product_id, expires_at = excluded.expires_at, environment = excluded.environment,
         revoked = excluded.revoked, user_id = COALESCE(apple_subscriptions.user_id, excluded.user_id), updated_at = datetime('now')`,
    t.originalTransactionId, circleId, userId, t.productId, expires, t.environment ?? null, revoked ? 1 : 0);
  // Refunded or revoked: the plan ends today (as a Stripe refund does). Otherwise paid until Apple's expiry.
  setSubscription(circleId, product.plan, null, revoked ? today() : expires, { provider: 'apple' });
  return product.plan;
}

/** The family's account token for StoreKit (appAccountToken), so Apple's notifications name the family. Managers only. */
app.get('/api/circles/:id/apple/token', c => {
  const a = circleAccess(c);
  if (!a) return c.json({ error: 'not_found' }, 404);
  if (!isManager(a.role)) return c.json({ error: 'forbidden' }, 403);
  const sub = subscription(a.circleId);
  const provider = one('SELECT provider FROM subscriptions WHERE circle_id = ?', a.circleId)?.provider as string | undefined;
  // Paying through Stripe on the web: the phone shows the plan and does not offer a second, Apple, subscription.
  const elsewhere = sub.plan !== 'free' && sub.status !== 'readonly' && provider === 'stripe';
  return c.json({ token: accountTokenFor(a.circleId), products: Object.keys(PRODUCTS), managedElsewhere: elsewhere });
});

/** The phone bought (or restored) a plan: it sends the transaction Apple signed. Managers only. */
app.post('/api/circles/:id/apple/purchase', async c => {
  const a = circleAccess(c);
  if (!a) return c.json({ error: 'not_found' }, 404);
  if (!isManager(a.role)) return c.json({ error: 'forbidden' }, 403);
  if (await limited(`apple-purchase:${a.user.id}`, 30, 3600_000)) return c.json({ error: 'too_many_requests' }, 429);
  const b = await c.req.json().catch(() => ({}));
  const t = readTransaction(b.signedTransaction);
  if (!t || !PRODUCTS[t.productId]) {
    // Development only: why a test purchase was refused (Xcode's StoreKit testing signs with its own certificate).
    if (process.env.THIKRA_DEV === '1') console.warn(`[apple] refused transaction (${typeof b.signedTransaction === 'string' ? b.signedTransaction.length : 'no'} chars), head ${typeof b.signedTransaction === 'string' ? b.signedTransaction.split('.')[0].slice(0, 4000) : ''}`);
    return c.json({ error: 'invalid_transaction' }, 400);
  }
  // A purchase made for one family cannot be spent on another.
  if (t.appAccountToken && t.appAccountToken.toLowerCase() !== accountTokenFor(a.circleId)) return c.json({ error: 'wrong_family' }, 409);
  const owner = one('SELECT circle_id FROM apple_subscriptions WHERE original_transaction_id = ?', t.originalTransactionId)?.circle_id as number | undefined;
  if (owner && owner !== a.circleId) return c.json({ error: 'wrong_family' }, 409);
  const plan = apply(a.circleId, t, a.user.id);
  audit(c, 'circle.plan.apple', { type: 'circle', id: a.circleId }, { product: t.productId, original: t.originalTransactionId, environment: t.environment ?? null, expires: t.expiresDate ?? null });
  return c.json({ ok: true, plan, subscription: subscription(a.circleId) });
});

/**
 * App Store Server Notifications v2 (App Store Connect › App Information: https://tamtim.com/api/apple/notifications).
 * Signed by Apple; anything else is refused. Renewals move the last paid day on, a refund ends the plan today, an expiry
 * changes nothing here (the last paid day passes, then the usual 14 days of grace, then read-only; nothing is deleted).
 */
app.post('/api/apple/notifications', async c => {
  const b = await c.req.json().catch(() => ({}));
  const n = verifyAppleJws<{ notificationType?: string; subtype?: string; notificationUUID?: string; data?: { bundleId?: string; signedTransactionInfo?: string } }>(b.signedPayload);
  if (!n || typeof n.notificationType !== 'string' || typeof n.notificationUUID !== 'string') return c.json({ error: 'invalid_signature' }, 400);
  if (!Number(run('INSERT OR IGNORE INTO apple_notifications (uuid, type) VALUES (?, ?)', n.notificationUUID, `${n.notificationType}${n.subtype ? `:${n.subtype}` : ''}`).changes)) return c.json({ received: true, duplicate: true });
  const t = n.data?.signedTransactionInfo ? readTransaction(n.data.signedTransactionInfo) : null;
  if (!t) return c.json({ received: true });   // TEST notifications and ones without a transaction
  const known = one('SELECT circle_id FROM apple_subscriptions WHERE original_transaction_id = ?', t.originalTransactionId)?.circle_id as number | undefined;
  // The first notification can come before the phone has told us (a slow network): the account token names the family.
  let circleId = known;
  if (!circleId && t.appAccountToken) circleId = findCircleByToken(t.appAccountToken) ?? undefined;
  if (!circleId) return c.json({ received: true, unknown: true });
  switch (n.notificationType) {
    case 'SUBSCRIBED': case 'DID_RENEW': case 'OFFER_REDEEMED': case 'DID_CHANGE_RENEWAL_PREF': case 'RENEWAL_EXTENDED': case 'REFUND_REVERSED':
    case 'REFUND': case 'REVOKE':
      apply(circleId, n.notificationType === 'REFUND' || n.notificationType === 'REVOKE' ? { ...t, revocationDate: t.revocationDate ?? Date.now() } : t, null);
      break;
    default:
      // EXPIRED, DID_FAIL_TO_RENEW, GRACE_PERIOD_EXPIRED, DID_CHANGE_RENEWAL_STATUS, PRICE_INCREASE…: only the record is updated.
      run(`UPDATE apple_subscriptions SET expires_at = COALESCE(?, expires_at), updated_at = datetime('now') WHERE original_transaction_id = ?`,
        typeof t.expiresDate === 'number' ? lastDay(t.expiresDate) : null, t.originalTransactionId);
  }
  return c.json({ received: true });
});

/** The family whose account token this is. Families are few enough per server that checking each is fine, and it runs rarely. */
function findCircleByToken(token: string): number | null {
  const want = token.toLowerCase();
  const ids = (one('SELECT group_concat(id) AS ids FROM circles WHERE deleted_at IS NULL')?.ids as string | null) ?? '';
  for (const s of ids.split(',')) { const id = Number(s); if (id && accountTokenFor(id) === want) return id; }
  return null;
}
