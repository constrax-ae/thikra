// Reminders on the phone (TAM-03..05), kept by the server (server/routes/reminders.ts) so the web and the phone show the
// same list, and a due reminder rings by push even with the app closed. One list, as a light dashboard: what is waiting
// to be confirmed (found in a chat), then overdue, today and upcoming; recurring and completed on their own chips.
// A suggestion is never a reminder until its person adds it.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, Pressable, RefreshControl, ScrollView, UIManager, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from './api';
import { addToCalendar } from './reminderIcs';
import { askConfirm, toast } from './feedback';
import { isRtl, iso, locale, t } from './i18n';
import { Icon, type IconName } from './icons';
import { live } from './live';
import { goBack, openChatAt } from './nav';
import { useMe, useSession } from './session';
import { font, radius, space, usePalette } from './theme';
import { Chip, Field, Group, ListSkeleton, Muted, Page, PageBar, Sheet, SheetRow, ToggleRow, Txt } from './ui';

// The native date and time picker, in app builds that have it (an older build gets the quick times only).
type DTP = typeof import('@react-native-community/datetimepicker');
let picker: DTP | null = null;
try {
  const has = Platform.OS === 'android' || !!UIManager.hasViewManagerConfig?.('RNDateTimePicker');
  picker = has ? (require('@react-native-community/datetimepicker') as DTP) : null;
} catch { picker = null; }

export type Repeat = 'daily' | 'weekly' | 'monthly' | 'yearly';
export interface Reminder {
  id: number; title: string; notes: string | null; dueAt: string; tz: string; repeat: Repeat | null;
  state: 'suggested' | 'scheduled' | 'done' | 'dismissed'; snoozedUntil: string | null; source: 'manual' | 'ai';
  circleId: number | null; circleName: string | null; messageId: number | null; quote: string | null;
  shared: boolean; recipients: number[]; mine: boolean; createdAt: string; updatedAt: string;
}
type View_ = 'all' | 'suggested' | 'recurring' | 'done';

// ---- the counts, for the bell's badge -------------------------------------------------------------------------------
export interface Counts { today: number; overdue: number; suggested: number }
/** Overdue + waiting to be confirmed (as the web's bell), kept fresh on live frames, on coming back to the app and each minute. */
export function useReminderCounts(on: boolean): Counts | null {
  const [c, setC] = useState<Counts | null>(null);
  useEffect(() => {
    if (!on) return;
    const load = () => { void api<Counts>('/reminders/counts').then(setC).catch(() => {}); };
    load();
    const off = live.on(f => { if (f.t === 'reminders' || f.t === 'reminder_due' || f.t === 'open') load(); });
    const sub = AppState.addEventListener('change', s => { if (s === 'active') load(); });
    const timer = setInterval(load, 60_000);
    return () => { off(); sub.remove(); clearInterval(timer); };
  }, [on]);
  return c;
}
export const openReminders = (id?: number) => router.push(id ? { pathname: '/reminders', params: { id: String(id) } } : '/reminders');

// ---- times -----------------------------------------------------------------------------------------------------------
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
/** "Today 5:00 PM", "Tomorrow 9:00 AM", "Fri 26 Dec, 7:00 PM". */
export function whenLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
  if (sameDay(d, now)) return `${t.rmd.today} ${time}`;
  if (sameDay(d, addDays(now, 1))) return `${t.rmd.tomorrowW} ${time}`;
  if (sameDay(d, addDays(now, -1))) return `${t.rmd.yesterdayW} ${time}`;
  const date = d.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
  return `${date} ${time}`;
}
const quick = () => {
  const now = new Date();
  const in1h = new Date(now.getTime() + 3600_000); in1h.setSeconds(0, 0);
  const tonight = new Date(now); tonight.setHours(20, 0, 0, 0);
  const tomorrow = addDays(now, 1); tomorrow.setHours(9, 0, 0, 0);
  return [
    { k: 'in1h', label: t.rmd.in1h, at: in1h },
    ...(tonight.getTime() > now.getTime() + 15 * 60_000 ? [{ k: 'tonight', label: t.rmd.tonight, at: tonight }] : []),
    { k: 'tomorrow9', label: t.rmd.tomorrow9, at: tomorrow },
  ];
};
const repeatLabel = (r: Repeat) => t.rmd[r];

