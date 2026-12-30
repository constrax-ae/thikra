// Event memories on the phone (Nabeel's "Temtem – Intelligent Event Memory & Family Tree", phases 1–4), the phone's
// version of web/src/MemoryUi.tsx: each memory's people, photos and place on its archive card, the filters (a person,
// a year, a kind of event, photos only), the plans and questions waiting for the family, the sheet where a family member
// corrects a memory (its words, day, place, people, photos, who may see it, merging) and sees every change made to it,
// and each person's choice to keep their photos in memories after deleting the message.

import { useEffect, useState } from 'react';
import { Alert, Image, Platform, Pressable, ScrollView, StyleSheet, UIManager, View } from 'react-native';
import { TextInput } from './Text';
import { api, ApiError, mediaSource, type CircleDetail } from './api';
import { alignStart, countText, isRtl, iso, locale, ltr, num, t } from './i18n';
import { Icon, type IconName } from './icons';
import { AppSwitch, Button, Chip, Muted, Picker, Sheet, Txt } from './ui';
import { font, radius, space, usePalette } from './theme';

/** A memory documented on request from a photo, a video or a voice note with no words has a marker for a title ("media:image"); the reader's own language says what it is. */
export const shownTitle = (title: string | null | undefined): string => {
  const x = title ?? '';
  if (!x.startsWith('media:')) return x;
  const words = t.archMediaTitle as Record<string, string>;
  return words[x.slice(6)] ?? words.mixed;
};

export interface MemoryPerson { id: number; name: string; role: 'primary' | 'participant' | 'relative' }
export interface MemoryPhoto { id: number; kind: 'image' | 'video'; thumb: number | null }
/** The memory fields the server adds to each archive entry (see server/routes/archive.ts). */
export interface MemoryFields {
  people?: MemoryPerson[]; photos?: MemoryPhoto[]; sources?: number; location?: string | null; dateSource?: string | null; edited?: boolean; canEdit?: boolean;
  confirmation?: 'confirmed' | 'pending'; question?: 'who' | 'when' | null; restricted?: boolean; access?: number[];
  /** Nabeel's spec: where the event stands, and how exactly its day is known ('none': only the words, eventDateText). */
  memoryStatus?: 'upcoming' | 'completed' | 'postponed' | 'cancelled'; datePrecision?: 'day' | 'month' | 'year' | 'none'; eventDateText?: string | null;
  /** The members whose messages told of it: like the managers, they always see it. */ tellers?: number[];
}
export interface MemoryEntry extends MemoryFields { id: number; title: string; summary: string; category: string | null; eventDate: string; kind: string }
export interface TreePerson { id: number; name: string; userId?: number | null; parents?: number[]; spouses?: number[]; memories?: number }
interface Change { id: number; actor: 'agent' | 'model' | 'person'; field: string; before: string | null; after: string | null; at: string; byName: string | null }

export const MEMORY_CATEGORIES = ['birthday', 'birth', 'engagement', 'marriage', 'pregnancy', 'graduation', 'career', 'retirement', 'achievement', 'quran', 'travel', 'relocation', 'gathering', 'health', 'passing', 'family_news'] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const errText = (e: unknown) => t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.failed;
/** A change's time: the server stores it in UTC ("2026-12-25 09:37:12"); shown in the phone's own time, as the web does. */
/** A day kept as "2026-12-27", written as people read it in the app's language ("Sunday, 27 December 2026"; short: "27 Dec 2026"). */
const dayText = (day: string, long = false) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));   // the phone's own midnight: no slip to the day before
  try { return d.toLocaleDateString(locale(), long ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } : { day: 'numeric', month: 'short', year: 'numeric' }); }
  catch { return day; }
};
const partText = (y: number, m: number | null, long: boolean) => {
  try { return new Date(y, (m ?? 1) - 1, 1).toLocaleDateString(locale(), m ? { month: long ? 'long' : 'short', year: 'numeric' } : { year: 'numeric' }); }
  catch { return m ? `${y}-${String(m).padStart(2, '0')}` : String(y); }
};
/** A date as the history keeps it: a whole day, a month ("2026-12"), a year ("2026"), or nothing known. */
export const dateValueText = (v: string | null | undefined, long = false) => {
  const s = (v ?? '').trim();
  if (!s) return t.mem.dateUnknown;
  const m = /^(\d{4})(?:-(\d{2}))?$/.exec(s);
  return m ? partText(Number(m[1]), m[2] ? Number(m[2]) : null, long) : dayText(s, long);
};
/**
 * The timeline's heading for a memory, as exactly as its date is known: its month, its year alone ("2019", never
 * "January 2019": the stored 1 January is no date), or "Date unknown".
 */
export function headingOf(e: { eventDate: string; datePrecision?: string | null }): string {
  if (e.datePrecision === 'none') return t.mem.dateUnknown;
  const m = /^(\d{4})-(\d{2})/.exec(String(e.eventDate ?? ''));
  if (!m) return t.mem.dateUnknown;
  return partText(Number(m[1]), e.datePrecision === 'year' ? null : Number(m[2]), true);
}
/**
 * Memories put under their headings, in the order the server sent them: each heading once, with everything that belongs
 * under it, and "Date unknown" last. An array of groups, not an object: a key like "2019" would jump ahead of the months.
 */
