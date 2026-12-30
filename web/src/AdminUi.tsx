// The admin screens' own building blocks: a page header, a titled panel, a stat tile, a quiet empty line,
// and the lock screen's six-box PIN and code entry. Before these, every section drew its own card and
// heading inline (each slightly different), so the panel read as fourteen screens from different apps.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { Icon, type IconName } from './icons';
import { useI18n } from './i18n';
import { Spinner } from './States';

/** The top of every section: an icon tile, the section's name and one line on what it is for. */
export function PageHead({ icon, title, note, aside }: { icon: IconName; title: string; note?: string; aside?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start gap-4 pb-5 border-b border-line">
      <span className="w-11 h-11 shrink-0 rounded-2xl bg-green-soft text-green flex items-center justify-center" aria-hidden>
        <Icon name={icon} className="w-6 h-6" />
      </span>
      <div className="min-w-0 flex-1">
        <h1 className="text-panel font-semibold text-ink leading-tight">{title}</h1>
        {note && <p className="mt-1 text-preview text-muted">{note}</p>}
      </div>
      {aside && <div className="shrink-0 flex items-center gap-2">{aside}</div>}
    </header>
  );
}

/** A titled card. The header row carries the title, an optional hint under it, and actions at the end. */
export function Panel({ title, note, actions, children, className = '', flush = false, testId }:
  { title?: ReactNode; note?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string;
    /** The body is a list that draws its own row padding (rows run edge to edge, divided by lines). */
    flush?: boolean; testId?: string }) {
  return (
    <section className={`card overflow-hidden ${className}`} data-testid={testId}>
      {(title || actions) && (
        <div className={`flex flex-wrap items-start gap-3 px-4 sm:px-5 pt-4 ${flush ? 'pb-3 border-b border-line' : 'pb-1'}`}>
          <div className="min-w-0 flex-1">
            {title && <h2 className="text-header font-semibold text-ink">{title}</h2>}
            {note && <p className="mt-0.5 text-preview text-muted">{note}</p>}
          </div>
          {actions && <div className="shrink-0 flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children !== undefined && <div className={flush ? '' : 'px-4 sm:px-5 pt-3 pb-4 space-y-3'}>{children}</div>}
    </section>
  );
}

/** One number with its label. Start-aligned and tabular, so a row of them reads like a table. */
export function Stat({ label, value, icon, tone = 'plain', hint }:
  { label: string; value: ReactNode; icon?: IconName; tone?: 'plain' | 'good' | 'warn' | 'bad'; hint?: ReactNode }) {
  const tones = { plain: 'text-ink', good: 'text-green', warn: 'text-warn', bad: 'text-danger' };
  return (
    <div className="card px-4 py-3.5 min-w-0">
      <div className="flex items-center gap-2 text-preview text-muted">
        {icon && <Icon name={icon} className="w-4 h-4 shrink-0" />}
        <span className="truncate">{label}</span>
      </div>
      <div className={`mt-1.5 text-[1.5rem] leading-8 font-semibold tabular-nums truncate ${tones[tone]}`}><bdi dir="ltr">{value}</bdi></div>
      {hint && <div className="mt-0.5 text-caption text-muted truncate">{hint}</div>}
    </div>
  );
}

/** The quiet "nothing here" line inside a panel or list: an icon and one sentence, never a blank space. */
export function Empty({ icon = 'info', children, boxed = false }: { icon?: IconName; children: ReactNode; /** Standing alone in a section, it draws its own card. */ boxed?: boolean }) {
  return (
    <div className={`${boxed ? 'card ' : ''}flex flex-col items-center justify-center gap-2 py-8 px-4 text-center text-muted`}>
      <span className="w-10 h-10 rounded-full bg-[var(--color-selected)] flex items-center justify-center" aria-hidden><Icon name={icon} className="w-5 h-5" /></span>
      <p className="text-body">{children}</p>
    </div>
  );
}

/** A short explanatory line with an info mark: the notes that say what a section does or does not show. */
export function Hint({ children }: { children: ReactNode }) {
  return <p className="flex items-start gap-2 text-preview text-muted"><Icon name="info" className="w-4 h-4 shrink-0 mt-0.5" />{children ? <span>{children}</span> : null}</p>;
}

/** The result line after an action: green for done, red for a refusal. */
export function Status({ msg, ok }: { msg: string; ok?: string }) {
  if (!msg) return null;
  const good = ok !== undefined && msg === ok;
  return (
    <p role="status" className={`text-body flex items-center gap-1.5 ${good ? 'text-green' : 'text-muted'}`}>
      {good && <Icon name="check" className="w-4 h-4 shrink-0" />}{msg}
    </p>
  );
}

const LEN = 6;

/** Six boxes drawn over one real input (as on the sign-in code screen), so paste, the numeric keypad and
 *  password managers all work. Digits land in order whatever the page direction; a PIN shows dots unless
 *  the person chose to see it. */
export function DigitBoxes({ value, onChange, label, disabled, invalid, masked, autoFocus = true, id }:
  { value: string; onChange: (v: string) => void; label: string; disabled?: boolean; invalid?: boolean; masked?: boolean; autoFocus?: boolean; id?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);
  const cursor = Math.min(value.length, LEN - 1);
  return (
    <div className={`relative ${invalid ? 'animate-shake' : ''}`} dir="ltr" onClick={() => ref.current?.focus()}>
      <div className="flex justify-center gap-2 sm:gap-2.5" aria-hidden>
        {Array.from({ length: LEN }, (_, i) => {
          const filled = value[i] !== undefined;
          const active = i === cursor && !disabled && value.length < LEN;
          return (
            <div key={i} className={`w-11 h-14 sm:w-12 rounded-xl border-2 flex items-center justify-center text-panel font-bold bg-card text-ink
              transition-[border-color,box-shadow] duration-[var(--dur-fast)] ease-[var(--ease-standard)]
              ${invalid ? 'border-danger' : active ? 'border-green shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-green)_18%,transparent)]'
                : filled ? 'border-green/50' : 'border-line'} ${disabled ? 'opacity-60' : ''}`}>
              {filled && <span className="animate-scale-in">{masked ? <span className="block w-3 h-3 rounded-full bg-ink" /> : value[i]}</span>}
            </div>
          );
        })}
      </div>
      <input ref={ref} id={id} className="absolute inset-0 w-full h-full opacity-0 cursor-text" inputMode="numeric" pattern="[0-9]*"
        autoComplete={masked ? 'new-password' : 'one-time-code'} type="text" maxLength={LEN} aria-label={label} aria-invalid={invalid || undefined}
        value={value} disabled={disabled} onChange={e => onChange(e.target.value.replace(/\D/g, '').slice(0, LEN))} />
    </div>
  );
}

/** Turns on the account's 6-digit PIN right on the admin lock screen: choose it, type it again, done.
 *  The same POST the You > Account screen makes; on success the caller re-checks the lock, so the panel
 *  opens (or moves to the authenticator step) without a reload. */
export function PinSetup({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const [step, setStep] = useState<'new' | 'again' | 'saving' | 'done'>('new');
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [show, setShow] = useState(false);
  const [err, setErr] = useState('');
  const [shake, setShake] = useState(0);
  const fail = (m: string) => { setErr(m); setShake(n => n + 1); };
  useEffect(() => { if (step === 'new' && first.length === LEN) { const id = setTimeout(() => { setErr(''); setStep('again'); }, 180); return () => clearTimeout(id); } return undefined; }, [first, step]);
  async function save(pin: string) {
    if (pin !== first) { fail(t.admPinMismatch); setSecond(''); return; }
    setErr(''); setStep('saving');
    try {
      await api('/me/pin', { body: { pin } });
      setStep('done');
      setTimeout(onDone, 700);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'generic';
      fail(t.errors[code] ?? t.errors.generic);
      setSecond('');
      // A PIN the server refused as malformed means starting over; a lock or a network failure keeps the first entry.
      setStep(code === 'invalid_pin' ? 'new' : 'again');
      if (code === 'invalid_pin') setFirst('');
    }
  }
  useEffect(() => { if (step === 'again' && second.length === LEN) save(second); }, [second]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (step === 'done') return (
    <div role="status" className="flex flex-col items-center gap-3 py-2 animate-scale-in">
      <span className="w-12 h-12 rounded-full bg-green-soft text-green flex items-center justify-center"><Icon name="check" className="w-6 h-6" /></span>
      <p className="text-title font-semibold text-ink">{t.admPinOn}</p>
      <p className="text-preview text-muted flex items-center gap-2"><Spinner />{t.admPinOpening}</p>
    </div>
  );
  const again = step !== 'new';
  return (
    <form className="space-y-5" onSubmit={e => { e.preventDefault(); if (!again && first.length === LEN) setStep('again'); else if (again && second.length === LEN) save(second); }}>
      <ol className="flex items-center justify-center gap-2 text-caption font-medium" aria-label={t.admPinStepOf.replace('{n}', again ? '2' : '1')}>
        {[t.admPinStepChoose, t.admPinStepConfirm].map((label, i) => {
          const on = i === 0 ? true : again, current = i === (again ? 1 : 0);
          return (
            <li key={label} aria-current={current ? 'step' : undefined} className="flex items-center gap-2">
              {i > 0 && <span className={`w-6 h-px ${on ? 'bg-green' : 'bg-line'}`} aria-hidden />}
              <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[0.6875rem] ${on ? 'bg-brand text-white' : 'bg-line text-muted'}`}>
                {i === 0 && again ? <Icon name="check" className="w-3 h-3" /> : i + 1}
              </span>
              <span className={current ? 'text-ink' : 'text-muted'}>{label}</span>
            </li>
          );
        })}
      </ol>
      <div className="space-y-2">
        <label htmlFor="adm-pin" className="block text-center text-body font-medium text-ink">{again ? t.admPinAgainLabel : t.admPinNewLabel}</label>
        <DigitBoxes key={`${again ? 'again' : 'new'}${shake}`} id="adm-pin" label={again ? t.admPinAgainLabel : t.admPinNewLabel} masked={!show}
          value={again ? second : first} onChange={v => { setErr(''); if (again) setSecond(v); else setFirst(v); }}
          disabled={step === 'saving'} invalid={!!err && shake > 0} />
      </div>
      <div className="flex items-center justify-center gap-4 text-preview">
        <button type="button" className="inline-flex items-center gap-1.5 text-muted hover:text-ink rounded-full px-2 py-1" aria-pressed={show} onClick={() => setShow(s => !s)}>
          <Icon name="eye" className="w-4 h-4" />{show ? t.admPinHide : t.admPinShow}
        </button>
        {again && step !== 'saving' && (
          <button type="button" className="inline-flex items-center gap-1.5 text-muted hover:text-ink rounded-full px-2 py-1" onClick={() => { setFirst(''); setSecond(''); setErr(''); setStep('new'); }}>
            <Icon name="undo" className="w-4 h-4" />{t.admPinRestart}
          </button>
        )}
      </div>
      {err && <p role="alert" className="text-body text-danger text-center flex items-center justify-center gap-1.5"><Icon name="alert" className="w-4 h-4 shrink-0" />{err}</p>}
      <button className="btn w-full !py-3" disabled={step === 'saving' || (again ? second.length !== LEN : first.length !== LEN)} aria-busy={step === 'saving' || undefined}>
        <span className="inline-flex items-center justify-center gap-2">{step === 'saving' && <Spinner />}{again ? t.admPinSave : t.admPinNext}</span>
      </button>
      <p className="text-caption text-muted text-center">{t.admPinAlso}</p>
    </form>
  );
}

/** The authenticator step: six boxes, sent as soon as the sixth digit lands. */
export function CodeGate({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function send(c: string) {
    if (busy || c.length !== LEN) return;
    setBusy(true); setErr('');
    try { await api('/admin/security/verify', { body: { code: c } }); onDone(); }
    catch (e) { setErr(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic); setCode(''); }
    finally { setBusy(false); }
  }
  return (
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); send(code); }}>
      <DigitBoxes label={t.secCode} value={code} onChange={v => { setErr(''); setCode(v); if (v.length === LEN) send(v); }} disabled={busy} invalid={!!err} />
      {err && <p role="alert" className="text-body text-danger text-center flex items-center justify-center gap-1.5"><Icon name="alert" className="w-4 h-4 shrink-0" />{err}</p>}
      <button className="btn w-full !py-3" disabled={busy || code.length !== LEN} aria-busy={busy || undefined}>
        <span className="inline-flex items-center justify-center gap-2">{busy && <Spinner />}{t.secVerify}</span>
      </button>
    </form>
  );
}

/** The round initial that leads a person or family row. */
export function Initial({ name, className = 'w-10 h-10' }: { name: string; className?: string }) {
  return <span className={`${className} shrink-0 rounded-full bg-green-soft text-green flex items-center justify-center font-semibold`} aria-hidden>{name.trim().charAt(0) || '·'}</span>;
}

/** A search field with its icon and button, the one way every admin list is searched. */
export function SearchBar({ value, onChange, onSubmit, placeholder, button }:
  { value: string; onChange: (v: string) => void; onSubmit: () => void; placeholder: string; button: string }) {
  return (
    <form role="search" className="flex gap-2" onSubmit={e => { e.preventDefault(); onSubmit(); }}>
      <span className="relative flex-1 min-w-0">
        <Icon name="search" className="w-4.5 h-4.5 text-muted absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
        <input className="field !ps-10" type="search" aria-label={placeholder} placeholder={placeholder} value={value} onChange={e => onChange(e.target.value)} />
      </span>
      <button className="btn shrink-0 px-5">{button}</button>
    </form>
  );
}

/** Label / value pairs laid out as a grid: the facts at the top of a person's or a family's record. */
export function Facts({ items }: { items: Array<[string, ReactNode] | false | null | undefined> }) {
  return (
    <dl className="grid grid-cols-2 lg:grid-cols-3 gap-px rounded-xl overflow-hidden border border-line bg-line">
      {items.filter(Boolean).map(it => { const [k, v] = it as [string, ReactNode]; return (
        <div key={k} className="bg-card px-3 py-2.5 min-w-0">
          <dt className="text-caption text-muted truncate">{k}</dt>
          <dd className="text-body text-ink font-medium truncate">{v}</dd>
        </div>
      ); })}
    </dl>
  );
}