// ---- the screen ------------------------------------------------------------------------------------------------------
export function Reminders({ focus }: { focus?: number }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const me = useMe();
  const { refresh } = useSession();
  const [list, setList] = useState<Reminder[] | null>(null);
  const [view, setView] = useState<View_>('all');
  const [pulling, setPulling] = useState(false);
  const [acting, setActing] = useState<Reminder | null>(null);
  const [editing, setEditing] = useState<Reminder | 'new' | null>(null);
  const [suggestOn, setSuggestOn] = useState(me?.reminder_suggestions !== 0);
  const [summaryOn, setSummaryOn] = useState(me?.daily_summary === 1);   // off unless chosen
  const focused = useRef(false);
  const toShare = useRef<Reminder | null>(null);   // "Add to calendar" waits for the actions sheet to close

  const load = useCallback(() => api<Reminder[]>('/reminders?view=all').then(setList).catch(() => setList(l => l ?? [])), []);
  useEffect(() => {
    void load();
    const off = live.on(f => { if (f.t === 'reminders' || f.t === 'reminder_due' || f.t === 'open') void load(); });
    const sub = AppState.addEventListener('change', s => { if (s === 'active') void load(); });
    const timer = setInterval(() => { void load(); }, 30_000);   // the live socket is not always there (tamtim.com): catch up anyway
    return () => { off(); sub.remove(); clearInterval(timer); };
  }, [load]);
  // Opened from a reminder's notification: that reminder's actions, once it is in the list.
  useEffect(() => {
    if (!focus || !list || focused.current) return;
    const r = list.find(x => x.id === focus);
    if (r) { focused.current = true; setActing(r); }
  }, [focus, list]);

  const now = new Date();
  const parts = useMemo(() => {
    const l = list ?? [];
    const scheduled = l.filter(r => r.state === 'scheduled');
    return {
      suggested: l.filter(r => r.state === 'suggested'),
      overdue: scheduled.filter(r => new Date(r.dueAt) <= now),
      today: scheduled.filter(r => new Date(r.dueAt) > now && sameDay(new Date(r.dueAt), now)),
      upcoming: scheduled.filter(r => new Date(r.dueAt) > now && !sameDay(new Date(r.dueAt), now)),
      recurring: scheduled.filter(r => r.repeat),
      done: l.filter(r => r.state === 'done').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    };
  }, [list]);   // eslint-disable-line react-hooks/exhaustive-deps

  /** Do something to one reminder; the list shows it at once, then is read again from the server. */
  const act = async (r: Reminder, path: string, body: unknown, patch: Partial<Reminder> | null, done?: string) => {
    if (patch) setList(l => (l ?? []).map(x => (x.id === r.id ? { ...x, ...patch } : x)));
    else setList(l => (l ?? []).filter(x => x.id !== r.id));
    try { await api(path, { body: body as Record<string, unknown> }); if (done) toast(done); }
    catch { toast(t.rmd.failed); }
    void load();
  };
  const complete = (r: Reminder) => act(r, `/reminders/${r.id}/complete`, { done: r.state !== 'done' }, r.repeat && r.state !== 'done' ? {} : { state: r.state === 'done' ? 'scheduled' : 'done' });
  const confirm = (r: Reminder) => act(r, `/reminders/${r.id}/confirm`, {}, { state: 'scheduled' }, t.rmd.added);
  const dismiss = (r: Reminder) => act(r, `/reminders/${r.id}/dismiss`, {}, null);
  const snooze = (r: Reminder, minutes: number | null) => {
    const until = minutes ? new Date(Date.now() + minutes * 60_000) : (() => { const d = addDays(new Date(), 1); d.setHours(9, 0, 0, 0); return d; })();
    return act(r, `/reminders/${r.id}/snooze`, { until: until.toISOString() }, { dueAt: until.toISOString() }, t.rmd.snoozed.replace('{when}', whenLabel(until.toISOString())));
  };
  const remove = async (r: Reminder) => {
    if (!(await askConfirm({ title: t.rmd.deleteAsk, body: r.recipients.length ? t.rmd.deleteNote : undefined, ok: t.rmd.delete, danger: true }))) return;
    setList(l => (l ?? []).filter(x => x.id !== r.id));
    await api(`/reminders/${r.id}`, { method: 'DELETE' }).catch(() => toast(t.rmd.failed));
    void load();
  };

  const counts = { suggested: parts.suggested.length, recurring: parts.recurring.length, done: parts.done.length };
  const section = (title: string, rows: Reminder[], tone?: 'danger') => !!rows.length && (
    <View key={title} style={{ gap: space.xs }}>
      <Txt style={{ fontSize: 13.5, color: tone === 'danger' ? p.danger : p.muted, paddingHorizontal: space.lg * 2, ...font.medium }}>{title}</Txt>
      <View style={{ backgroundColor: p.card, borderRadius: 14, marginHorizontal: space.lg, overflow: 'hidden' }}>
        {rows.map((r, i) => <ReminderRow key={r.id} r={r} last={i === rows.length - 1} overdue={tone === 'danger'}
          onToggle={() => { void complete(r); }} onPress={() => setActing(r)} onConfirm={() => { void confirm(r); }} onDismiss={() => { void dismiss(r); }} />)}
      </View>
    </View>
  );
  // WhatsApp's empty pages: a large grey line icon, a short title, one quiet line.
  const empty = (body: string) => (
    <View style={{ alignItems: 'center', paddingHorizontal: space.xxl, paddingTop: space.xxl * 1.5, paddingBottom: space.xl, gap: space.sm }}>
      <Icon name="bell" size={56} color={p.muted} strokeWidth={1.3} />
      <Txt weight="bold" style={{ fontSize: 20, marginTop: space.sm, textAlign: 'center' }}>{t.rmd.empty}</Txt>
      <Muted style={{ fontSize: 15, lineHeight: 21, textAlign: 'center' }}>{body}</Muted>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: p.inset, paddingTop: inset.top }}>
      {Platform.OS === 'android' ? (
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ flex: 1 }}><PageBar title={t.rmd.title} onBack={goBack} /></View>
          <Pressable onPress={() => setEditing('new')} accessibilityRole="button" accessibilityLabel={t.rmd.add} hitSlop={8}
            style={({ pressed }) => ({ position: 'absolute', end: space.sm, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : 'transparent' })}>
            <Icon name="plus" size={26} color={p.ink} />
          </Pressable>
        </View>
      ) : (
        // WhatsApp's iPhone bar: back, the title in the middle, + at the end; no line under it.
        <View style={{ height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.sm }}>
          <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel={t.back} hitSlop={10}
            style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.5 : 1 })}>
            <Icon name="chevron" size={30} color={p.ink} strokeWidth={2} rotate={isRtl ? -90 : 90} />
          </Pressable>
          <Txt weight="bold" accessibilityRole="header" numberOfLines={1} style={{ position: 'absolute', left: 64, right: 64, textAlign: 'center', fontSize: 17 }}>{t.rmd.title}</Txt>
          <Pressable onPress={() => setEditing('new')} accessibilityRole="button" accessibilityLabel={t.rmd.add} hitSlop={10}
            style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.5 : 1 })}>
            <Icon name="plus" size={28} color={p.ink} strokeWidth={1.9} />
          </Pressable>
        </View>
      )}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: space.md, paddingVertical: space.sm, gap: space.sm }}>
        {(['all', 'suggested', 'recurring', 'done'] as const).map(v => (
          <Chip key={v} label={t.rmd[v]} on={view === v} count={v === 'all' ? undefined : counts[v] || undefined} onPress={() => setView(v)} />
        ))}
      </ScrollView>
      {!list ? <ListSkeleton rows={5} /> : (
        <ScrollView contentContainerStyle={{ paddingTop: space.sm, paddingBottom: inset.bottom + space.xxl, gap: space.lg }}
          refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => { setPulling(true); void load().finally(() => setPulling(false)); }} />}>
          {/* The morning summary: one notification at 8:00 with what is due today (the server sends it, in the person's time zone). */}
          {view === 'all' && (
            <View style={{ paddingHorizontal: space.lg }}><Group>
              <ToggleRow label={t.rmd.summary} note={t.rmd.summaryNote} value={summaryOn} onChange={v => {
                setSummaryOn(v);
                void api('/reminders/summary', { body: { on: v } }).then(() => refresh()).catch(() => { setSummaryOn(!v); toast(t.rmd.failed); });
              }} />
            </Group></View>
          )}
          {view === 'all' && (
            !parts.suggested.length && !parts.overdue.length && !parts.today.length && !parts.upcoming.length ? empty(t.rmd.emptyAll) : <>
              {section(t.rmd.suggested, parts.suggested)}
              {section(t.rmd.overdue, parts.overdue, 'danger')}
              {section(t.rmd.today, parts.today)}
              {section(t.rmd.upcoming, parts.upcoming)}
            </>
          )}
          {view === 'suggested' && (parts.suggested.length ? <>
            <Muted style={{ paddingHorizontal: space.lg * 2, fontSize: 13.5 }}>{t.rmd.suggestedNote}</Muted>
            {section(t.rmd.suggested, parts.suggested)}
          </> : empty(t.rmd.emptySuggested))}
          {view === 'recurring' && (parts.recurring.length ? section(t.rmd.recurring, parts.recurring) : empty(t.rmd.emptyRecurring))}
          {view === 'done' && (parts.done.length ? section(t.rmd.done, parts.done) : empty(t.rmd.emptyDone))}
          {view === 'all' && (
            <View style={{ paddingHorizontal: space.lg }}><Group note={t.rmd.suggestNote}>
              <ToggleRow label={t.rmd.suggest} value={suggestOn} onChange={v => {
                setSuggestOn(v);
                void api('/reminders/suggestions', { body: { on: v } }).then(() => refresh()).catch(() => { setSuggestOn(!v); toast(t.rmd.failed); });
              }} />
            </Group></View>
          )}
        </ScrollView>
      )}

      {/* One reminder's actions. */}
      <Sheet open={!!acting} onClose={() => setActing(null)} title={acting?.title}
        // The share sheet cannot open while this one is still closing (iOS drops it): it waits for the sheet to be gone.
        onClosed={() => { const r = toShare.current; toShare.current = null; if (r) addToCalendar(r).catch(() => toast(t.rmd.failed)); }}>
        {acting && (() => {
          const r = acting;
          const close = (f: () => void) => () => { setActing(null); f(); };
          return <>
            {r.state === 'suggested' ? <>
              <SheetRow icon="plus-circle" label={t.rmd.confirm} onPress={close(() => { void confirm(r); })} />
              {r.mine && <SheetRow icon="pen" label={t.rmd.edit} onPress={close(() => setEditing(r))} />}
              <SheetRow icon="x" label={t.rmd.dismiss} onPress={close(() => { void dismiss(r); })} />
            </> : <>
              <SheetRow icon="check" label={r.state === 'done' ? t.rmd.undo : t.rmd.complete} onPress={close(() => { void complete(r); })} />
              {r.state === 'scheduled' && <>
                <SheetRow icon="clock" label={`${t.rmd.snooze}: ${t.rmd.s10}`} onPress={close(() => { void snooze(r, 10); })} />
                <SheetRow icon="clock" label={`${t.rmd.snooze}: ${t.rmd.s60}`} onPress={close(() => { void snooze(r, 60); })} />
                <SheetRow icon="calendar" label={`${t.rmd.snooze}: ${t.rmd.sTomorrow}`} onPress={close(() => { void snooze(r, null); })} />
              </>}
              {r.mine && <SheetRow icon="pen" label={t.rmd.edit} onPress={close(() => setEditing(r))} />}
            </>}
            {r.state !== 'suggested' && r.state !== 'dismissed' && <SheetRow icon="calendar" label={t.rmd.toCalendar} onPress={close(() => { toShare.current = r; })} />}
            {!!r.circleId && !!r.messageId && <SheetRow icon="chats" label={t.rmd.openChat} onPress={close(() => openChatAt(null, r.circleId!, r.messageId!))} />}
            {r.mine && r.state !== 'suggested' && <SheetRow icon="trash" label={t.rmd.delete} danger onPress={close(() => { void remove(r); })} />}
          </>;
        })()}
      </Sheet>

      <ReminderEditor open={!!editing} reminder={editing === 'new' ? null : editing} meId={me?.id ?? 0}
        onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />
    </View>
  );
}

