process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_ADMIN_PHONES = '+971500340201';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const work = mkdtempSync(join(tmpdir(), 'thikra-cards-'));
process.env.THIKRA_BLOBS = join(work, 'blobs');
process.env.THIKRA_BACKUPS = join(work, 'backups');

import { test } from 'node:test';
import assert from 'node:assert/strict';
const { app } = await import('./index.ts');
const { one } = await import('./db.ts');
const { setStripeFetch } = await import('./lib/stripe.ts');
const { subscription } = await import('./billing.ts');

const call = async (cookie: string | undefined, path: string, body?: unknown, method?: string) => {
  const res = await app.request(path, { method: method ?? (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => ({})) };
};
async function signUp(phone: string, name: string) {
  const code = (await call(undefined, '/api/auth/request', { phone })).json.devCode as string;
  const v = await app.request('/api/auth/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone, code, name }) });
  return { cookie: v.headers.get('set-cookie')!.split(';')[0] };
}
await signUp('+971500340201', 'Owner');
const alice = await signUp('+971500340202', 'Alice');
const bob = await signUp('+971500340203', 'Bob');
const fam = (await call(alice.cookie, '/api/circles', { name: 'Alice family', kind: 'circle' })).json.id as number;
await call(bob.cookie, '/api/circles/join', { code: one('SELECT invite_code FROM circles WHERE id = ?', fam)!.invite_code });
const other = (await call(bob.cookie, '/api/circles', { name: 'Bob family', kind: 'circle' })).json.id as number;

// A small Stripe: one customer per family, cards hang on a customer, a subscription starts incomplete and is paid by hand.
const stripe = {
  customers: new Map<string, { id: string; def: string | null }>(),
  cards: new Map<string, { id: string; customer: string | null; last4: string }>(),
  subs: new Map<string, any>(),
  seen: [] as Array<{ method: string; path: string; body: URLSearchParams }>,
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
setStripeFetch((async (url: any, init: any) => {
  const u = new URL(String(url)); const path = u.pathname.replace('/v1', ''); const method = String(init?.method);
  const body = new URLSearchParams(String(init?.body ?? ''));
  stripe.seen.push({ method, path, body });
  let m: RegExpExecArray | null;
  if (method === 'POST' && path === '/customers') { const id = `cus_${stripe.customers.size + 1}aaaaaa`; stripe.customers.set(id, { id, def: null }); return json({ id }); }
  if ((m = /^\/customers\/(cus_\w+)$/.exec(path))) {
    const c = stripe.customers.get(m[1]); if (!c) return json({ error: { code: 'resource_missing' } }, 404);
    if (method === 'POST') c.def = body.get('invoice_settings[default_payment_method]');
    return json({ id: c.id, invoice_settings: { default_payment_method: c.def } });
  }
  if (method === 'GET' && path === '/payment_methods') return json({ data: [...stripe.cards.values()].filter(x => x.customer === u.searchParams.get('customer')).map(x => ({ id: x.id, type: 'card', customer: x.customer, card: { brand: 'visa', last4: x.last4, exp_month: 4, exp_year: 2031 } })) });
  if ((m = /^\/payment_methods\/(pm_\w+)\/detach$/.exec(path))) { const x = stripe.cards.get(m[1]); if (x) x.customer = null; return json({ id: m[1] }); }
  if ((m = /^\/payment_methods\/(pm_\w+)$/.exec(path))) { const x = stripe.cards.get(m[1]); return x ? json({ id: x.id, type: 'card', customer: x.customer }) : json({ error: { code: 'resource_missing' } }, 404); }
  if (method === 'POST' && path === '/products') return json({ id: 'prod_1' });
  if (method === 'POST' && path === '/setup_intents') return json({ id: 'seti_1', client_secret: 'seti_1_secret_x', customer: body.get('customer') });
  if (method === 'POST' && path === '/subscriptions') {
    const id = `sub_${stripe.subs.size + 1}aaaaaa`;
    const sub = { id, status: 'incomplete', customer: body.get('customer'), metadata: { circle_id: body.get('metadata[circle_id]'), plan: body.get('metadata[plan]'), interval: body.get('metadata[interval]') },
      items: { data: [{ id: 'si_1', price: { product: 'prod_1' }, current_period_end: Math.floor(Date.now() / 1000) + 30 * 86_400 }] }, latest_invoice: { confirmation_secret: { client_secret: `pi_${id}_secret_x` } } };
    stripe.subs.set(id, sub); return json(sub);
  }
  if ((m = /^\/subscriptions\/(sub_\w+)$/.exec(path))) { const s = stripe.subs.get(m[1]); return s ? json(s) : json({ error: { code: 'resource_missing' } }, 404); }
  return json({ error: { code: 'unexpected', path } }, 400);
}) as typeof fetch);
/** What Stripe's form in the app does: the card lands on the customer the setup secret was made for. */
const saveCard = (id: string, last4: string, customer: string) => { stripe.cards.set(id, { id, customer, last4 }); };
const customerOf = (circle: number) => one('SELECT stripe_customer s FROM subscriptions WHERE circle_id = ?', circle)?.s as string;

test('saved cards are off until both Stripe keys are set, and a test form never pairs with a live account', async () => {
  delete process.env.STRIPE_SECRET_KEY; delete process.env.STRIPE_PUBLISHABLE_KEY;
  assert.deepEqual((await call(alice.cookie, `/api/circles/${fam}/pay-cards`)).json, { on: false, cards: [] });
  process.env.STRIPE_SECRET_KEY = 'sk_test_abcdefghijklmnop';
  assert.equal((await call(alice.cookie, `/api/circles/${fam}/pay-cards`)).json.on, false);
  assert.equal((await call(alice.cookie, `/api/circles/${fam}/pay-cards/setup`, {})).json.error, 'payments_off');
  process.env.STRIPE_PUBLISHABLE_KEY = 'pk_live_abcdefghijklmnop';
  assert.equal((await call(alice.cookie, `/api/circles/${fam}/pay-cards`)).json.on, false);
  process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_abcdefghijklmnop';
  const r = (await call(alice.cookie, `/api/circles/${fam}/pay-cards`)).json;
  assert.equal(r.on, true); assert.equal(r.publishableKey, 'pk_test_abcdefghijklmnop'); assert.deepEqual(r.cards, []);
  assert.equal(JSON.stringify(r).includes('sk_test'), false);
});

test('only a manager of the family adds, lists, chooses and removes cards', async () => {
  assert.equal((await call(bob.cookie, `/api/circles/${fam}/pay-cards/setup`, {})).status, 403);
  assert.equal((await call(undefined, `/api/circles/${fam}/pay-cards`)).status, 401);
  const s = await call(alice.cookie, `/api/circles/${fam}/pay-cards/setup`, {});
  assert.equal(s.json.clientSecret, 'seti_1_secret_x');
  const cus = customerOf(fam);
  assert.match(cus, /^cus_/);
  assert.equal(subscription(fam).plan, 'free');   // making the customer does not change the plan
  saveCard('pm_first111', '4242', cus); saveCard('pm_second22', '5556', cus);
  // a second setup reuses the same customer
  await call(alice.cookie, `/api/circles/${fam}/pay-cards/setup`, {});
  assert.equal(customerOf(fam), cus); assert.equal(stripe.customers.size, 1);
  assert.deepEqual((await call(bob.cookie, `/api/circles/${fam}/pay-cards`)).json.cards, []);   // a member who is not a manager sees none
  let cards = (await call(alice.cookie, `/api/circles/${fam}/pay-cards`)).json.cards;
  assert.deepEqual(cards.map((x: any) => [x.id, x.brand, x.last4, x.expMonth, x.expYear, x.isDefault]), [['pm_first111', 'visa', '4242', 4, 2031, true], ['pm_second22', 'visa', '5556', 4, 2031, false]]);   // no default chosen: the card saved first stands as it
  cards = (await call(alice.cookie, `/api/circles/${fam}/pay-cards/pm_second22/default`, {})).json.cards;
  assert.deepEqual(cards.map((x: any) => x.isDefault), [false, true]);
  assert.equal((await call(bob.cookie, `/api/circles/${fam}/pay-cards/pm_second22/default`, {})).status, 403);
  cards = (await call(alice.cookie, `/api/circles/${fam}/pay-cards/pm_first111`, undefined, 'DELETE')).json.cards;
  assert.deepEqual(cards.map((x: any) => x.id), ['pm_second22']);
});

test("another family's card cannot be chosen, removed or charged", async () => {
  await call(bob.cookie, `/api/circles/${other}/pay-cards/setup`, {});
  saveCard('pm_bobs3333', '0005', customerOf(other));
  assert.equal((await call(alice.cookie, `/api/circles/${fam}/pay-cards/pm_bobs3333/default`, {})).status, 404);
  assert.equal((await call(alice.cookie, `/api/circles/${fam}/pay-cards/pm_bobs3333`, undefined, 'DELETE')).status, 404);
  assert.equal((await call(alice.cookie, `/api/circles/${fam}/pay-cards/subscribe`, { plan: 'family', interval: 'month', card: 'pm_bobs3333' })).status, 404);
  assert.equal(stripe.cards.get('pm_bobs3333')!.customer, customerOf(other));
  assert.equal((await call(alice.cookie, `/api/circles/${fam}/pay-cards/not-a-card/default`, {})).status, 400);
});

test('a plan is paid with a saved card: the amount is ours, and the plan changes only when Stripe says it is paid', async () => {
  assert.equal((await call(alice.cookie, `/api/circles/${fam}/pay-cards/subscribe`, { plan: 'free', interval: 'month', card: 'pm_second22' })).status, 400);
  assert.equal((await call(alice.cookie, `/api/circles/${fam}/pay-cards/subscribe`, { plan: 'family', interval: 'week', card: 'pm_second22' })).status, 400);
  assert.equal((await call(bob.cookie, `/api/circles/${fam}/pay-cards/subscribe`, { plan: 'family', interval: 'month', card: 'pm_second22' })).status, 403);
  // Apple Pay / Google Pay: no saved card is named, and none is set on the subscription (the wallet gives it on the phone).
  stripe.seen.length = 0;
  const w = await call(alice.cookie, `/api/circles/${fam}/pay-cards/subscribe`, { plan: 'family', interval: 'year', wallet: true });
  assert.equal(w.status, 200); assert.match(w.json.clientSecret, /_secret_/);
  assert.equal(stripe.seen.find(x => x.method === 'POST' && x.path === '/subscriptions')!.body.get('default_payment_method'), null);
  assert.equal((await call(alice.cookie, `/api/circles/${fam}/pay-cards/subscribe`, { plan: 'family', interval: 'year', wallet: 'yes' })).status, 400);
  assert.equal(subscription(fam).plan, 'free');
  stripe.seen.length = 0;
  const r = await call(alice.cookie, `/api/circles/${fam}/pay-cards/subscribe`, { plan: 'family', interval: 'month', card: 'pm_second22', amount: 1 });
  assert.equal(r.status, 200); assert.match(r.json.subscription, /^sub_/); assert.match(r.json.clientSecret, /_secret_/);
  const made = stripe.seen.find(x => x.method === 'POST' && x.path === '/subscriptions')!;
  assert.equal(made.body.get('default_payment_method'), 'pm_second22');
  assert.equal(made.body.get('payment_behavior'), 'default_incomplete');
  assert.equal(made.body.get('metadata[circle_id]'), String(fam));
  assert.notEqual(made.body.get('items[0][price_data][unit_amount]'), '1');   // never the app's number
  assert.equal(subscription(fam).plan, 'free');   // not paid yet
  assert.deepEqual((await call(alice.cookie, `/api/circles/${fam}/pay-cards/confirm`, { subscription: r.json.subscription })).json, { pending: true });
  assert.equal(subscription(fam).plan, 'free');
  // another family cannot claim this subscription
  assert.equal((await call(bob.cookie, `/api/circles/${other}/pay-cards/confirm`, { subscription: r.json.subscription })).status, 404);
  assert.equal(subscription(other).plan, 'free');
  stripe.subs.get(r.json.subscription).status = 'active';
  assert.deepEqual((await call(alice.cookie, `/api/circles/${fam}/pay-cards/confirm`, { subscription: r.json.subscription })).json, { plan: 'family' });
  const sub = subscription(fam);
  assert.equal(sub.plan, 'family'); assert.equal(sub.status, 'active'); assert.ok(sub.periodEnd);
  assert.equal(one('SELECT stripe_subscription s FROM subscriptions WHERE circle_id = ?', fam)!.s, r.json.subscription);
  assert.equal((await call(alice.cookie, `/api/circles/${fam}/pay-cards/subscribe`, { plan: 'family', interval: 'month', card: 'pm_second22' })).json.error, 'already_subscribed');
  // A bigger plan changes the same subscription, and the plan stays Stripe's (it once read as granted by hand).
  const up = await call(alice.cookie, `/api/circles/${fam}/pay-cards/subscribe`, { plan: 'heritage', interval: 'month', card: 'pm_second22' });
  assert.deepEqual(up.json, { changed: true, plan: 'heritage' });
  assert.equal(subscription(fam).plan, 'heritage');
  assert.equal(one('SELECT provider p FROM subscriptions WHERE circle_id = ?', fam)!.p, 'stripe');
});
