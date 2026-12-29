import { useEffect, useRef, useState } from 'react';
import { Dialog } from './Dialog';
import { useI18n } from './i18n';

// Stripe's payment form in a window over the plans page (Stripe "embedded checkout"), so a family pays without leaving
// Tamtim. The card is typed inside Stripe's own frame: this page never sees it. Stripe.js is loaded only when the window
// first opens, from Stripe itself (their rule: never bundle or self-host it). The plan is switched on by Stripe's message
// to the server (the webhook), exactly as with the old redirect.

interface EmbeddedCheckout { mount(el: HTMLElement): void; destroy(): void }
interface StripeJs { initEmbeddedCheckout(o: { fetchClientSecret: () => Promise<string>; onComplete?: () => void }): Promise<EmbeddedCheckout> }
declare global { interface Window { Stripe?: (key: string) => StripeJs } }

let loading: Promise<void> | null = null;
/** Settles when the last window's form is gone (one Embedded Checkout per page, Stripe's rule). */
let slot: Promise<void> = Promise.resolve();
function loadStripe(): Promise<void> {
  if (window.Stripe) return Promise.resolve();
  loading ??= new Promise<void>((ok, bad) => {
    const s = document.createElement('script');
    s.src = 'https://js.stripe.com/v3/';
    s.async = true;
    s.onload = () => ok();
    s.onerror = () => { loading = null; s.remove(); bad(new Error('stripe_js')); };
    document.head.appendChild(s);
  });
  return loading;
}

export function PayWindow({ publishableKey, clientSecret, title, onPaid, onClose }: {
  publishableKey: string; clientSecret: string; title: string; onPaid: () => void; onClose: () => void;
}) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const paid = useRef(onPaid);
  paid.current = onPaid;

  useEffect(() => {
    let gone = false;
    // Stripe allows one form per page: this one starts only once the previous window's form is destroyed.
    const made = slot.then(loadStripe)
      .then(() => window.Stripe!(publishableKey).initEmbeddedCheckout({ fetchClientSecret: async () => clientSecret, onComplete: () => paid.current() }));
    made.then(c => { if (gone) return; c.mount(box.current!); setState('ready'); })
      .catch(e => { console.warn('[pay-window]', e); if (!gone) setState('failed'); });
    return () => { gone = true; slot = made.then(c => c.destroy(), () => {}); };
  }, [publishableKey, clientSecret]);

  return (
    <Dialog onClose={onClose} label={title} huge>
      <h2 className="text-title font-bold mb-3">{title}</h2>
      {state === 'loading' && <div className="py-16 flex justify-center"><span className="w-8 h-8 rounded-full border-2 border-line border-t-green animate-spin" role="status" aria-label={t.payLoading} /></div>}
      {state === 'failed' && <p role="alert" className="py-10 text-center text-body text-danger">{t.payWindowFailed}</p>}
      <div ref={box} data-testid="pay-window" className="w-full rounded-xl" />
    </Dialog>
  );
}
