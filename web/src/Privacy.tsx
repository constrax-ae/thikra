import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { askConfirm } from './confirm';
import { api, ApiError, toDate, type CircleDetail, type Message } from './api';
import { useI18n, intlLocale } from './i18n';
import { Dialog, SheetHead } from './Dialog';
import { deviceLock } from './lock';
import { Icon } from './icons';
import { getE2ee, keptReader } from './e2ee';

// ---- chat lock: the device's PIN ---------------------------------------------------------------

/** Re-renders when the PIN is set or cleared and when the locked chats are opened or locked again. */
export function useLock() {
  const snap = () => `${deviceLock.hasPin() ? 1 : 0}${deviceLock.isUnlocked() ? 1 : 0}`;
  const s = useSyncExternalStore(deviceLock.onChange, snap);
  return { hasPin: s[0] === '1', unlocked: s[1] === '1' };
}

/** Choose a PIN (first time on this device) or enter it. Calls onDone when the locked chats are open. */
export function PinGate({ onDone, onClose, otherDevice }: { onDone: () => void; onClose: () => void; otherDevice?: boolean }) {
  const { t } = useI18n();
  const { hasPin, unlocked } = useLock();
  const [pin, setPin] = useState(''), [again, setAgain] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { if (unlocked) onDone(); }, [unlocked]);   // eslint-disable-line react-hooks/exhaustive-deps
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setMsg(''); setBusy(true);
    try {
      if (!hasPin) {
        if (!/^\d{4,10}$/.test(pin)) return setMsg(t.priv.pinShort);
        if (pin !== again) return setMsg(t.priv.pinMismatch);
        await deviceLock.setPin(pin);
      } else {
        const r = await deviceLock.unlock(pin);
        if (!r.ok) { setPin(''); setMsg(r.waitS ? t.priv.pinWait.replace('{s}', String(r.waitS)) : t.priv.pinWrong); }
      }
    } finally { setBusy(false); }
  }
  return (
    <Dialog onClose={onClose} label={hasPin ? t.priv.pinEnter : t.priv.pinCreate}>
      <form onSubmit={submit} className="space-y-3 text-center">
        <span aria-hidden className="mx-auto w-14 h-14 rounded-2xl bg-green-soft text-green flex items-center justify-center"><Icon name="lock" className="w-7 h-7" /></span>
        <h2 className="text-title font-bold">{hasPin ? t.priv.pinEnter : t.priv.pinCreate}</h2>
        {!hasPin && <p className="text-body text-muted">{t.priv.pinCreateNote}</p>}
        {!hasPin && otherDevice && <p className="text-body text-muted">{t.priv.pinOtherDevice}</p>}
        <input className={`field text-center tracking-widest ${msg ? 'border-danger animate-shake' : ''}`} type="password" inputMode="numeric" autoComplete="off" autoFocus maxLength={10} dir="ltr"
          aria-label={hasPin ? t.priv.pinEnter : t.priv.pinCreate} value={pin} onChange={e => { setPin(e.target.value.replace(/\D/g, '')); if (msg) setMsg(''); }} />
        {!hasPin && <input className="field text-center tracking-widest" type="password" inputMode="numeric" autoComplete="off" maxLength={10} dir="ltr"
          aria-label={t.priv.pinRepeat} placeholder={t.priv.pinRepeat} value={again} onChange={e => setAgain(e.target.value.replace(/\D/g, ''))} />}
        {msg && <p role="alert" className="text-body text-danger">{msg}</p>}
        <div className="flex gap-2">
          <button className="btn flex-1" disabled={busy || pin.length < 4}>{hasPin ? t.priv.pinOpen : t.priv.pinSave}</button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>{t.cancel}</button>
        </div>
        {hasPin && <p className="text-preview text-muted">{t.priv.pinForgot}</p>}
      </form>
    </Dialog>
  );
}

// ---- chat options: disappearing messages, wallpaper, lock ---------------------------------------

export const WALL_NAMES = ['none', 'dots', 'dusk', 'dunes', 'forest', 'rose'];
export const WALL_COLOURS = ['#f6efe4', '#e3efe8', '#e4ebf5', '#f4e6ee', '#ece6f5', '#fbf1c7', '#d9e3dc', '#e9e9e9'];
/**
 * What goes behind the messages: this chat's own choice, or — when it has made none — the person's wallpaper for
 * all chats (plan §22). A pattern, a plain colour, or a picture of their own. 'none' is a chat asking for nothing.
 */
