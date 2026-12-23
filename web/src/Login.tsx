import { useEffect, useMemo, useRef, useState } from 'react';
import { parsePhoneNumberFromString } from 'libphonenumber-js/min';
import { api, ApiError } from './api';
import { LangPicker, MachineNote } from './LangPicker';
import { useI18n, intlLocale } from './i18n';
import { Dialog } from './Dialog';
import { BusyButton } from './States';
import { Icon } from './icons';
import { callingCode, flagEmoji, formatTyped, listCountries, type CountryCode } from '../../core/phone';
import { initialCountry } from './country';
import lockupDark from './brand/lockup-dark.png';
import { storeOf } from './storeOf';

const CODE_LENGTH = 6;
const RESEND_SECONDS = 60;

export function Login({ onDone }: { onDone: () => void }) {
  const { t, lang, setLang } = useI18n();
  const [step, setStep] = useState<'phone' | 'code' | 'name' | 'pin'>('phone');
  const [ticket, setTicket] = useState('');
  const [pin, setPin] = useState('');
  const [resetAt, setResetAt] = useState<number | null>(null);
  const [country, setCountry] = useState<CountryCode>(() => initialCountry(lang));
  const [text, setText] = useState('');
  const [picker, setPicker] = useState(false);
  const countryLabel = useMemo(() => listCountries(intlLocale(lang)).find(c => c.code === country)?.name ?? country, [country, lang]);
  const [confirming, setConfirming] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [newUser, setNewUser] = useState(false);
  const [devCode, setDevCode] = useState<string>();
  // How the code travels (TAM-01): 'whatsapp' once the server has its WhatsApp provider, else a text message.
  const [channel, setChannel] = useState<'whatsapp' | 'sms'>('sms');
  useEffect(() => { api<{ codeChannel?: 'whatsapp' | 'sms' }>('/app-config').then(c => { if (c.codeChannel) setChannel(c.codeChannel); }).catch(() => {}); }, []);
  const wa = channel === 'whatsapp';
  const [left, setLeft] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // A number typed with a leading "+" is read as international and picks its own country, like WhatsApp.
  const international = text.trim().startsWith('+');
  const parsed = useMemo(() => parsePhoneNumberFromString(text, international ? undefined : country), [text, country, international]);
  const e164 = parsed?.isPossible() ? parsed.number : null;
  // Only complain once enough digits are in to judge: warning while someone is still typing
  // the third digit is noise, not help.
  const invalid = text.replace(/\D/g, '').length >= 7 && !e164;

  useEffect(() => {
    if (international && parsed?.country && parsed.country !== country) setCountry(parsed.country);
  }, [international, parsed?.country, country]);

  useEffect(() => {
    if (left <= 0) return;
    const h = setTimeout(() => setLeft(l => l - 1), 1000);
    return () => clearTimeout(h);
  }, [left]);

  const fail = (e: unknown) => setError(wa && e instanceof ApiError && e.code === 'sms_failed' ? t.waFailed : t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic);

  function onPhoneChange(value: string) {
    setError('');
    setText(formatTyped(value, country));
  }

  function chooseCountry(c: CountryCode) {
    setCountry(c); setPicker(false); setError('');
    try { localStorage.setItem('country', c); } catch { /* private mode */ }
    // Keep the digits already typed, formatted for the new country.
    if (!international) setText(formatTyped(text, c));
  }

  async function requestCode() {
    if (!e164) return;
    setBusy(true); setError(''); setConfirming(false);
    try {
      const r = await api<{ newUser: boolean; devCode?: string; channel?: 'whatsapp' | 'sms' }>('/auth/request', { body: { phone: e164, lang } });
      if (r.channel) setChannel(r.channel);
      setNewUser(r.newUser); setDevCode(r.devCode); setCode(''); setLeft(RESEND_SECONDS); setStep('code');
    } catch (err) { fail(err); } finally { setBusy(false); }
  }

  async function verify(withCode: string, withName = name) {
    setBusy(true); setError('');
    try {
      const r = await api<{ needPin?: boolean; ticket?: string }>('/auth/verify', { body: { phone: e164, code: withCode, name: withName, lang } });
      if (r.needPin && r.ticket) { setTicket(r.ticket); setPin(''); setStep('pin'); return; }   // two-step verification
      onDone();
    } catch (err) {
      fail(err); setCode(''); setStep('code');
    } finally { setBusy(false); }
  }

  async function submitPin(value: string) {
    setBusy(true); setError('');
    try { await api('/auth/pin', { body: { ticket, pin: value } }); onDone(); }
    catch (err) {
      setPin('');
      if (err instanceof ApiError && err.code === 'wrong_pin') setError(t.errors.wrong_pin);
      else fail(err);
    } finally { setBusy(false); }
  }
  async function forgotPin() {
    setError('');
    try { const r = await api<{ resetAt: number }>('/auth/pin-forgot', { body: { ticket } }); setResetAt(r.resetAt); } catch (err) { fail(err); }
  }

  function onCodeChange(value: string) {
    const digits = value.replace(/\D/g, '').slice(0, CODE_LENGTH);
    setCode(digits); setError('');
    if (digits.length === CODE_LENGTH) {
      if (newUser) setStep('name'); else verify(digits);
    }
  }

  const mmss = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  const stepNo = step === 'phone' ? 1 : step === 'code' ? 2 : 3;
  const stepName = step === 'phone' ? t.phone : step === 'code' ? t.code : step === 'name' ? t.yourName : t.pin;

  return (
    <main className="login-page min-h-full flex">
      {/* The brand side (wide screens): Tamtim's green, its own doodles, the full logo, and the three things the app is for. A phone gets a short band with the wordmark instead. */}
      <aside className="login-brand hidden lg:flex relative w-[46%] max-w-[720px] shrink-0 flex-col justify-between overflow-y-auto p-12 xl:p-16 text-white" aria-hidden>
        <img src={lockupDark} alt={t.appName} className="relative h-24 xl:h-28 w-auto self-start" />
        <div className="relative py-8">
          <ChatArt />
          <h2 className="text-[2rem] xl:text-[2.25rem] leading-[1.15] font-bold tracking-tight max-w-[20ch]">{t.hubWelcomeTitle}</h2>
          <p className="mt-3 text-title text-white/75 max-w-[38ch]">{t.tagline}</p>
          <ul className="mt-9 space-y-4">
            {([['heart', t.featCircleTitle, t.featCircleBody], ['memory', t.featMemoryTitle, t.featMemoryBody], ['envelope', t.featSealedTitle, t.featSealedBody]] as const).map(([ic, title, body]) => (
              <li key={title} className="flex items-center gap-3.5">
                <span className="w-10 h-10 shrink-0 rounded-xl bg-white/12 ring-1 ring-white/15 flex items-center justify-center"><Icon name={ic} className="w-5 h-5" /></span>
                <span><b className="block text-body font-semibold">{title}</b><span className="block text-preview text-white/70">{body}</span></span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-caption text-white/55">© {new Date().getFullYear()} {t.appName}</p>
      </aside>

      <section className="flex-1 min-w-0 flex flex-col bg-[var(--color-paper)]">
        <div className="login-band lg:hidden px-5 pt-6 pb-16 text-white">
          <img src={lockupDark} alt={t.appName} className="h-24 w-auto" />
          <p className="mt-3 text-body text-white/80">{t.tagline}</p>
        </div>
        <div className="hidden lg:flex justify-end p-6"><LangPicker /></div>
        <div className="flex-1 flex items-start lg:items-center justify-center px-4 sm:px-6 pb-10 -mt-10 lg:mt-0">
          <div className="w-full max-w-[420px]">
            <GetApp />
            <p className="sr-only" role="status">{`${stepNo} / 3 · ${stepName}`}</p>
            <div className="login-card rounded-3xl bg-card p-6 sm:p-8 lg:p-0 lg:bg-transparent lg:shadow-none">
              {/* Where you are, as three short bars and the step's name. */}
              <div className="flex items-center gap-2 mb-7" aria-hidden>
                {[1, 2, 3].map(n => (
                  <span key={n} className={`h-1.5 rounded-full transition-[width,background-color] duration-[var(--dur-base)] ease-[var(--ease-standard)] ${n === stepNo ? 'w-8 bg-green' : n < stepNo ? 'w-4 bg-green/60' : 'w-4 bg-line'}`} />
                ))}
                <span className="ms-2 text-caption text-muted tabular-nums" dir="ltr">{stepNo} / 3</span>
              </div>
              {/* Keyed on the step so React remounts it: each stage slides in from the inline start. */}
              <div key={step} className="animate-slide-in space-y-5">
          {step === 'phone' && (
            <form onSubmit={e => { e.preventDefault(); if (e164) setConfirming(true); }} className="space-y-6">
              <div>
                <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight text-ink">{t.loginTitle}</h1>
                <p className="text-body text-muted mt-2 leading-relaxed">{t.loginSubtitle}</p>
              </div>
              <div className="space-y-3">
                <div>
                  <span className="block text-preview font-medium text-muted mb-1.5">{t.country}</span>
                  <button type="button" onClick={() => setPicker(true)} aria-label={t.country} className="login-field w-full flex items-center gap-3 px-4 text-start">
                    <span className="text-[1.35rem] leading-none">{flagEmoji(country)}</span>
                    <span className="flex-1 min-w-0 truncate text-body text-ink">{countryLabel}</span>
                    <Icon name="chevron" className="w-4 h-4 text-muted shrink-0" />
                  </button>
                </div>
                <div>
                  <label htmlFor="login-phone" className="block text-preview font-medium text-muted mb-1.5">{t.phone}</label>
                  <div className={`login-field flex items-center ${invalid ? 'is-invalid' : ''}`} dir="ltr">
                    <span className="ps-4 pe-3 h-full flex items-center font-semibold text-ink tabular-nums border-e border-line">+{callingCode(country)}</span>
                    <input id="login-phone" type="tel" inputMode="tel" autoComplete="tel-national" autoFocus
                      className="bare-input flex-1 min-w-0 h-full px-3 bg-transparent text-title tracking-wide text-ink" aria-describedby={invalid ? 'login-phone-error' : undefined}
                      value={text} onChange={e => onPhoneChange(e.target.value)} />
                  </div>
                </div>
                {invalid && <p id="login-phone-error" role="alert" className="text-body text-danger animate-fade-in">{t.invalidNumber}</p>}
              </div>
              <BusyButton className="btn w-full !h-[52px] !rounded-2xl text-title font-semibold" busy={busy} disabled={!e164}>{t.next}</BusyButton>
              <p className="flex items-start gap-2 text-preview text-muted"><Icon name="envelope" className="w-4 h-4 mt-0.5 shrink-0 text-green" />{wa ? t.loginNumberNoteWa : t.loginNumberNote}</p>
            </form>
          )}

          {step === 'code' && (
            <div className="space-y-4">
              <div>
                <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight text-ink">{t.codeTitle}</h1>
                <p className="text-body text-muted mt-1">
                  {wa ? t.codeBodyWa : t.codeBody} <bdi dir="ltr" className="font-medium text-ink">{parsed?.formatInternational()}</bdi>{' '}
                  <button className="text-green underline" onClick={() => { setStep('phone'); setError(''); }}>{t.wrongNumber}</button>
                </p>
              </div>
              <CodeBoxes value={code} onChange={onCodeChange} disabled={busy} invalid={!!error} label={t.code} />
              {wa && !devCode && <p className="text-preview text-muted">{t.noWhatsapp}</p>}
              {devCode && (
                <p className="text-preview text-gold-dark bg-gold/10 rounded-xl px-3 py-2.5 flex items-center gap-2">
                  <span className="flex-1">{t.devCode}: <b dir="ltr">{devCode}</b></span>
                  <button className="underline" onClick={() => onCodeChange(devCode)}>{t.fillDev}</button>
                </p>
              )}
              <div className="text-center text-body">
                {left > 0
                  ? <span className="text-muted">{t.resendIn} <bdi dir="ltr">{mmss}</bdi></span>
                  : <button className="text-green underline" disabled={busy} onClick={requestCode}>{t.resend}</button>}
              </div>
            </div>
          )}

          {step === 'pin' && (
            <div className="space-y-4">
              <div>
                <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight text-ink">{t.pinTitle}</h1>
                <p className="text-body text-muted mt-1">{t.pinBody}</p>
              </div>
              <input className="login-field w-full text-center text-panel tracking-[0.5em] text-ink" dir="ltr" type="password" inputMode="numeric" autoFocus maxLength={6} aria-label={t.pinTitle} value={pin}
                onChange={e => { const v = e.target.value.replace(/\D/g, '').slice(0, 6); setPin(v); setError(''); if (v.length === 6) submitPin(v); }} />
              {resetAt
                ? <p className="text-body text-muted">{t.pinResetScheduled} {new Date(resetAt).toLocaleDateString(intlLocale(lang), { dateStyle: 'long' })}</p>
                : <button type="button" className="text-body text-green underline" onClick={forgotPin}>{t.pinForgot}</button>}
            </div>
          )}

          {step === 'name' && (
            <form onSubmit={e => { e.preventDefault(); if (name.trim()) verify(code); }} className="space-y-4">
              <div>
                <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight text-ink">{t.nameTitle}</h1>
                <p className="text-body text-muted mt-1">{t.nameBody}</p>
              </div>
              <input className="login-field w-full px-4 text-title text-ink" autoFocus maxLength={60} aria-label={t.yourName} value={name} onChange={e => setName(e.target.value)} />
              <BusyButton className="btn w-full !h-[52px] !rounded-2xl text-title font-semibold" busy={busy} disabled={!name.trim()}>{t.start}</BusyButton>
            </form>
          )}

              </div>
              {error && <p role="alert" className="mt-4 text-body text-danger animate-fade-in">{error}</p>}
            </div>
            <div className="flex justify-center mt-6 lg:hidden"><LangPicker /></div>
            <MachineNote className="mt-3" />
          </div>
        </div>
      </section>

      {picker && <CountryPicker current={country} onPick={chooseCountry} onClose={() => setPicker(false)} />}
      {confirming && parsed && (
        <Dialog onClose={() => setConfirming(false)} label={t.confirmTitle}>
          <h2 className="text-title font-bold">{t.confirmTitle}</h2>
          <p className="text-body text-muted mt-2">{t.confirmBody}</p>
          <p className="text-title font-bold my-4 text-center" dir="ltr">{parsed.formatInternational()}</p>
          <div className="flex gap-2">
            <button className="btn btn-ghost flex-1" onClick={() => setConfirming(false)}>{t.edit}</button>
            <BusyButton className="btn flex-1" autoFocus onClick={requestCode} busy={busy}>{t.ok}</BusyButton>
          </div>
        </Dialog>
      )}
    </main>
  );
}

/** A family conversation drawn without words (so it needs no translation): a message with a heart on it,
 *  a photo, a voice note and a reply, in Tamtim's bubbles. Decoration only; left out on short screens so the panel never overflows. */
/**
 * TAM-02, device-aware invitations: someone who opens an invitation (this site) on a phone is offered the app from their own
 * store. Shown only once the admin has set the store addresses (Admin › Operations › App); a computer is never shown it.
 */
function GetApp() {
  const { t } = useI18n();
  const [url, setUrl] = useState('');
  useEffect(() => {
    const store = storeOf(navigator.userAgent, navigator.maxTouchPoints);
    if (!store) return;
    api<{ iosUrl?: string; androidUrl?: string }>('/app-config').then(c => setUrl((store === 'ios' ? c.iosUrl : c.androidUrl) ?? '')).catch(() => {});
  }, []);
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer"
      className="mb-4 flex items-center gap-3 rounded-2xl bg-card border border-line px-4 py-3 text-body text-ink hover:bg-[var(--color-selected)] transition-colors duration-[var(--dur-instant)]">
      <Icon name="phone" className="w-5 h-5 text-green shrink-0" />
      <span className="flex-1 min-w-0"><b className="block font-semibold">{t.getAppTitle}</b><span className="block text-caption text-muted">{t.getAppBody}</span></span>
      <Icon name="chevron-end" className="w-4 h-4 text-muted shrink-0" />
    </a>
  );
}

function ChatArt() {
  return (
    <div className="relative w-full max-w-[340px] h-[200px] mb-10 [@media(max-height:760px)]:hidden">
      <div className="art-bubble art-in absolute start-0 top-0 w-[60%]" style={{ animationDelay: '0.05s' }}>
        <span className="art-line w-[85%]" /><span className="art-line w-[55%] mt-2" />
        <span className="art-react">❤️ 3</span>
      </div>
      <div className="art-photo art-in absolute end-0 top-[44px] w-[44%] h-[88px]" style={{ animationDelay: '0.25s' }}>
        <Icon name="image" className="art-photo-icon w-5 h-5" /><span className="art-sun" /><span className="art-hill" />
      </div>
      <div className="art-bubble art-in absolute start-[4%] top-[96px] w-[36%]" style={{ animationDelay: '0.45s' }}>
        <span className="art-line w-[80%]" /><span className="text-[14px] leading-none mt-1.5 block">🤲🌙</span>
      </div>
      <div className="art-bubble art-mine art-in absolute end-[6%] top-[146px] w-[52%] flex items-center gap-2" style={{ animationDelay: '0.65s' }}>
        <span className="art-play" />
        <span className="flex items-center gap-[3px] flex-1">{[5, 9, 14, 8, 12, 6, 10, 15, 7, 11, 5, 9].map((h, i) => <span key={i} className="art-wave" style={{ height: h }} />)}</span>
      </div>
    </div>
  );
}

/** Six boxes drawn over one real input, so paste, SMS autofill and the numeric keypad all just work.
 *  Three states are distinguishable at a glance: the box waiting for the next digit is ringed,
 *  a box that already has one is settled, and an empty box is quiet. Each digit scales in as it
 *  lands, which is the only feedback that typing registered. */
function CodeBoxes({ value, onChange, disabled, invalid, label }: { value: string; onChange: (v: string) => void; disabled: boolean; invalid?: boolean; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const cursor = Math.min(value.length, CODE_LENGTH - 1);
  return (
    <div className={`relative ${invalid ? 'animate-shake' : ''}`} dir="ltr" onClick={() => ref.current?.focus()}>
      <div className="flex justify-between gap-2" aria-hidden>
        {Array.from({ length: CODE_LENGTH }, (_, i) => {
          const filled = value[i] !== undefined;
          const active = i === cursor && !disabled && value.length < CODE_LENGTH;
          return (
            <div key={i} className={`flex-1 h-14 rounded-xl border-2 flex items-center justify-center text-panel font-bold bg-card
              transition-[border-color,box-shadow,background-color] duration-[var(--dur-fast)] ease-[var(--ease-standard)]
              ${invalid ? 'border-danger' : active ? 'border-green shadow-[inset_0_0_0_1px_var(--color-green)]'
                : filled ? 'border-green/50' : 'border-line'}`}>
              {filled && <span className="animate-scale-in">{value[i]}</span>}
            </div>
          );
        })}
      </div>
      <input ref={ref} className="absolute inset-0 w-full h-full opacity-0 cursor-text" inputMode="numeric" autoComplete="one-time-code"
        maxLength={CODE_LENGTH} aria-label={label} value={value} disabled={disabled} onChange={e => onChange(e.target.value)} />
    </div>
  );
}

/** The countries this app's people sign in from: the Gulf first, then the largest places they come from. */
const NEARBY: CountryCode[] = ['SA', 'AE', 'QA', 'KW', 'BH', 'OM', 'JO', 'EG', 'PK', 'IN'];

function CountryPicker({ current, onPick, onClose }: { current: CountryCode; onPick: (c: CountryCode) => void; onClose: () => void }) {
  const { t, lang } = useI18n();
  const [q, setQ] = useState('');
  const all = useMemo(() => listCountries(lang), [lang]);
  // Search also works with the English name, whatever the interface language is.
  const english = useMemo(() => new Map(listCountries('en').map(c => [c.code, c.name.toLowerCase()])), []);
  // The countries this app's people actually sign in from, first and named, so nobody scrolls the world
  // to find their own. The one in use and the one this device sits in lead it.
  const suggested = useMemo(() => {
    const byCode = new Map(all.map(c => [c.code, c]));
    return [...new Set<CountryCode>([current, initialCountry(lang), ...NEARBY])].map(c => byCode.get(c)).filter(Boolean) as typeof all;
  }, [all, current, lang]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase().replace(/^\+/, '');
    const list = needle
      ? all.filter(c => c.name.toLowerCase().includes(needle) || english.get(c.code)!.includes(needle) || c.code.toLowerCase() === needle || c.dial.startsWith(needle))
      : all;
    return [...list.filter(c => c.code === current), ...list.filter(c => c.code !== current)];
  }, [all, english, q, current]);

  return (
    <Dialog onClose={onClose} label={t.country}>
      <h2 className="text-title font-bold mb-3">{t.country}</h2>
      <input className="field mb-3" autoFocus type="search" placeholder={t.searchCountry} value={q} onChange={e => setQ(e.target.value)} />
      <ul className="h-80 overflow-y-auto -mx-2" role="listbox" aria-label={t.country}>
        {shown.length === 0 && <li className="p-3 text-center text-muted">{t.noResults}</li>}
        {!q.trim() && (
          <>
            <li className="px-2 pt-1 pb-1 text-preview font-medium text-muted" role="presentation">{t.countrySuggested}</li>
            {suggested.map(c => countryRow(c))}
            <li className="px-2 pt-3 pb-1 text-preview font-medium text-muted" role="presentation">{t.countryAll}</li>
          </>
        )}
        {shown.map(c => countryRow(c))}
      </ul>
    </Dialog>
  );

  function countryRow(c: ReturnType<typeof listCountries>[number]) {
    return (
          <li key={`${c.code}-row`} role="option" aria-selected={c.code === current}>
            <button className={`w-full flex items-center gap-3 px-2 py-2.5 rounded-lg text-start hover:bg-paper ${c.code === current ? 'bg-green-soft' : ''}`}
              onClick={() => onPick(c.code)}>
              <span className="text-title">{c.flag}</span>
              <span className="flex-1 min-w-0 truncate">{c.name}</span>
              <span className="text-muted" dir="ltr">+{c.dial}</span>
            </button>
          </li>
    );
  }
}
