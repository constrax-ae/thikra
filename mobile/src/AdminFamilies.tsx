// Admin → Families, as the web's "Families" tab: find a family, see its plan, storage and members, and act on it. Metadata
// only, numbers masked. Arabic and English only.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, View } from 'react-native';
import { TextInput } from './Text';
import { api } from './api';
import { codeOf, SkLine, useAdmin, words } from './AdminKit';
import { toast } from './feedback';
import { Icon } from './icons';
import { iso, lang, locale, ltr, t } from './i18n';
import { font, radius, space, usePalette } from './theme';
import { Badge, Button, Card, FadeIn, Group, Muted, Sheet, Skeleton, Txt } from './ui';

interface Note { id: number; body: string; createdAt: string; author: string | null }
interface Family {
  id: number; name: string; members: number; archived: number; openReports: number; lastActivity: string | null; frozen: boolean; frozenReason: string | null;
  plan: string; status: string; usedGB: number; quotaGB: number; percent: number;
  // Only on the single-family answer.
  bonusGB?: number; periodEnd?: string | null; membersList?: Array<{ id: number; name: string; phone: string; role: string; suspended: boolean }>;
  notes?: Note[]; history?: Array<{ action: string; createdAt: string; actor: string | null }>; supportCases?: number;
}
type Confirm = { kind: 'freeze' } | { kind: 'transfer' | 'remove-member'; userId: number; name: string };

const PAGE = 50;
const PLANS = ['free', 'family', 'heritage'];
/** An Arabic keyboard types its own digits and decimal mark; the server is sent Latin ones. */
const decimal = (v: string) => v.replace(/[٠-٩۰-۹]/g, c => String(c.charCodeAt(0) & 0xf)).replace(/[,٫]/g, '.').replace(/[^\d.]/g, '');
/** The server's times are UTC, "YYYY-MM-DD HH:MM:SS". */
const when = (s: string) => {
  const d = new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString(locale(), { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const toDate = (s: string) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return y && m && d ? new Date(y, m - 1, d) : null; };
const iso8601 = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = (s: string) => toDate(s)?.toLocaleDateString(locale(), { year: 'numeric', month: 'short', day: 'numeric' }) ?? s;
const planName = (plan: string) => (t.plans as Record<string, string>)[plan] ?? plan;
/** "3 members", with Arabic's own number forms (the web's memberCount). */
function memberCount(n: number): string {
  if (lang !== 'ar') return `${n} ${n === 1 ? t.ppMemberWord : t.ppMembersWord}`;
  if (n === 1) return 'عضو واحد';
  if (n === 2) return 'عضوان';
  const k = n % 100;
  return k >= 3 && k <= 10 ? `${n} أعضاء` : `${n} عضواً`;
}

function useInput() {
  const p = usePalette();
  return { minHeight: 48, borderWidth: 1, borderColor: p.line, borderRadius: radius.md + 2, paddingHorizontal: space.md, fontSize: 16, ...font.regular, color: p.ink, backgroundColor: p.fill };
}

function Initial({ name, size = 42 }: { name: string; size?: number }) {
  const p = usePalette();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: p.greenSoft }}>
      <Txt weight="bold" style={{ fontSize: size * 0.4, color: p.onSoft }}>{(name.trim()[0] ?? '?').toUpperCase()}</Txt>
    </View>
  );
}

function Pill({ label, on, onPress, disabled }: { label: string; on: boolean; onPress: () => void; disabled?: boolean }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="radio" accessibilityState={{ checked: on, disabled }} accessibilityLabel={label}
      style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: space.md, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
        borderColor: on ? p.green : p.line, backgroundColor: on ? p.greenSoft : pressed ? p.pressed : 'transparent' })}>
      <Txt weight={on ? 'bold' : 'regular'} style={{ fontSize: 14, color: on ? p.onSoft : p.ink }}>{label}</Txt>
    </Pressable>
  );
}

/** How full the family's archive is: green, then amber from 80%, then red from 95%. */
function Bar({ percent }: { percent: number }) {
  const p = usePalette();
  return (
    <View accessible accessibilityLabel={`${t.ppStorage}: ${percent}%`} style={{ height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: p.fill, borderWidth: 1, borderColor: p.line, flexDirection: 'row' }}>
      <View style={{ width: `${Math.max(2, Math.min(100, percent))}%`, borderRadius: 4, backgroundColor: percent >= 95 ? p.danger : percent >= 80 ? p.goldDark : p.green }} />
    </View>
  );
}

