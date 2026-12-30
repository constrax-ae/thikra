import { one, run } from '../db.ts';
import { app } from '../app.ts';
import { circleAccess, isManager, limited } from '../lib/helpers.ts';
import { PLAN_IDS, plans, setSubscription, subscription, type PlanId } from '../billing.ts';
import { StripeError, cardsOn, changeSubscription, createCardSubscription, createCustomer, createProduct, createSetupIntent, detachCard, listCards, priceId, publishableKey, retrieveCustomer, retrievePaymentMethod, retrieveSubscription, setDefaultCard, stripeMode, accountCountry } from '../lib/stripe.ts';

// Saved cards for a family's plan (the phone app's card system): add a card, choose the default, remove one, and pay a plan
// with a saved card. Stripe keeps the cards; nothing about a card is stored here, and the number never reaches this server
// (it is typed into Stripe's own form in the app). Managers only, like every other payment action. As with checkout, the
// amount never comes from the app: the plan and interval come in, the price is Stripe's own Price or our plan table.
const isPlan = (v: unknown): v is PlanId => typeof v === 'string' && (PLAN_IDS as readonly string[]).includes(v);
const isPm = (v: unknown): v is string => typeof v === 'string' && /^pm_[A-Za-z0-9]{6,80}$/.test(v);
const day = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 10);
const fail = (c: any, e: unknown) => {
  if (!(e instanceof StripeError)) throw e;
  if (e.code === 'payments_off') return c.json({ error: 'payments_off' }, 503);
  // What the person can act on is said as itself; everything else is the provider's trouble.
  const card = ['card_declined', 'expired_card', 'incorrect_cvc', 'insufficient_funds', 'authentication_required', 'processing_error', 'incorrect_number'].includes(e.code);
  return c.json({ error: card ? 'card_declined' : 'payment_provider_error' }, card ? 402 : 502);
};
function manager(c: any) {
  const a = circleAccess(c);
  if (!a) return { res: c.json({ error: 'not_found' }, 404) };
  if (!isManager(a.role)) return { res: c.json({ error: 'forbidden' }, 403) };
  if (!cardsOn()) return { res: c.json({ error: 'payments_off' }, 503) };
  return { a };
}
const customerOf = (circleId: number) => (one('SELECT stripe_customer s FROM subscriptions WHERE circle_id = ?', circleId)?.s as string | null | undefined) || null;
/** The family's Stripe customer, made the first time a card is added. */
async function ensureCustomer(circleId: number): Promise<string> {
  const have = customerOf(circleId);
  if (have) return have;
  const name = String(one('SELECT name FROM circles WHERE id = ?', circleId)?.name ?? 'Tamtim');
  const cust: any = await createCustomer({ circleId, name: `Tamtim: ${name}` });
  run("INSERT INTO subscriptions (circle_id, plan, status, bonus_bytes, period_end, provider) VALUES (?, 'free', 'free', 0, NULL, NULL) ON CONFLICT(circle_id) DO NOTHING", circleId);
  run('UPDATE subscriptions SET stripe_customer = COALESCE(stripe_customer, ?) WHERE circle_id = ?', String(cust.id), circleId);
  return customerOf(circleId)!;
}
/** A card is this family's only when Stripe says it hangs on the family's customer. */
async function ownCard(circleId: number, pm: string): Promise<string | null> {
  const customer = customerOf(circleId);
  if (!customer) return null;
  const m: any = await retrievePaymentMethod(pm);
  return m?.customer === customer && m?.type === 'card' ? customer : null;
}
async function cardsOf(customer: string | null) {
  if (!customer) return [];
  const [list, cust]: any[] = await Promise.all([listCards(customer), retrieveCustomer(customer)]);
  const def = typeof cust?.invoice_settings?.default_payment_method === 'string' ? cust.invoice_settings.default_payment_method : cust?.invoice_settings?.default_payment_method?.id ?? null;
  const rows: any[] = Array.isArray(list?.data) ? list.data : [];
  // No default chosen yet: the card saved first stands as the default (Stripe lists the newest first), so the badge does
  // not vanish when a second card is added.
  const oldest = rows.reduce<any>((o, m) => (o === null || (Number(m.created) || 0) < (Number(o.created) || 0) ? m : o), null)?.id;
  return rows.map(m => ({
    id: String(m.id), brand: String(m.card?.brand ?? 'card'), last4: String(m.card?.last4 ?? '').slice(-4), expMonth: Number(m.card?.exp_month) || 0, expYear: Number(m.card?.exp_year) || 0,
    isDefault: def ? m.id === def : m.id === oldest,
  }));
}

