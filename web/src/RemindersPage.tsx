// Reminders (TAM-05): one page for what is due today, what is coming up, what is overdue, what Tamtim picked up from
// chats (suggestions to confirm or dismiss) and what is done. Wide: the list pane, with a welcome in the big pane.
// Narrow: the page itself. Data and sorting: reminderViews.ts.
//
// The server's reminders (GET /api/reminders, built by the app session for TAM-03..05) are used when the server has
// them. Until then (a 404) the page shows this browser's "remind me about this message" reminders, said to be on this device.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from './api';
import { useI18n, intlLocale, fill } from './i18n';
import { Icon } from './icons';
import { Dialog, SheetHead } from './Dialog';
import { Menu, type MenuItem } from './Menu';
import { PaneHead, HeadButton, Chips, SectionTitle, WaRow, RowAction, IconAvatar, PaneWelcome } from './WaParts';
import { live } from './live';
import { askConfirm, tellUser } from './confirm';
import { forget, remind, useReminders, JUMP_KEY, JUMP_EVENT } from './reminders';
import { VIEWS, bucket, firstView, fromDevice, nextAt, reminderIcs, snoozeTimes, type Repeat, type ServerReminder, type View } from './reminderViews';

type Mode = 'loading' | 'server' | 'device' | 'failed';

