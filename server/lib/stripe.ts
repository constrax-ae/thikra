import { createHmac, timingSafeEqual } from 'node:crypto';

// Stripe, without its SDK: four calls and a signature check, all plain HTTPS and HMAC. Card numbers never touch this server (Stripe's own page takes them).
// Keys live in Secrets: STRIPE_SECRET_KEY (sk_test_… or sk_live_…) and STRIPE_WEBHOOK_SECRET (whsec_…). THIKRA_PUBLIC_URL is the site's own address (for the return links).
const API = 'https://api.stripe.com/v1';
type Fetch = typeof fetch;
let doFetch: Fetch = (...a) => fetch(...a);
/** Tests replace the network call. */
export const setStripeFetch = (f: Fetch) => { doFetch = f; };
const key = () => process.env.STRIPE_SECRET_KEY ?? '';
export const paymentsOn = () => /^sk_(test|live)_[A-Za-z0-9]{10,}$/.test(key());
export const stripeMode = (): 'test' | 'live' => (key().startsWith('sk_live_') ? 'live' : 'test');
export const webhookSecret = () => process.env.STRIPE_WEBHOOK_SECRET ?? '';
export class StripeError extends Error { constructor(public code: string, public status: number) { super(code); } }

/** Nested objects as Stripe's form encoding wants them: a[b][c]=1. */
export function formEncode(obj: Record<string, unknown>, prefix = '', out = new URLSearchParams()): URLSearchParams {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const name = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') formEncode(v as Record<string, unknown>, name, out); else out.append(name, String(v));
  }
  return out;
}
async function call(method: 'POST' | 'GET' | 'DELETE', path: string, params: Record<string, unknown> = {}, idem?: string): Promise<any> {
  if (!paymentsOn()) throw new StripeError('payments_off', 503);
  const res = await doFetch(`${API}${path}`, {
    method, headers: { authorization: `Bearer ${key()}`, ...(method === 'POST' ? { 'content-type': 'application/x-www-form-urlencoded' } : {}), ...(idem ? { 'idempotency-key': idem } : {}) },
    body: method === 'POST' ? formEncode(params).toString() : undefined,
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) { console.error('[stripe]', method, path, res.status, body?.error?.type, body?.error?.code); throw new StripeError(String(body?.error?.code ?? body?.error?.type ?? 'stripe_error'), res.status); }
  return body;
}

// ---- the Prices the owner created in Stripe ------------------------------------------------------------------------------
// A real Stripe setup has a Product per plan and a Price per interval, created once in the dashboard and named here:
//
//   STRIPE_PRICE_FAMILY_MONTH=price_…    STRIPE_PRICE_FAMILY_YEAR=price_…
//   STRIPE_PRICE_HERITAGE_MONTH=price_…  STRIPE_PRICE_HERITAGE_YEAR=price_…
//
// Why it matters: a Price is a lasting object, so Stripe's own dashboard reports revenue per plan, coupons and tax behaviour
// attach to it, and a customer's invoice names the plan instead of a bare amount. An inline price (price_data) can do none of
// that and cannot be reused or edited afterwards. Any plan without a Price configured still falls back to an inline one, so
// the app keeps working while the four Prices are being created.
export function priceId(plan: string, interval: 'month' | 'year'): string | null {
  const v = (process.env[`STRIPE_PRICE_${plan.toUpperCase()}_${interval.toUpperCase()}`] ?? '').trim();
  return /^price_[A-Za-z0-9_]+$/.test(v) ? v : null;
}
/** What Stripe itself says a Price is, so a mismatch with our own plan table can be SEEN instead of charged silently. */
export const retrievePrice = (id: string) => call('GET', `/prices/${encodeURIComponent(id)}`);

/**
 * A subscription checkout. The amount NEVER comes from the browser: either Stripe's own Price (when the owner created one) or
 * our plan table. The family and plan ride in metadata, so the webhook knows whom a payment belongs to either way.
 */
export const createCheckout = (p: { circleId: number; plan: string; interval: 'month' | 'year'; amountCents: number; currency: string; productName: string; successUrl: string; cancelUrl: string; priceId?: string | null;
  /** Stripe's form inside our own page (a window over the plans), not a trip to Stripe's site. The card is still typed into
   *  Stripe's frame, never ours; the page is only left when a bank asks for it (3-D Secure redirect), then it returns to successUrl. */
  embedded?: boolean }) =>
  call('POST', '/checkout/sessions', {
    mode: 'subscription', client_reference_id: String(p.circleId),
    ...(p.embedded ? { ui_mode: 'embedded', return_url: p.successUrl, redirect_on_completion: 'if_required' } : { success_url: p.successUrl, cancel_url: p.cancelUrl }),
    line_items: { 0: p.priceId
      ? { quantity: 1, price: p.priceId }
      : { quantity: 1, price_data: { currency: p.currency.toLowerCase(), unit_amount: p.amountCents, recurring: { interval: p.interval }, product_data: { name: p.productName } } } },
    metadata: { circle_id: p.circleId, plan: p.plan, interval: p.interval },
    subscription_data: { metadata: { circle_id: p.circleId, plan: p.plan, interval: p.interval } },
  }, `checkout-${p.circleId}-${p.plan}-${p.interval}-${p.embedded ? 'e-' : ''}${Math.floor(Date.now() / 60_000)}`);
export const retrieveInvoice = (id: string) => call('GET', `/invoices/${encodeURIComponent(id)}?expand[]=payments`);
export const retrieveSubscription = (id: string) => call('GET', `/subscriptions/${encodeURIComponent(id)}`);
/**
 * Move a family that already pays to another plan or interval ON ITS EXISTING subscription, never a second one (a second
 * checkout would leave the first subscription charging too). The difference is invoiced at once; if the card refuses it
 * Stripe errors and nothing changes. Same Price rules as checkout: the owner's Price when there is one, else our own amount
 * on the product the subscription already sells.
 */
export const changeSubscription = (p: { subscriptionId: string; itemId: string; product: string | null; circleId: number; plan: string; interval: 'month' | 'year'; amountCents: number; currency: string; priceId?: string | null }) =>
  call('POST', `/subscriptions/${encodeURIComponent(p.subscriptionId)}`, {
    items: { 0: p.priceId
      ? { id: p.itemId, price: p.priceId }
      : { id: p.itemId, price_data: { currency: p.currency.toLowerCase(), unit_amount: p.amountCents, recurring: { interval: p.interval }, product: p.product } } },
    proration_behavior: 'always_invoice', payment_behavior: 'error_if_incomplete', cancel_at_period_end: false,
    metadata: { circle_id: p.circleId, plan: p.plan, interval: p.interval },
  }, `change-${p.subscriptionId}-${p.plan}-${p.interval}-${Math.floor(Date.now() / 60_000)}`);
/** Stripe's own page where a customer changes the card or cancels (it must be switched on once in the Stripe dashboard: docs/PAYMENTS.md). */
export const createPortal = (customer: string, returnUrl: string) => call('POST', '/billing_portal/sessions', { customer, return_url: returnUrl });
export const refundPayment = (paymentIntent: string) => call('POST', '/refunds', { payment_intent: paymentIntent });
export const cancelAtPeriodEnd = (subscriptionId: string) => call('POST', `/subscriptions/${encodeURIComponent(subscriptionId)}`, { cancel_at_period_end: true });
export const cancelNow = (subscriptionId: string) => call('DELETE', `/subscriptions/${encodeURIComponent(subscriptionId)}`);

// ---- saved cards (the phone app's card system: add a card, choose the default, remove one, pay a plan with it) ------------
// The card number is typed into Stripe's own form inside the app and goes straight to Stripe; this server only ever sees a
// payment-method id, the brand, the last four digits and the expiry. STRIPE_PUBLISHABLE_KEY (pk_test_… / pk_live_…) is the
// key the app's form needs; it is public by design.
export const publishableKey = () => { const v = (process.env.STRIPE_PUBLISHABLE_KEY ?? '').trim(); return /^pk_(test|live)_[A-Za-z0-9]{10,}$/.test(v) ? v : ''; };
/** Saved cards are offered when both keys are set and belong to the same mode (a test form cannot save to a live account). */
export const cardsOn = () => paymentsOn() && !!publishableKey() && publishableKey().startsWith(`pk_${stripeMode()}_`);
export const createCustomer = (p: { circleId: number; name: string }) => call('POST', '/customers', { name: p.name.slice(0, 120), metadata: { circle_id: p.circleId } }, `customer-${p.circleId}`);
// The country of our Stripe account: Apple Pay and Google Pay ask which country processes the payment. Asked once.
let country: string | null = null;
export async function accountCountry(): Promise<string> {
  if (country) return country;
  const set = (process.env.STRIPE_COUNTRY ?? '').trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(set)) return (country = set);
  try { const a: any = await call('GET', '/account'); if (/^[A-Z]{2}$/.test(String(a?.country))) return (country = String(a.country)); } catch { /* asked again next time */ }
  return 'US';
}
export const retrieveCustomer = (id: string) => call('GET', `/customers/${encodeURIComponent(id)}`);
export const listCards = (customer: string) => call('GET', `/payment_methods?customer=${encodeURIComponent(customer)}&type=card&limit=20`);
export const retrievePaymentMethod = (id: string) => call('GET', `/payment_methods/${encodeURIComponent(id)}`);
/** A card saved for later charges (renewals happen when nobody is at the phone). */
export const createSetupIntent = (customer: string) => call('POST', '/setup_intents', { customer, usage: 'off_session', payment_method_types: { 0: 'card' } });
export const setDefaultCard = (customer: string, paymentMethod: string) => call('POST', `/customers/${encodeURIComponent(customer)}`, { invoice_settings: { default_payment_method: paymentMethod } });
export const detachCard = (paymentMethod: string) => call('POST', `/payment_methods/${encodeURIComponent(paymentMethod)}/detach`);
export const createProduct = (name: string) => call('POST', '/products', { name: name.slice(0, 120) });
/**
 * A subscription paid with a saved card. It starts "incomplete": the app confirms the first payment with the secret returned
 * here (so a bank's 3-D Secure step can be shown), and the plan changes only once Stripe says the subscription is active.
 * Newer Stripe API versions name the secret `confirmation_secret`, older ones `payment_intent`: the caller asks for one, then the other.
 */
