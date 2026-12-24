// Storage plans bought in the iPhone app (TAM-15), through Apple (StoreKit 2, via expo-iap). Apple does not allow an app to
// send people to an outside payment page for this, so on the iPhone a family manager subscribes here; the web keeps Stripe.
//  - Our server decides what was bought: the phone hands it the transaction Apple signed (a JWS) and the server checks
//    Apple's signature before the family's plan changes (server/routes/apple.ts). Only then is the transaction finished.
//  - The family travels inside the purchase (appAccountToken, given by the server), so Apple's renewal and refund
//    notifications reach the right family even when the phone is gone.
//  - Builds without the native module (older dev builds, Android for now): nothing here is used and the plans page keeps
//    its "request this plan" button.
import { Platform } from 'react-native';
import { api } from './api';

type Lib = typeof import('expo-iap');
let lib: Lib | null = null;
if (Platform.OS === 'ios') { try { lib = require('expo-iap') as Lib; } catch { lib = null; } }

export const storeAvailable = () => !!lib;

/** Our plan and interval → Apple's product id (the same four as server/lib/appleIap.ts). */
export const productId = (plan: string, interval: 'month' | 'year') => `family.tamtim.app.${plan}.${interval === 'year' ? 'yearly' : 'monthly'}`;
const ALL = ['family', 'heritage'].flatMap(p => [productId(p, 'month'), productId(p, 'year')]);

let connected: Promise<boolean> | null = null;
const connect = () => (connected ??= lib ? lib.initConnection().then(() => true, () => { connected = null; return false; }) : Promise.resolve(false));

/** Apple's own price for each product, in the person's currency ("$1.99", "7.99 SAR"). Empty when the store cannot be reached. */
export async function storePrices(): Promise<Record<string, string>> {
  if (!lib || !(await connect())) return {};
  try {
    const list = (await lib.fetchProducts({ skus: ALL, type: 'subs' })) ?? [];
    return Object.fromEntries((list as Array<{ id: string; displayPrice: string }>).map(x => [x.id, x.displayPrice]));
  } catch { return {}; }
}

export type BuyResult = 'bought' | 'cancelled' | 'pending' | 'failed';
type Purchase = { productId: string; purchaseToken?: string | null; transactionId?: string; appAccountToken?: string | null };

/** Tells our server about one transaction, then lets Apple forget it. False when the server did not accept it. */
async function report(circleId: number, purchase: Purchase): Promise<boolean> {
  if (!lib || !purchase.purchaseToken) return false;
  try { await api(`/circles/${circleId}/apple/purchase`, { body: { signedTransaction: purchase.purchaseToken } }); }
  catch { return false; }
  try { await lib.finishTransaction({ purchase: purchase as never, isConsumable: false }); } catch { /* Apple offers it again at the next start */ }
  return true;
}

/** Subscribe this family to a plan. Resolves once Apple and our server have both said yes (or no). */
export async function buyPlan(circleId: number, plan: string, interval: 'month' | 'year'): Promise<BuyResult> {
  if (!lib || !(await connect())) return 'failed';
  const L = lib;
  const sku = productId(plan, interval);
  // Already paying on this Apple ID (or a purchase our server never heard of): hand it over instead of buying again.
  // Apple does not make a second purchase of an active subscription, and the button waited for one for ever.
  try {
    const owned = ((await L.getAvailablePurchases({ onlyIncludeActiveItemsIOS: true })) ?? []) as unknown as Purchase[];
    const mine = owned.filter(p => ALL.includes(p.productId));
    let has = false;
    for (const p of mine) if (await report(circleId, p)) has ||= p.productId === sku;
    if (has) return 'bought';
  } catch { /* nothing owned, or the store cannot say: buy as usual */ }
  const { token } = await api<{ token: string }>(`/circles/${circleId}/apple/token`);
  return new Promise<BuyResult>(resolve => {
    let done = false;
    const seen = new Set<string>();
    const finish = (r: BuyResult) => { if (done) return; done = true; clearTimeout(limit); ok.remove(); bad.remove(); resolve(r); };
    const take = (p: Purchase | null | undefined) => {
      if (!p || p.productId !== sku) return;
      const key = p.transactionId ?? p.purchaseToken ?? '';
      if (seen.has(key)) return;
      seen.add(key);
      void report(circleId, p).then(good => finish(good ? 'bought' : 'failed'));
    };
    // Nobody leaves Apple's sheet open this long; without an answer the button would spin for ever.
    const limit = setTimeout(() => finish('failed'), 5 * 60_000);
    const ok = L.purchaseUpdatedListener(p => take(p as unknown as Purchase));
    const bad = L.purchaseErrorListener(e => {
      const code = String((e as { code?: unknown }).code ?? '');
      finish(/cancel/i.test(code) ? 'cancelled' : /deferred|pending/i.test(code) ? 'pending' : 'failed');
    });
    L.requestPurchase({ request: { apple: { sku, appAccountToken: token } }, type: 'subs' }).then(r => {
      // Apple's direct answer, as well as the event: one of the two always comes.
      for (const p of (Array.isArray(r) ? r : [r]) as unknown as Purchase[]) take(p);
    }, e => {
      const code = String((e as { code?: unknown }).code ?? '');
      finish(/cancel/i.test(code) ? 'cancelled' : 'failed');
    });
  });
}

/** "Restore purchases": sends every active Tamtim subscription on this Apple ID to the server for this family. */
export async function restorePlans(circleId: number): Promise<number> {
  if (!lib || !(await connect())) return 0;
  let n = 0;
  try {
    const list = ((await lib.getAvailablePurchases({ onlyIncludeActiveItemsIOS: true })) ?? []) as unknown as Purchase[];
    for (const p of list) if (ALL.includes(p.productId) && (await report(circleId, p))) n++;
  } catch { /* nothing restored */ }
  return n;
}