/** One reminder in the list: a round tick to complete it (a sparkle for a suggestion), what, when, how often, from where. */
function ReminderRow({ r, last, overdue, onToggle, onPress, onConfirm, onDismiss }: {
  r: Reminder; last: boolean; overdue?: boolean; onToggle: () => void; onPress: () => void; onConfirm: () => void; onDismiss: () => void;
}) {
  const p = usePalette();
  const done = r.state === 'done';
  const suggestion = r.state === 'suggested';
  const meta: Array<{ icon: IconName; text: string; danger?: boolean }> = [{ icon: 'clock', text: whenLabel(r.dueAt), danger: overdue }];
  if (r.repeat) meta.push({ icon: 'refresh', text: repeatLabel(r.repeat) });
  if (r.circleName) meta.push({ icon: 'chats', text: t.rmd.from.replace('{name}', iso(r.circleName)) });
  if (!r.mine) meta.push({ icon: 'group', text: t.rmd.sharedWithMe });
  else if (r.recipients.length) meta.push({ icon: 'group', text: t.rmd.sharedCount.replace('{n}', String(r.recipients.length)) });
  return (
    <Pressable onPress={onPress} onLongPress={onPress} accessibilityRole="button" accessibilityLabel={`${r.title}, ${whenLabel(r.dueAt)}`}
      style={({ pressed }) => ({ flexDirection: 'row', gap: space.md, paddingVertical: space.md, paddingStart: space.md, paddingEnd: space.lg, backgroundColor: pressed ? p.pressed : 'transparent' })}>
      {suggestion ? (
        <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: p.fill, marginTop: 1 }}>
          <Icon name="sparkle" size={16} color={p.gold} />
        </View>
      ) : (
        <Pressable onPress={onToggle} hitSlop={10} accessibilityRole="checkbox" accessibilityState={{ checked: done }} accessibilityLabel={done ? t.rmd.undo : t.rmd.complete}
          style={{ width: 28, height: 28, borderRadius: 14, borderWidth: done ? 0 : 2, borderColor: overdue ? p.danger : p.line, backgroundColor: done ? p.green : 'transparent',
            alignItems: 'center', justifyContent: 'center', marginTop: 1 }}>
          {done && <Icon name="check" size={16} color="#fff" strokeWidth={3} />}
        </Pressable>
      )}
      <View style={{ flex: 1, minWidth: 0, gap: 4, borderBottomWidth: 0 }}>
        <Txt numberOfLines={3} style={{ fontSize: 16, ...font.medium, color: done ? p.muted : p.ink, textDecorationLine: done ? 'line-through' : 'none' }}>{r.title}</Txt>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md, rowGap: 2 }}>
          {meta.map(m => (
            <View key={m.icon + m.text} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name={m.icon} size={12} color={m.danger ? p.danger : p.muted} />
              <Txt size="caption" style={{ color: m.danger ? p.danger : p.muted }}>{m.text}</Txt>
            </View>
          ))}
        </View>
        {suggestion && !!r.quote && r.quote !== r.title && (
          <Txt size="small" numberOfLines={2} style={{ color: p.muted, fontStyle: 'italic' }}>“{r.quote}”</Txt>
        )}
        {suggestion && (
          <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.xs }}>
            <Pressable onPress={onConfirm} accessibilityRole="button" style={({ pressed }) => ({ height: 34, paddingHorizontal: space.lg, borderRadius: radius.pill, backgroundColor: p.green, justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
              <Txt size="small" weight="bold" style={{ color: '#fff' }}>{t.rmd.confirm}</Txt>
            </Pressable>
            <Pressable onPress={onDismiss} accessibilityRole="button" style={({ pressed }) => ({ height: 34, paddingHorizontal: space.lg, borderRadius: radius.pill, backgroundColor: p.fill, justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
              <Txt size="small" weight="medium" style={{ color: p.ink }}>{t.rmd.dismiss}</Txt>
            </Pressable>
          </View>
        )}
      </View>
      {!last && <View style={{ position: 'absolute', bottom: 0, end: 0, start: space.md + 28 + space.md, height: 0.5, backgroundColor: p.line }} />}
    </Pressable>
  );
}

// ---- making and changing one ----------------------------------------------------------------------------------------
function ReminderEditor({ open, reminder, meId, onClose, onSaved }: { open: boolean; reminder: Reminder | null; meId: number; onClose: () => void; onSaved: () => void }) {
  const p = usePalette();
  const [title, setTitle] = useState('');
  const [at, setAt] = useState(new Date());
  const [repeat, setRepeat] = useState<Repeat | null>(null);
  const [notes, setNotes] = useState('');
  const [people, setPeople] = useState<Array<{ id: number; name: string }>>([]);
  const [chosen, setChosen] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    const start = reminder ? new Date(reminder.dueAt) : quick()[0].at;
    setTitle(reminder?.title ?? ''); setAt(start); setRepeat(reminder?.repeat ?? null); setNotes(reminder?.notes ?? ''); setChosen(reminder?.recipients ?? []);
    setPeople([]);
    // A reminder from a family or group chat can be shared with the people in it.
    if (reminder?.circleId && reminder.mine) {
      void api<{ kind: string; members: Array<{ id: number; name: string }> }>(`/circles/${reminder.circleId}`)
        .then(d => setPeople(d.kind === 'direct' ? [] : d.members.filter(m => m.id !== meId))).catch(() => {});
    }
  }, [open, reminder, meId]);

  const save = async () => {
    const name = title.trim();
    if (!name) return;
    if (at.getTime() <= Date.now() && !repeat) { toast(t.rmd.past); return; }
    setBusy(true);
    const body: Record<string, unknown> = { title: name, dueAt: at.toISOString(), repeat, notes: notes.trim() || null };
    try {
      if (!reminder) {
        let tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''; } catch { tz = ''; }
        await api('/reminders', { body: { ...body, ...(tz ? { tz } : {}) } });
      } else if (reminder.state === 'suggested') {
        await api(`/reminders/${reminder.id}/confirm`, { body: { title: name, dueAt: body.dueAt, repeat } });
        if (notes.trim() || chosen.length) await api(`/reminders/${reminder.id}`, { method: 'PATCH', body: { notes: body.notes, recipients: chosen } });
      } else {
        await api(`/reminders/${reminder.id}`, { method: 'PATCH', body: { ...body, recipients: chosen } });
      }
      toast(reminder ? t.rmd.saved : t.rmd.added);
      onSaved();
    } catch { toast(t.rmd.failed); }
    finally { setBusy(false); }
  };

  const pickAndroid = (mode: 'date' | 'time') => {
    const A = (picker as any)?.DateTimePickerAndroid;
    A?.open({ value: at, mode, is24Hour: false, minimumDate: mode === 'date' ? new Date() : undefined,
      onChange: (e: { type: string }, d?: Date) => { if (e.type === 'set' && d) setAt(d); } });
  };
  const Native = (picker as any)?.default as React.ComponentType<any> | undefined;

  return (
    <Page open={open} onClose={onClose} title={reminder ? t.rmd.edit : t.rmd.add} action={t.rmd.save} onAction={() => { void save(); }} off={!title.trim()} busy={busy}>
      <Field value={title} onChange={setTitle} placeholder={t.rmd.what} onCard autoFocus={!reminder} multiline maxLength={200} />
      <View style={{ gap: space.sm }}>
        <Txt size="small" weight="bold" style={{ color: p.muted, paddingHorizontal: space.xs }}>{t.rmd.when}</Txt>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {quick().map(q => <Chip key={q.k} label={q.label} on={Math.abs(q.at.getTime() - at.getTime()) < 60_000} onPress={() => setAt(q.at)} />)}
        </View>
        <View style={{ backgroundColor: p.card, borderRadius: radius.lg, padding: space.md, flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <Icon name="calendar" size={20} color={p.green} />
          {Platform.OS === 'ios' && Native ? (
            <Native value={at} mode="datetime" display="compact" minimumDate={new Date()} locale={locale()} onChange={(_: unknown, d?: Date) => { if (d) setAt(d); }}
              accentColor={p.green} style={{ flex: 1, alignSelf: 'stretch' }} />
          ) : Platform.OS === 'android' && picker ? (
            <View style={{ flexDirection: 'row', gap: space.sm, flex: 1 }}>
              <Chip label={at.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })} on={false} onPress={() => pickAndroid('date')} />
              <Chip label={at.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })} on={false} onPress={() => pickAndroid('time')} />
            </View>
          ) : <Txt style={{ flex: 1 }}>{whenLabel(at.toISOString())}</Txt>}
        </View>
      </View>
      <View style={{ gap: space.sm }}>
        <Txt size="small" weight="bold" style={{ color: p.muted, paddingHorizontal: space.xs }}>{t.rmd.repeat}</Txt>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {([null, 'daily', 'weekly', 'monthly', 'yearly'] as const).map(v => <Chip key={v ?? 'never'} label={v ? repeatLabel(v) : t.rmd.never} on={repeat === v} onPress={() => setRepeat(v)} />)}
        </View>
      </View>
      {!!people.length && (
        <Group title={t.rmd.shareWith} note={t.rmd.shareNote}>
          {people.map(m => <ToggleRow key={m.id} label={m.name} value={chosen.includes(m.id)} onChange={on => setChosen(c => (on ? [...c, m.id] : c.filter(x => x !== m.id)))} />)}
        </Group>
      )}
      <Field value={notes} onChange={setNotes} label={t.rmd.notes} placeholder={t.rmd.notesHint} onCard multiline maxLength={2000} />
      {!!reminder?.quote && <Muted style={{ paddingHorizontal: space.xs, fontStyle: 'italic' }}>“{reminder.quote}”</Muted>}
    </Page>
  );
}
