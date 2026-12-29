import { useEffect, useState } from 'react';
import { api, ApiError } from './api';
import { intlLocale, useI18n } from './i18n';
import { Icon } from './icons';
import { PayWindow } from './PayWindow';

// The page where a family decides to pay. It is a PAGE, not a dialog: choosing how much of your family's memory to
// keep deserves the whole screen and a moment's thought, and a modal that covers the photos behind it argues against
// its own case. Everything arrives in sequence so the eye is led from the promise, through what you have now, to the
// choice — and every animation here is opacity and transform only, so it costs nothing on a weak phone.

export interface PlanOption { id: string; quotaBytes: number; priceMonthly: number; priceYearly: number; currency: string }
export interface BillingSummary { plan: string; quotaBytes: number; archivedBytes: number; chatBytes: number; request?: { status: string } | null; status?: string; periodEnd?: string | null; stripe?: boolean }

const fmtBytes = (n: number) => {
  const unit = (v: number, u: string) => `${v % 1 === 0 ? v : v.toFixed(1)} ${u}`;
  if (n >= 1024 ** 4) return unit(n / 1024 ** 4, 'TB');
  if (n >= 1024 ** 3) { const gb = n / 1024 ** 3; return gb >= 1024 ? unit(gb / 1024, 'TB') : unit(gb, 'GB'); }
  if (n >= 1024 ** 2) return unit(n / 1024 ** 2, 'MB');
  return `${Math.ceil(n / 1024)} KB`;
};
/** Storage only means something once it is a number of photos. About 4 MB each, the size a modern phone makes. */
const roughPhotos = (bytes: number) => {
  const n = Math.round(bytes / (4 * 1024 ** 2));
  if (n >= 1000) return `${Math.round(n / 1000)},000`;
  return String(n);
};