export function byHeading<T extends { eventDate: string; datePrecision?: string | null }>(list: T[]): Array<[string, T[]]> {
  const groups: Array<[string, T[]]> = [];
  const unknown: T[] = [];
  for (const e of list) {
    if (e.datePrecision === 'none' || !/^\d{4}-\d{2}/.test(String(e.eventDate ?? ''))) { unknown.push(e); continue; }
    const k = headingOf(e);
    const g = groups.find(x => x[0] === k);
    if (g) g[1].push(e); else groups.push([k, [e]]);
  }
  if (unknown.length) groups.push([t.mem.dateUnknown, unknown]);
  return groups;
}
/**
 * When a memory happened, no more exactly than it is known: the day, the month and year, the year alone, or, when no
 * date is known, the words it was told with ("last summer") or "Date unknown". 'card' is the short day on a timeline
 * card (the year only when it is not this one).
 */
export function whenText(e: { eventDate: string; datePrecision?: string | null; eventDateText?: string | null }, style: 'long' | 'short' | 'card' = 'short'): string {
  const precision = e.datePrecision ?? 'day';
  if (precision === 'none') return e.eventDateText?.trim() || t.mem.dateUnknown;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(e.eventDate ?? ''));
  if (!m) return e.eventDateText?.trim() || e.eventDate || t.mem.dateUnknown;
  if (precision === 'year') return partText(Number(m[1]), null, style === 'long');
  if (precision === 'month') return partText(Number(m[1]), Number(m[2]), style === 'long');
  if (style !== 'card') return dayText(m[0], style === 'long');
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  try { return d.toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }); }
  catch { return m[0]; }
}
const when = (at: string) => { const d = new Date(`${at.replace(' ', 'T')}Z`); return Number.isNaN(d.getTime()) ? at : d.toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }); };
const fillIn = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? String(v[k]) : m));
const count = (n: number, forms: string[]) => (n === 1 ? forms[0] : n === 2 ? forms[1] : n <= 10 ? forms[2] : forms[3]).replace('{n}', String(n));

/** A small rounded label: a place, a person, "some members only". */
function Pill({ icon, label, tone = 'plain' }: { icon: IconName; label: string; tone?: 'main' | 'plain' | 'quiet' | 'gold' }) {
  const p = usePalette();
  const bg = tone === 'main' ? p.greenSoft : tone === 'gold' ? '#c79a3b2e' : tone === 'quiet' ? 'transparent' : p.fill;
  const fg = tone === 'main' ? p.green : tone === 'gold' ? p.goldDark : tone === 'quiet' ? p.muted : p.ink;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, height: 26, paddingHorizontal: 9, borderRadius: 13, backgroundColor: bg,
      ...(tone === 'quiet' ? { borderWidth: StyleSheet.hairlineWidth, borderColor: p.line, borderStyle: 'dashed' as const } : {}) }}>
      <Icon name={icon} size={12} color={fg} />
      <Txt size="caption" weight={tone === 'main' ? 'heavy' : 'medium'} style={{ color: fg }} numberOfLines={1}>{label}</Txt>
    </View>
  );
}

/** Under a memory's words on its card: the place, the people (main person starred, relatives dashed), the photos, and a short note line. */
export function MemoryFacts({ e }: { e: MemoryEntry }) {
  const p = usePalette();
  const people = e.people ?? [], photos = e.photos ?? [];
  const notes = [
    (e.sources ?? 0) > 1 ? count(e.sources!, t.mem.told) : '',
    e.dateSource === 'message' ? t.mem.dayFromMessage : '',
    e.edited ? t.mem.edited : '',
  ].filter(Boolean);
  return (
    <View style={{ gap: space.sm }}>
      {(e.restricted || !!e.location || people.length > 0) && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {e.restricted && <Pill icon="lock" label={t.mem.restricted} tone="gold" />}
          {!!e.location && <Pill icon="location" label={e.location} />}
          {people.map(x => <Pill key={x.id} icon={x.role === 'primary' ? 'star-fill' : x.role === 'relative' ? 'group' : 'you'} label={x.name}
            tone={x.role === 'primary' ? 'main' : x.role === 'relative' ? 'quiet' : 'plain'} />)}
        </View>
      )}
      {photos.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
          {photos.map(x => (
            <View key={x.id} style={{ width: 72, height: 72, borderRadius: radius.md, overflow: 'hidden', backgroundColor: p.line }}>
              {x.kind === 'image' || x.thumb ? <Image source={mediaSource(`/api/media/${x.thumb ?? x.id}`)} style={{ width: 72, height: 72 }} />
                : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Icon name="video" size={22} color={p.muted} /></View>}
              {x.kind === 'video' && (
                <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
                  <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: '#00000080', alignItems: 'center', justifyContent: 'center' }}><Icon name="play" size={12} color="#fff" /></View>
                </View>
              )}
            </View>
          ))}
        </ScrollView>
      )}
      {notes.length > 0 && <Muted style={{ fontSize: 12 }}>{notes.join(' · ')}</Muted>}
    </View>
  );
}

// ---- filters ----------------------------------------------------------------------------------------------------------------

export interface MemoryFilter { person: number; year: number; category: string; photos: boolean }
export const NO_FILTER: MemoryFilter = { person: 0, year: 0, category: '', photos: false };
export const filterQuery = (f: MemoryFilter) =>
  `${f.person ? `&person=${f.person}` : ''}${f.year ? `&year=${f.year}` : ''}${f.category ? `&category=${f.category}` : ''}${f.photos ? '&photos=1' : ''}`;