export function wallProps(w: string | null | undefined, mine?: string | null): { 'data-chatwall'?: string; style?: React.CSSProperties } {
  const v = w ?? mine ?? null;
  if (!v) return {};
  if (/^#[0-9a-f]{6}$/i.test(v)) return { style: { backgroundColor: v, backgroundImage: 'none' } };
  const photo = /^photo:(\d+)$/.exec(v);
  if (photo) return { style: { backgroundImage: `url(/api/wallpapers/${photo[1]})`, backgroundSize: 'cover', backgroundPosition: 'center' } };
  return { 'data-chatwall': v };
}
const TIMERS: Array<[number | null, 'off' | 'd1' | 'd7' | 'd90']> = [[null, 'off'], [86400, 'd1'], [604800, 'd7'], [7776000, 'd90']];
export const timerWord = (secs: number, t: { priv: Record<string, string> }) => t.priv[secs === 86400 ? 'd1' : secs === 604800 ? 'd7' : 'd90'];

/**
 * Reporting something bigger than one message: a person, or a whole chat. Nothing of the conversation goes with it —
 * only the reason and, if they write one, their own words. (Reporting a MESSAGE does send that message's text, and
 * says so; that is the one thing moderation ever reads.)
 */
export function ReportDialog({ path, title, onClose }: { path: string; title: string; onClose: () => void }) {
  const { t } = useI18n();
  const [sent, setSent] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  async function send(reason: string) {
    setError('');
    try { await api(path, { body: { reason, note: note.trim() || undefined } }); setSent(true); }
    catch (e) { setError(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic); }
  }
  return (
    <Dialog onClose={onClose} label={title}>
      <h2 className="text-title font-bold">{title}</h2>
      {sent ? <p role="status" className="mt-3">{t.reportSent}</p> : (
        <>
          <p className="text-body text-muted mt-2">{t.priv.reportWhatTravels}</p>
          <label className="block mt-3 text-body">{t.priv.reportNote}
            <textarea className="field mt-1" rows={2} maxLength={500} value={note} onChange={e => setNote(e.target.value)} />
          </label>
          <div className="mt-3 flex flex-col gap-2">
            {Object.entries(t.reportReasons).map(([k, label]) => (
              <button key={k} className="btn btn-ghost" onClick={() => send(k)}>{label}</button>
            ))}
          </div>
        </>
      )}
      {error && <p role="alert" className="text-body text-danger mt-2">{error}</p>}
      <button className="btn btn-ghost w-full mt-3" onClick={onClose}>{sent ? t.priv.done : t.cancel}</button>
    </Dialog>
  );
}

export type ChatOptionsPart = 'disappear' | 'wallpaper' | 'block' | 'notify' | 'lock' | 'clear' | 'report';
export function ChatOptions({ circle, meId, onClose, reload, blocked, onBlock, focus }: { circle: CircleDetail; meId: number; onClose: () => void; reload: () => void;
  /** A one-to-one chat: whether this person is blocked, and how to turn that round. It belongs in this sheet
      rather than in the header, where a text button sat among the icons. */
  blocked?: boolean; onBlock?: () => void;
  /** Opened from one item of the ⋮ menu: that part of the sheet is scrolled to and lit up. */ focus?: ChatOptionsPart }) {
  const { t, lang } = useI18n();
  const { unlocked } = useLock();
  const [error, setError] = useState('');
  const [pinFor, setPinFor] = useState<null | 'lock'>(null);
  const [report, setReport] = useState<null | 'chat' | 'person'>(null);
  const other = circle.kind === 'direct' ? circle.members.find(m => m.id !== meId) : undefined;
  const manager = circle.role === 'owner' || circle.role === 'admin';
  const canTimer = circle.kind === 'direct' || manager;
  const fail = (e: unknown) => setError(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic);
  async function timer(seconds: number | null) { setError(''); try { await api(`/circles/${circle.id}/disappearing`, { method: 'PUT', body: { seconds } }); reload(); } catch (e) { fail(e); } }
  async function prefs(body: object) { setError(''); try { await api(`/circles/${circle.id}/prefs`, { method: 'PATCH', body }); reload(); } catch (e) { fail(e); } }
  const wall = circle.wallpaper ?? null;
  const title = !focus ? t.priv.chatOptions : ({ disappear: t.priv.disappearing, wallpaper: t.chatWallpaper, block: blocked ? t.unblock : t.block,
    notify: t.infoNotifications, lock: circle.locked ? t.unlockChatShort : t.lockChatShort, clear: t.clearChat, report: t.priv.reportHead } as Record<ChatOptionsPart, string>)[focus];
  const vis = (part: ChatOptionsPart) => !focus || focus === part;
  const muteFor = async (hours: number | null | 'off') => { await prefs(hours === 'off' ? { muted: false } : { muted: true, ...(hours ? { muteHours: hours } : {}) }); };
  const muteNow: 'off' | 'timed' | 'always' = !circle.muted ? 'off' : circle.mutedUntil ? 'timed' : 'always';
  useEffect(() => { if (focus) requestAnimationFrame(() => document.querySelector(`[data-sec="${focus}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })); }, [focus]);
  // The pictures this person has uploaded. Only they can list or fetch them (GET /api/me/wallpapers).
  const [mine, setMine] = useState<Array<{ id: number; value: string }>>([]);
  const [saidAll, setSaidAll] = useState(false);
  const loadMine = useCallback(() => { api<Array<{ id: number; value: string }>>('/me/wallpapers').then(setMine).catch(() => setMine([])); }, []);
  useEffect(loadMine, [loadMine]);
  async function addPhoto(file: File) {
    setError('');
    const form = new FormData();
    form.append('file', file);
    try {
      const r = await api<{ value: string }>('/me/wallpapers', { method: 'POST', form });
      loadMine();
      await prefs({ wallpaper: r.value });
    } catch (e) { fail(e); }
  }
  async function removePhoto(id: number) {
    setError('');
    try { await api(`/me/wallpapers/${id}`, { method: 'DELETE' }); loadMine(); reload(); } catch (e) { fail(e); }
  }
  /** This chat's wallpaper becomes the one behind every chat that has not chosen its own. */
  async function useEverywhere() {
    setError('');
    try { await api('/me', { method: 'PATCH', body: { wallpaper: wall } }); setSaidAll(true); setTimeout(() => setSaidAll(false), 2500); } catch (e) { fail(e); }
  }
  return (
    <Dialog onClose={onClose} label={title}>
      {/* Opened from one ⋮ item, the box holds that one thing under its own title, as WhatsApp's menu does; the whole
          sheet (every part, each under its heading) is only for the phone layout's single "Chat options" button. */}
      <SheetHead title={title} onClose={onClose} />
      <div className={`mt-3 space-y-4 max-h-[70vh] overflow-y-auto ${focus ? '[&>section>h3]:hidden' : ''}`}>
        {vis('disappear') && (
        <section data-sec="disappear" >
          <h3 className="font-bold text-body flex items-center gap-2"><span aria-hidden className="w-8 h-8 rounded-xl bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name="clock" className="w-4 h-4" /></span>{t.priv.disappearing}</h3>
          {circle.kind === 'circle' ? <p className="text-preview text-muted mt-1">{t.priv.disappearingFamily}</p> : (
            <>
              <p className="text-preview text-muted mt-1">{t.priv.disappearingNote}</p>
              <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label={t.priv.disappearing}>
                {TIMERS.map(([secs, key]) => {
                  const on = (circle.disappearSeconds ?? null) === secs;
                  return <button key={key} type="button" role="radio" aria-checked={on} disabled={!canTimer} onClick={() => timer(secs)}
                    className={`btn btn-ghost !py-1 transition-colors duration-[var(--dur-instant)] ${on ? '!border-green !text-green font-bold' : ''} ${canTimer ? '' : 'opacity-50'}`}>{t.priv[key]}</button>;
                })}
              </div>
              {!canTimer && <p className="text-preview text-muted mt-1">{t.priv.disappearingAdmins}</p>}
            </>
          )}
        </section>
        )}
        {vis('wallpaper') && (
        <section data-sec="wallpaper" >
          <h3 className="font-bold text-body flex items-center gap-2"><span aria-hidden className="w-8 h-8 rounded-xl bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name="image" className="w-4 h-4" /></span>{t.priv.wallpaper}</h3>
          <p className="text-preview text-muted mt-1">{t.priv.wallpaperNote}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" aria-pressed={wall === null} onClick={() => prefs({ wallpaper: null })} className={`px-2 h-12 rounded-xl border-2 text-preview text-ink bg-card transition-colors duration-[var(--dur-instant)] ${wall === null ? 'border-green text-green font-bold' : 'border-line'}`}>{t.priv.wallpaperDefault}</button>
            {WALL_NAMES.map(w => (
              <button key={w} type="button" aria-pressed={wall === w} aria-label={t.wallpapers[w]} title={t.wallpapers[w]} onClick={() => prefs({ wallpaper: w })}
                className={`wall-${w} w-12 h-12 rounded-xl bg-paper border-2 text-caption ${wall === w ? 'border-green' : 'border-line'}`}>{w === 'none' ? t.wallpapers.none : ''}</button>
            ))}
          </div>
          <p className="text-preview text-muted mt-2">{t.priv.colours}</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {WALL_COLOURS.map(c => <button key={c} type="button" aria-pressed={wall?.toLowerCase() === c} aria-label={c} onClick={() => prefs({ wallpaper: c })}
              className={`w-9 h-9 rounded-full border-2 ${wall?.toLowerCase() === c ? 'border-green' : 'border-line'}`} style={{ background: c }} />)}
          </div>
          {/* A picture of your own, and the same choice for every chat that has not made one (plan §22). */}
          <p className="text-preview text-muted mt-2">{t.priv.wallPhoto}</p>
          <div className="mt-1 flex flex-wrap gap-2 items-center">
            {mine.map(w => (
              <span key={w.id} className="relative group/w">
                <button type="button" aria-pressed={wall === w.value} aria-label={t.priv.wallPhoto} onClick={() => prefs({ wallpaper: w.value })}
                  className={`w-12 h-12 rounded-xl border-2 bg-cover bg-center ${wall === w.value ? 'border-green' : 'border-line'}`}
                  style={{ backgroundImage: `url(/api/wallpapers/${w.id})` }} />
                <button type="button" aria-label={t.priv.wallPhotoRemove} title={t.priv.wallPhotoRemove} onClick={() => removePhoto(w.id)}
                  className="absolute -top-1.5 -end-1.5 w-5 h-5 rounded-full bg-card border border-line text-muted hover:text-danger flex items-center justify-center opacity-0 group-hover/w:opacity-100 focus:opacity-100 transition-opacity duration-[var(--dur-instant)]">
                  <Icon name="x" className="w-3 h-3" />
                </button>
              </span>
            ))}
            <label className="w-12 h-12 rounded-xl border-2 border-dashed border-line text-muted hover:text-green hover:border-green flex items-center justify-center cursor-pointer transition-colors duration-[var(--dur-instant)]" title={t.priv.wallPhotoAdd}>
              <Icon name="plus" className="w-4 h-4" />
              <span className="sr-only">{t.priv.wallPhotoAdd}</span>
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void addPhoto(f); }} />
            </label>
          </div>
          <p className="text-preview text-muted mt-2">{t.priv.wallDefaultNote}</p>
          <div className="mt-2 flex items-center gap-2 flex-wrap">
            <button type="button" className="btn btn-ghost !py-1" disabled={wall === null} onClick={() => useEverywhere()}>{t.priv.wallAll}</button>
            {saidAll && <span role="status" className="text-preview text-green">{t.priv.wallAllDone}</span>}
          </div>
        </section>
        )}
        {onBlock && vis('block') && (
          <section data-sec="block">
            <h3 className="font-bold text-body flex items-center gap-2"><span aria-hidden className="w-8 h-8 rounded-xl bg-danger-soft text-danger flex items-center justify-center shrink-0"><Icon name="ban" className="w-4 h-4" /></span>{blocked ? t.unblock : t.block}</h3>
            <button type="button" className="btn btn-ghost !py-1 mt-2 text-danger" onClick={() => { onBlock(); onClose(); }}>{blocked ? t.unblock : t.block}</button>
          </section>
        )}
        {vis('notify') && (
        <section data-sec="notify" >
          <h3 className="font-bold text-body flex items-center gap-2"><span aria-hidden className="w-8 h-8 rounded-xl bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name="bell" className="w-4 h-4" /></span>{t.priv.notify}</h3>
          {/* Mute (for a while) and what to be told about (always) are one page, as in WhatsApp's Notifications. */}
          <p className="text-preview text-muted mt-1">{t.muteHead}</p>
          <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label={t.muteHead}>
            {([['off', t.infoNotMuted], [8, t.mute8h], [168, t.mute1w], [null, t.muteAlways]] as Array<[number | null | 'off', string]>).map(([h, label]) => {
              // A timed mute shows its end below rather than guessing which length was picked.
              const on = h === 'off' ? muteNow === 'off' : h === null && muteNow === 'always';
              return <button key={String(h)} type="button" role="radio" aria-checked={on} onClick={() => void muteFor(h)}
                className={`btn btn-ghost !py-1 transition-colors duration-[var(--dur-instant)] ${on ? '!border-green !text-green font-bold' : ''}`}>{label}</button>;
            })}
          </div>
          {muteNow === 'timed' && circle.mutedUntil && <p className="text-preview text-muted mt-1">{t.infoMutedUntil} {toDate(circle.mutedUntil).toLocaleString(intlLocale(lang), { dateStyle: 'medium', timeStyle: 'short' })}</p>}
          <p className="text-preview text-muted mt-3">{t.priv.notifyNote}</p>
          <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label={t.priv.notify}>
            {(circle.kind === 'direct' ? ['all', 'none'] : ['all', 'mentions', 'none']).map(k => {
              const on = (circle.notify ?? 'all') === k;
              return <button key={k} type="button" role="radio" aria-checked={on} onClick={() => prefs({ notify: k })}
                className={`btn btn-ghost !py-1 transition-colors duration-[var(--dur-instant)] ${on ? '!border-green !text-green font-bold' : ''}`}>{t.priv[k === 'all' ? 'notifyAll' : k === 'mentions' ? 'notifyMentions' : 'notifyNone']}</button>;
            })}
          </div>
        </section>
        )}
        {vis('lock') && (
        <section data-sec="lock" >
          <h3 className="font-bold text-body flex items-center gap-2"><span aria-hidden className="w-8 h-8 rounded-xl bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name="lock" className="w-4 h-4" /></span>{t.priv.lockChat}</h3>
          <p className="text-preview text-muted mt-1">{t.priv.lockNote}</p>
          <button type="button" className="btn btn-ghost mt-2" onClick={() => (circle.locked ? prefs({ locked: false }) : unlocked ? prefs({ locked: true }) : setPinFor('lock'))}>
            {circle.locked ? t.priv.unlockChat : t.priv.lockChat}
          </button>
        </section>
        )}
        {vis('clear') && (
        <section data-sec="clear" >
          <h3 className="font-bold text-body flex items-center gap-2"><span aria-hidden className="w-8 h-8 rounded-xl bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name="ban" className="w-4 h-4" /></span>{t.priv.clearHead}</h3>
          <p className="text-preview text-muted mt-1">{t.priv.clearNote}</p>
          <button type="button" className="btn btn-ghost mt-2" onClick={async () => {
            if (!(await askConfirm(t.priv.clearConfirm, { danger: true }))) return;
            setError('');
            try { await api(`/circles/${circle.id}/clear`, { body: {} }); reload(); onClose(); } catch (e) { fail(e); }
          }}>{t.priv.clearHistory}</button>
        </section>
        )}
        {vis('report') && (
        <section data-sec="report" >
          <h3 className="font-bold text-body flex items-center gap-2"><span aria-hidden className="w-8 h-8 rounded-xl bg-gold/15 text-gold-dark flex items-center justify-center shrink-0"><Icon name="alert" className="w-4 h-4" /></span>{t.priv.reportHead}</h3>
          <p className="text-preview text-muted mt-1">{t.priv.reportPattern}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {other && <button type="button" className="btn btn-ghost !py-1" onClick={() => setReport('person')}>{t.priv.reportPerson.replace('{name}', other.name)}</button>}
            <button type="button" className="btn btn-ghost !py-1" onClick={() => setReport('chat')}>{t.priv.reportChat}</button>
          </div>
        </section>
        )}
      </div>
      {error && <p role="alert" className="text-body text-danger mt-2">{error}</p>}
      <div className="mt-4 flex justify-end"><button className="btn" onClick={onClose}>{t.priv.done}</button></div>
      {pinFor && <PinGate onClose={() => setPinFor(null)} onDone={() => { setPinFor(null); prefs({ locked: true }); }} />}
      {report && (
        <ReportDialog onClose={() => setReport(null)}
          path={report === 'person' && other ? `/users/${other.id}/report` : `/circles/${circle.id}/report`}
          title={report === 'person' && other ? t.priv.reportPerson.replace('{name}', other.name) : t.priv.reportChat} />
      )}
    </Dialog>
  );
}

// ---- view once ---------------------------------------------------------------------------------

/** A view-once photo, video or voice note. The sender sees who opened it; a recipient can open it one time (the server enforces that). */
export function ViewOnceBubble({ m, mine, meId }: { m: Message; mine: boolean; meId: number }) {
  const { t } = useI18n();
  const [step, setStep] = useState<'idle' | 'confirm' | 'viewing'>('idle');
  const [msg, setMsg] = useState('');
  const [failed, setFailed] = useState(false);
  const file = m.attachments?.[0];
  const isVoice = m.kind === 'voice';
  const what = isVoice ? t.priv.viewOnceVoice : file?.kind === 'video' ? t.priv.viewOnceVideo : t.priv.viewOncePhoto;
  const whatIcon = isVoice ? 'mic' : file?.kind === 'video' ? 'video' : 'image';
  const opened = m.viewOnce?.openedBy ?? [];
  const mineOpened = opened.includes(meId);
  const gone = !isVoice ? !file : !m.hasAudio;
  // In an encrypted chat the file on the server is ciphertext: once the open is claimed it is downloaded, checked and decrypted
  // here, shown from memory, and the decrypted copy is thrown away when the viewer closes (never cached like other media).
  const sealed = m.attachments?.[0]?.enc ? m.attachments[0] : null;
  const [plain, setPlain] = useState<string | null>(null);
  useEffect(() => { if (step !== 'viewing' && plain) { URL.revokeObjectURL(plain); setPlain(null); } }, [step, plain]);
  useEffect(() => () => { if (plain) URL.revokeObjectURL(plain); }, [plain]);
  async function open() {
    setMsg('');
    try {
      await api(`/messages/${m.id}/open`, { method: 'POST', body: {} });
      setFailed(false); setStep('viewing');
      if (sealed) {
        const e2ee = getE2ee() ?? keptReader();   // keptReader: encryption switched off, an old view-once file opened with the key this browser kept
        if (!e2ee) { setFailed(true); return; }
        try { setPlain(URL.createObjectURL(new Blob([await e2ee.openAttachment(sealed) as BlobPart], { type: sealed.mime || 'application/octet-stream' }))); }
        catch { setFailed(true); }
      }
    }
    catch (e) { setStep('idle'); setMsg(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic); }
  }
  const src = sealed ? plain ?? undefined : isVoice ? `/api/messages/${m.id}/audio` : `/api/media/${file?.id}`;
  return (
    <div className="my-1 select-none">
      <div className="flex items-center gap-2 rounded-2xl border border-dashed border-current/40 px-3 py-2">
        <span aria-hidden className="w-10 h-10 rounded-xl bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name="once" className="w-5 h-5" /></span>
        <span className="min-w-0 flex-1">
          <b className="block"><Icon name={whatIcon} className="w-4 h-4 inline-block align-text-bottom me-1" />{what}</b>
          <span className="block text-preview opacity-80">
            {mine ? (opened.length ? t.priv.viewOnceBy.replace('{n}', String(opened.length)) : t.priv.viewOnceNotYet)
              : mineOpened ? t.priv.viewOnceOpened : gone ? t.priv.viewOnceExpired : t.priv.viewOnceTap}
          </span>
        </span>
        {!mine && !mineOpened && !gone && <button type="button" className="btn !py-1 !px-3 text-body" onClick={() => setStep('confirm')}>{t.priv.viewOnceOpenNow}</button>}
      </div>
      {msg && <p role="alert" className="text-preview text-danger mt-1">{msg}</p>}
      {step === 'confirm' && (
        <Dialog onClose={() => setStep('idle')} label={t.priv.viewOnce}>
          <h2 className="text-title font-bold flex items-center gap-2"><span aria-hidden className="w-10 h-10 rounded-xl bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name="once" className="w-5 h-5" /></span>{t.priv.viewOnce}</h2>
          <p className="mt-2">{t.priv.viewOnceConfirm}</p>
          <p className="text-preview text-muted mt-2">{t.priv.viewOnceNote}</p>
          <div className="mt-4 flex gap-2"><button className="btn flex-1" onClick={open}>{t.priv.viewOnceOpenNow}</button><button className="btn btn-ghost" onClick={() => setStep('idle')}>{t.cancel}</button></div>
        </Dialog>
      )}
      {step === 'viewing' && (
        <Dialog onClose={() => setStep('idle')} label={t.priv.viewOnce}>
          {failed ? <p role="alert" className="text-danger">{t.priv.viewOnceFail}</p>
            : sealed && !plain ? <div aria-hidden className="h-48 rounded-lg bg-line animate-pulse" />
            : isVoice ? <audio autoPlay controls controlsList="nodownload" className="w-full" src={src} onError={() => setFailed(true)} />
            : file?.kind === 'video' ? <video autoPlay controls playsInline controlsList="nodownload" className="max-w-full max-h-[65vh] mx-auto rounded-lg bg-black" src={src} onError={() => setFailed(true)} onContextMenu={e => e.preventDefault()} />
            : <img alt="" className="max-w-full max-h-[65vh] mx-auto rounded-lg" src={src} onError={() => setFailed(true)} onContextMenu={e => e.preventDefault()} draggable={false} />}
          <p className="text-preview text-muted mt-3">{t.priv.viewOnceClosing} {t.priv.viewOnceNote}</p>
          <button className="btn w-full mt-3" onClick={() => setStep('idle')}>{t.priv.viewOnceClose}</button>
        </Dialog>
      )}
    </div>
  );
}

// ---- voice-to-text -----------------------------------------------------------------------------

let status: Promise<boolean> | null = null;
const isConfigured = () => (status ??= api<{ configured: boolean }>('/transcribe').then(r => r.configured).catch(() => { status = null; return false; }));
const store = (k: string, v?: string) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* not kept */ } return null; };

/** "Show as text" for ONE voice note, asked by this reader. The note is sent to the speech service only when this is pressed; the text is kept on this device and shown to this person only. */
/**
 * "Show text" for a voice note that came with no transcript: the recording is sent to the transcription service (after a one-time
 * consent), and the text is kept on THIS device only. `onText` is called when a new text arrives, so the bubble can open it.
 */
export function useTranscribe(m: Message, onText?: () => void) {
  const { t } = useI18n();
  const key = `tamtim_tx_${m.id}`;
  const [text, setText] = useState<string | null>(() => store(key));
  const [state, setState] = useState<'idle' | 'ask' | 'busy'>('idle');
  const [msg, setMsg] = useState('');
  async function start() {
    setMsg('');
    if (!(await isConfigured())) return setMsg(t.priv.transcribeOff);
    if (store('tamtim_tx_ok') !== '1') return setState('ask');
    run();
  }
  async function run() {
    setState('busy'); setMsg('');
    try {
      const audio = await fetch(`/api/messages/${m.id}/audio`, { credentials: 'same-origin' });
      if (!audio.ok) throw new ApiError('generic', audio.status);
      const blob = await audio.blob();
      const fd = new FormData();
      fd.append('audio', new File([blob], 'voice', { type: (audio.headers.get('content-type') ?? blob.type ?? 'audio/webm').split(';')[0] }));
      const r = await api<{ text: string }>('/transcribe', { form: fd });
      store(key, r.text); setText(r.text);
      if (r.text.trim()) onText?.(); else setMsg(t.priv.transcribeFail);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      setMsg(code === 'transcribe_off' ? t.priv.transcribeOff : code === 'too_many_requests' ? t.priv.transcribeLimit : t.priv.transcribeFail);
    } finally { setState(s => (s === 'busy' ? 'idle' : s)); }
  }
  const consent = state === 'ask' && (
    <Dialog onClose={() => setState('idle')} label={t.priv.transcribe}>
      <h2 className="text-title font-bold">{t.priv.transcribe}</h2>
      <p className="mt-2 text-body">{t.priv.transcribeAsk}</p>
      <div className="mt-4 flex gap-2"><button className="btn flex-1" onClick={() => { store('tamtim_tx_ok', '1'); run(); }}>{t.priv.transcribeYes}</button><button className="btn btn-ghost" onClick={() => setState('idle')}>{t.cancel}</button></div>
    </Dialog>
  );
  return { text: text?.trim() ? text : null, busy: state === 'busy', msg, start, consent };
}
