import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { useI18n } from './i18n';
import { Icon, Wordmark, type IconName } from './icons';
import { Spinner } from './States';
import { DigitBoxes } from './AdminUi';

// Staff sign in with an email and a password (server: POST /api/auth/admin-login). Arabic and English only, like the rest of the admin screens.

/** The password just typed at sign-in, kept in memory only (never storage) so "Set a new password" need not ask for it again. Read once. */
let justTyped = '';
const takeTyped = () => { const p = justTyped; justTyped = ''; return p; };

type Dict = ReturnType<typeof useI18n>['t'];
/** Server error codes to the admin's own texts (errors.* would need all 19 language packs). */
const errText = (t: Dict, e: unknown) => {
  const code = e instanceof ApiError ? e.code : 'generic';
  const map: Record<string, string> = {
    bad_login: t.admErrBadLogin, login_locked: t.admErrLocked, too_many_requests: t.admErrTooMany, wrong_pin: t.admErrWrongPin, pin_locked: t.admErrLocked,
    code_expired: t.admErrExpired, wrong_password: t.admErrWrongPw, same_password: t.admErrSamePw, weak_password: t.admErrWeakPw,
    invalid_email: t.admErrInvalidEmail, name_required: t.admErrNameRequired,
  };
  return map[code] ?? t.errors[code] ?? t.errors.generic;
};
export { errText as adminErrText };

/** A password field with a show/hide button at its end (the end side follows the page direction). */
export function PasswordField({ id, label, value, onChange, autoComplete, autoFocus, invalid, describedBy }:
  { id: string; label: string; value: string; onChange: (v: string) => void; autoComplete: string; autoFocus?: boolean; invalid?: boolean; describedBy?: string }) {
  const { t } = useI18n();
  const [show, setShow] = useState(false);
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-preview font-medium text-ink">{label}</label>
      <span className="relative block">
        <Icon name="key" className="w-4.5 h-4.5 text-muted absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
        <input id={id} className={`field !ps-10 !pe-20 ${invalid ? '!border-danger' : ''}`} dir="ltr" type={show ? 'text' : 'password'} autoComplete={autoComplete} autoFocus={autoFocus}
          spellCheck={false} autoCapitalize="off" maxLength={200} value={value} onChange={e => onChange(e.target.value)} aria-invalid={invalid || undefined} aria-describedby={describedBy} required />
        <button type="button" onClick={() => setShow(s => !s)} aria-pressed={show} aria-label={t.admShowPwLabel} aria-controls={id}
          className="absolute top-1/2 -translate-y-1/2 end-2 h-8 px-2.5 rounded-full text-caption font-medium text-muted hover:text-ink hover:bg-[var(--color-selected)] inline-flex items-center gap-1 transition-colors duration-[var(--dur-instant)]">
          <Icon name="eye" className="w-4 h-4" />{show ? t.admHidePw : t.admShowPw}
        </button>
      </span>
    </div>
  );
}

function Shell({ icon, title, note, children, foot }: { icon: IconName; title: string; note: string; children: React.ReactNode; foot?: React.ReactNode }) {
  const { t, lang, setLang } = useI18n();
  return (
    <main className="min-h-[100dvh] flex flex-col bg-[var(--color-paper)]">
      <header className="h-16 px-5 sm:px-8 flex items-center gap-3 border-b border-line bg-[var(--color-rail)]">
        <Wordmark name={t.appName} className="h-7 w-auto" />
        <span className="h-6 w-px bg-line shrink-0" aria-hidden />
        <span className="flex-1 min-w-0 truncate text-title font-medium text-ink">{t.rowAdmin}</span>
        <div role="group" aria-label="Language" className="inline-flex rounded-full border border-line p-0.5 text-preview shrink-0">
          {([['ar', 'العربية'], ['en', 'English']] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={lang === k} onClick={() => setLang(k)} className={`px-3 py-1 rounded-full ${lang === k ? 'bg-green text-white font-bold' : 'text-muted'}`}>{label}</button>
          ))}
        </div>
      </header>
      <div className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-[440px] space-y-4">
          <div className="card elevated-1 p-6 sm:p-8 space-y-6 animate-scale-in">
            <div className="space-y-3 text-center">
              <span className="w-14 h-14 rounded-2xl bg-green-soft text-green flex items-center justify-center mx-auto" aria-hidden><Icon name={icon} className="w-7 h-7" /></span>
              <span className="inline-flex items-center gap-1.5 text-caption font-medium rounded-full bg-[var(--color-selected)] text-muted px-2.5 py-1"><Icon name="shield" className="w-3.5 h-3.5" />{t.admLockedWhy}</span>
              <h1 className="text-panel font-semibold text-ink leading-tight">{title}</h1>
              <p className="text-body text-muted leading-relaxed">{note}</p>
            </div>
            {children}
          </div>
          {foot}
        </div>
      </div>
    </main>
  );
}