export function Plans({ circleId, onBack, docked }: { circleId: number; onBack: () => void; /** Beside the chat list: a header bar of its own, as every WhatsApp pane has. */ docked?: boolean }) {
  const { t, lang } = useI18n();
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [bill, setBill] = useState<BillingSummary | null>(null);
  const [live, setLive] = useState<'test' | 'live' | null>(null);
  const [interval, setInterval] = useState<'month' | 'year'>('month');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  // A family that already pays changes its own subscription and is charged at once, with no Stripe page between: so it says yes here first.
  const [asking, setAsking] = useState('');
  const [done, setDone] = useState('');
  const [embedded, setEmbedded] = useState(false);
  // Stripe's form open in a window over this page (embedded checkout): which plan, and the session it pays.
  const [win, setWin] = useState<{ plan: string; clientSecret: string; publishableKey: string } | null>(null);

  useEffect(() => {
    api<{ plans: PlanOption[]; paymentsLive: boolean; paymentsMode: 'test' | 'live' | null; embedded?: boolean }>('/plans')
      .then(r => { setPlans(r.plans); setLive(r.paymentsLive ? r.paymentsMode : null); setEmbedded(!!r.embedded); }).catch(() => {});
    api<BillingSummary>(`/circles/${circleId}/billing`).then(setBill).catch(() => {});
  }, [circleId]);

  const paying = !!bill?.stripe && bill.plan !== 'free' && bill.status === 'active';
  async function pay(plan: string) {
    if (paying && asking !== plan) { setErr(''); setDone(''); setAsking(plan); return; }
    setErr(''); setBusy(plan); setAsking('');
    try {
      const r = await api<{ url?: string; changed?: boolean; clientSecret?: string; publishableKey?: string }>(`/circles/${circleId}/checkout`, { body: { plan, interval, embedded } });
      if (r.clientSecret && r.publishableKey) { setWin({ plan, clientSecret: r.clientSecret, publishableKey: r.publishableKey }); setBusy(''); return; }
      if (r.url) { window.location.href = r.url; return; }
      setBill(await api<BillingSummary>(`/circles/${circleId}/billing`)); setDone(t.payChanged.replace('{plan}', t.plans[plan])); setBusy('');
    }
    catch (e) { setErr(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic); setBusy(''); }
  }
  /** Paid in the window: Stripe tells the server a moment later (the webhook), so look again a few times. */
  function paidInWindow() {
    setWin(null); setDone(t.payPaidThanks);
    for (const ms of [1500, 4000, 9000, 15000]) setTimeout(() => api<BillingSummary>(`/circles/${circleId}/billing`).then(setBill).catch(() => {}), ms);
  }
  async function manage() {
    setErr('');
    try { const r = await api<{ url: string }>(`/circles/${circleId}/billing-portal`, { body: {} }); window.location.href = r.url; }
    catch (e) { setErr(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic); }
  }
  async function ask(plan: string) {
    setErr(''); setBusy(plan);
    try { await api(`/circles/${circleId}/storage-request`, { body: { plan } }); setBill(b => (b ? { ...b, request: { status: 'open' } } : b)); }
    catch (e) { setErr(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic); }
    finally { setBusy(''); }
  }

  if (!bill || !plans.length) {
    return <div className="py-24 flex justify-center"><span className="w-8 h-8 rounded-full border-2 border-line border-t-green animate-spin" role="status" aria-label="…" /></div>;
  }

  const used = Math.min(100, Math.round((bill.archivedBytes / Math.max(1, bill.quotaBytes)) * 100));
  const saving = (p: PlanOption) => (p.priceMonthly > 0 ? Math.round((1 - p.priceYearly / (p.priceMonthly * 12)) * 100) : 0);
  const bestSaving = Math.max(0, ...plans.map(saving));
  const money = (v: number, c: string) => `${v} ${c}`;
  // The step up from where they are is the one most families take; it carries the emphasis.
  const paid = plans.filter(p => p.id !== 'free');
  const recommended = paid.find(p => p.quotaBytes > bill.quotaBytes)?.id;
  // Each block enters a beat after the one above it, so the page reads in order instead of landing all at once.
  const step = (i: number) => ({ animationDelay: `${i * 70}ms` });

  // WhatsApp's settings look: a bar with a back arrow and the page's name, then one calm column. Headings are words, not
  // colour; green is for the plan in force (a check) and for the one action that matters.
  const headBar = (
    <div className={docked ? 'sticky top-0 z-10 h-16 px-4 flex items-center gap-5 bg-[var(--color-rail)] border-b border-line' : 'flex items-center gap-4 py-2'}>
      <button onClick={onBack} aria-label={t.back} title={t.back}
        className="w-10 h-10 shrink-0 rounded-full text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
        <Icon name="arrow-start" className="w-5 h-5" />
      </button>
      <h1 className="text-title font-medium text-ink truncate">{t.storage}</h1>
    </div>
  );
  return (
    <div className="pb-16">
      {headBar}
      <div className={docked ? 'mx-auto w-full max-w-[1100px] px-8 pt-7' : 'pt-2'}>

      {/* the promise */}
      <header className="animate-slide-up" style={step(0)}>
        <h2 className="text-[1.625rem] leading-tight font-bold !text-ink text-balance">{t.plansTitle}</h2>
        <p className="mt-2 max-w-xl text-body text-muted leading-relaxed">{t.storPlansLead}</p>
      </header>

      {/* where they are now: WhatsApp's "Manage storage" figure and bar */}
      <section aria-label={t.storage} className="mt-6 rounded-2xl bg-card border border-line px-5 py-4 animate-slide-up" style={step(1)}>
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-body text-ink"><bdi dir="ltr" className="text-title font-bold">{fmtBytes(bill.archivedBytes)}</bdi> <span className="text-muted">/ <bdi dir="ltr">{fmtBytes(bill.quotaBytes)}</bdi></span></span>
          <span className="text-preview text-muted">{t.plans[bill.plan]}</span>
        </div>
        <div className="mt-3 h-1.5 rounded-full bg-line overflow-hidden" role="progressbar" aria-valuenow={bill.archivedBytes} aria-valuemax={bill.quotaBytes}>
          <div className="h-full bg-brand rounded-full transition-[width] duration-[var(--dur-slow)] ease-[var(--ease-standard)]" style={{ width: `${Math.max(used, bill.archivedBytes > 0 ? 1 : 0)}%` }} />
        </div>
        {/* Without this, a family that can SEE photos in its chat reads a used figure of zero and concludes the
            number is broken. The photos are real; they simply are not archived, and only the archive is charged for. */}
        <p className="mt-3 text-preview text-muted">{t.chatUsed}: <bdi dir="ltr">{fmtBytes(bill.chatBytes)}</bdi> · {t.storageNote}</p>
        {paying && (
          <div className="mt-3 pt-3 border-t border-line flex flex-wrap items-center justify-between gap-2">
            {bill.periodEnd && <span className="text-preview text-muted">{t.payUntil.replace('{date}', new Date(bill.periodEnd + 'T00:00:00').toLocaleDateString(intlLocale(lang), { day: 'numeric', month: 'long', year: 'numeric' }))}</span>}
            <button onClick={manage} className="text-preview font-medium text-green hover:underline">{t.payManage}</button>
          </div>
        )}
      </section>

      {/* the billing choice, before any price it changes */}
      {live && (
        <div className="mt-7 flex justify-center animate-slide-up" style={step(2)}>
          <div role="group" aria-label={`${t.payMonthly} / ${t.payYearly}`} className="inline-flex gap-1 p-1 rounded-full bg-green-soft">
            {(['month', 'year'] as const).map(k => (
              <button key={k} aria-pressed={interval === k} onClick={() => setInterval(k)}
                className={`rounded-full px-5 py-2 text-sm font-bold transition-colors duration-[var(--dur-instant)]
                  ${interval === k ? 'bg-brand text-white elevated-1' : 'text-green hover:bg-card/60'}`}>
                {k === 'month' ? t.payMonthly : t.payYearly}
                {k === 'year' && bestSaving > 0 && (
                  <span className={`ms-2 rounded-full px-2 py-0.5 text-[0.625rem] font-bold align-middle
                    ${interval === 'year' ? 'bg-white/20 text-white' : 'bg-gold/20 text-gold-dark'}`}>
                    {t.storSavePct.replace('{n}', String(bestSaving))}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* the choice itself */}
      <ul className="mt-8 lg:mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {plans.map((p, i) => {
          const isCurrent = p.id === bill.plan;
          const best = p.id === recommended;
          const free = p.id === 'free';
          const yearly = interval === 'year';
          const amount = yearly ? p.priceYearly : p.priceMonthly;
          const perMonth = Math.round((p.priceYearly / 12) * 100) / 100;
          const canTake = !isCurrent && !free && p.quotaBytes > bill.quotaBytes;
          return (
            <li key={p.id} style={step(3 + i)}
              className={`relative flex flex-col h-full rounded-2xl p-5 animate-slide-up transition-shadow duration-[var(--dur-base)]
                ${best ? 'border-2 border-green bg-green-soft/40 elevated-2 lg:-mt-2 lg:pb-7' : 'border border-line bg-card elevated-1'}`}>
              {best && bill.plan === 'free' && (
                <span className="absolute -top-3 start-5 rounded-full bg-brand text-white px-3 py-1 text-[0.6875rem] font-bold">
                  {t.storRecommended}
                </span>
              )}
              <b className="text-xl text-ink">{t.plans[p.id]}</b>
              <bdi dir="ltr" className="mt-1 block text-3xl font-bold text-green">{fmtBytes(p.quotaBytes)}</bdi>
              <p className="mt-1 text-sm text-muted">
                {free ? t.plansFreeNote : t.storPhotosAbout.replace('{n}', roughPhotos(p.quotaBytes))}
              </p>

              <div className="mt-4 min-h-[3.25rem]">
                {free ? (
                  <p className="text-lg font-bold text-ink">{t.storFreeLine}</p>
                ) : (
                  <>
                    <p className="flex items-baseline gap-1.5">
                      <bdi dir="ltr" className="text-3xl font-bold text-ink">{money(amount, p.currency)}</bdi>
                      <span className="text-sm text-muted">{yearly ? t.storPerYearShort : t.storPerMonthShort}</span>
                    </p>
                    {yearly && (
                      // Only the amount is isolated: an LTR box round the whole sentence scrambles the Arabic.
                      <p className="text-xs text-muted">
                        {t.storYearlyEquiv.split('{amount}')[0]}
                        <bdi dir="ltr">{money(perMonth, p.currency)}</bdi>
                        {t.storYearlyEquiv.split('{amount}')[1]}
                      </p>
                    )}
                  </>
                )}
              </div>

              <div className="mt-auto pt-4">
                {/* Every card ends on the same line: the plan in force says so here, where the others carry a button. */}
                {isCurrent && (
                  <p className="flex items-center justify-center gap-1.5 rounded-xl border border-line bg-paper/60 py-2.5 text-sm font-bold text-green">
                    <Icon name="check" className="w-4 h-4" />{t.storCurrent}
                  </p>
                )}
                {canTake && live && asking === p.id && (
                  <p role="status" className="mb-2 text-preview text-ink">{t.payChangeAsk.replace('{from}', t.plans[bill.plan]).replace('{to}', t.plans[p.id])}</p>
                )}
                {canTake && live && (
                  <button className={`w-full ${best ? 'btn' : 'btn btn-ghost'}`} disabled={!!busy} onClick={() => pay(p.id)}>
                    {busy === p.id ? t.payOpening : <>{paying ? (asking === p.id ? t.payChangeYes : t.payChange) : t.payPay} · <bdi dir="ltr">{money(amount, p.currency)}</bdi></>}
                  </button>
                )}
                {canTake && live && asking === p.id && (
                  <button className="mt-2 w-full text-preview text-muted hover:text-ink py-1" onClick={() => setAsking('')}>{t.cancel}</button>
                )}
                {canTake && !live && (
                  bill.request?.status === 'open'
                    ? <p className="text-center text-sm text-green py-2.5">{t.storRequestSent}</p>
                    : <button className={`w-full ${best ? 'btn' : 'btn btn-ghost'}`} disabled={!!busy} onClick={() => ask(p.id)}>{t.storRequest}</button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {err && <p role="alert" className="mt-4 text-body text-danger">{err}</p>}
      {done && <p role="status" className="mt-4 text-body text-green">{done}</p>}
      {win && <PayWindow publishableKey={win.publishableKey} clientSecret={win.clientSecret} title={`${t.payPay}: ${t.plans[win.plan]}`} onPaid={paidInWindow} onClose={() => setWin(null)} />}

      {/* what every plan gives, said once rather than repeated in each plan as if it were a difference */}
      <h3 className="mt-8 mb-3 text-preview font-medium text-muted">{t.plansIncluded}</h3>
      <ul className="rounded-2xl bg-card border border-line overflow-hidden divide-y divide-line animate-slide-up" style={step(7)}>
        {([['memory', t.plansInc1], ['envelope', t.plansInc2], ['group', t.plansInc3]] as const).map(([icon, label]) => (
          <li key={label} className="px-5 py-3.5 flex items-center gap-4 text-body text-ink">
            <Icon name={icon} className="w-5 h-5 shrink-0 text-muted" />{label}
          </li>
        ))}
      </ul>

      {/* the three worries someone has at exactly this moment */}
      <ul className="mt-5 space-y-2 animate-slide-up" style={step(8)}>
        {[t.plansSafe1, t.plansSafe2, t.plansSafe3].map(line => (
          <li key={line} className="flex items-center gap-2 text-preview text-muted">
            <Icon name="check" className="w-4 h-4 text-green shrink-0" />{line}
          </li>
        ))}
      </ul>

      {live === 'test' && <p className="mt-6 text-preview text-ink bg-[var(--color-input)] rounded-xl p-3 leading-relaxed">{t.payTest}</p>}
      {!live && <p className="mt-6 text-preview text-muted leading-relaxed">{t.storNoPayments}</p>}
      </div>
    </div>
  );
}
