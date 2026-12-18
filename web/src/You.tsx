import { shareOrCopy } from './share';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type Audience, type Me } from './api';
import { withCountry } from './country';
import { useI18n } from './i18n';
import { isEmail, normalizeEmail } from '../../core/email.ts';
import { useTextSize, type TextSize } from './textsize';
import { useTheme, type Theme } from './theme';
import { useUploadQuality } from './quality';
import { usePref } from './prefs';
import { useInstall } from './install';
import { LangPicker, MachineNote } from './LangPicker';
import { StorageByChat } from './Storage';
import { StarredAll } from './Starred';
import { Sessions } from './Sessions';
import { useChatTheme, WALLPAPERS, BUBBLES } from './chattheme';
import { Icon, type IconName } from './icons';
import { Toggle, BusyButton, Spinner } from './States';
import { PersonAvatar } from './Groups';
import { prepare } from './media';

type Row = 'install' | 'starred' | 'account' | 'privacy' | 'chats' | 'appearance' | 'notifications' | 'devices' | 'encryption' | 'storage' | 'rights' | 'help' | null;


interface SupportCase { id: number; subject: string; status: 'open' | 'answered' | 'closed'; createdAt: string; messages: Array<{ fromStaff: number; body: string; createdAt: string }> }
/** Write to the team and read their answers. Only what you write here is sent: never your chats. */
interface DataReq { id: number; kind: 'export' | 'delete'; status: string; dueAt: string; response: string | null }
function DataRights() {
  const { t } = useI18n();
  const [list, setList] = useState<DataReq[]>([]);
  const [msg, setMsg] = useState('');
  const load = () => api<DataReq[]>('/me/data-requests').then(setList).catch(() => {});
  useEffect(() => { load(); }, []);
  async function ask(kind: 'export' | 'delete') {
    setMsg('');
    try { await api('/me/data-requests', { body: { kind } }); setMsg(t.rightsSent); load(); } catch (e) { setMsg(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic); }
  }
  return (
    <div className="space-y-3">
      <p className="text-muted">{t.rightsNote}</p>
      <div className="flex flex-col gap-2"><button className="btn btn-ghost" onClick={() => ask('export')}>{t.rightsExport}</button><button className="btn btn-ghost text-danger" onClick={() => ask('delete')}>{t.rightsDelete}</button></div>
      {msg && <p role="status" className="text-muted">{msg}</p>}
      <ul className="space-y-1">{list.map(r => <li key={r.id} className="text-body"><b>{t.rightsKind[r.kind]}</b> · {t.rightsStatus[r.status]} {r.status === 'open' && <span className="text-preview text-muted">· {t.rightsDue} <bdi dir="ltr">{r.dueAt.slice(0, 10)}</bdi></span>}{r.response && <span className="block text-preview text-muted">{r.response}</span>}</li>)}</ul>
    </div>
  );
}

function SupportBox() {
  const { t } = useI18n();
  const [cases, setCases] = useState<SupportCase[] | null>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [reply, setReply] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState('');
  const load = () => api<SupportCase[]>('/support').then(setCases).catch(() => setCases([]));
  useEffect(() => { load(); }, []);
  const fail = (e: unknown) => setMsg(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic);
  async function send(e: React.FormEvent) {
    e.preventDefault(); setMsg('');
    try { await api('/support', { body: { subject, body } }); setSubject(''); setBody(''); setMsg(t.supportSent); load(); } catch (err) { fail(err); }
  }
  async function answer(id: number) {
    const text = (reply[id] ?? '').trim(); if (!text) return;
    try { await api(`/support/${id}/reply`, { body: { body: text } }); setReply(r => ({ ...r, [id]: '' })); load(); } catch (err) { fail(err); }
  }
  const title = (k: SupportCase) => k.subject === 'Your report' || k.subject === 'بلاغك' ? t.yourReport : k.subject;
  // WhatsApp's Help: a short line, then rows. "Write to the team" opens its own page; each past conversation is a row
  // (its subject, where it stands and the last word) that opens the thread with a reply box.
  return (
    <div className="space-y-1">
      <p className="text-muted pb-2">{t.helpAbout}</p>
      <PageRow title={t.supportWrite} sub={t.supportPrivacy}>
        <form onSubmit={send} className="pt-3 space-y-2">
          <input className="field" value={subject} maxLength={80} placeholder={t.supportSubject} aria-label={t.supportSubject} onChange={e => setSubject(e.target.value)} />
          <textarea className="field min-h-32" value={body} maxLength={2000} placeholder={t.supportBody} aria-label={t.supportBody} onChange={e => setBody(e.target.value)} />
          <button className="btn w-full" disabled={!subject.trim() || !body.trim()}>{t.supportSend}</button>
          <p className="text-preview text-muted">{t.supportPrivacy}</p>
          {msg && <p role="status" className="text-body text-green">{msg}</p>}
        </form>
      </PageRow>
      {cases?.map(k => {
        const last = k.messages[k.messages.length - 1];
        return (
          <PageRow key={k.id} title={title(k)} sub={`${t.supportStatus[k.status]}${last ? ` · ${last.fromStaff ? t.supportTeam : t.supportYou}: ${last.body}` : ''}`}>
            <div className="pt-3 space-y-3">
              <span className="inline-block text-caption px-2 py-0.5 rounded-full bg-[var(--color-input)] text-muted">{t.supportStatus[k.status]}</span>
              <ul className="space-y-2">{k.messages.map((m, i) => (
                <li key={i} className={`text-body rounded-xl px-3 py-2 ${m.fromStaff ? 'bg-green-soft' : 'bg-card border border-line'}`}>
                  <span className="text-preview text-muted block">{m.fromStaff ? t.supportTeam : t.supportYou}</span>
                  <span className="whitespace-pre-wrap break-words text-ink">{m.body}</span>
                </li>))}
              </ul>
              {k.status !== 'closed' && <div className="flex gap-2"><input className="field" value={reply[k.id] ?? ''} placeholder={t.supportReply} aria-label={t.supportReply} onChange={e => setReply(r => ({ ...r, [k.id]: e.target.value }))} /><button className="btn shrink-0" disabled={!(reply[k.id] ?? '').trim()} onClick={() => answer(k.id)}>{t.supportSend}</button></div>}
              {msg && <p role="status" className="text-body text-green">{msg}</p>}
            </div>
          </PageRow>
        );
      })}
    </div>
  );
}