/** A row of chips over the archive: whose memories, which year, which kind, photos only. Each opens its own picker. */
export function MemoryFilterBar({ tree, value, onChange }: { tree: TreePerson[]; value: MemoryFilter; onChange: (f: MemoryFilter) => void }) {
  const [open, setOpen] = useState<'' | 'person' | 'year' | 'kind'>('');
  const p = usePalette();
  const now = new Date().getFullYear();
  const personName = tree.find(x => x.id === value.person)?.name;
  return (
    <>
      {/* On the archive's page colour a quiet chip (the same colour as that page in light mode) read as bare words; on a card-coloured band it keeps its pill. */}
      <View style={{ borderRadius: 22, backgroundColor: p.card, overflow: 'hidden' }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, padding: 6 }} keyboardShouldPersistTaps="handled">
          {tree.length > 0 && <Chip label={personName ?? t.mem.everyone} on={!!value.person} onPress={() => setOpen('person')} />}
          <Chip label={value.year ? num(value.year) : t.mem.anyYear} on={!!value.year} onPress={() => setOpen('year')} />
          <Chip label={value.category ? (t.cat[value.category] ?? value.category) : t.mem.anyKind} on={!!value.category} onPress={() => setOpen('kind')} />
          <Chip label={t.mem.withPhotos} on={value.photos} onPress={() => onChange({ ...value, photos: !value.photos })} />
        </ScrollView>
      </View>
      <Picker open={open === 'person'} onClose={() => setOpen('')} title={t.mem.whose} value={value.person}
        options={[{ value: 0, label: t.mem.everyone }, ...tree.map(x => ({ value: x.id, label: x.name }))]} onPick={person => onChange({ ...value, person })} />
      <Picker open={open === 'year'} onClose={() => setOpen('')} title={t.mem.year} value={value.year} columns={3}
        options={[{ value: 0, label: t.mem.anyYear }, ...Array.from({ length: 30 }, (_, i) => ({ value: now - i, label: num(now - i) }))]} onPick={year => onChange({ ...value, year })} />
      <Picker open={open === 'kind'} onClose={() => setOpen('')} title={t.mem.kind} value={value.category}
        options={[{ value: '', label: t.mem.anyKind }, ...MEMORY_CATEGORIES.map(c => ({ value: c, label: t.cat[c] ?? c }))]} onPick={category => onChange({ ...value, category })} />
    </>
  );
}

// ---- waiting for the family: plans to confirm, the agent's questions -------------------------------------------------------------