const Alert = ({ msg }: { msg: string }) => (
  <p role="alert" className="text-body text-danger flex items-start gap-1.5 animate-fade-in"><Icon name="alert" className="w-4 h-4 shrink-0 mt-0.5" />{msg}</p>
);

/** Signed out at #/admin: email and password; then the PIN when the account has one (the same second step as the phone sign-in). */
export function AdminSignIn({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ticket, setTicket] = useState('');
  const [pin, setPin] = useState('');
  async function signIn(e: React.FormEvent) {
    e.preventDefault(); if (busy) return;
    setBusy(true); setErr('');
    try {
      const r = await api<{ ok: true; mustChange: boolean; needPin?: boolean; ticket?: string }>('/auth/admin-login', { body: { email: email.trim(), password } });
      if (r.mustChange) justTyped = password;
      if (r.needPin && r.ticket) { setTicket(r.ticket); return; }
      onDone();
    } catch (x) { setErr(errText(t, x)); setPassword(''); }
    finally { setBusy(false); }
  }
  async function sendPin(p: string) {
    if (busy || p.length !== 6) return;
    setBusy(true); setErr('');
    try { await api('/auth/pin', { body: { ticket, pin: p } }); onDone(); }
    catch (x) { setErr(errText(t, x)); setPin(''); if (x instanceof ApiError && x.code === 'code_expired') { setTicket(''); setPassword(''); } }
    finally { setBusy(false); }
  }
  const foot = (
    <p className="text-center">
      <a href="#/" className="text-preview text-muted hover:text-ink inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 hover:bg-[var(--color-selected)] transition-colors duration-[var(--dur-instant)]">
        <Icon name="arrow-start" className="w-4 h-4" />{t.admBackToApp}
      </a>
    </p>
  );
  if (ticket) return (
    <Shell icon="lock" title={t.admPinAskTitle} note={t.admPinAskNote} foot={foot}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); sendPin(pin); }}>
        <DigitBoxes label={t.admPinAskTitle} masked value={pin} onChange={v => { setErr(''); setPin(v); if (v.length === 6) sendPin(v); }} disabled={busy} invalid={!!err} />
        {err && <Alert msg={err} />}
        <button className="btn w-full !py-3" disabled={busy || pin.length !== 6} aria-busy={busy || undefined}>
          <span className="inline-flex items-center justify-center gap-2">{busy && <Spinner />}{t.admSignIn}</span>
        </button>
      </form>
    </Shell>
  );
  return (
    <Shell icon="key" title={t.admSignInTitle} note={t.admSignInNote} foot={foot}>
      <form className="space-y-4" onSubmit={signIn} noValidate>
        <label htmlFor="adm-email" className="block space-y-1.5">
          <span className="block text-preview font-medium text-ink">{t.admEmail}</span>
          <span className="relative block">
            <Icon name="envelope" className="w-4.5 h-4.5 text-muted absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input id="adm-email" className="field !ps-10" dir="ltr" type="email" inputMode="email" autoComplete="username" autoCapitalize="off" spellCheck={false} autoFocus
              placeholder="name@tamtim.com" value={email} onChange={e => { setEmail(e.target.value); setErr(''); }} required maxLength={254} />
          </span>
        </label>
        <PasswordField id="adm-password" label={t.admPassword} value={password} onChange={v => { setPassword(v); setErr(''); }} autoComplete="current-password" invalid={!!err} />
        {err && <Alert msg={err} />}
        <button className="btn w-full !py-3" disabled={busy || !email.trim() || !password} aria-busy={busy || undefined}>
          <span className="inline-flex items-center justify-center gap-2">{busy ? <Spinner /> : <Icon name="lock" className="w-4.5 h-4.5" />}{t.admSignIn}</span>
        </button>
      </form>
    </Shell>
  );
}

/** 0..3: too short, weak, good, strong. Length counts most; a mix of kinds of characters helps. */
export function strength(pw: string) {
  if (pw.length < 10) return 0;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter(r => r.test(pw)).length;
  const score = (pw.length >= 14 ? 2 : pw.length >= 12 ? 1 : 0) + (kinds >= 3 ? 1 : 0) + (kinds >= 4 ? 1 : 0);
  return score >= 3 ? 3 : score >= 1 ? 2 : 1;
}