/** `paymentMethod` is left out for Apple Pay / Google Pay: the phone confirms the first payment with the wallet's card, and Stripe keeps it for renewals. */
export const createCardSubscription = (p: { customer: string; paymentMethod?: string | null; circleId: number; plan: string; interval: 'month' | 'year'; amountCents: number; currency: string; priceId?: string | null; product?: string | null; expand: string }) =>
  call('POST', '/subscriptions', {
    customer: p.customer, ...(p.paymentMethod ? { default_payment_method: p.paymentMethod } : {}),
    items: { 0: p.priceId ? { price: p.priceId } : { price_data: { currency: p.currency.toLowerCase(), unit_amount: p.amountCents, recurring: { interval: p.interval }, product: p.product } } },
    payment_behavior: 'default_incomplete', payment_settings: { save_default_payment_method: 'on_subscription', payment_method_types: { 0: 'card' } },
    metadata: { circle_id: p.circleId, plan: p.plan, interval: p.interval }, expand: { 0: p.expand },
  });

/** Check Stripe-Signature (t=…,v1=…) over `${t}.${rawBody}` with the endpoint secret; reject anything older than five minutes. Returns the event, or null. */
export function verifyWebhook(raw: string, header: string | undefined, secret: string, now = Date.now()): any | null {
  if (!header || !secret) return null;
  const parts = Object.fromEntries(header.split(',').map(x => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1)]; })) as Record<string, string>;
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(now / 1000 - t) > 300) return null;
  const expected = createHmac('sha256', secret).update(`${parts.t}.${raw}`).digest('hex');
  const sigs = header.split(',').filter(x => x.startsWith('v1=')).map(x => x.slice(3));
  const ok = sigs.some(s => s.length === expected.length && timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
  if (!ok) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
export const signForTest = (raw: string, secret: string, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;