/** "Waiting for the family" at the top of the archive. Nothing when nothing waits. */
export function MemoryWaiting({ circleId, tree, refreshKey, onChanged, lit }: { circleId: number; tree: TreePerson[]; refreshKey: number; onChanged: () => void;
  /** The memory opened from a gallery photo's "Event" badge: outlined for a moment. */ lit?: number | null }) {
  const p = usePalette();
  const [w, setW] = useState<{ pending: MemoryEntry[]; questions: MemoryEntry[] } | null>(null);
  const [error, setError] = useState('');
  const load = () => api<{ pending: MemoryEntry[]; questions: MemoryEntry[] }>(`/circles/${circleId}/archive/waiting`).then(setW).catch(() => setW(null));
  useEffect(() => { void load(); }, [circleId, refreshKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!w || (!w.pending.length && !w.questions.length)) return null;
  const mark = (id: number) => (lit === id ? { borderWidth: 2, borderColor: p.green, borderRadius: 12, padding: 8 } : null);
  async function act(path: string, body: unknown = {}) {
    setError('');
    try { await api(path, { body }); await load(); onChanged(); } catch (e) { setError(errText(e)); }
  }
  return (
    <View style={{ padding: 14, borderRadius: 18, backgroundColor: p.card, borderWidth: 1, borderColor: '#c79a3b80', gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="help" size={18} color={p.goldDark} />
        <Txt weight="bold" style={{ fontSize: 15 }}>{t.mem.waiting}</Txt>
      </View>
      {w.pending.map(e => (
        <View key={`p${e.id}`} style={[{ gap: 6, paddingTop: space.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line }, mark(e.id)]}>
          <Txt weight="medium">{shownTitle(e.title)}</Txt>
          <Muted style={{ fontSize: 13 }}>{fillIn(t.mem.planFor, { day: iso(whenText(e, 'long')) })}</Muted>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label={t.mem.happened} kind="soft" icon="check" onPress={() => { void act(`/archive/${e.id}/confirm`); }} style={{ flex: 1, minHeight: 40 }} />
            {e.canEdit && <Button label={t.mem.notHappened} kind="ghost" onPress={() => { void act(`/archive/${e.id}/not-happened`); }} style={{ flex: 1, minHeight: 40 }} />}
          </View>
        </View>
      ))}
      {w.questions.map(e => <View key={`q${e.id}`} style={mark(e.id)}><Question e={e} tree={tree} onAnswer={b => { void act(`/archive/${e.id}/answer`, b); }} /></View>)}
      {!!error && <Txt size="small" color="danger">{error}</Txt>}
    </View>
  );
}
function Question({ e, tree, onAnswer }: { e: MemoryEntry; tree: TreePerson[]; onAnswer: (b: unknown) => void }) {
  const p = usePalette();
  const [who, setWho] = useState(0);
  const [when, setWhen] = useState('');
  const [picking, setPicking] = useState(false);
  const ok = e.question === 'who' ? !!who : DATE.test(when) && when <= localToday();
  return (
    <View style={{ gap: 6, paddingTop: space.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line }}>
      <Txt weight="medium">{fillIn(e.question === 'who' ? t.mem.askWho : t.mem.askWhen, { title: iso(e.title) })}</Txt>
      {e.question === 'who'
        ? <Pressable onPress={() => setPicking(true)} accessibilityRole="button" style={{ height: 44, borderRadius: 12, paddingHorizontal: space.md, backgroundColor: p.fill, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="star" size={15} color={p.muted} /><Txt style={{ flex: 1 }}>{tree.find(x => x.id === who)?.name ?? t.mem.pickPerson}</Txt><Icon name="chevron" size={14} color={p.muted} />
          </Pressable>
        : <DateInput value={when} onChange={setWhen} />}
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button label={t.mem.answer} kind="soft" icon="check" disabled={!ok} onPress={() => onAnswer(e.question === 'who' ? { primary: who } : { eventDate: when })} style={{ flex: 1, minHeight: 40 }} />
        <Button label={t.mem.dontKnow} kind="ghost" onPress={() => onAnswer({ skip: true })} style={{ flex: 1, minHeight: 40 }} />
      </View>
      <Picker open={picking} onClose={() => setPicking(false)} title={t.mem.main} value={who} options={tree.map(x => ({ value: x.id, label: x.name }))} onPick={setWho} />
    </View>
  );
}

// The phone's own date picker, in builds that have it (the same guard as Reminders); an older build keeps the typed date.
type DTP = typeof import('@react-native-community/datetimepicker');
let dtp: DTP | null = null;
try { dtp = Platform.OS === 'android' || !!UIManager.hasViewManagerConfig?.('RNDateTimePicker') ? (require('@react-native-community/datetimepicker') as DTP) : null; } catch { dtp = null; }
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** A day shown in words ("Monday, December 28, 2026") and picked on the phone's calendar, never typed as 2026-12-28. */
function DateInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const p = usePalette();
  const valid = DATE.test(value);
  const day = valid ? new Date(`${value}T12:00:00`) : new Date();
  const today = new Date();
  // A memory is of something that happened: no later than today (a kept plan's own future day stays as it is).
  // Days are compared, not moments: `day` is noon, so a memory dated today read as "ahead" all morning and lost the limit.
  const max = value > ymd(today) ? undefined : today;
  const Native = (dtp as any)?.default as React.ComponentType<any> | undefined;
  const box = { minHeight: 48, borderRadius: 12, paddingHorizontal: space.md, backgroundColor: p.fill, flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.sm };
  if (dtp && Platform.OS === 'ios' && Native) return (
    <View style={box}>
      <Icon name="calendar" size={18} color={p.green} />
      <Native value={day} mode="date" display="compact" maximumDate={max} locale={locale()} accentColor={p.green} onChange={(_: unknown, d?: Date) => { if (d) onChange(ymd(d)); }} />
    </View>
  );
  if (dtp && Platform.OS === 'android') return (
    <Pressable accessibilityRole="button" accessibilityLabel={t.mem.date} accessibilityValue={{ text: valid ? dayText(value, true) : '' }}
      onPress={() => (dtp as any).DateTimePickerAndroid?.open({ value: day, mode: 'date', maximumDate: max, onChange: (e: { type: string }, d?: Date) => { if (e.type === 'set' && d) onChange(ymd(d)); } })}
      style={({ pressed }) => [box, pressed && { opacity: 0.8 }]}>
      <Icon name="calendar" size={18} color={p.green} />
      <Txt style={{ flex: 1, fontSize: 16 }}>{valid ? iso(dayText(value, true)) : value}</Txt>
    </Pressable>
  );
  return <TextInput value={value} onChangeText={v => onChange(v.trim())} placeholder="YYYY-MM-DD" placeholderTextColor={p.muted} keyboardType="numbers-and-punctuation" maxLength={10}
    accessibilityLabel={t.mem.date}
    style={{ height: 48, borderRadius: 12, paddingHorizontal: space.md, fontSize: 16, ...font.regular, color: p.ink, backgroundColor: p.fill, writingDirection: 'ltr', textAlign: 'left' }} />;
}

// ---- the edit sheet -------------------------------------------------------------------------------------------------------------

/** Correct a memory, add or take out its photos, choose who sees it, merge it with another; below, every change ever made. */
export function MemoryEditSheet({ entry, tree, circle, others, onClose, onSaved }: {
  entry: MemoryEntry | null; tree: TreePerson[]; circle: CircleDetail; others: MemoryEntry[]; onClose: () => void; onSaved: () => void;
}) {
  return (
    <Sheet open={!!entry} onClose={onClose} title={t.mem.edit}>
      {entry && <EditBody key={entry.id} entry={entry} tree={tree} circle={circle} others={others} onClose={onClose} onSaved={onSaved} />}
    </Sheet>
  );
}
function EditBody({ entry, tree, circle, others, onClose, onSaved }: { entry: MemoryEntry; tree: TreePerson[]; circle: CircleDetail; others: MemoryEntry[]; onClose: () => void; onSaved: () => void }) {
  const p = usePalette();
  // Android draws a prefilled one-line field scrolled to its end: Title and Place open at their start, free once touched.
  const [titleFree, setTitleFree] = useState(false);
  const [placeFree, setPlaceFree] = useState(false);
  const [f, setF] = useState({
    title: shownTitle(entry.title), summary: entry.summary, eventDate: entry.eventDate, location: entry.location ?? '', category: entry.category ?? 'family_news',
    primary: entry.people?.find(x => x.role === 'primary')?.id ?? 0, participants: (entry.people ?? []).filter(x => x.role === 'participant').map(x => x.id),
  });
  const [open, setOpen] = useState<'' | 'kind' | 'main' | 'merge'>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<Change[] | null>(null);
  const [rev, setRev] = useState(0);   // bumped after a photo or access change so the log below shows it at once
  useEffect(() => { api<Change[]>(`/archive/${entry.id}/history`).then(setHistory).catch(() => setHistory([])); }, [entry.id, rev]);
  const changed = () => { onSaved(); setRev(r => r + 1); };
  const input = { minHeight: 48, borderRadius: 12, paddingHorizontal: space.md, fontSize: 16, ...font.regular, color: p.ink, backgroundColor: p.fill };
  // A plan confirmed with "It happened" keeps its own day, which may still be ahead; the server refuses a day after today, so
  // a day left as it is is neither checked nor sent (only a day the person types must be today or earlier).
  // Known only by its month, its year or its words: no day is shown (the stored one is a stand-in), until one is picked.
  const inexact = !!entry.datePrecision && entry.datePrecision !== 'day';
  // Opening the calendar picks nothing: the date only becomes an exact day once a day is really chosen in it.
  const [dayOpen, setDayOpen] = useState(false);
  const [dayPicked, setDayPicked] = useState(false);
  const dayKept = inexact ? !dayPicked : f.eventDate === entry.eventDate;
  const dateOk = DATE.test(f.eventDate) && (dayKept || f.eventDate <= localToday());

  async function save() {
    if (!f.title.trim() || !f.summary.trim() || !dateOk) return;
    setBusy(true); setError('');
    try {
      await api(`/archive/${entry.id}`, { method: 'PATCH', body: {
        title: f.title === shownTitle(entry.title) ? entry.title : f.title, summary: f.summary, ...(dayKept ? {} : { eventDate: f.eventDate }), location: f.location.trim() || null, category: f.category,
        primary: f.primary || null, participants: f.participants.filter(id => id !== f.primary),
      } });
      onSaved(); onClose();
    } catch (e) { setError(errText(e)); setBusy(false); }
  }
  const nameOf = (id: string | null) => tree.find(x => String(x.id) === id)?.name ?? id ?? '';
  const describe = (h: Change) => {
    const field = t.mem.field[h.field] ?? h.field;
    if (h.field === 'primary' || h.field === 'participant') return `${field}: ${nameOf(h.after)}`;
    if (h.field === 'mergedFrom') return `${field}: ${shownTitle(h.before)}`;
    // Withdrawn says why when the server knows: put off for now, or not an event at all.
    if (h.field === 'withdrawn' && (h.after === 'deferred' || h.after === 'not_event')) return t.mem.withdrawnWhy[h.after];
    if (['title', 'summary', 'eventDate', 'location', 'category', 'status', 'details', 'eventDateText'].includes(h.field)) {
      const show = (v: string | null) => h.field === 'category' && v ? (t.cat[v] ?? v) : h.field === 'status' && v ? (t.mem.status[v] ?? v)
        : h.field === 'eventDate' ? dateValueText(v) : (v ?? '—');
      // Each value is kept as one piece and the arrow follows the app's reading direction, so "from → to" points the right way in Arabic and Urdu.
      return `${field}: ${iso(show(h.before))} ${isRtl ? '←' : '→'} ${iso(show(h.after))}`;
    }
    return field;
  };
  const pick = (label: string, value: string, onPress: () => void, icon: IconName) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => ({ height: 48, borderRadius: 12, paddingHorizontal: space.md, backgroundColor: pressed ? p.pressed : p.fill, flexDirection: 'row', alignItems: 'center', gap: 8 })}>
      <Icon name={icon} size={15} color={p.muted} /><Txt style={{ flex: 1 }} numberOfLines={1}>{value}</Txt><Icon name="chevron" size={14} color={p.muted} />
    </Pressable>
  );
  // Every memory of the family can be merged into, not only the ones the archive's filter is showing: asked for whole,
  // with no filter. Until it arrives (or if it fails) the list on screen stands in.
  const [whole, setWhole] = useState<MemoryEntry[] | null>(null);
  useEffect(() => { let on = true; api<MemoryEntry[]>(`/circles/${circle.id}/archive`).then(r => { if (on) setWhole(r); }).catch(() => {}); return () => { on = false; }; }, [circle.id]);
  const mergeChoices = (whole ?? others).filter(o => o.id !== entry.id && o.kind === 'event' && o.canEdit);

  return (
    // A plain box: the Sheet around it already scrolls. A scroll view of its own here could not be scrolled on Android
    // (a vertical one nested in another is ignored there), which left Save out of reach.
    <View style={{ gap: space.sm, paddingBottom: space.lg }}>
      <Muted style={{ fontSize: 12 }}>{t.mem.title}</Muted>
      <TextInput style={[input, alignStart()]} value={f.title} onChangeText={v => setF({ ...f, title: v })} maxLength={80} accessibilityLabel={t.mem.title}
        selection={titleFree ? undefined : { start: 0, end: 0 }} onFocus={() => setTitleFree(true)} />
      <Muted style={{ fontSize: 12 }}>{t.mem.description}</Muted>
      <TextInput style={[input, { minHeight: 96, paddingTop: 12, textAlignVertical: 'top' }]} multiline value={f.summary} onChangeText={v => setF({ ...f, summary: v })} maxLength={500} accessibilityLabel={t.mem.description} />
      <Muted style={{ fontSize: 12 }}>{t.mem.date}</Muted>
      {inexact && !dayOpen ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t.mem.date} accessibilityValue={{ text: iso(whenText(entry, 'long')) }}
          onPress={() => setDayOpen(true)}
          style={({ pressed }) => [{ minHeight: 48, borderRadius: 12, paddingHorizontal: space.md, backgroundColor: p.fill, flexDirection: 'row', alignItems: 'center', gap: space.sm }, pressed && { opacity: 0.8 }]}>
          <Icon name="calendar" size={18} color={p.green} />
          <Muted style={{ flex: 1, fontSize: 16 }}>—</Muted>
        </Pressable>
      ) : <DateInput value={f.eventDate} onChange={v => { setDayPicked(true); setF({ ...f, eventDate: v }); }} />}
      {/* Known only by its month, its year or its words: the field above needs a whole day to show, so what is really
          known is said here, and the date is left as it is unless a day is picked. */}
      {inexact && !dayPicked && (
        <Muted style={{ fontSize: 12 }}>{fillIn(t.mem.dateKnownAs, { when: iso(whenText(entry, 'long')) })}</Muted>
      )}
      <Muted style={{ fontSize: 12 }}>{t.mem.place}</Muted>
      <TextInput style={[input, alignStart()]} value={f.location} onChangeText={v => setF({ ...f, location: v })} placeholder={t.mem.placePh} placeholderTextColor={p.muted} maxLength={80} accessibilityLabel={t.mem.place}
        selection={placeFree ? undefined : { start: 0, end: 0 }} onFocus={() => setPlaceFree(true)} />
      <Muted style={{ fontSize: 12 }}>{t.mem.kind}</Muted>
      {pick(t.mem.kind, t.cat[f.category] ?? f.category, () => setOpen('kind'), 'sparkle')}
      {tree.length === 0 ? <Muted style={{ fontSize: 13 }}>{t.mem.noPeople}</Muted> : (
        <>
          <Muted style={{ fontSize: 12 }}>{t.mem.main}</Muted>
          {pick(t.mem.main, tree.find(x => x.id === f.primary)?.name ?? t.mem.noOne, () => setOpen('main'), 'star')}
          <Muted style={{ fontSize: 12 }}>{t.mem.others}</Muted>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {tree.filter(x => x.id !== f.primary).map(x => {
              const on = f.participants.includes(x.id);
              return <Chip key={x.id} label={x.name} on={on} onPress={() => setF({ ...f, participants: on ? f.participants.filter(y => y !== x.id) : [...f.participants, x.id] })} />;
            })}
          </View>
        </>
      )}
      {!!error && <Txt size="small" color="danger">{error}</Txt>}
      <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
        <Button label={t.cancel} kind="ghost" onPress={onClose} disabled={busy} style={{ flex: 1 }} />
        <Button label={t.mem.save} onPress={() => { void save(); }} busy={busy} disabled={!f.title.trim() || !f.summary.trim() || !dateOk} style={{ flex: 1 }} />
      </View>

      <EditPhotos entry={entry} circleId={circle.id} onChanged={changed} />
      <EditAccess entry={entry} circle={circle} onChanged={changed} />
      {mergeChoices.length > 0 && (
        <Section title={t.mem.merge}>
          <Muted style={{ fontSize: 13 }}>{t.mem.mergeNote}</Muted>
          {pick(t.mem.merge, t.mem.mergePick, () => setOpen('merge'), 'link')}
        </Section>
      )}

      <Section title={t.mem.history}>
        {history === null ? null : history.length === 0 ? <Muted style={{ fontSize: 13 }}>{t.mem.historyEmpty}</Muted> : history.map(h => (
          <View key={h.id} style={{ gap: 2 }}>
            <Txt size="small">{describe(h)}</Txt>
            <Muted style={{ fontSize: 11 }}>{`${iso(h.actor === 'person' ? (h.byName ?? '') : t.mem.actor[h.actor])} · ${iso(when(h.at))}`}</Muted>
          </View>
        ))}
      </Section>

      <Picker open={open === 'kind'} onClose={() => setOpen('')} title={t.mem.kind} value={f.category}
        options={MEMORY_CATEGORIES.map(c => ({ value: c as string, label: t.cat[c] ?? c }))} onPick={category => setF({ ...f, category })} />
      <Picker open={open === 'main'} onClose={() => setOpen('')} title={t.mem.main} value={f.primary}
        options={[{ value: 0, label: t.mem.noOne }, ...tree.map(x => ({ value: x.id, label: x.name }))]} onPick={primary => setF({ ...f, primary, participants: f.participants.filter(x => x !== primary) })} />
      <Picker open={open === 'merge'} onClose={() => setOpen('')} title={t.mem.mergePick} value={0}
        options={mergeChoices.map(o => ({ value: o.id, label: `${whenText(o)} · ${shownTitle(o.title)}` }))}
        onPick={into => {
          // Merging removes this memory and cannot be undone, so it is asked once more before it happens.
          const other = mergeChoices.find(o => o.id === into);
          Alert.alert(t.mem.merge, `${other ? `${whenText(other)} · ${shownTitle(other.title)}\n\n` : ''}${t.mem.mergeNote}`, [
            { text: t.cancel, style: 'cancel' },
            { text: t.mem.mergeDo, style: 'destructive', onPress: () => { api(`/archive/${entry.id}/merge`, { body: { into } }).then(() => { onSaved(); onClose(); }).catch(e => setError(errText(e))); } },
          ]);
        }} />
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const p = usePalette();
  return (
    <View style={{ gap: space.sm, marginTop: space.md, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line }}>
      <Txt weight="bold" style={{ fontSize: 15 }}>{title}</Txt>
      {children}
    </View>
  );
}

interface GalleryItem { id: number; kind: string; thumb?: number | null; messageId: number }
function EditPhotos({ entry, circleId, onChanged }: { entry: MemoryEntry; circleId: number; onChanged: () => void }) {
  const p = usePalette();
  const [photos, setPhotos] = useState<MemoryPhoto[]>(entry.photos ?? []);
  const [gallery, setGallery] = useState<GalleryItem[] | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [error, setError] = useState('');
  async function openGallery() {
    try {
      const [img, vid] = await Promise.all([api<GalleryItem[]>(`/circles/${circleId}/media?kind=image`), api<GalleryItem[]>(`/circles/${circleId}/media?kind=video`)]);
      const have = new Set(photos.map(x => x.id));
      setGallery([...img, ...vid].filter(g => !have.has(g.id)).sort((a, b) => b.messageId - a.messageId));
    } catch (e) { setError(errText(e)); }
  }
  async function add() {
    try {
      await api(`/archive/${entry.id}/media`, { body: { mediaIds: picked } });
      setPhotos(x => [...x, ...(gallery ?? []).filter(g => picked.includes(g.id)).map(g => ({ id: g.id, kind: g.kind as 'image' | 'video', thumb: g.thumb ?? null }))]);
      setGallery(null); setPicked([]); onChanged();
    } catch (e) { setError(errText(e)); }
  }
  async function remove(id: number) {
    try { await api(`/archive/${entry.id}/media/${id}`, { method: 'DELETE' }); setPhotos(x => x.filter(y => y.id !== id)); onChanged(); } catch (e) { setError(errText(e)); }
  }
  const tile = (x: { id: number; kind: string; thumb?: number | null }, size: number) => x.kind === 'image' || x.thumb
    ? <Image source={mediaSource(`/api/media/${x.thumb ?? x.id}`)} style={{ width: size, height: size }} />
    : <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}><Icon name="video" size={20} color={p.muted} /></View>;
  return (
    <Section title={t.mem.photos}>
      {photos.length === 0 ? <Muted style={{ fontSize: 13 }}>{t.mem.noPhotos}</Muted> : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {photos.map(x => (
            <View key={x.id} style={{ width: 68, height: 68, borderRadius: radius.md, overflow: 'hidden', backgroundColor: p.line }}>
              {tile(x, 68)}
              <Pressable onPress={() => { void remove(x.id); }} accessibilityRole="button" accessibilityLabel={t.mem.removePhoto} hitSlop={6}
                style={{ position: 'absolute', top: 3, end: 3, width: 24, height: 24, borderRadius: 12, backgroundColor: '#00000099', alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="x" size={13} color="#fff" />
              </Pressable>
            </View>
          ))}
        </View>
      )}
      {gallery === null ? <Button label={t.mem.addPhotos} kind="ghost" icon="plus" onPress={() => { void openGallery(); }} /> : (
        <>
          {gallery.length === 0 ? <Muted style={{ fontSize: 13 }}>{t.mem.galleryEmpty}</Muted> : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
              {gallery.slice(0, 60).map((g, i) => {
                const on = picked.includes(g.id);
                return (
                  <Pressable key={g.id} onPress={() => setPicked(v => on ? v.filter(x => x !== g.id) : [...v, g.id])} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${g.kind === 'video' ? t.attachVideo : t.photo} ${i + 1}`}
                    style={{ width: 64, height: 64, borderRadius: radius.sm, overflow: 'hidden', backgroundColor: p.line, borderWidth: on ? 3 : 0, borderColor: p.green }}>
                    {tile(g, 64)}
                    {on && <View style={{ position: 'absolute', top: 3, end: 3, width: 20, height: 20, borderRadius: 10, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center' }}><Icon name="check" size={12} color="#fff" /></View>}
                  </Pressable>
                );
              })}
            </View>
          )}
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label={t.cancel} kind="ghost" onPress={() => { setGallery(null); setPicked([]); }} style={{ flex: 1 }} />
            <Button label={fillIn(t.mem.addN, { n: picked.length })} disabled={!picked.length} onPress={() => { void add(); }} style={{ flex: 1 }} />
          </View>
        </>
      )}
      {!!error && <Txt size="small" color="danger">{error}</Txt>}
    </Section>
  );
}

function EditAccess({ entry, circle, onChanged }: { entry: MemoryEntry; circle: CircleDetail; onChanged: () => void }) {
  const [ids, setIds] = useState<number[]>(entry.access ?? []);
  const [some, setSome] = useState(!!entry.restricted);
  const [error, setError] = useState('');
  async function save(next: number[]) {
    setError('');
    try { await api(`/archive/${entry.id}/access`, { method: 'PUT', body: { userIds: next } }); setIds(next); onChanged(); } catch (e) { setError(errText(e)); }
  }
  // Not offered: the managers and whoever told the memory. They always see it, so a tick would mean nothing.
  const managers = new Set([...circle.members.filter(m => m.role === 'owner' || m.role === 'admin').map(m => m.id), ...(entry.tellers ?? [])]);
  return (
    <Section title={t.mem.access}>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Chip label={t.mem.accessAll} on={!some} onPress={() => { setSome(false); if (ids.length) void save([]); }} />
        <Chip label={t.mem.accessSome} on={some} onPress={() => setSome(true)} />
      </View>
      {some && (
        <>
          {/* Nobody left to offer (everyone is a manager or told it): only the first sentence, not a question with no choices under it. */}
          <Muted style={{ fontSize: 13 }}>{circle.members.some(m => !managers.has(m.id)) ? t.mem.accessNote : t.mem.accessNote.split(/(?<=[.۔。])\s*/)[0]}</Muted>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {circle.members.filter(m => !managers.has(m.id)).map(m => {
              const on = ids.includes(m.id);
              return <Chip key={m.id} label={m.name} on={on} onPress={() => { void save(on ? ids.filter(x => x !== m.id) : [...ids, m.id]); }} />;
            })}
          </View>
        </>
      )}
      {!!error && <Txt size="small" color="danger">{error}</Txt>}
    </Section>
  );
}

// ---- the family tree's links, suggestions, and the person's own photo choice ---------------------------------------------------------

/** Parents (up to two) and spouses for a person, chosen by a manager from the tree; never guessed. */
export function FamilyLinks({ self, people, parents, spouses, onChange }: {
  self: number | null; people: TreePerson[]; parents: number[]; spouses: number[]; onChange: (v: { parents: number[]; spouses: number[] }) => void;
}) {
  const others = people.filter(x => x.id !== self);
  if (!others.length) return null;
  return (
    <View style={{ gap: 6 }}>
      <Muted style={{ fontSize: 12 }}>{t.mem.parents}</Muted>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {others.map(x => { const on = parents.includes(x.id); return (
          <Chip key={x.id} label={x.name} on={on} onPress={() => { if (on || parents.length < 2) onChange({ parents: on ? parents.filter(y => y !== x.id) : [...parents, x.id], spouses }); }} />
        ); })}
      </View>
      <Muted style={{ fontSize: 12 }}>{t.mem.spouse}</Muted>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {others.map(x => { const on = spouses.includes(x.id); return (
          <Chip key={x.id} label={x.name} on={on} onPress={() => onChange({ parents, spouses: on ? spouses.filter(y => y !== x.id) : [...spouses, x.id] })} />
        ); })}
      </View>
    </View>
  );
}

/** After saving a person: the memories whose messages name them, offered to link to them (spec §7). */
export function MemorySuggestions({ personId, onDone }: { personId: number; onDone: () => void }) {
  const p = usePalette();
  const [list, setList] = useState<Array<{ id: number; title: string; eventDate: string }> | null>(null);
  useEffect(() => { api<Array<{ id: number; title: string; eventDate: string }>>(`/persons/${personId}/memory-suggestions`).then(setList).catch(() => setList([])); }, [personId]);
  if (!list?.length) return null;
  return (
    <View style={{ margin: space.md, padding: space.md, borderRadius: 14, backgroundColor: p.greenSoft, gap: space.sm }}>
      <Txt weight="bold" size="small" style={{ color: p.onSoft }}>{countText(list.length, t.mem.suggest)}</Txt>
      {list.map(e => <Muted key={e.id} numberOfLines={1} style={{ fontSize: 13 }}>{`${dayText(e.eventDate)} · ${shownTitle(e.title)}`}</Muted>)}
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button label={t.mem.notNow} kind="ghost" onPress={onDone} style={{ flex: 1, minHeight: 40 }} />
        <Button label={t.mem.link} onPress={() => { api(`/persons/${personId}/link-memories`, { body: { entryIds: list.map(e => e.id) } }).catch(() => {}).finally(onDone); }} style={{ flex: 1, minHeight: 40 }} />
      </View>
    </View>
  );
}

/** "Keep my photos in memories": each person's own choice, off unless they turn it on. */
export function KeepPhotosRow() {
  const p = usePalette();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { api<{ keepPhotos: boolean }>('/me/memory-prefs').then(r => setOn(r.keepPhotos)).catch(() => setOn(null)); }, []);
  if (on === null) return null;
  const flip = (next: boolean) => { setOn(next); api('/me/memory-prefs', { method: 'PUT', body: { keepPhotos: next } }).catch(() => setOn(!next)); };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, backgroundColor: p.card }}>
      <Icon name="image" size={20} color={p.muted} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt weight="medium">{t.mem.keepPhotos}</Txt>
        <Muted style={{ fontSize: 12 }}>{t.mem.keepPhotosHint}</Muted>
      </View>
      <AppSwitch value={on} onChange={flip} label={t.mem.keepPhotos} />
    </View>
  );
}