/** "Set a new password": shown on the admin lock screen while the server says password_change_required. */
export function NewPassword({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const known = useRef(takeTyped());
  const [current, setCurrent] = useState(known.current);
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const s = strength(next);
  const mismatch = again.length > 0 && again !== next;
  useEffect(() => { if (done) { const id = setTimeout(onDone, 700); return () => clearTimeout(id); } return undefined; }, [done, onDone]);
  async function save(e: React.FormEvent) {
    e.preventDefault(); if (busy) return;
    if (next.length < 10) { setErr(t.admErrWeakPw); return; }
    if (next !== again) { setErr(t.admPwMismatch); return; }
    setBusy(true); setErr('');
    try { await api('/admin/me/password', { body: { current, next } }); setDone(true); }
    catch (x) {
      setErr(errText(t, x));
      // The remembered temporary password was not right after all (or expired): ask for it.
      if (x instanceof ApiError && x.code === 'wrong_password') { known.current = ''; setCurrent(''); }
    } finally { setBusy(false); }
  }
  if (done) return (
    <div role="status" className="flex flex-col items-center gap-3 py-2 animate-scale-in">
      <span className="w-12 h-12 rounded-full bg-green-soft text-green flex items-center justify-center"><Icon name="check" className="w-6 h-6" /></span>
      <p className="text-title font-semibold text-ink">{t.admPwSaved}</p>
      <p className="text-preview text-muted flex items-center gap-2"><Spinner />{t.admPinOpening}</p>
    </div>
  );
  const bars = ['bg-danger', 'bg-danger', 'bg-warn', 'bg-green'];
  return (
    <form className="space-y-4 text-start" onSubmit={save} noValidate>
      {!known.current && <PasswordField id="adm-current" label={t.admCurrentPw} value={current} onChange={v => { setCurrent(v); setErr(''); }} autoComplete="current-password" autoFocus />}
      <div className="space-y-2">
        <PasswordField id="adm-new" label={t.admNewPw} value={next} onChange={v => { setNext(v); setErr(''); }} autoComplete="new-password" autoFocus={!!known.current} describedBy="adm-new-rule" />
        <div className="flex items-center gap-2" aria-live="polite">
          <span className="flex-1 grid grid-cols-4 gap-1" aria-hidden>
            {[0, 1, 2, 3].map(i => <span key={i} className={`h-1.5 rounded-full transition-colors duration-[var(--dur-fast)] ${next && i <= s ? bars[s] : 'bg-line'}`} />)}
          </span>
          {next && <span className={`text-caption font-medium min-w-[5.5rem] text-end ${s === 3 ? 'text-green' : s === 2 ? 'text-warn' : 'text-danger'}`}>{t.admPwStrengthLabel}: {t.admPwStrength[s]}</span>}
        </div>
        <p id="adm-new-rule" className="text-caption text-muted">{t.admPwRule}</p>
      </div>
      <PasswordField id="adm-again" label={t.admConfirmPw} value={again} onChange={v => { setAgain(v); setErr(''); }} autoComplete="new-password" invalid={mismatch} />
      {mismatch && !err && <p className="text-caption text-danger">{t.admPwMismatch}</p>}
      {err && <Alert msg={err} />}
      <button className="btn w-full !py-3" disabled={busy || !current || next.length < 10 || next !== again} aria-busy={busy || undefined}>
        <span className="inline-flex items-center justify-center gap-2">{busy && <Spinner />}{t.admPwSave}</span>
      </button>
    </form>
  );
}

/** The one-time box: a temporary password, shown once, with Copy. */
export function TempPasswordBox({ password, name, onClose }: { password: string; name: string; onClose: () => void }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(password); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* no clipboard: the text can still be selected */ }
  }
  return (
    <div role="status" data-testid="temp-password" className="rounded-2xl border-2 border-dashed border-gold/60 bg-gold/10 p-4 sm:p-5 space-y-3 animate-scale-in">
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 shrink-0 rounded-xl bg-gold/20 text-gold-dark flex items-center justify-center" aria-hidden><Icon name="key" className="w-5 h-5" /></span>
        <span className="min-w-0 flex-1">
          <b className="block text-title font-semibold text-ink">{t.admTempTitle}</b>
          <span className="block text-preview text-muted">{t.admTempFor.replace('{name}', name)} · {t.admTempOnce}</span>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <code dir="ltr" className="flex-1 min-w-[12rem] select-all rounded-xl bg-card border border-line px-4 py-3 text-[1.125rem] font-mono font-semibold tracking-[0.12em] text-ink text-center">{password}</code>
        <button type="button" className="btn !py-3 px-5" onClick={copy} aria-live="polite">
          <span className="inline-flex items-center gap-2"><Icon name={copied ? 'check' : 'copy'} className="w-4.5 h-4.5" />{copied ? t.admCopied : t.admCopy}</span>
        </button>
      </div>
      <p className="text-body text-ink flex items-start gap-1.5"><Icon name="shield" className="w-4 h-4 shrink-0 mt-0.5 text-gold-dark" />{t.admTempNote}</p>
      <div className="flex justify-end"><button type="button" className="btn btn-ghost !py-1.5" onClick={onClose}>{t.admDone}</button></div>
    </div>
  );
}