/** The reminders, from the server when it has them, else from this browser. */
function useReminderList(meId: number) {
  const device = useReminders(meId);
  const [mode, setMode] = useState<Mode>('loading');
  const [server, setServer] = useState<ServerReminder[]>([]);
  const load = useCallback(() => {
    api<ServerReminder[]>('/reminders?view=all')
      .then(list => { setServer(Array.isArray(list) ? list : []); setMode('server'); })
      .catch(e => setMode(e instanceof ApiError && e.status === 404 ? 'device' : m => (m === 'server' ? m : 'failed')));
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => live.on(f => { if (f.t === 'reminders') load(); }), [load]);
  const list = mode === 'server' ? server : mode === 'device' ? device.map(fromDevice) : [];
  return { mode, list, load };
}

/** Hands one reminder to the device's calendar as an .ics file. */
function addToCalendar(r: ServerReminder) {
  const url = URL.createObjectURL(new Blob([reminderIcs(r)], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = `${r.title.replace(/[\\/:*?"<>|\n]/g, ' ').trim().slice(0, 60) || 'reminder'}.ics`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
const localValue = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function RemindersPane({ meId }: { meId: number }) {
  const { t, lang } = useI18n();
  const { mode, list, load } = useReminderList(meId);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(i); }, []);
  const groups = useMemo(() => bucket(list, now), [list, now]);
  const [view, setView] = useState<View | null>(null);
  const shown: View = view ?? firstView(groups);
  const [adding, setAdding] = useState(false);
  const loc = intlLocale(lang);

  const when = (r: ServerReminder) => {
    const d = new Date(nextAt(r));
    const day = new Date(now);
    const time = d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === day.toDateString()) return `${t.today} · ${time}`;
    return d.toLocaleString(loc, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  };

  /** Runs one change on the server, then reloads; a failure is said, not swallowed. */
  const act = (p: Promise<unknown>) => p.then(load, () => void tellUser(t.errors.generic));
  const sid = (r: ServerReminder) => encodeURIComponent(String(r.id));
  const deviceId = (r: ServerReminder) => String(r.id).slice(2);

  const complete = (r: ServerReminder, done = true) => r.device ? forget(meId, deviceId(r)) : act(api(`/reminders/${sid(r)}/complete`, { body: { done } }));
  const snooze = (r: ServerReminder, until: number) => r.device
    ? remind(meId, { circleId: r.circleId!, messageId: r.messageId!, chat: r.title, at: until })
    : act(api(`/reminders/${sid(r)}/snooze`, { body: { until: new Date(until).toISOString() } }));
  const remove = async (r: ServerReminder) => {
    if (!(await askConfirm(t.rm.removeAsk, { confirmLabel: t.rm.remove, danger: true }))) return;
    if (r.device) forget(meId, deviceId(r)); else void act(api(`/reminders/${sid(r)}`, { method: 'DELETE' }));
  };
  const open = (r: ServerReminder) => {
    if (!r.circleId) return;
    if (r.messageId) { try { sessionStorage.setItem(JUMP_KEY, String(r.messageId)); } catch { /* opens without the jump */ } }
    location.hash = `#/circle/${r.circleId}`;
    window.dispatchEvent(new Event(JUMP_EVENT));
  };

  const rows = groups[shown];
  const snoozes = snoozeTimes(new Date(now));
  const [menu, setMenu] = useState<{ r: ServerReminder; at: { x: number; y: number } } | null>(null);
  const menuItems = (r: ServerReminder): MenuItem[] => shown === 'suggested' ? [
    { icon: 'check', label: t.rm.confirm, onSelect: () => void act(api(`/reminders/${sid(r)}/confirm`, { body: {} })) },
    { icon: 'x', label: t.rm.dismiss, onSelect: () => void act(api(`/reminders/${sid(r)}/dismiss`, { body: {} })) },
    ...(r.circleId ? [{ icon: 'chats' as const, label: t.rm.open, onSelect: () => open(r) }] : []),
  ] : shown === 'done' ? [
    ...(!r.device ? [{ icon: 'undo' as const, label: t.rm.undo, onSelect: () => void complete(r, false) }] : []),
    ...(r.mine !== false ? ['sep' as const, { icon: 'trash' as const, label: t.rm.remove, danger: true, onSelect: () => void remove(r) }] : []),
  ] : [
    { icon: 'check', label: t.rm.complete, onSelect: () => void complete(r) },
    { icon: 'clock', label: t.rm.snooze1h, onSelect: () => void snooze(r, snoozes.h1) },
    { icon: 'calendar', label: t.rm.snoozeTomorrow, onSelect: () => void snooze(r, snoozes.tomorrow) },
    { icon: 'upload', label: t.rm.toCalendar, onSelect: () => addToCalendar(r) },
    ...(r.circleId ? [{ icon: 'chats' as const, label: t.rm.open, onSelect: () => open(r) }] : []),
    ...(r.mine !== false ? ['sep' as const, { icon: 'trash' as const, label: t.rm.remove, danger: true, onSelect: () => void remove(r) }] : []),
  ];
  const short = (r: ServerReminder) => {
    const d = new Date(nextAt(r));
    if (d.toDateString() === new Date(now).toDateString()) return d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString(loc, { day: 'numeric', month: 'short' });
  };

  return (
    <div className="flex flex-col min-h-0 flex-1">
      <PaneHead title={t.rm.title}>
        {mode === 'server' && <HeadButton icon="plus-circle" label={t.rm.add} onClick={() => setAdding(true)} />}
      </PaneHead>
      <Chips<View> value={shown} onChange={setView} items={VIEWS.map(v => [v, t.rm[v], groups[v].length] as [View, string, number])} />
      {mode === 'device' && <p className="px-5 pb-2 text-caption text-muted">{t.rm.deviceNote}</p>}
      {shown === 'suggested' && mode === 'server' && <SuggestSwitch />}
        {shown === 'today' && mode === 'server' && <SummarySwitch />}

      <div className="flex-1 min-h-0 overflow-y-auto pb-4">
        {mode === 'failed' ? <p className="px-6 py-10 text-center text-muted">{t.errors.generic}</p>
          : mode === 'loading' ? null
          : !rows.length ? (
            <div className="px-10 pt-16 flex flex-col items-center text-center gap-2">
              <Icon name="bell" className="w-12 h-12 text-muted opacity-70" />
              <p className="mt-2 text-body text-ink">{t.rm.none[shown]}</p>
              {(shown === 'today' || shown === 'upcoming') && <p className="text-preview text-muted">{t.rm.noneNote}</p>}
            </div>
          ) : (<>
            {shown === 'suggested' && <SectionTitle>{t.rm.suggestedNote}</SectionTitle>}
            <ul className="wa-list">
              {rows.map(r => {
                const late = shown === 'overdue';
                return (
                  <WaRow key={r.id} menuLabel={t.chatOptions}
                    onMenu={at => setMenu({ r, at })}
                    onClick={() => (r.circleId ? open(r) : undefined)}
                    avatar={<IconAvatar icon={r.source === 'ai' ? 'sparkle' : shown === 'done' ? 'check' : 'bell'}
                      tone={r.source === 'ai' ? 'bg-gold/15 text-gold-dark' : late ? 'bg-danger/10 text-danger' : 'bg-green-soft text-on-soft'} />}
                    title={<span dir="auto" className={shown === 'done' ? 'line-through text-muted' : ''}><bdi>{r.title}</bdi></span>}
                    meta={short(r)} metaTone={late ? 'text-danger' : undefined}
                    sub={<span className="truncate" dir="auto">
                      {r.quote ? `“${r.quote}”` : when(r)}
                      {r.repeat ? ` · ${t.rm.repeatNames[r.repeat]}` : ''}
                      {r.circleName && !r.device ? <> · <bdi>{r.circleName}</bdi></> : null}
                    </span>}
                    end={shown === 'suggested'
                      ? <RowAction icon="check" label={t.rm.confirm} tone="text-green" onClick={() => void act(api(`/reminders/${sid(r)}/confirm`, { body: {} }))} />
                      : shown === 'done'
                        ? (!r.device ? <RowAction icon="undo" label={t.rm.undo} onClick={() => void complete(r, false)} /> : undefined)
                        : <RowAction icon="check" label={t.rm.complete} tone="text-muted hover:text-green" onClick={() => void complete(r)} />}
                  />
                );
              })}
            </ul>
          </>)}
      </div>
      {menu && <Menu at={menu.at} onClose={() => setMenu(null)} label={t.chatOptions} items={menuItems(menu.r)} />}
      {adding && <AddReminder onClose={() => setAdding(false)} onSaved={() => { setAdding(false); setView(null); load(); }} />}
    </div>
  );
}

/** "Suggest reminders from my chats": on unless turned off (TAM-04, "within user-enabled settings"). */
function SuggestSwitch() {
  const { t } = useI18n();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { api<{ reminder_suggestions?: number }>('/me').then(m => setOn(m.reminder_suggestions !== 0)).catch(() => setOn(true)); }, []);
  if (on === null) return null;
  const flip = () => { const next = !on; setOn(next); api('/reminders/suggestions', { body: { on: next } }).catch(() => { setOn(!next); void tellUser(t.errors.generic); }); };
  return (
    <label className="px-5 py-3 flex items-center gap-4 cursor-pointer shrink-0 hover:bg-[var(--color-selected)]">
      <Icon name="sparkle" className="w-5 h-5 text-muted shrink-0" />
      <span className="flex-1 text-body text-ink">{t.rm.suggestOn}</span>
      <input type="checkbox" role="switch" className="w-4 h-4 accent-[var(--color-brand)]" checked={on} onChange={flip} />
    </label>
  );
}

/** "Morning summary": at 8:00 your time, one notification with what is due today (TAM-05). Off unless turned on. */
function SummarySwitch() {
  const { t } = useI18n();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { api<{ daily_summary?: number }>('/me').then(m => setOn(m.daily_summary === 1)).catch(() => setOn(null)); }, []);
  if (on === null) return null;
  const flip = () => { const next = !on; setOn(next); api('/reminders/summary', { body: { on: next } }).catch(() => { setOn(!next); void tellUser(t.errors.generic); }); };
  return (
    <label className="px-5 py-3 flex items-center gap-4 cursor-pointer shrink-0 hover:bg-[var(--color-selected)]">
      <Icon name="bell" className="w-5 h-5 text-muted shrink-0" />
      <span className="flex-1 min-w-0">
        <span className="block text-body text-ink">{t.rm.summaryOn}</span>
        <span className="block text-caption text-muted">{t.rm.summaryHint}</span>
      </span>
      <input type="checkbox" role="switch" className="w-4 h-4 accent-[var(--color-brand)]" checked={on} onChange={flip} />
    </label>
  );
}