function InstallHelp() {
  const { t } = useI18n();
  const i = useInstall();
  if (i.installed) return <p className="text-muted">{t.installDone}</p>;
  return (
    <div className="space-y-2">
      <p className="text-muted">{t.installWhy}</p>
      {i.canPrompt && <button className="btn w-full" onClick={() => i.install()}>{t.installButton}</button>}
      {!i.canPrompt && <ol className="text-body space-y-1 list-decimal ms-5">{(i.ios ? t.installStepsIos : t.installStepsOther).map(x => <li key={x}>{x}</li>)}</ol>}
    </div>
  );
}

/** "You": the settings page, grouped the way WhatsApp users expect, with Tamtim's own additions where they belong. */
/** Two-step verification: a 6-digit PIN asked after the SMS code, so a stolen SIM or a leaked code alone is not enough. */
function TwoStep({ has, onDone }: { has: boolean; onDone: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<null | 'set' | 'change' | 'remove'>(null);
  const [pin, setPin] = useState('');
  // A new PIN is typed twice (T2/T39): the second box appears once the first is complete, and Save stays off
  // until they match — a PIN typed wrong once locks an account out of its own two-step.
  const [again, setAgain] = useState('');
  const [current, setCurrent] = useState('');
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 6);
  const fail = (e: unknown) => setError(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setError(''); setMsg('');
    try {
      if (open === 'remove') await api('/me/pin/remove', { body: { pin: current } });
      else await api('/me/pin', { body: { pin, ...(open === 'change' ? { current } : {}) } });
      setMsg(open === 'remove' ? t.pinRemoved : t.pinSaved); setOpen(null); setPin(''); setAgain(''); setCurrent(''); onDone();
    } catch (err) { fail(err); }
  }
  return (
    <div className="space-y-2">
      <b className="sr-only">{t.twoStep}</b>
      <p className="text-body text-muted">{has ? t.twoStepOn : t.twoStepOff}</p>
      {msg && <p role="status" className="text-body text-green">{msg}</p>}
      {!open && (has
        ? <div className="flex gap-2"><button className="btn btn-ghost flex-1" onClick={() => setOpen('change')}>{t.pinChange}</button><button className="btn btn-ghost flex-1" onClick={() => setOpen('remove')}>{t.pinTurnOff}</button></div>
        : <button className="btn btn-ghost w-full" onClick={() => setOpen('set')}>{t.pinTurnOn}</button>)}
      {open && (
        <form onSubmit={save} className="space-y-2">
          {(open === 'change' || open === 'remove') && <input className="field text-center tracking-[0.4em]" dir="ltr" type="password" inputMode="numeric" required maxLength={6} placeholder={t.pinCurrent} aria-label={t.pinCurrent} value={current} onChange={e => setCurrent(digits(e.target.value))} />}
          {open !== 'remove' && <input className="field text-center tracking-[0.4em]" dir="ltr" type="password" inputMode="numeric" required minLength={6} maxLength={6} placeholder={t.pinNew} aria-label={t.pinNew} value={pin} onChange={e => setPin(digits(e.target.value))} />}
          {open !== 'remove' && pin.length === 6 && (
            <input className="field text-center tracking-[0.4em]" dir="ltr" type="password" inputMode="numeric" required minLength={6} maxLength={6} autoFocus
              placeholder={t.pinAgain} aria-label={t.pinAgain} value={again} onChange={e => setAgain(digits(e.target.value))} />
          )}
          {open !== 'remove' && again.length === 6 && again !== pin && <p role="alert" className="text-body text-danger">{t.pinMismatch}</p>}
          {error && <p role="alert" className="text-body text-danger">{error}</p>}
          <div className="flex gap-2"><button className="btn flex-1" disabled={open !== 'remove' && (pin.length !== 6 || again !== pin)}>{t.save}</button><button type="button" className="btn btn-ghost" onClick={() => { setAgain(''); setOpen(null); setError(''); setPin(''); setCurrent(''); }}>{t.cancel}</button></div>
        </form>
      )}
    </div>
  );
}


/** Change the number: a code goes to the NEW number; the account, circles and history stay. */
/** The optional email address.
 *
 *  Validated with the same rule the server uses, so the form never accepts something the
 *  save then refuses. An empty value clears it: someone who no longer wants us holding an
 *  address should not have to ask for it to go. */
function EmailField({ me, onDone }: { me: Me; onDone: () => void }) {
  const { t } = useI18n();
  const [value, setValue] = useState(me.email ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const changed = normalizeEmail(value) !== (me.email ?? '');
  const bad = !isEmail(value);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(''); setMsg('');
    if (bad) { setError(t.errors.bad_email); return; }
    setBusy(true);
    try {
      const clean = normalizeEmail(value);
      await api('/me', { method: 'PATCH', body: { email: clean } });
      // Show what was actually kept. Leaving the typed casing on screen told the person
      // we hold "Rizwan@Example.COM" when the row says rizwan@example.com.
      setValue(clean);
      setMsg(clean ? t.emailSaved : t.emailCleared);
      onDone();
    } catch (err) {
      setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic);
    } finally { setBusy(false); }
  }

  return (
    <form onSubmit={save} className="space-y-2">
      <label className="block">
        <span className="sr-only">{t.yourEmail}</span>
        <input className="field" type="email" dir="ltr" inputMode="email" autoComplete="email" maxLength={254}
          placeholder="name@example.com" value={value}
          aria-invalid={value.length > 0 && bad} aria-describedby="email-note"
          onChange={e => { setValue(e.target.value); setError(''); setMsg(''); }} />
      </label>
      <p id="email-note" className="text-muted text-body">{t.emailNote}</p>
      {error && <p role="alert" className="text-body text-danger">{error}</p>}
      {msg && <p role="status" className="text-body text-green">{msg}</p>}
      <BusyButton busy={busy} className="btn w-full" disabled={!changed || bad}>{t.emailSave}</BusyButton>
    </form>
  );
}