/** Whether saved cards are offered here, the key the app's card form needs, and the family's cards. Open to any member to ask; cards are listed for managers only. */
app.get('/api/circles/:id/pay-cards', async c => {
  const a = circleAccess(c);
  if (!a) return c.json({ error: 'not_found' }, 404);
  if (!cardsOn()) return c.json({ on: false, cards: [] });
  if (!isManager(a.role)) return c.json({ on: true, mode: stripeMode(), publishableKey: publishableKey(), cards: [] });
  try { return c.json({ on: true, mode: stripeMode(), publishableKey: publishableKey(), country: await accountCountry(), cards: await cardsOf(customerOf(a.circleId)) }); } catch (e) { return fail(c, e); }
});
/** Start adding a card: the secret Stripe's form in the app saves the card with. */
app.post('/api/circles/:id/pay-cards/setup', async c => {
  const m = manager(c); if (!m.a) return m.res;
  if (await limited(`cardsetup:${m.a.user.id}`, 10, 3600_000)) return c.json({ error: 'too_many_requests' }, 429);
  try { const s: any = await createSetupIntent(await ensureCustomer(m.a.circleId)); return c.json({ clientSecret: s.client_secret }); } catch (e) { return fail(c, e); }
});
app.post('/api/circles/:id/pay-cards/:pm/default', async c => {
  const m = manager(c); if (!m.a) return m.res;
  const pm = c.req.param('pm');
  if (!isPm(pm)) return c.json({ error: 'invalid_value' }, 400);
  try {
    const customer = await ownCard(m.a.circleId, pm);
    if (!customer) return c.json({ error: 'not_found' }, 404);
    await setDefaultCard(customer, pm);
    return c.json({ cards: await cardsOf(customer) });
  } catch (e) { return fail(c, e); }
});
app.delete('/api/circles/:id/pay-cards/:pm', async c => {
  const m = manager(c); if (!m.a) return m.res;
  const pm = c.req.param('pm');
  if (!isPm(pm)) return c.json({ error: 'invalid_value' }, 400);
  try {
    const customer = await ownCard(m.a.circleId, pm);
    if (!customer) return c.json({ error: 'not_found' }, 404);
    await detachCard(pm);
    return c.json({ cards: await cardsOf(customer) });
  } catch (e) { return fail(c, e); }
});

/** What Stripe says a subscription is now, written to the family's plan when (and only when) it is paid. */
function applyIfPaid(circleId: number, customer: string, sub: any): { plan?: string; pending?: boolean } {
  const plan = sub?.metadata?.plan;
  if (sub?.customer !== customer || Number(sub?.metadata?.circle_id) !== circleId || !isPlan(plan) || plan === 'free') return {};
  if (!['active', 'trialing'].includes(String(sub.status))) return { pending: true };
  const endUnix = Number(sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end) || 0;
  setSubscription(circleId, plan, null, endUnix ? day(endUnix) : undefined, { customer, subscription: String(sub.id), provider: 'stripe' });
  return { plan };
}
/**
 * Pay a plan with a saved card. A family that already pays is moved on its existing subscription (never a second one).
 * Otherwise a subscription is started and the app confirms its first payment with the secret returned; `/pay-cards/confirm`
 * then asks Stripe whether it was paid.
 */
