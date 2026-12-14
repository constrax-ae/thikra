import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { useI18n } from './i18n';
import { Dialog } from './Dialog';
import { useE2ee } from './e2ee';
import { Icon } from './icons';
import { PersonAvatar } from './Groups';
import { Spinner } from './States';

interface ListRow { id: number; name: string; count: number }
interface Person { id: number; name: string; via: string }

/**
 * Broadcast lists: one message, sent to each person on the list as an ordinary private message. THIS device does the sending, one
 * message into each person's own chat, so the server never sees the text as "a broadcast" and recipients cannot see each other.
 * The answer carries no count of who received it, so a block is never revealed.
 */
export function BroadcastLists({ onClose, pane }: { onClose: () => void; /** Shown in the chat list's place (wide screens), as WhatsApp opens its lists; otherwise a sheet. */ pane?: boolean }) {
  const { t, lang } = useI18n();
  const { on: encOn, e2ee } = useE2ee();   // encryption on: each person's ENCRYPTED private chat, encrypted here
  const [lists, setLists] = useState<ListRow[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [view, setView] = useState<{ kind: 'lists' } | { kind: 'edit'; id: number | null } | { kind: 'send'; id: number }>({ kind: 'lists' });
  const [error, setError] = useState('');
  // Not an error: someone on the list has not set up their encrypted chat yet. Said calmly, apart from real failures.
  const [wait, setWait] = useState('');
  useEffect(() => { setWait(''); }, [view]);   // another list, or back to the lists: the note was about the last send
  const [name, setName] = useState('');
  const [pick, setPick] = useState<number[]>([]);
  const [text, setText] = useState('');
  const [batch, setBatch] = useState<string | null>(null);   // kept until a send finishes, so a retry never doubles a message
  const sentTo = useRef(new Set<string>());
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const fail = (e: unknown) => setError(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic);
  const load = useCallback(() => api<ListRow[]>('/broadcast-lists').then(setLists).catch(() => setLists([])), []);
  useEffect(() => { load(); api<Person[]>('/people').then(setPeople).catch(() => {}); }, [load]);

  async function edit(id: number | null) {
    setError(''); setName(''); setPick([]);
    if (id !== null) { try { const l = await api<{ name: string; members: Array<{ id: number }> }>(`/broadcast-lists/${id}`); setName(l.name); setPick(l.members.map(m => m.id)); } catch (e) { return fail(e); } }
    setView({ kind: 'edit', id });
  }
  async function save(e: React.FormEvent) {
    e.preventDefault(); setError('');
    if (!pick.length) return setError(t.priv.broadcastNoPeople);
    try {
      if (view.kind === 'edit' && view.id !== null) await api(`/broadcast-lists/${view.id}`, { method: 'PATCH', body: { name, members: pick } });
      else await api('/broadcast-lists', { body: { name, members: pick } });
      await load(); setView({ kind: 'lists' });
    } catch (err) { fail(err); }
  }
  async function remove(id: number) { try { await api(`/broadcast-lists/${id}`, { method: 'DELETE' }); await load(); setView({ kind: 'lists' }); } catch (e) { fail(e); } }
  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (view.kind !== 'send' || !text.trim() || busy) return;
    setBusy(true); setError(''); setWait('');
    const id = batch ?? crypto.randomUUID(); setBatch(id);
    try {
      if (encOn && !e2ee) { setError(t.errors.generic); return; }   // encryption is on but this device is not ready yet: never fall back to readable chats
      const { chats } = await api<{ chats: Array<{ userId: number; circleId: number }> }>(`/broadcast-lists/${view.id}/chats`, { body: encOn ? { encrypted: true } : {} });
      let trouble = false;
      const waiting: number[] = [];   // people whose encrypted chat is not set up yet (they have never opened the app with encryption on)
      const done = sentTo.current;   // people who already have this batch: a retry after a failure never sends them a second copy
      for (const c of chats) {
        const cid = `bc-${id}-${c.userId}`;
        if (done.has(`${id}:${c.userId}`)) continue;
        try {
          if (encOn && e2ee) { await e2ee.startChat(c.circleId); await e2ee.sendText(c.circleId, text.trim(), { cid }); }   // the same cid on a retry: nothing twice
          else await api(`/circles/${c.circleId}/messages`, { body: { body: text.trim(), client_msg_id: cid } });
          done.add(`${id}:${c.userId}`);
        }
        catch (err) {
          if (err instanceof ApiError && err.code === 'blocked') continue;   // a block is left out in silence
          if ((err as { code?: string })?.code === 'not_ready') waiting.push(c.userId); else trouble = true;
        }   // a block is left out in silence
      }
      // Say who it did not reach and why, rather than "something went wrong": the others have it, and sending again
      // later delivers only to those still missing it (the same batch id is kept).
      if (waiting.length) {
        const names = waiting.map(id => people.find(x => x.id === id)?.name ?? '').filter(Boolean).join(['ar', 'fa', 'ur'].includes(lang) ? '، ' : ', ');
        setWait(t.priv.broadcastWaiting.replace('{names}', names || String(waiting.length)));
        return;
      }
      if (trouble) { setError(t.errors.generic); return; }   // the same batch id is kept: sending again delivers only what is missing
      setText(''); setBatch(null); setDone(true);
    } catch (err) { fail(err); } finally { setBusy(false); }
  }

  if (pane) return <BroadcastPane {...{ t, encOn, lists, people, view, setView, error, setError, wait, name, setName, pick, setPick, text, setText, done, setDone, busy, edit, save, remove, send, onClose, setBatch }} />;
  return (
    <Dialog onClose={onClose} label={t.priv.broadcast}>
      <h2 className="text-title font-bold flex items-center gap-2"><Icon name="megaphone" className="w-5 h-5 text-green" />{t.priv.broadcast}</h2>
      {view.kind === 'lists' && (
        <div className="mt-3 space-y-2">
          <p className="text-preview text-muted">{encOn ? t.e2ee.broadcastNote : t.priv.broadcastNote}</p>
          {!lists && <p role="status" className="text-body text-muted flex items-center gap-2"><Spinner />{t.loading}</p>}
          {lists && lists.length === 0 && <p className="text-body text-muted">{t.priv.broadcastEmpty}</p>}
          <ul className="space-y-1.5">
            {(lists ?? []).map(l => (
              <li key={l.id} className="px-3 py-2.5 rounded-2xl bg-card border border-line elevated-1 flex items-center gap-3">
                <span aria-hidden className="w-10 h-10 rounded-xl bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name="megaphone" className="w-5 h-5" /></span>
                <span className="min-w-0 flex-1"><b dir="auto" className="block truncate">{l.name}</b><span className="block text-preview text-muted">{l.count} {t.members}</span></span>
                <button className="btn !rounded-full !w-9 !h-9 !p-0 shrink-0 inline-flex items-center justify-center" aria-label={t.priv.broadcastSend} title={t.priv.broadcastSend}
                  onClick={() => { setText(''); setDone(false); setError(''); setBatch(null); setView({ kind: 'send', id: l.id }); }}><Icon name="send" className="w-4 h-4 rtl:-scale-x-100" /></button>
                <button className="w-9 h-9 rounded-xl flex items-center justify-center text-green hover:bg-green-soft transition-colors duration-[var(--dur-instant)]" aria-label={t.edit} title={t.edit} onClick={() => edit(l.id)}><Icon name="pen" className="w-5 h-5" /></button>
              </li>
            ))}
          </ul>
          {error && <p role="alert" className="text-body text-danger">{error}</p>}
          <button className="btn btn-ghost w-full inline-flex items-center justify-center gap-2" onClick={() => edit(null)}><Icon name="plus-circle" className="w-5 h-5" />{t.priv.broadcastNew}</button>
          <button className="btn btn-ghost w-full" onClick={onClose}>{t.close}</button>
        </div>
      )}
      {view.kind === 'edit' && (
        <form onSubmit={save} className="mt-3 space-y-2">
          <input className="field" required maxLength={60} autoFocus placeholder={t.priv.broadcastName} value={name} onChange={e => setName(e.target.value)} />
          <h3 className="text-body font-bold">{t.priv.broadcastPeople}</h3>
          {people.length === 0 && <p className="text-body text-muted">{t.priv.broadcastNoOne}</p>}
          <ul className="max-h-56 overflow-y-auto">
            {people.map(p => (
              <li key={p.id}><label className="row-interactive flex items-center gap-2.5 px-2 py-2 rounded-xl cursor-pointer">
                <input type="checkbox" className="w-5 h-5 accent-[var(--color-brand)]" checked={pick.includes(p.id)} disabled={!pick.includes(p.id) && pick.length >= 100} onChange={e => setPick(l => e.target.checked ? [...l, p.id] : l.filter(x => x !== p.id))} />
                <span dir="auto" className="min-w-0 flex-1 truncate">{p.name}</span><span className="text-preview text-muted truncate">{p.via}</span>
              </label></li>
            ))}
          </ul>
          {error && <p role="alert" className="text-body text-danger">{error}</p>}
          <div className="flex gap-2">
            <button className="btn flex-1">{t.save}</button>
            <button type="button" className="btn btn-ghost" onClick={() => setView({ kind: 'lists' })}>{t.back}</button>
          </div>
          {view.id !== null && <button type="button" className="text-body font-bold text-danger inline-flex items-center gap-1.5 py-1" onClick={() => remove(view.id!)}><Icon name="trash" className="w-5 h-5" />{t.priv.broadcastDelete}</button>}
        </form>
      )}
      {view.kind === 'send' && (
        <form onSubmit={send} className="mt-3 space-y-2">
          <p className="text-preview text-muted">{encOn ? t.e2ee.broadcastNote : t.priv.broadcastNote}</p>
          <textarea className="field" rows={4} maxLength={4000} autoFocus placeholder={t.priv.broadcastWrite} value={text} onChange={e => { setText(e.target.value); setDone(false); }} />
          {error && <p role="alert" className="text-body text-danger">{error}</p>}
          {wait && <p role="status" className=" flex items-start gap-2.5 rounded-xl bg-[var(--color-input)] px-3.5 py-3 text-body text-ink"><Icon name="clock" className="w-[18px] h-[18px] mt-0.5 shrink-0 text-muted" /><span>{wait}</span></p>}
          {done && <p role="status" className="text-body text-green font-bold flex items-center gap-1.5 animate-fade-in"><Icon name="check" className="w-5 h-5" />{t.priv.broadcastSent}</p>}
          <div className="flex gap-2">
            <button className="btn flex-1 inline-flex items-center justify-center gap-2" disabled={busy || !text.trim()}>{busy ? <Spinner /> : <Icon name="send" className="w-5 h-5" />}{t.priv.broadcastSend}</button>
            <button type="button" className="btn btn-ghost" onClick={() => setView({ kind: 'lists' })}>{t.back}</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

type PaneProps = {
  t: ReturnType<typeof useI18n>['t']; encOn: boolean; lists: ListRow[] | null; people: Person[];
  view: { kind: 'lists' } | { kind: 'edit'; id: number | null } | { kind: 'send'; id: number };
  setView: (v: PaneProps['view']) => void; error: string; setError: (s: string) => void; wait: string;
  name: string; setName: (s: string) => void; pick: number[]; setPick: React.Dispatch<React.SetStateAction<number[]>>;
  text: string; setText: (s: string) => void; done: boolean; setDone: (b: boolean) => void; busy: boolean;
  edit: (id: number | null) => void; save: (e: React.FormEvent) => void; remove: (id: number) => void; send: (e: React.FormEvent) => void;
  onClose: () => void; setBatch: (b: string | null) => void;
};

/** The lists in the left pane, WhatsApp-style: a header with a back arrow, green round action rows, chat-like rows, round checks, a green round button. */
function BroadcastPane(p: PaneProps) {
  const { t, view } = p;
  const [q, setQ] = useState('');
  const back = () => { if (view.kind === 'lists') p.onClose(); else { p.setError(''); p.setView({ kind: 'lists' }); } };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) { e.preventDefault(); back(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const current = view.kind === 'send' ? p.lists?.find(l => l.id === view.id) : null;
  const title = view.kind === 'lists' ? t.priv.broadcast : view.kind === 'edit' ? (view.id === null ? t.priv.broadcastNew : t.edit) : current?.name ?? t.priv.broadcast;
  const note = p.encOn ? t.e2ee.broadcastNote : t.priv.broadcastNote;
  const needle = q.trim().toLowerCase();
  const people = needle ? p.people.filter(x => x.name.toLowerCase().includes(needle) || x.via.toLowerCase().includes(needle)) : p.people;
  const fab = 'w-[54px] h-[54px] rounded-full bg-[var(--color-brand)] text-white flex items-center justify-center shadow-[0_2px_6px_rgb(0_0_0/0.2)] disabled:opacity-50 transition-[transform,opacity] active:scale-95';
  return (
    <div className="flex flex-col min-h-0 flex-1 animate-slide-in [--slide-from:-0.75rem]">
      <div className="px-4 h-[60px] shrink-0 flex items-center gap-5">
        <button type="button" aria-label={t.back} title={t.back} onClick={back}
          className="w-9 h-9 shrink-0 rounded-full text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
          <Icon name="arrow-start" className="w-5 h-5" />
        </button>
        <h1 dir="auto" className="min-w-0 flex-1 truncate text-title font-medium text-ink">{title}</h1>
      </div>

      {view.kind === 'lists' && (
        <div className="flex-1 min-h-0 overflow-y-auto pb-4">
          <ul className="wa-list">
            <li>
              <button className="wa-row row-interactive w-full text-start flex items-center" onClick={() => p.edit(null)}>
                <span className="w-[49px] h-[49px] rounded-full bg-brand text-white flex items-center justify-center shrink-0"><Icon name="plus" className="w-6 h-6" /></span>
                <span className="min-w-0 flex-1 text-title text-ink truncate">{t.priv.broadcastNew}</span>
              </button>
            </li>
          </ul>
          <p className="px-8 pt-3 pb-2 text-preview text-muted">{note}</p>
          {!p.lists && <p role="status" className="px-8 py-4 text-body text-muted flex items-center gap-2"><Spinner />{t.loading}</p>}
          {p.lists && p.lists.length === 0 && <p className="px-8 py-6 text-body text-muted text-center">{t.priv.broadcastEmpty}</p>}
          <ul className="wa-list">
            {(p.lists ?? []).map(l => (
              <li key={l.id} className="group/bl relative">
                <button className="wa-row row-interactive w-full text-start flex items-center" onClick={() => { p.setText(''); p.setDone(false); p.setError(''); p.setBatch(null); p.setView({ kind: 'send', id: l.id }); }}>
                  <span aria-hidden className="w-[49px] h-[49px] rounded-full bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name="megaphone" className="w-6 h-6" /></span>
                  <span className="min-w-0 flex-1 pe-10">
                    <span dir="auto" className="block truncate text-title text-ink">{l.name}</span>
                    <span className="block truncate text-preview text-muted">{l.count} {t.members}</span>
                  </span>
                </button>
                <button type="button" aria-label={`${t.edit} ${l.name}`} title={t.edit} onClick={() => p.edit(l.id)}
                  className="absolute end-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center text-muted hover:text-ink hover:bg-[var(--color-selected)]
                    opacity-0 group-hover/bl:opacity-100 focus-visible:opacity-100 transition-opacity"><Icon name="pen" className="w-[18px] h-[18px]" /></button>
              </li>
            ))}
          </ul>
          {p.error && <p role="alert" className="px-8 py-2 text-body text-danger">{p.error}</p>}
        </div>
      )}

      {view.kind === 'edit' && (
        <form onSubmit={p.save} className="flex-1 min-h-0 flex flex-col">
          {/* The name on a line of its own, as WhatsApp asks for a group's subject. */}
          <div className="mx-8 mt-2 mb-4 shrink-0 border-b-2 border-green">
            <input className="bare-input w-full h-10 bg-transparent text-title text-ink placeholder:text-muted" required maxLength={60} autoFocus
              placeholder={t.priv.broadcastName} aria-label={t.priv.broadcastName} value={p.name} onChange={e => p.setName(e.target.value)} />
          </div>
          <label className="mx-4 shrink-0 flex items-center gap-2.5 h-10 px-4 rounded-full bg-[var(--color-input)] border border-transparent focus-within:border-green">
            <Icon name="search" className="w-[18px] h-[18px] text-muted shrink-0" />
            <input className="bare-input flex-1 min-w-0 bg-transparent text-body text-ink placeholder:text-muted" type="search" value={q}
              placeholder={t.newChatSearch} aria-label={t.newChatSearch} onChange={e => setQ(e.target.value)} />
          </label>
          <h3 className="ps-8 pe-4 pt-5 pb-2 text-body text-[var(--color-green)] shrink-0">{t.priv.broadcastPeople} · <span className="tabular-nums">{p.pick.length}</span></h3>
          <div className="flex-1 min-h-0 overflow-y-auto">
            {p.people.length === 0 && <p className="px-8 py-4 text-body text-muted">{t.priv.broadcastNoOne}</p>}
            {p.people.length > 0 && people.length === 0 && <p className="px-8 py-4 text-body text-muted">{t.noResults}</p>}
            <ul className="wa-list">
              {people.map(x => {
                const on = p.pick.includes(x.id);
                return (
                  <li key={x.id}>
                    <label className="wa-row row-interactive w-full flex items-center cursor-pointer">
                      <PersonAvatar id={x.id} name={x.name} className="w-[49px] h-[49px] text-title" />
                      <span className="min-w-0 flex-1">
                        <span dir="auto" className="block truncate text-title text-ink">{x.name}</span>
                        {x.via && <span dir="auto" className="block truncate text-preview text-muted">{x.via}</span>}
                      </span>
                      <input type="checkbox" className="sr-only peer" checked={on} disabled={!on && p.pick.length >= 100}
                        onChange={e => p.setPick(l => e.target.checked ? [...l, x.id] : l.filter(v => v !== x.id))} />
                      <span aria-hidden className={`w-[22px] h-[22px] shrink-0 rounded-full border-2 flex items-center justify-center transition-colors duration-[var(--dur-instant)]
                        peer-focus-visible:ring-2 peer-focus-visible:ring-green ${on ? 'bg-[var(--color-brand)] border-[var(--color-brand)] text-white' : 'border-[var(--color-muted)]'}`}>
                        {on && <Icon name="check" className="w-3.5 h-3.5" />}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            {view.id !== null && (
              <button type="button" className="w-full px-8 py-4 text-start text-body text-danger inline-flex items-center gap-3 hover:bg-[var(--color-selected)]" onClick={() => p.remove(view.id!)}>
                <Icon name="trash" className="w-5 h-5" />{t.priv.broadcastDelete}
              </button>
            )}
          </div>
          <div className="shrink-0 px-6 py-4 flex items-center gap-3">
            {p.error ? <p role="alert" className="flex-1 text-body text-danger">{p.error}</p> : <span className="flex-1" />}
            <button className={fab} aria-label={t.save} title={t.save}><Icon name="check" className="w-6 h-6" /></button>
          </div>
        </form>
      )}

      {view.kind === 'send' && (
        <form onSubmit={p.send} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 min-h-0 overflow-y-auto px-6 pt-2">
            <div className="flex items-center gap-3 pb-4">
              <span aria-hidden className="w-[49px] h-[49px] rounded-full bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name="megaphone" className="w-6 h-6" /></span>
              <span className="min-w-0 flex-1 text-preview text-muted">{current ? `${current.count} ${t.members}` : ''}</span>
              {current && <button type="button" className="text-body text-green hover:underline shrink-0" onClick={() => p.edit(current.id)}>{t.edit}</button>}
            </div>
            <p className="text-preview text-muted">{note}</p>
            {p.done && <p role="status" className="mt-4 text-body text-green font-bold flex items-center gap-1.5 animate-fade-in"><Icon name="check" className="w-5 h-5" />{t.priv.broadcastSent}</p>}
            {p.error && <p role="alert" className="mt-4 text-body text-danger">{p.error}</p>}
            {p.wait && <p role="status" className="mt-4 flex items-start gap-2.5 rounded-xl bg-[var(--color-input)] px-3.5 py-3 text-body text-ink"><Icon name="clock" className="w-[18px] h-[18px] mt-0.5 shrink-0 text-muted" /><span>{p.wait}</span></p>}
          </div>
          {/* The message box, shaped like the chat's composer, with the green send circle beside it. */}
          <div className="shrink-0 px-4 py-3 flex items-end gap-2">
            <div className="flex-1 min-w-0 rounded-[26px] px-4 py-2.5 bg-[var(--color-input)]">
              <textarea className="wa-composer-text w-full resize-none bg-transparent max-h-40" rows={3} maxLength={4000} autoFocus
                placeholder={t.priv.broadcastWrite} aria-label={t.priv.broadcastWrite} value={p.text} onChange={e => { p.setText(e.target.value); p.setDone(false); }} />
            </div>
            <button className={fab} disabled={p.busy || !p.text.trim()} aria-label={t.priv.broadcastSend} title={t.priv.broadcastSend}>
              {p.busy ? <Spinner /> : <Icon name="send" className="w-6 h-6 rtl:-scale-x-100" />}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