function ChangeNumber({ onDone }: { onDone: () => void }) {
  const { t, lang } = useI18n();
  const [step, setStep] = useState<'idle' | 'code'>('idle');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [dev, setDev] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const fail = (e: unknown) => setError(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic);
  async function request(e: React.FormEvent) {
    e.preventDefault(); setError('');
    try { const r = await api<{ devCode?: string }>('/me/phone/request', { body: { phone: withCountry(phone, lang), lang } }); setDev(r.devCode ?? ''); setStep('code'); } catch (err) { fail(err); }
  }
  async function confirm(e: React.FormEvent) {
    e.preventDefault(); setError('');
    try { await api('/me/phone/confirm', { body: { phone: phone.trim(), code: code.trim() } }); setDone(true); setStep('idle'); setPhone(''); setCode(''); onDone(); } catch (err) { fail(err); }
  }
  return (
    <div className="space-y-2">
      <b className="sr-only">{t.changeMyNumber}</b>
      {done && <p role="status" className="text-body text-green">{t.numberChanged}</p>}
      {step === 'idle' ? (
        <form onSubmit={request} className="flex gap-2">
          <input className="field" dir="ltr" inputMode="tel" required placeholder="+971 50 000 0000" aria-label={t.newNumber} value={phone} onChange={e => setPhone(e.target.value)} />
          <button className="btn shrink-0">{t.sendNewCode}</button>
        </form>
      ) : (
        <form onSubmit={confirm} className="space-y-2">
          <p className="text-body text-muted">{t.codeSentTo} <span dir="ltr">{phone}</span></p>
          <input className="field" dir="ltr" inputMode="numeric" autoFocus required maxLength={6} placeholder="••••••" aria-label={t.verificationCode} value={code} onChange={e => setCode(e.target.value)} />
          {dev && <p className="text-preview text-muted">{t.devCodeHint}: <span dir="ltr">{dev}</span></p>}
          <div className="flex gap-2"><button className="btn flex-1">{t.confirmNumber}</button><button type="button" className="btn btn-ghost" onClick={() => { setStep('idle'); setCode(''); setError(''); }}>{t.back}</button></div>
        </form>
      )}
      {error && <p role="alert" className="text-body text-danger">{error}</p>}
      <p className="text-preview text-muted">{t.changeNumberNote}</p>
    </div>
  );
}


/** A tiny chat that shows what a wallpaper or a bubble colour looks like, like WhatsApp's theme thumbnails. */
function MiniChat({ wall, bubble, selected }: { wall: string; bubble: string; selected: boolean }) {
  const colour = BUBBLES.find(([k]) => k === bubble)?.[1];
  return (
    <span aria-hidden className={`wall-${wall} flex flex-col justify-center gap-2 w-16 h-24 p-2 rounded-xl overflow-hidden bg-paper border-2 ${selected ? 'border-green' : 'border-line'}`}>
      <span className="block h-5 w-9 rounded-lg self-end" style={{ background: '#fff', border: '1px solid #e6e1d6' }} />
      <span className="block h-5 w-9 rounded-lg self-start" style={colour ? { background: colour } : { background: '#d9f2d6', border: '1px solid #bfe3bb' }} />
      <span className="block h-5 w-7 rounded-lg self-end" style={{ background: '#fff', border: '1px solid #e6e1d6' }} />
    </span>
  );
}