app.post('/api/circles/:id/pay-cards/subscribe', async c => {
  const m = manager(c); if (!m.a) return m.res;
  const a = m.a;
  if (await limited(`cardsub:${a.user.id}`, 10, 3600_000)) return c.json({ error: 'too_many_requests' }, 429);
  const b = await c.req.json().catch(() => ({}));
  const interval = b.interval === 'year' ? 'year' : b.interval === 'month' ? 'month' : null;
  // `wallet: true` pays with Apple Pay / Google Pay on the phone: no saved card is named, the wallet gives one when the phone confirms.
  const wallet = b.wallet === true;
  if (!isPlan(b.plan) || b.plan === 'free' || !interval || (!wallet && !isPm(b.card))) return c.json({ error: 'invalid_value' }, 400);
  const def = plans()[b.plan as PlanId];
  const amountCents = Math.round((interval === 'year' ? def.priceYearly : def.priceMonthly) * 100);
  if (!Number.isFinite(amountCents) || amountCents < 50) return c.json({ error: 'invalid_value' }, 400);
  const cur = subscription(a.circleId);
  const liveSub = cur.status === 'active' ? (one('SELECT stripe_subscription s FROM subscriptions WHERE circle_id = ?', a.circleId)?.s as string | null) : null;
  if (cur.plan === b.plan && liveSub) return c.json({ error: 'already_subscribed' }, 409);
  try {
    const customer = wallet ? await ensureCustomer(a.circleId) : await ownCard(a.circleId, b.card);
    if (!customer) return c.json({ error: 'not_found' }, 404);
    if (!wallet) await setDefaultCard(customer, b.card);
    const pid = priceId(b.plan, interval);
    if (liveSub) {
      const old: any = await retrieveSubscription(liveSub);
      const item = old?.items?.data?.[0];
      if (!item?.id || !['active', 'trialing', 'past_due'].includes(String(old.status))) return c.json({ error: 'not_found' }, 404);
      const product = typeof item.price?.product === 'string' ? item.price.product : item.price?.product?.id ?? null;
      if (!pid && !product) return c.json({ error: 'invalid_value' }, 400);
      await changeSubscription({ subscriptionId: liveSub, itemId: item.id, product, circleId: a.circleId, plan: b.plan, interval, amountCents, currency: def.currency, priceId: pid });
      setSubscription(a.circleId, b.plan as PlanId, null, undefined, { provider: 'stripe' });   // still Stripe's: without it the plan read as granted by hand
      return c.json({ changed: true, plan: b.plan });
    }
    const product = pid ? null : String((await createProduct(`Tamtim ${b.plan}`) as any).id);
    const args = { customer, paymentMethod: wallet ? null : b.card as string, circleId: a.circleId, plan: b.plan as string, interval, amountCents, currency: def.currency, priceId: pid, product } as const;
    let sub: any;
    try { sub = await createCardSubscription({ ...args, expand: 'latest_invoice.confirmation_secret' }); }
    catch (e) { if (!(e instanceof StripeError) || e.status !== 400) throw e; sub = await createCardSubscription({ ...args, expand: 'latest_invoice.payment_intent' }); }
    const paid = applyIfPaid(a.circleId, customer, sub);
    if (paid.plan) return c.json({ changed: true, plan: paid.plan });
    const clientSecret = sub?.latest_invoice?.confirmation_secret?.client_secret ?? sub?.latest_invoice?.payment_intent?.client_secret ?? null;
    if (!clientSecret) return c.json({ error: 'payment_provider_error' }, 502);
    return c.json({ subscription: String(sub.id), clientSecret });
  } catch (e) { return fail(c, e); }
});
/** After the app confirmed the payment: ask Stripe, and change the plan if it was paid. (The webhook does the same, later or sooner.) */
app.post('/api/circles/:id/pay-cards/confirm', async c => {
  const m = manager(c); if (!m.a) return m.res;
  const b = await c.req.json().catch(() => ({}));
  if (typeof b.subscription !== 'string' || !/^sub_[A-Za-z0-9]{6,80}$/.test(b.subscription)) return c.json({ error: 'invalid_value' }, 400);
  const customer = customerOf(m.a.circleId);
  if (!customer) return c.json({ error: 'not_found' }, 404);
  try {
    const r = applyIfPaid(m.a.circleId, customer, await retrieveSubscription(b.subscription));
    if (!r.plan && !r.pending) return c.json({ error: 'not_found' }, 404);
    return c.json(r);
  } catch (e) { return fail(c, e); }
});