/** A reminder of your own: words, a day and time, how often. Server mode only. */
function AddReminder({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const [at, setAt] = useState(() => localValue(new Date(Date.now() + 3600_000)));
  const [repeat, setRepeat] = useState<Repeat>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    const due = new Date(at).getTime();
    if (!title.trim()) return;
    if (!Number.isFinite(due) || due <= Date.now()) { setError(t.rem.past); return; }
    setBusy(true); setError('');
    try {
      await api('/reminders', { body: { title: title.trim(), dueAt: new Date(due).toISOString(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone, repeat } });
      onSaved();
    } catch { setError(t.errors.generic); setBusy(false); }
  };
  return (
    <Dialog label={t.rm.add} onClose={onClose}>
      <SheetHead title={t.rm.add} onClose={onClose} />
      <form className="mt-4 space-y-4" onSubmit={e => { e.preventDefault(); void save(); }}>
        <label className="block">
          <span className="block text-caption text-muted mb-1">{t.rm.titleLabel}</span>
          <input className="field" required maxLength={200} autoFocus value={title} placeholder={t.rm.titlePh} onChange={e => setTitle(e.target.value)} dir="auto" />
        </label>
        <label className="block">
          <span className="block text-caption text-muted mb-1">{t.rm.when}</span>
          <input className="field" type="datetime-local" required value={at} onChange={e => setAt(e.target.value)} />
        </label>
        <label className="block">
          <span className="block text-caption text-muted mb-1">{t.rm.repeat}</span>
          <select className="field" value={repeat ?? 'none'} onChange={e => setRepeat(e.target.value === 'none' ? null : e.target.value as Repeat)}>
            {(['none', 'daily', 'weekly', 'monthly', 'yearly'] as const).map(k => <option key={k} value={k}>{t.rm.repeatNames[k]}</option>)}
          </select>
        </label>
        {error && <p role="alert" className="text-caption text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>{t.cancel}</button>
          <button className="btn btn-primary" disabled={busy || !title.trim()}>{t.rm.save}</button>
        </div>
      </form>
    </Dialog>
  );
}

/** The big pane beside the list on a wide screen. */
export function RemindersWelcome() {
  const { t } = useI18n();
  return <PaneWelcome icon="bell" title={t.rm.welcome} body={t.rm.welcomeBody} />;
}