import { EncryptionPanel } from './E2eeUi';
import { useE2ee } from './e2ee';
/** The keyboard shortcuts of the chat list, written down where they can be found (they are useless if nobody knows them). */
function Shortcuts() {
  const { t } = useI18n();
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? '⌘' : 'Ctrl', alt = mac ? '⌥' : 'Alt';
  const keys: Array<[string, string]> = [
    [`${mod} K`, t.keys.search], [`${mod} ${alt} N`, t.keys.newChat], [`${mod} ${alt} M`, t.keys.mute],
    [`${mod} ${alt} E`, t.keys.archive], [`${mod} ${alt} P`, t.keys.pin], [`${mod} ${alt} U`, t.keys.unread],
  ];
  return (
    <div className="pt-2">
      <p className="font-bold">{t.keys.title}</p>
      <p className="text-muted">{t.keys.note}</p>
      <ul className="mt-1 space-y-1">
        {keys.map(([k, label]) => (
          <li key={k} className="flex items-center gap-2">
            <kbd className="inline-flex items-center h-6 px-1.5 rounded-md border border-line bg-paper text-caption text-muted font-sans shrink-0" dir="ltr">{k}</kbd>
            <span className="text-muted">{label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One privacy question with the same three answers everywhere: everyone, my family, nobody. */
function AudiencePick({ me, field, title, ask, note, onChanged }: { me: Me; field: 'last_seen_privacy' | 'photo_privacy' | 'about_privacy' | 'group_add_privacy'; title: string; ask?: string; note?: string; onChanged: () => void }) {
  const { t } = useI18n();
  const [value, setValue] = useState<Audience>(me[field] ?? 'everyone');
  async function save(next: Audience) {
    const before = value; setValue(next);
    try { await api('/me', { method: 'PATCH', body: { [field]: next } }); onChanged(); } catch { setValue(before); }
  }
  const options = ([['everyone', t.lastSeenEveryone], ['family', t.lastSeenFamily], ['nobody', t.lastSeenNobody]] as const);
  return <ChoiceRow title={title} ask={ask} note={note} value={value} options={options} onPick={k => { void save(k as Audience); }} />;
}

/** A settings page laid over the pane: its own header with a back arrow; Esc goes back. */
function SubPage({ title, onBack, children }: { title: string; onBack: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); onBack(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onBack]);
  return (
    <div role="dialog" aria-label={title} className="absolute inset-0 z-20 flex flex-col bg-paper animate-slide-in [--slide-from:-0.75rem]">
      <SubHead title={title} onBack={onBack} />
      <div className="flex-1 min-h-0 overflow-y-auto px-6 pb-8 text-body">{children}</div>
    </div>
  );
}

/** A row that opens a page of its own (wallpaper, shortcuts): its name, an optional line under it, a chevron. */
function PageRow({ title, sub, children }: { title: string; sub?: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="wa-choice-row">
        <span className="min-w-0 flex-1">
          <span className="block text-body text-ink">{title}</span>
          {sub && <span className="block truncate text-preview text-muted">{sub}</span>}
        </span>
        <Icon name="chevron" className="w-4 h-4 text-muted shrink-0 -rotate-90 rtl:rotate-90" />
      </button>
      {open && <SubPage title={title} onBack={() => setOpen(false)}>{children}</SubPage>}
    </>
  );
}

/** WhatsApp's choice: a row with the current value under its name; it opens a page of radio buttons. */
function ChoiceRow<K extends string>({ title, ask, note, value, options, onPick }: { title: string; ask?: string; note?: string; value: K; options: ReadonlyArray<readonly [K, string]>; onPick: (k: K) => void }) {
  const [choosing, setChoosing] = useState(false);
  const current = options.find(([k]) => k === value)?.[1] ?? '';
  return (
    <>
      <button type="button" onClick={() => setChoosing(true)} className="wa-choice-row">
        <span className="min-w-0 flex-1">
          <span className="block text-body text-ink">{title}</span>
          <span className="block truncate text-preview text-muted">{current}</span>
        </span>
        <Icon name="chevron" className="w-4 h-4 text-muted shrink-0 -rotate-90 rtl:rotate-90" />
      </button>
      {choosing && (
        <SubPage title={title} onBack={() => setChoosing(false)}>
          {/* The question, not the page title again ("Profile photo" over "Profile photo"). */}
          {ask && <p className="ps-2 pt-3 pb-4 text-preview font-medium text-muted">{ask}</p>}
          <ul role="radiogroup" aria-label={title} className="-mx-2">
            {options.map(([k, label]) => (
              <li key={k}>
                <button type="button" role="radio" aria-checked={value === k} onClick={() => onPick(k)}
                  className="w-full h-14 px-4 rounded-xl flex items-center gap-5 text-start hover:bg-[var(--color-selected)] transition-colors duration-[var(--dur-instant)]">
                  <span aria-hidden className={`w-5 h-5 shrink-0 rounded-full border-2 flex items-center justify-center ${value === k ? 'border-[var(--color-brand)]' : 'border-[var(--color-muted)]'}`}>
                    {value === k && <span className="w-2.5 h-2.5 rounded-full bg-[var(--color-brand)]" />}
                  </span>
                  <span className="text-body text-ink">{label}</span>
                </button>
              </li>
            ))}
          </ul>
          {note && <p className="ps-2 pt-4 text-preview text-muted">{note}</p>}
        </SubPage>
      )}
    </>
  );
}

/** The header of a settings page: a back arrow and its name, as each WhatsApp settings page has. */
function SubHead({ title, onBack }: { title: string; onBack: () => void }) {
  const { t } = useI18n();
  return (
    <div className="h-[60px] shrink-0 px-4 flex items-center gap-5">
      <button type="button" onClick={onBack} aria-label={t.back} title={t.back}
        className="w-9 h-9 shrink-0 rounded-full text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
        <Icon name="arrow-start" className="w-5 h-5" />
      </button>
      <h1 className="min-w-0 flex-1 truncate text-title font-medium text-ink">{title}</h1>
    </div>
  );
}

export function You({ me, start, onLogout, onDeleteAccount, onAdmin, onSealed, onChanged, onBack }: {
  me: Me; /** A page to open straight away (#/you/account). */ start?: Row; onLogout: () => void; onDeleteAccount: () => void; onAdmin: () => void; onSealed: () => void; onChanged: () => void;
  /** Set when this page is in the list's pane, where the list it replaced needs a way back. */
  onBack?: () => void;
}) {
  const { t, lang, setLang } = useI18n();
  const { on: e2eeOn } = useE2ee();
  const [open, setOpen] = useState<Row>(start ?? null);
  useEffect(() => { if (start) setOpen(start); }, [start]);
  const [size, setSize] = useTextSize();
  const [theme, setTheme] = useTheme();
  const chat = useChatTheme();
  const [quality, setQuality] = useUploadQuality();
  const [sound, setSound] = usePref('sound');
  const [motion, setMotion] = usePref('motion');
  const [saver, setSaver] = usePref('saver');
  // Link previews are an account setting (plan §15): this device answers at once, and the server is told, so the
  // choice follows the person to their phone and the server stops fetching the pages they link to.
  const [previews, setPreviews] = usePref('previews');
  useEffect(() => { if (me.link_previews !== undefined) setPreviews(me.link_previews === 1); }, [me.link_previews]);   // eslint-disable-line react-hooks/exhaustive-deps
  async function savePreviews(on: boolean) {
    setPreviews(on);
    try { await api('/me', { method: 'PATCH', body: { link_previews: on } }); onChanged(); } catch { setPreviews(!on); }
  }
  const [voiceNext, setVoiceNext] = usePref('voiceNext');
  const themes: Array<[Theme, string]> = [['system', t.themeSystem], ['light', t.themeLight], ['dark', t.themeDark]];
  const [receipts, setReceipts] = useState(me.read_receipts === 1);
  const [copied, setCopied] = useState<false | 'copied' | 'failed'>(false);   // the invite row's answer: copied, or the browser refused even that
  const [push, setPush] = useState<'unsupported' | 'denied' | 'off' | 'on'>('off');
  const [pushMsg, setPushMsg] = useState('');
  const [preview, setPreview] = useState(me.push_preview === 1);
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return setPush('unsupported');
    if (Notification.permission === 'denied') return setPush('denied');
    navigator.serviceWorker.ready.then(r => r.pushManager.getSubscription()).then(sub => setPush(sub ? 'on' : 'off')).catch(() => {});
  }, []);
  const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), c => c.charCodeAt(0));
  async function enablePush() {
    setPushMsg('');
    try {
      if ((await Notification.requestPermission()) !== 'granted') return setPush('denied');
      const reg = await navigator.serviceWorker.ready;
      const { key } = await api<{ key: string }>('/push/key');
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) });
      await api('/push/subscribe', { body: sub.toJSON() });
      setPush('on');
    } catch { setPushMsg(t.pushFailed); }
  }
  async function disablePush() {
    try {
      const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
      if (sub) { await api('/push/subscribe', { method: 'DELETE', body: { endpoint: sub.endpoint } }); await sub.unsubscribe(); }
      setPush('off');
    } catch { setPushMsg(t.pushFailed); }
  }
  async function setPreviewOn(on: boolean) {
    setPreview(on);
    try { await api('/me', { method: 'PATCH', body: { push_preview: on } }); onChanged(); } catch { setPreview(!on); }
  }
  const [deleted, setDeleted] = useState<Array<{ id: number; name: string; daysLeft: number }>>([]);
  const loadDeleted = () => api<Array<{ id: number; name: string; daysLeft: number }>>('/me/deleted-circles').then(setDeleted).catch(() => {});
  useEffect(() => { loadDeleted(); }, []);

  const [keepArchived, setKeepArchived] = useState(me.keep_archived !== 0);
  async function saveKeepArchived(on: boolean) {
    setKeepArchived(on);
    try { await api('/me', { method: 'PATCH', body: { keep_archived: on } }); onChanged(); } catch { setKeepArchived(!on); }
  }
  async function setReceiptsOn(on: boolean) {
    setReceipts(on);
    try { await api('/me', { method: 'PATCH', body: { read_receipts: on } }); onChanged(); } catch { setReceipts(!on); }
  }
  const saveLang = (next: string) => { api('/me', { method: 'PATCH', body: { lang: next } }).catch(() => {}); };
  async function invite() {
    const text = `${t.inviteText}${location.origin}`;
    const r = await shareOrCopy(text);
    if (r === 'copied' || r === 'failed') { setCopied(r); setTimeout(() => setCopied(false), 2500); }
  }

  // WhatsApp Web's Settings list: plain rows (a 24px icon in the text colour, the name, a quiet line under it), no cards,
  // no dividers, no chevrons, and a search box over them. A row opens its settings in place, under it.
  const [find, setFind] = useState('');
  const needle = find.trim().toLowerCase();
  const subs: Partial<Record<Exclude<Row, null>, string>> = {
    account: t.subAccount, privacy: t.subPrivacy, chats: t.subChats, notifications: t.subNotifications,
    devices: t.subDevices, storage: t.subStorage, help: t.subHelp,
    encryption: t.subEncryption, install: t.subInstall, rights: t.subRights,
  };
  // What each page holds, so the search finds a setting by its own name ("blocked", "wallpaper", "last seen"), as WhatsApp's does.
  const str = (...v: unknown[]) => v.flat().filter((x): x is string => typeof x === 'string');
  const terms: Partial<Record<Exclude<Row, null>, string[]>> = {
    account: str(t.twoStep, t.changeMyNumber, t.yourEmail, t.exportData, t.deleteAccount),
    privacy: str(t.lastSeenTitle, t.privPhoto, t.privAbout, t.privGroups, t.readReceipts, t.blockedContacts),
    chats: str(t.themeLabel, t.chatWallpaper, t.chatBubble, t.textSize, t.languageTitle, t.animations, t.dataSaver, t.linkPreviews, t.uploadQuality, t.keepArchived, t.keys.title, t.voiceNext.label),
    notifications: str(t.inAppSound, t.pushPreview, t.pushEnable),
    encryption: str(t.e2ee.devicesTitle),
  };
  // A row opens its own page, as in WhatsApp Web: "← Privacy" and the settings under it. Starred messages opens the Starred panel.
  let page: { label: string; body: React.ReactNode } | null = null;
  const row = (k: Exclude<Row, null>, icon: IconName, label: string, body: React.ReactNode) => {
    if (open === k) page = { label, body };
    if (needle && !`${label} ${subs[k] ?? ''} ${(terms[k] ?? []).join(' ')}`.toLowerCase().includes(needle)) return null;
    return (
      <li key={k}>
        <button className="wa-set-row"
          onClick={() => { if (k === 'starred') window.dispatchEvent(new CustomEvent('thikra:panel', { detail: 'starred' })); else { setOpen(k); setFind(''); } }}>
          <Icon name={icon} className="w-6 h-6 shrink-0 text-muted" />
          <span className="min-w-0 flex-1">
            <span className="block text-title text-ink">{label}</span>
            {subs[k] && <span className="block truncate text-preview text-muted">{subs[k]}</span>}
          </span>
        </button>
      </li>
    );
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) { e.preventDefault(); setOpen(null); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const sizes: Array<[TextSize, string]> = [['normal', 'A'], ['large', 'A+'], ['xlarge', 'A++']];

  const list = (
      <ul className="-mx-4">
        {row('starred', 'star', t.rowStarred, <StarredAll />)}
        {row('account', 'key', t.rowAccount, (
          <>
            {/* WhatsApp's Account page: a list of rows, each opening its own page, and "Delete account" as a red row at the end. */}
            <PageRow title={t.twoStep} sub={me.has_pin ? t.secOn : t.secOff}><div className="pt-3"><TwoStep has={!!me.has_pin} onDone={onChanged} /></div></PageRow>
            <PageRow title={t.changeMyNumber} sub={<bdi dir="ltr">{me.phone}</bdi>}><div className="pt-3"><ChangeNumber onDone={onChanged} /></div></PageRow>
            <PageRow title={t.yourEmail} sub={me.email ? <bdi dir="ltr">{me.email}</bdi> : undefined}><div className="pt-3"><EmailField me={me} onDone={onChanged} /></div></PageRow>
            <PageRow title={t.exportData}>
              <div className="pt-3 space-y-3">
                <p className="text-body text-muted">{t.exportNote}</p>
                <a className="btn block text-center" href="/api/me/export" download>{t.exportData}</a>
              </div>
            </PageRow>
            <button className="danger-row -mx-4 !w-[calc(100%+2rem)] mt-2" onClick={onDeleteAccount}><Icon name="trash" className="w-5 h-5 shrink-0" />{t.deleteAccount}</button>
          </>
        ))}
        {row('privacy', 'lock', t.rowPrivacy, (
          <>
            <AudiencePick me={me} field="last_seen_privacy" title={t.lastSeenTitle} ask={t.askLastSeen} note={t.lastSeenNote} onChanged={onChanged} />
            <AudiencePick me={me} field="photo_privacy" title={t.privPhoto} ask={t.askPhoto} onChanged={onChanged} />
            <AudiencePick me={me} field="about_privacy" title={t.privAbout} ask={t.askAbout} onChanged={onChanged} />
            <AudiencePick me={me} field="group_add_privacy" title={t.privGroups} ask={t.askGroups} note={t.privGroupsNote} onChanged={onChanged} />
            {/* WhatsApp's order: who sees what, then read receipts, then the blocked list. */}
            <Toggle checked={receipts} onChange={setReceiptsOn} label={t.readReceipts} note={t.readReceiptsNote} />
            <BlockedRow />
          </>
        ))}
        {row('chats', 'chats', t.rowChats, (
          <>
            {/* WhatsApp's order: how chats look (theme, wallpaper, colours, text, language), then how they behave, archived last. */}
            <ChoiceRow title={t.themeLabel} value={theme} options={themes} onPick={setTheme} />
            <PageRow title={t.chatWallpaper} sub={t.wallpapers[chat.wall]}>
              <div role="group" aria-label={t.chatWallpaper} className="pt-3 grid grid-cols-3 gap-3">
                {WALLPAPERS.map(w => (
                  <button key={w} type="button" aria-pressed={chat.wall === w} onClick={() => chat.setWall(w)} className="flex flex-col items-center gap-1">
                    <MiniChat wall={w} bubble={chat.bubble} selected={chat.wall === w} />
                    <span className={`text-preview ${chat.wall === w ? 'text-green font-bold' : 'text-muted'}`}>{t.wallpapers[w]}</span>
                  </button>
                ))}
              </div>
            </PageRow>
            <PageRow title={t.chatBubble} sub={t.bubbleNames[chat.bubble]}>
              <div role="group" aria-label={t.chatBubble} className="pt-3 grid grid-cols-3 gap-3">
                {BUBBLES.map(([k]) => (
                  <button key={k} type="button" aria-pressed={chat.bubble === k} onClick={() => chat.setBubble(k)} className="flex flex-col items-center gap-1">
                    <MiniChat wall={chat.wall} bubble={k} selected={chat.bubble === k} />
                    <span className={`text-preview ${chat.bubble === k ? 'text-green font-bold' : 'text-muted'}`}>{t.bubbleNames[k]}</span>
                  </button>
                ))}
              </div>
            </PageRow>
            <ChoiceRow title={t.textSize} value={size} options={sizes.map(([k]) => [k, t.textSizes[k]] as const)} onPick={setSize} />
            <div className="flex items-center gap-2 py-2"><span className="flex-1 text-body text-ink">{t.languageTitle}</span><LangPicker onPick={saveLang} /></div>
            <MachineNote />
            <ChoiceRow title={t.uploadQuality} note={t.uploadQualityNote} value={quality} options={(['standard', 'original'] as const).map(k => [k, t.qualityNames[k]] as const)} onPick={setQuality} />
            <PageRow title={t.keys.title}><div className="pt-3"><Shortcuts /></div></PageRow>
            <Toggle checked={motion} onChange={setMotion} label={t.animations} note={t.animationsNote} />
            <Toggle checked={saver} onChange={setSaver} label={t.dataSaver} note={t.dataSaverNote} />
            <Toggle checked={previews} onChange={savePreviews} label={t.linkPreviews} note={t.linkPreviewsNote} />
            <Toggle checked={voiceNext} onChange={setVoiceNext} label={t.voiceNext.label} note={t.voiceNext.note} />
            <div className="pt-2 border-t border-line"><Toggle checked={keepArchived} onChange={saveKeepArchived} label={t.keepArchived} note={t.keepArchivedNote} /></div>
            <p className="text-preview text-muted">{t.chatsNote}</p>
          </>
        ))}
        {row('notifications', 'bell', t.rowNotifications, (
          <>
            <Toggle checked={sound} onChange={setSound} label={t.inAppSound} note={t.inAppSoundNote} />
            {push === 'unsupported' && <p className="text-muted">{t.pushUnsupported}</p>}
            {push === 'denied' && <p className="text-muted">{t.pushDenied}</p>}
            {push === 'off' && <button className="btn" onClick={enablePush}>{t.pushEnable}</button>}
            {push === 'on' && (<><p className="text-green inline-flex items-center gap-1.5"><Icon name="check" className="w-4 h-4" />{t.pushOn}</p><button className="btn btn-ghost" onClick={disablePush}>{t.pushDisable}</button></>)}
            {pushMsg && <p role="alert" className="text-danger">{pushMsg}</p>}
            <div className="pt-2"><Toggle checked={preview} onChange={setPreviewOn} label={t.pushPreview} note={t.pushPreviewNote} /></div>
            <p className="text-muted">{t.notificationsSoon}</p>
          </>
        ))}
        {row('devices', 'laptop', t.sess.title, <Sessions />)}
        {e2eeOn && row('encryption', 'shield', t.e2ee.devicesTitle, <EncryptionPanel page me={me} />)}   {/* encryption switched off: nothing to show */}
        {row('storage', 'storage', t.rowStorage, <StorageByChat />)}
        {row('install', 'phone', t.rowInstall, <InstallHelp />)}
        {row('rights', 'doc', t.rowRights, <DataRights />)}
        {row('help', 'help', t.rowHelp, <SupportBox />)}
      </ul>
  );
  if (page) {
    const pg = page as { label: string; body: React.ReactNode };
    return (
      <div className="-mx-4 -my-4 min-h-full flex flex-col animate-slide-in [--slide-from:-0.75rem]">
        <SubHead title={pg.label} onBack={() => setOpen(null)} />
        <div className="settings-page px-6 pt-1 pb-8 space-y-3 text-body">{pg.body}</div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        {onBack && (
          <button type="button" onClick={onBack} aria-label={t.back}
            className="w-9 h-9 -ms-1 shrink-0 rounded-full text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
            <Icon name="arrow-start" className="w-5 h-5" />
          </button>
        )}
        <h1 className="text-panel font-semibold text-ink">{t.youTitle}</h1>
      </div>
      <label className="flex items-center gap-2.5 h-10 px-4 rounded-full bg-[var(--color-input)] border border-transparent focus-within:border-green">
        <Icon name="search" className="w-5 h-5 text-muted shrink-0" />
        <input type="search" value={find} placeholder={t.searchSettings} aria-label={t.searchSettings} spellCheck={false} autoComplete="off"
          onChange={e => setFind(e.target.value)} className="bare-input flex-1 min-w-0 bg-transparent text-body text-ink placeholder:text-muted" />
      </label>
      {!needle && <ProfileHead me={me} onChanged={onChanged} />}
      <MachineNote />

      {list}

      {deleted.length > 0 && !needle && (
        <section className="card p-3 space-y-2">
          <h3 className="font-bold">{t.recentlyDeleted}</h3>
          <ul className="divide-y divide-line">
            {deleted.map(d => (
              <li key={d.id} className="py-2 flex items-center gap-3">
                <span className="flex-1 min-w-0"><b className="block truncate">{d.name}</b><span className="text-preview text-muted">{d.daysLeft} {t.daysLeftWord}</span></span>
                <button className="btn !py-1 text-body" onClick={async () => { await api(`/circles/${d.id}/restore`, { method: 'POST', body: {} }); loadDeleted(); }}>{t.restore}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!needle && <>
      <ul className="-mx-4">
        <li><button className="wa-set-row" onClick={invite}>
          <Icon name="heart" className="w-6 h-6 shrink-0 text-muted" /><span className="min-w-0 flex-1"><span className="block text-title text-ink">{t.rowInvite}</span><span className="block truncate text-preview text-muted">{t.subInvite}</span></span>{copied && <span role="status" className={`text-preview ${copied === 'copied' ? 'text-green' : 'text-danger'}`}>{copied === 'copied' ? t.inviteCopied : t.errors.generic}</span>}
        </button></li>
        <li><button className="wa-set-row" onClick={onSealed}><Icon name="envelope" className="w-6 h-6 shrink-0 text-muted" /><span className="min-w-0 flex-1"><span className="block text-title text-ink">{t.rowSealed}</span><span className="block truncate text-preview text-muted">{t.subSealed}</span></span></button></li>
        {me.is_admin ? <li><button className="wa-set-row" onClick={onAdmin}><Icon name="tools" className="w-6 h-6 shrink-0 text-muted" /><span className="min-w-0 flex-1"><span className="block text-title text-ink">{t.rowAdmin}</span><span className="block truncate text-preview text-muted">{t.subAdmin}</span></span></button></li> : null}
      </ul>

      </>}

      {/* WhatsApp ends its settings with "Log out" as a red row, not a button. */}
      <button className="danger-row -mx-4 !w-[calc(100%+2rem)]" onClick={onLogout}><Icon name="arrow-out" className="w-6 h-6 shrink-0 rtl:-scale-x-100" />{t.logout}</button>
    </div>
  );
}


/** Your face and name at the top of You: tap the camera to set a profile picture (the same one the phone app sets),
 *  which the people you share a chat with see beside your messages. */
/** The longest "about" line, as the server counts it (characters as a person sees them, so an emoji is one). */
const ABOUT_MAX = 140;
/**
 * AUTH-01's optional bio: one short line under your name, seen by the people you share a chat with. Tap it to edit; an empty
 * line removes it. Enter saves, Escape puts it back as it was.
 */
function AboutLine({ me, onChanged }: { me: Me; onChanged: () => void }) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(me.about ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const used = [...value.trim()].length;
  const open = () => { setValue(me.about ?? ''); setError(''); setMsg(''); setEditing(true); };
  async function save(e?: React.FormEvent) {
    e?.preventDefault();
    if (used > ABOUT_MAX) return;
    setBusy(true); setError('');
    try {
      const r = await api<Me>('/me', { method: 'PATCH', body: { about: value } });
      setEditing(false); setMsg(r.about ? t.about.saved : t.about.removed); onChanged();
    } catch (err) { setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
    finally { setBusy(false); }
  }
  if (!editing) return (
    <div className="mt-1">
      <button type="button" onClick={open} data-about-edit
        className={`max-w-full text-start text-body inline-flex items-start gap-1.5 rounded-lg -mx-1 px-1 py-0.5 hover:bg-green-soft ${me.about ? 'text-ink' : 'text-green font-medium'}`}>
        {me.about ? <span className="break-words" dir="auto">{me.about}</span> : <><Icon name="plus" className="w-4 h-4 mt-0.5 shrink-0" />{t.about.label}</>}
        {me.about && <Icon name="pen" className="w-3.5 h-3.5 mt-1 shrink-0 text-muted" />}
      </button>
      {msg && <p role="status" className="text-preview text-green">{msg}</p>}
    </div>
  );
  return (
    <form onSubmit={save} className="mt-2 space-y-1.5">
      <label className="block">
        <span className="block text-preview font-medium text-muted mb-1">{t.about.label}</span>
        <input className="field" dir="auto" autoFocus value={value} maxLength={ABOUT_MAX * 2} placeholder={t.about.placeholder}
          aria-invalid={used > ABOUT_MAX} aria-describedby="about-hint"
          onChange={e => { setValue(e.target.value); setError(''); }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setEditing(false); } }} />
      </label>
      <div className="flex items-center justify-between gap-2 text-preview">
        <span id="about-hint" className="text-muted">{t.about.hint}</span>
        <span className={`tabular-nums shrink-0 ${used > ABOUT_MAX ? 'text-danger font-bold' : 'text-muted'}`} dir="ltr">{used}/{ABOUT_MAX}</span>
      </div>
      {error && <p role="alert" className="text-preview text-danger">{error}</p>}
      <div className="flex gap-2">
        <BusyButton busy={busy} className="btn !py-1.5 flex-1" disabled={used > ABOUT_MAX || value.trim() === (me.about ?? '')}>{t.save}</BusyButton>
        <button type="button" className="btn btn-ghost !py-1.5" onClick={() => setEditing(false)}>{t.cancel}</button>
      </div>
    </form>
  );
}

function ProfileHead({ me, onChanged }: { me: Me; onChanged: () => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [menu, setMenu] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const pick = (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    setBusy(true); setError('');
    prepare(f, 'standard').then(p => { const form = new FormData(); form.append('file', p.file); return api('/me/avatar', { method: 'POST', form }); })
      .then(onChanged)
      .catch(e => setError(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic))
      .finally(() => setBusy(false));
  };
  const remove = () => { setMenu(false); setBusy(true); api('/me/avatar', { method: 'DELETE' }).then(onChanged).catch(() => setError(t.errors.generic)).finally(() => setBusy(false)); };
  // "Remove photo" used to sit in the card as a red line of its own, which made deleting your
  // picture as loud as your name. It belongs with the camera button that put the picture there.
  useEffect(() => {
    if (!menu) return;
    const shut = (e: Event) => { if (!wrap.current?.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('mousedown', shut);
    window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', shut); window.removeEventListener('keydown', esc); };
  }, [menu]);
  return (
    <section className="flex items-center gap-4 py-2">
      <div ref={wrap} className="relative shrink-0">
        <PersonAvatar id={me.id} name={me.name || '?'} avatarAt={me.avatar_at} className="w-20 h-20 text-panel" />
        {me.avatar_at && menu && (
          <div role="menu" aria-label={t.changePhoto}
            className="absolute top-full mt-1.5 start-0 z-20 min-w-[11rem] rounded-xl bg-card border border-line elevated-3 py-1 animate-scale-in origin-top">
            <button role="menuitem" type="button" disabled={busy} onClick={() => { setMenu(false); fileRef.current?.click(); }}
              className="w-full h-10 px-3.5 flex items-center gap-3 text-body text-ink row-interactive text-start">
              <Icon name="image" className="w-[18px] h-[18px] text-muted shrink-0" />{t.changePhoto}
            </button>
            <button role="menuitem" type="button" disabled={busy} onClick={remove}
              className="w-full h-10 px-3.5 flex items-center gap-3 text-body text-danger row-interactive text-start">
              <Icon name="trash" className="w-[18px] h-[18px] shrink-0" />{t.removePhoto}
            </button>
          </div>
        )}
        <button type="button" aria-label={t.changePhoto} aria-haspopup={me.avatar_at ? 'menu' : undefined} aria-expanded={me.avatar_at ? menu : undefined}
          disabled={busy} onClick={() => { if (me.avatar_at) setMenu(v => !v); else fileRef.current?.click(); }}
          className="absolute -bottom-1 -end-1 w-8 h-8 rounded-full bg-brand text-white border-2 border-card flex items-center justify-center elevated-2 cursor-pointer hover:scale-105 transition-transform duration-[var(--dur-fast)]">
          {busy ? <Spinner className="w-4 h-4" /> : <Icon name="image" className="w-4 h-4" />}
        </button>
        <input ref={fileRef} type="file" hidden accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e => { pick(e.target.files); e.target.value = ''; }} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-title font-bold truncate text-ink">{me.name}</div>
        <div className="text-muted text-body" dir="ltr">{me.phone}</div>
        <AboutLine me={me} onChanged={onChanged} />
        {error && <p role="alert" className="mt-1 text-preview text-danger">{error}</p>}
      </div>
    </section>
  );
}

/** Privacy > Blocked contacts: the people you blocked, each with Unblock. Only you see this list. */
function BlockedRow() {
  const { t } = useI18n();
  const [list, setList] = useState<Array<{ id: number; name: string }> | null>(null);
  const load = () => api<Array<{ id: number; name: string }>>('/me/blocks').then(setList).catch(() => setList([]));
  useEffect(() => { load(); }, []);
  const unblock = async (id: number) => {
    setList(l => l?.filter(x => x.id !== id) ?? l);
    try { await api(`/users/${id}/block`, { body: { on: false } }); window.dispatchEvent(new Event('thikra:blocks')); } catch { load(); }
  };
  return (
    <PageRow title={t.blockedContacts} sub={list ? String(list.length) : undefined}>
      <p className="pt-3 text-preview text-muted">{t.blockedHint}</p>
      {list && list.length === 0 && <p className="py-6 text-center text-body text-muted">{t.blockedNone}</p>}
      <ul className="mt-2">
        {list?.map(p => (
          <li key={p.id} className="py-2.5 flex items-center gap-3.5">
            <PersonAvatar id={p.id} name={p.name} className="w-11 h-11 text-title" />
            <b className="min-w-0 flex-1 truncate font-medium text-ink"><bdi>{p.name}</bdi></b>
            <button className="btn btn-ghost !py-1.5 !px-4 text-preview shrink-0" onClick={() => unblock(p.id)}>{t.unblock}</button>
          </li>
        ))}
      </ul>
    </PageRow>
  );
}