/** The last paid day: a month calendar that opens in place (the web's date field). Any day may be picked, or none. */
function DayField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const p = usePalette();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => toDate(value) ?? new Date());
  const step = (years: number, months: number) => setMonth(new Date(month.getFullYear() + years, month.getMonth() + months, 1));
  const lead = (new Date(month.getFullYear(), month.getMonth(), 1).getDay() + 6) % 7;   // weeks start on Monday
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = [...Array<null>(lead).fill(null), ...Array.from({ length: count }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))];
  const arrow = (label: string, turn: number, onPress: () => void) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name="chevron" size={20} color={p.green} rotate={turn} />
    </Pressable>
  );
  const header = (label: string, back: () => void, on: () => void) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', direction: 'ltr' }}>
      {arrow(`${label} −`, 90, back)}
      <Txt weight="medium" style={{ flex: 1, textAlign: 'center' }}>{label}</Txt>
      {arrow(`${label} +`, -90, on)}
    </View>
  );
  return (
    <View style={{ gap: space.sm }}>
      <Txt weight="medium" style={{ fontSize: 14 }}>{t.capUntil}</Txt>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Pressable onPress={() => { Keyboard.dismiss(); setOpen(v => !v); }} accessibilityRole="button" accessibilityState={{ expanded: open }}
          accessibilityLabel={`${t.capUntil}: ${value ? day(value) : '—'}`}
          style={{ flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, borderRadius: radius.md + 2, borderWidth: 1, borderColor: p.line, backgroundColor: p.fill }}>
          <Icon name="calendar" size={18} color={p.muted} />
          <Txt style={{ flex: 1 }}>{value ? day(value) : '—'}</Txt>
        </Pressable>
        {!!value && (
          <Pressable onPress={() => onChange('')} accessibilityRole="button" accessibilityLabel={`${t.ppRemove}: ${t.capUntil}`} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="x" size={18} color={p.muted} />
          </Pressable>
        )}
      </View>
      {open && (
        <View>
          {header(String(month.getFullYear()), () => step(-1, 0), () => step(1, 0))}
          {header(month.toLocaleDateString(locale(), { month: 'long' }), () => step(0, -1), () => step(0, 1))}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {Array.from({ length: 7 }, (_, i) => (
              <Txt key={`w${i}`} size="caption" color="muted" style={{ width: `${100 / 7}%`, textAlign: 'center' }}>{new Date(2024, 0, 1 + i).toLocaleDateString(locale(), { weekday: 'narrow' })}</Txt>
            ))}
            {cells.map((d, i) => {
              if (!d) return <View key={`e${i}`} style={{ width: `${100 / 7}%`, height: 44 }} />;
              const on = iso8601(d) === value;
              return (
                <Pressable key={iso8601(d)} onPress={() => { onChange(iso8601(d)); setOpen(false); }} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={day(iso8601(d))}
                  style={{ width: `${100 / 7}%`, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                  <View style={{ width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? p.brand : 'transparent' }}>
                    <Txt weight={on ? 'heavy' : 'regular'} color={on ? 'onBrand' : 'ink'}>{d.getDate()}</Txt>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}
    </View>
  );
}

/** Private staff notes: write one, read the last twenty. */
function NotesBox({ id, notes, reload }: { id: number; notes: Note[]; reload: () => void }) {
  const p = usePalette();
  const input = useInput();
  const { refused } = useAdmin();
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function add() {
    if (busy || !body.trim()) return;
    setBusy(true); setError('');
    try { await api('/admin/notes', { body: { type: 'circle', id, body } }); setBody(''); Keyboard.dismiss(); reload(); }
    catch (e) { const c = codeOf(e); if (!refused(c)) setError(words(c)); }
    finally { setBusy(false); }
  }
  return (
    <View style={{ gap: space.sm }}>
      <Txt weight="medium" accessibilityRole="header" style={{ fontSize: 14, color: p.muted }}>{t.ppNotes}</Txt>
      <TextInput style={[input, { paddingVertical: 12, maxHeight: 120 }]} value={body} onChangeText={setBody} maxLength={1000} multiline
        placeholder={t.ppNotePh} placeholderTextColor={p.muted} accessibilityLabel={t.ppNotes} />
      <Button label={t.ppAddNote} kind="soft" busy={busy} disabled={!body.trim()} onPress={() => { void add(); }} style={{ minHeight: 46 }} />
      {!!error && <Txt size="small" color="danger" accessibilityLiveRegion="polite">{error}</Txt>}
      {notes.map(n => (
        <View key={n.id} style={{ borderRadius: radius.md, backgroundColor: p.fill, paddingHorizontal: space.md, paddingVertical: space.sm, gap: 2 }}>
          <Txt style={{ fontSize: 15, lineHeight: 21 }}>{n.body}</Txt>
          <Muted style={{ fontSize: 12 }}>{`${n.author ? iso(n.author) : '—'} · ${when(n.createdAt)}`}</Muted>
        </View>
      ))}
    </View>
  );
}

/** Families while they load: the real row's shape (the initial, the name and plan, members and space used, the bar). */
function RowsSkeleton() {
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={t.loading}>
      <Group>
        {[0, 1, 2, 3, 4].map(i => (
          <View key={i} style={{ gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.md }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <Skeleton height={36} width={36} radius={18} />
              <SkLine flex w={i % 2 ? '46%' : '62%'} h={13} box={22} />
              <Skeleton height={20} width={52} radius={10} />
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', height: 18 }}>
              <Skeleton height={10} width={i % 2 ? 150 : 128} radius={5} /><Skeleton height={10} width={66} radius={5} />
            </View>
            <Skeleton height={8} radius={4} />
          </View>
        ))}
      </Group>
    </View>
  );
}

/** One family while it loads: the initial and plan, its counts and space, what can be done, then its members. */
function FamilySkeleton({ canAct }: { canAct: boolean }) {
  const p = usePalette();
  const section = { paddingTop: space.lg, borderTopWidth: 1, borderTopColor: p.line, gap: space.sm };
  return (
    <View style={{ gap: space.lg }} accessibilityRole="progressbar" accessibilityLabel={t.loading}>
      <View style={{ gap: space.sm }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Skeleton height={48} width={48} radius={24} /><Skeleton height={20} width={56} radius={10} />
        </View>
        <SkLine w="92%" h={10} box={20} /><SkLine w="60%" h={10} box={20} />
        <Skeleton height={8} radius={4} />
      </View>
      {canAct && <View style={section}><Skeleton height={48} radius={radius.md + 2} /><Skeleton height={50} radius={radius.md + 2} /></View>}
      <View style={section}>
        <SkLine w="24%" h={10} box={19} />
        {[0, 1, 2].map(i => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.xs }}>
            <Skeleton height={34} width={34} radius={17} />
            <View style={{ flex: 1 }}><SkLine w={i % 2 ? '40%' : '54%'} h={12} box={21} /><SkLine w="48%" h={9} box={17} /></View>
            <Skeleton height={9} width={48} radius={4} />
          </View>
        ))}
      </View>
    </View>
  );
}

export function AdminFamilies({ focus }: { focus?: number | null }) {
  const p = usePalette();
  const input = useInput();
  const { role, refused } = useAdmin();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [list, setList] = useState<Family[] | null>(null);
  const [failed, setFailed] = useState('');
  const [more, setMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  /** Which family the sheet is about. Kept while it slides away. */
  const [picked, setPicked] = useState<{ id: number; name: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<Family | null>(null);
  const [selFailed, setSelFailed] = useState('');
  const [reason, setReason] = useState('');
  const [bonus, setBonus] = useState('');
  const [plan, setPlan] = useState('free');
  const [until, setUntil] = useState('');
  const [planReason, setPlanReason] = useState('');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const refusedRef = useRef(refused); refusedRef.current = refused;
  /** What was last searched for: "More" and the refresh after an action ask for the same thing. */
  const asked = useRef({ q: '', filter: 'all' });
  const seq = useRef(0);
  const current = useRef(0);

  const path = (before?: number) => {
    const a = asked.current;
    return `/admin/families?q=${encodeURIComponent(a.q)}${a.filter !== 'all' ? `&filter=${a.filter}` : ''}${before ? `&before=${before}` : ''}`;
  };
  /** `quiet` keeps what is on screen while the first page is read again. */
  const load = useCallback(async (quiet = false) => {
    const n = ++seq.current;
    if (!quiet) { setList(null); setFailed(''); setMore(false); }
    try {
      const rows = await api<Family[]>(path());
      if (n !== seq.current) return;
      setList(rows); setFailed(''); setMore(rows.length === PAGE);
    } catch (e) {
      const c = codeOf(e);
      if (n !== seq.current || refusedRef.current(c)) return;
      if (quiet) toast(words(c)); else setFailed(c);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const search = (f = filter) => { Keyboard.dismiss(); asked.current = { q: q.trim(), filter: f }; void load(); };
  async function loadMore() {
    if (loadingMore || !list?.length) return;
    const n = seq.current;
    setLoadingMore(true);
    try {
      const rows = await api<Family[]>(path(list[list.length - 1].id));
      if (n === seq.current) { setList([...list, ...rows]); setMore(rows.length === PAGE); }
    } catch (e) { const c = codeOf(e); if (!refused(c)) toast(words(c)); }
    finally { setLoadingMore(false); }
  }

  async function read(id: number) {
    try {
      const f = await api<Family>(`/admin/families/${id}`);
      if (current.current !== id) return;
      setSel(f); setSelFailed(''); setPicked({ id: f.id, name: f.name });
      setBonus(String(f.bonusGB ?? 0)); setPlan(f.plan); setUntil(f.periodEnd ?? ''); setPlanReason('');
    } catch (e) {
      const c = codeOf(e);
      if (refusedRef.current(c) || current.current !== id) return;
      setSelFailed(c); toast(words(c));
    }
  }
  function show(id: number, name: string) {
    Keyboard.dismiss();
    current.current = id;
    setPicked({ id, name }); setSel(null); setSelFailed(''); setReason(''); setConfirm(null); setOpen(true);
    void read(id);
  }
  const close = () => { current.current = 0; setOpen(false); setConfirm(null); };
  // Arriving from a person's family: that family opens at once.
  useEffect(() => { if (focus) show(focus, ''); }, [focus]);   // eslint-disable-line react-hooks/exhaustive-deps

  /** `key` marks the button that spins while the request is out. */
  async function send(key: string, url: (id: number) => string, body: unknown) {
    if (!sel || busy) return;
    const id = sel.id;
    Keyboard.dismiss();
    setBusy(key);
    try {
      await api(url(id), { body });
      setConfirm(null);
      await read(id);
      void load(true);
      toast(t.admDone);
    } catch (e) { const c = codeOf(e); if (!refused(c)) toast(words(c)); }
    finally { setBusy(''); }
  }
  const act = (action: string, body: unknown, key = action) => send(key, id => `/admin/families/${id}/${action}`, body);
  const savePlan = () => send('plan', id => `/admin/circles/${id}/plan`, { plan, until: plan === 'free' ? null : until || null, bonusGB: Number(bonus) || 0, reason: planReason });

  const canAct = role !== 'support';
  const filters = Object.entries(t.ppFamFilters as Record<string, string>);

  const question = (text: string, label: string, key: string, go: () => void) => (
    <View accessibilityLiveRegion="polite" style={{ padding: space.md, gap: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: p.danger, backgroundColor: p.dangerSoft }}>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Icon name="alert" size={18} color={p.danger} />
        <Txt style={{ flex: 1, fontSize: 15, lineHeight: 21 }}>{text}</Txt>
      </View>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button label={t.cancel} kind="soft" disabled={!!busy} onPress={() => setConfirm(null)} style={{ flex: 1, minHeight: 46 }} />
        <Button label={label} kind="danger" busy={busy === key} onPress={go} style={{ flex: 1, minHeight: 46 }} />
      </View>
    </View>
  );
  const heading = (text: string) => <Txt weight="medium" accessibilityRole="header" style={{ fontSize: 14, color: p.muted }}>{text}</Txt>;
  const section = { paddingTop: space.lg, borderTopWidth: 1, borderTopColor: p.line, gap: space.sm };

  return (
    <FadeIn style={{ gap: space.lg }}>
      <View style={{ gap: space.sm }}>
        <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
          <TextInput style={[input, { flex: 1 }]} value={q} onChangeText={setQ} onSubmitEditing={() => search()} returnKeyType="search" autoCorrect={false}
            placeholder={t.ppSearchFam} placeholderTextColor={p.muted} accessibilityLabel={t.ppSearchFam} />
          <Button label={t.admSearch} icon="search" onPress={() => search()} style={{ minHeight: 48 }} />
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }} accessibilityRole="radiogroup">
          {filters.map(([k, label]) => <Pill key={k} label={label} on={k === filter} onPress={() => { setFilter(k); search(k); }} />)}
        </View>
      </View>

      {failed ? (
        <Card style={{ gap: space.md, alignItems: 'center' }}>
          <Icon name="shield" size={28} color={p.muted} />
          <Txt weight="bold" style={{ textAlign: 'center' }}>{words(failed)}</Txt>
          <Muted style={{ textAlign: 'center' }}>{t.admLoadFailed}</Muted>
          <Button label={t.tryAgain} kind="soft" onPress={() => { void load(); }} style={{ alignSelf: 'stretch' }} />
        </Card>
      ) : !list ? <RowsSkeleton /> : list.length === 0 ? (
        <Card style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.xl }}>
          <Icon name="group" size={28} color={p.muted} />
          <Muted>{t.ppNoFamilies}</Muted>
        </Card>
      ) : (
        <Group>
          {list.map(f => {
            const meta = [memberCount(f.members), f.lastActivity ? day(f.lastActivity) : ''].filter(Boolean).join(' · ');
            const used = ltr(`${f.usedGB}/${f.quotaGB} GB`);
            return (
              <Pressable key={f.id} onPress={() => show(f.id, f.name)} accessibilityRole="button"
                accessibilityLabel={[f.name, planName(f.plan), f.frozen ? t.ppFrozen : '', f.openReports > 0 ? `${t.ppOpenReports}: ${f.openReports}` : '', meta, used].filter(Boolean).join(', ')}
                style={({ pressed }) => ({ gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.md, backgroundColor: pressed ? p.pressed : 'transparent' })}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                  <Initial name={f.name} size={36} />
                  <Txt weight="medium" numberOfLines={1} style={{ flex: 1, fontSize: 16.5 }}>{iso(f.name)}</Txt>
                  <Badge tone={f.plan === 'free' ? 'neutral' : 'good'}>{planName(f.plan)}</Badge>
                  {f.frozen && <Badge tone="warn">{t.ppFrozen}</Badge>}
                  {f.openReports > 0 && <Badge tone="bad">{f.openReports}</Badge>}
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.md }}>
                  <Muted numberOfLines={1} style={{ flexShrink: 1, fontSize: 13.5 }}>{meta}</Muted>
                  <Muted style={{ fontSize: 13.5, fontVariant: ['tabular-nums'] }}>{used}</Muted>
                </View>
                <Bar percent={f.percent} />
              </Pressable>
            );
          })}
        </Group>
      )}
      {more && !!list?.length && !failed && <Button label={t.ppMore} kind="soft" busy={loadingMore} onPress={() => { void loadMore(); }} />}

      <Sheet open={open} onClose={close} onClosed={() => Keyboard.dismiss()} title={picked?.name || undefined}>
        {!sel ? (
          <View style={{ gap: space.md, paddingVertical: space.sm }}>
            {selFailed && picked
              ? <Button label={t.tryAgain} kind="soft" onPress={() => { setSelFailed(''); void read(picked.id); }} />
              : <FamilySkeleton canAct={canAct} />}
          </View>
        ) : (
          <View style={{ gap: space.lg, paddingBottom: space.sm }}>
            <View style={{ gap: space.sm }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm }}>
                <Initial name={sel.name} size={48} />
                <Badge tone={sel.plan === 'free' ? 'neutral' : 'good'}>{planName(sel.plan)}</Badge>
                {sel.frozen && <Badge tone="warn">{t.ppFrozen}</Badge>}
              </View>
              <Muted style={{ lineHeight: 20 }}>{`${memberCount(sel.members)} · ${sel.archived.toLocaleString(locale())} ${t.ppArchived} · ${t.ppOpenReports}: ${sel.openReports} · ${t.ppSupportCases}: ${sel.supportCases ?? 0}`}</Muted>
              <Muted>{`${t.ppStorage}: ${ltr(`${sel.usedGB} / ${sel.quotaGB} GB`)} (${planName(sel.plan)}${sel.status === 'readonly' ? ` · ${t.ppReadonly}` : ''})`}</Muted>
              <Bar percent={sel.percent} />
              {!!sel.frozenReason && <Txt style={{ fontSize: 14, color: p.goldDark }}>{sel.frozenReason}</Txt>}
            </View>

            {canAct && (
              <View style={section}>
                {sel.frozen ? (
                  <Button label={t.ppUnfreeze} kind="soft" busy={busy === 'freeze'} disabled={!!busy} onPress={() => { void act('freeze', { on: false }); }} />
                ) : (
                  <>
                    <TextInput style={input} value={reason} onChangeText={setReason} maxLength={300} placeholder={t.ppReason} placeholderTextColor={p.muted} accessibilityLabel={t.ppReason} />
                    {confirm?.kind === 'freeze'
                      ? question(`${t.ppFreeze}: ${iso(sel.name)}`, t.ppFreeze, 'freeze', () => { void act('freeze', { on: true, reason }); })
                      : <Button label={t.ppFreeze} icon="snow" disabled={!!busy} onPress={() => { Keyboard.dismiss(); setConfirm({ kind: 'freeze' }); }} />}
                  </>
                )}
              </View>
            )}

            {canAct && role === 'owner' && (
              <View style={section}>
                <Muted>{`${(t.capStatus as Record<string, string>)[sel.status] ?? sel.status}${sel.periodEnd ? ` · ${day(sel.periodEnd)}` : ''}`}</Muted>
                <Txt weight="medium" style={{ fontSize: 14 }}>{t.capPlan}</Txt>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }} accessibilityRole="radiogroup">
                  {PLANS.map(x => <Pill key={x} label={planName(x)} on={x === plan} disabled={!!busy} onPress={() => setPlan(x)} />)}
                </View>
                {plan !== 'free' && <DayField key={sel.id} value={until} onChange={setUntil} />}
                <Txt weight="medium" style={{ fontSize: 14 }}>{t.ppBonus}</Txt>
                <TextInput style={input} value={bonus} onChangeText={v => setBonus(decimal(v))} keyboardType="decimal-pad" accessibilityLabel={t.ppBonus} />
                <TextInput style={input} value={planReason} onChangeText={setPlanReason} maxLength={300} placeholder={t.capReasonPh} placeholderTextColor={p.muted} accessibilityLabel={t.capReasonPh} />
                <Button label={t.capSave} busy={busy === 'plan'} disabled={!!busy} onPress={() => { void savePlan(); }} />
                <Muted style={{ fontSize: 12.5, lineHeight: 18 }}>{t.capGraceNote}</Muted>
              </View>
            )}

            <View style={section}>
              {heading(t.ppMembers)}
              {(sel.membersList ?? []).map(m => {
                const theirRole = m.role === 'owner' ? t.ppOwner : m.role === 'admin' ? t.ppAdminRole : t.ppMemberRole;
                const asking = confirm && confirm.kind !== 'freeze' && confirm.userId === m.id ? confirm : null;
                return (
                  <View key={m.id} style={{ gap: space.sm, paddingVertical: space.xs }}>
                    <View accessible accessibilityLabel={[m.name, theirRole, m.suspended ? t.admSuspended : ''].filter(Boolean).join(', ')} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                      <Initial name={m.name} size={34} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Txt weight="medium" numberOfLines={1}>{iso(m.name)}</Txt>
                        {!!m.phone && <Muted style={{ fontSize: 13 }}>{ltr(m.phone)}</Muted>}
                      </View>
                      {m.suspended && <Badge tone="bad">{t.admSuspended}</Badge>}
                      <Muted style={{ fontSize: 12.5 }}>{theirRole}</Muted>
                    </View>
                    {canAct && m.role !== 'owner' && (asking ? (
                      asking.kind === 'transfer'
                        ? question(`${t.ppMakeOwner}: ${iso(asking.name)}`, t.ppMakeOwner, `transfer${m.id}`, () => { void act('transfer', { userId: m.id, reason }, `transfer${m.id}`); })
                        : question(`${t.ppRemove}: ${iso(asking.name)}`, t.ppRemove, `remove-member${m.id}`, () => { void act('remove-member', { userId: m.id, reason }, `remove-member${m.id}`); })
                    ) : (
                      <View style={{ flexDirection: 'row', gap: space.sm }}>
                        <Button label={t.ppMakeOwner} kind="soft" disabled={!!busy} onPress={() => { Keyboard.dismiss(); setConfirm({ kind: 'transfer', userId: m.id, name: m.name }); }} style={{ flex: 1, minHeight: 44 }} />
                        <Button label={t.ppRemove} kind="danger" disabled={!!busy} onPress={() => { Keyboard.dismiss(); setConfirm({ kind: 'remove-member', userId: m.id, name: m.name }); }} style={{ flex: 1, minHeight: 44 }} />
                      </View>
                    ))}
                  </View>
                );
              })}
            </View>

            <View style={section}>
              <NotesBox key={sel.id} id={sel.id} notes={sel.notes ?? []} reload={() => { void read(sel.id); }} />
            </View>

            {!!sel.history?.length && (
              <View style={section}>
                {heading(t.ppHistory)}
                {sel.history.map((h, i) => <Muted key={i} style={{ fontSize: 13, lineHeight: 19 }}>{`${when(h.createdAt)} · ${ltr(h.action)} · ${h.actor ? iso(h.actor) : '—'}`}</Muted>)}
              </View>
            )}
          </View>
        )}
      </Sheet>
    </FadeIn>
  );
}
