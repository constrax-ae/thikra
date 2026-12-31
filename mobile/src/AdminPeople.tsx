// Admin → People, as the web's "Users" tab: find someone, open their account, and act on it. Numbers stay masked until a
// role that may asks to see one. Staff roles are given and taken on the Admins page, not here. Arabic and English only.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, View } from 'react-native';
import { TextInput } from './Text';
import { api } from './api';
import { codeOf, SkLine, useAdmin, words, type AdminRole } from './AdminKit';
import { toast } from './feedback';
import { Icon } from './icons';
import { isRtl, iso, locale, ltr, t } from './i18n';
import { font, radius, space, usePalette } from './theme';
import { Badge, Button, Card, FadeIn, Group, Muted, Sheet, Skeleton, Txt } from './ui';

interface Note { id: number; body: string; createdAt: string; author: string | null }
interface Person {
  id: number; name: string; phone: string; phoneFull?: string; role: AdminRole | null; circles: number; lastActive?: string | null;
  suspended: boolean; suspendedUntil: string | null; suspendedReason: string | null;
  // Only on the single-person answer.
  familiesOf?: Array<{ id: number; name: string; frozen: boolean | number }>; notes?: Note[];
  openReportsAgainst?: number; supportCases?: number; messages?: number; reportsAgainst?: number; activeSessions?: number; hasPin?: boolean; banned?: boolean;
}
type Confirm = 'ban' | 'delete';

const PAGE = 50;
/** An Arabic keyboard types its own digits; the server is sent Latin ones. */
const digits = (v: string) => v.replace(/[٠-٩۰-۹]/g, c => String(c.charCodeAt(0) & 0xf)).replace(/\D/g, '');
/** The server's times are UTC, "YYYY-MM-DD HH:MM:SS". */
const when = (s: string) => {
  const d = new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString(locale(), { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};
/** A plain day ("YYYY-MM-DD"), kept as that day whatever the phone's time zone. */
const day = (s: string) => {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d).toLocaleDateString(locale(), { year: 'numeric', month: 'short', day: 'numeric' }) : s;
};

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
    try { await api('/admin/notes', { body: { type: 'user', id, body } }); setBody(''); Keyboard.dismiss(); reload(); }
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

/** People while they load: the real row's shape (the initial, the name, the number and last seen, the arrow). */
function RowsSkeleton() {
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={t.loading}>
      <Group>
        {[0, 1, 2, 3, 4, 5].map(i => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 64, paddingHorizontal: space.lg, paddingVertical: 10 }}>
            <Skeleton height={42} width={42} radius={21} />
            <View style={{ flex: 1, gap: 3 }}>
              <SkLine w={i % 2 ? '38%' : '50%'} h={13} box={22} />
              <SkLine w={i % 2 ? '64%' : '56%'} h={10} box={18} />
            </View>
            {i === 0 && <Skeleton height={20} width={76} radius={10} />}
            <Skeleton height={14} width={8} radius={4} />
          </View>
        ))}
      </Group>
    </View>
  );
}

/** One person while they load: the initial and number, the four facts, then what can be done. */
function PersonSkeleton({ canAct }: { canAct: boolean }) {
  const p = usePalette();
  return (
    <View style={{ gap: space.lg }} accessibilityRole="progressbar" accessibilityLabel={t.loading}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <Skeleton height={48} width={48} radius={24} />
        <View style={{ flex: 1, gap: 5 }}><SkLine w="52%" h={13} box={21} /><Skeleton height={20} width={72} radius={10} /></View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: space.md }}>
        {[0, 1, 2, 3].map(i => (
          <View key={i} style={{ width: '50%', paddingEnd: space.sm, gap: 2 }}><SkLine w="46%" h={9} box={17} /><SkLine w={i % 2 ? '58%' : '70%'} h={12} box={20} /></View>
        ))}
      </View>
      {canAct && <Skeleton height={46} radius={radius.md + 2} />}
      {canAct && (
        <View style={{ gap: space.sm, paddingTop: space.lg, borderTopWidth: 1, borderTopColor: p.line }}>
          <Skeleton height={48} radius={radius.md + 2} /><Skeleton height={48} radius={radius.md + 2} /><Skeleton height={50} radius={radius.md + 2} />
        </View>
      )}
    </View>
  );
}

export function AdminPeople({ onFamily }: { onFamily: (circleId: number) => void }) {
  const p = usePalette();
  const input = useInput();
  const { role, refused } = useAdmin();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [list, setList] = useState<Person[] | null>(null);
  const [failed, setFailed] = useState('');
  const [more, setMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  /** Who the sheet is about. Kept while it slides away. */
  const [picked, setPicked] = useState<{ id: number; name: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<Person | null>(null);
  const [selFailed, setSelFailed] = useState('');
  const [reason, setReason] = useState('');
  const [days, setDays] = useState('');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const refusedRef = useRef(refused); refusedRef.current = refused;
  /** What was last searched for: "More" and the refresh after an action ask for the same thing. */
  const asked = useRef({ q: '', filter: 'all' });
  const seq = useRef(0);
  const current = useRef(0);
  const goFamily = useRef<number | null>(null);

  const path = (before?: number) => {
    const a = asked.current;
    return `/admin/users?q=${encodeURIComponent(a.q)}${a.filter !== 'all' ? `&filter=${a.filter}` : ''}${before ? `&before=${before}` : ''}`;
  };
  /** `quiet` keeps what is on screen while the first page is read again. */
  const load = useCallback(async (quiet = false) => {
    const n = ++seq.current;
    if (!quiet) { setList(null); setFailed(''); setMore(false); }
    try {
      const rows = await api<Person[]>(path());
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
      const rows = await api<Person[]>(path(list[list.length - 1].id));
      if (n === seq.current) { setList([...list, ...rows]); setMore(rows.length === PAGE); }
    } catch (e) { const c = codeOf(e); if (!refused(c)) toast(words(c)); }
    finally { setLoadingMore(false); }
  }

  async function read(id: number, reveal = false) {
    try {
      const person = await api<Person>(`/admin/users/${id}${reveal ? '?reveal=1' : ''}`);
      if (current.current === id) { setSel(person); setSelFailed(''); }
    } catch (e) {
      const c = codeOf(e);
      if (refused(c) || current.current !== id) return;
      setSelFailed(c); toast(words(c));
    }
  }
  function show(u: Person) {
    Keyboard.dismiss();
    current.current = u.id;
    setPicked({ id: u.id, name: u.name }); setSel(null); setSelFailed(''); setReason(''); setDays(''); setConfirm(null); setOpen(true);
    void read(u.id);
  }
  const close = () => { current.current = 0; setOpen(false); setConfirm(null); };
  async function reveal(id: number) {
    setBusy('reveal');
    await read(id, true);
    setBusy('');
  }
  async function act(action: string, body: unknown = {}) {
    if (!sel || busy) return;
    const id = sel.id;
    setBusy(action);
    try {
      await api(`/admin/users/${id}/${action}`, { body });
      setConfirm(null);
      if (action === 'delete') close(); else await read(id);
      void load(true);
      toast(t.admDone);
    } catch (e) { const c = codeOf(e); if (!refused(c)) toast(words(c)); }
    finally { setBusy(''); }
  }

  const canAct = role !== 'support';
  const filters = Object.entries(t.ppPeopleFilters as Record<string, string>);
  const tags = (u: Person) => (
    <>
      {!!u.role && <Badge tone="warn">{t.admRoles[u.role]}</Badge>}
      {u.suspended && <Badge tone="bad">{t.admSuspended}</Badge>}
      {!!u.banned && <Badge tone="bad">{t.ppBannedTag}</Badge>}
    </>
  );

  const facts: Array<[string, string]> = sel ? [
    [t.admCircles, sel.circles.toLocaleString(locale())],
    [t.admMessages, sel.messages?.toLocaleString(locale()) ?? '—'],
    [t.admReportsAgainst, `${sel.reportsAgainst ?? '—'} (${t.ppOpenReports}: ${sel.openReportsAgainst ?? 0})`],
    [t.admSessions, String(sel.activeSessions ?? '—')],
    [t.admPin, sel.hasPin ? t.admStaffPinOk : '—'],
    [t.ppSupportCases, String(sel.supportCases ?? 0)],
    [t.ppLastActive, sel.lastActive ? day(sel.lastActive) : '—'],
  ] : [];

  const question = (which: Confirm) => {
    const label = which === 'ban' ? t.ppBan : t.ppDelete;
    return (
      <View accessibilityLiveRegion="polite" style={{ padding: space.md, gap: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: p.danger, backgroundColor: p.dangerSoft }}>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Icon name="alert" size={18} color={p.danger} />
          <Txt style={{ flex: 1, fontSize: 15, lineHeight: 21 }}>{`${label}: ${iso(sel?.name ?? '')}`}</Txt>
        </View>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button label={t.cancel} kind="soft" disabled={!!busy} onPress={() => setConfirm(null)} style={{ flex: 1, minHeight: 46 }} />
          <Button label={label} kind="danger" busy={busy === which} onPress={() => { void act(which, which === 'delete' ? { confirm: true, reason } : { reason }); }} style={{ flex: 1, minHeight: 46 }} />
        </View>
      </View>
    );
  };

  return (
    <FadeIn style={{ gap: space.lg }}>
      <View style={{ gap: space.sm }}>
        <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
          <TextInput style={[input, { flex: 1 }]} value={q} onChangeText={setQ} onSubmitEditing={() => search()} returnKeyType="search" autoCorrect={false}
            placeholder={t.admSearchPeople} placeholderTextColor={p.muted} accessibilityLabel={t.admSearchPeople} />
          <Button label={t.admSearch} icon="search" onPress={() => search()} style={{ minHeight: 48 }} />
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }} accessibilityRole="radiogroup">
          {filters.map(([k, label]) => {
            const on = k === filter;
            return (
              <Pressable key={k} onPress={() => { setFilter(k); search(k); }} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={label}
                style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: space.md, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
                  borderColor: on ? p.green : p.line, backgroundColor: on ? p.greenSoft : pressed ? p.pressed : 'transparent' })}>
                <Txt weight={on ? 'bold' : 'regular'} style={{ fontSize: 14, color: on ? p.onSoft : p.ink }}>{label}</Txt>
              </Pressable>
            );
          })}
        </View>
        <Muted style={{ fontSize: 13, lineHeight: 19 }}>{t.admPeopleNote}</Muted>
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
          <Icon name="you" size={28} color={p.muted} />
          <Muted>{t.admNoPeople}</Muted>
        </Card>
      ) : (
        <Group>
          {list.map(u => {
            const meta = [u.phone ? ltr(u.phone) : '', u.lastActive ? day(u.lastActive) : ''].filter(Boolean).join(' · ');
            return (
              <Pressable key={u.id} onPress={() => show(u)} accessibilityRole="button"
                accessibilityLabel={[u.name, u.role ? t.admRoles[u.role] : '', u.suspended ? t.admSuspended : '', meta].filter(Boolean).join(', ')}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 64, paddingHorizontal: space.lg, paddingVertical: 10, backgroundColor: pressed ? p.pressed : 'transparent' })}>
                <Initial name={u.name} />
                <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                  <Txt weight="medium" numberOfLines={1} style={{ fontSize: 16.5 }}>{iso(u.name)}</Txt>
                  {!!meta && <Muted numberOfLines={1} style={{ fontSize: 13.5 }}>{meta}</Muted>}
                </View>
                {tags(u)}
                <Icon name="chevron" size={17} color={p.muted} rotate={isRtl ? 90 : -90} />
              </Pressable>
            );
          })}
        </Group>
      )}
      {more && !!list?.length && !failed && <Button label={t.ppMore} kind="soft" busy={loadingMore} onPress={() => { void loadMore(); }} />}

      <Sheet open={open} onClose={close} title={picked?.name}
        onClosed={() => {
          Keyboard.dismiss();
          // Only now that the sheet has left: the Families page opens a sheet of its own.
          const id = goFamily.current; goFamily.current = null;
          if (id) onFamily(id);
        }}>
        {!sel ? (
          <View style={{ gap: space.md, paddingVertical: space.sm }}>
            {selFailed && picked
              ? <Button label={t.tryAgain} kind="soft" onPress={() => { setSelFailed(''); void read(picked.id); }} />
              : <PersonSkeleton canAct={canAct} />}
          </View>
        ) : (
          <View style={{ gap: space.lg, paddingBottom: space.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
              <Initial name={sel.name} size={48} />
              <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                <Txt selectable style={{ fontSize: 16 }}>{ltr(sel.phoneFull ?? sel.phone)}</Txt>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{tags(sel)}</View>
              </View>
            </View>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: space.md }}>
              {facts.map(([label, value]) => (
                <View key={label} accessible accessibilityLabel={`${label}: ${value}`} style={{ width: '50%', paddingEnd: space.sm, gap: 2 }}>
                  <Muted style={{ fontSize: 12.5 }}>{label}</Muted>
                  <Txt weight="medium" style={{ fontSize: 15 }}>{value}</Txt>
                </View>
              ))}
            </View>

            {sel.suspended && (
              <View style={{ borderRadius: radius.md, backgroundColor: p.dangerSoft, padding: space.md }}>
                <Txt style={{ fontSize: 14.5, color: p.danger }}>
                  {`${t.admSuspended}${sel.suspendedUntil ? ` ${isRtl ? '←' : '→'} ${when(sel.suspendedUntil)}` : ''}${sel.suspendedReason ? `: ${iso(sel.suspendedReason)}` : ''}`}
                </Txt>
              </View>
            )}

            {!!sel.familiesOf?.length && (
              <View style={{ gap: space.sm }}>
                <Txt weight="medium" accessibilityRole="header" style={{ fontSize: 14, color: p.muted }}>{t.ppFamilies}</Txt>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                  {sel.familiesOf.map(f => (
                    <Pressable key={f.id} onPress={() => { goFamily.current = f.id; close(); }} accessibilityRole="button" accessibilityLabel={f.frozen ? `${f.name}, ${t.ppFrozen}` : f.name}
                      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: space.md, borderRadius: 22, borderWidth: 1, borderColor: p.line, backgroundColor: pressed ? p.pressed : 'transparent' })}>
                      <Icon name="group" size={16} color={p.green} />
                      <Txt numberOfLines={1} style={{ fontSize: 14.5, flexShrink: 1 }}>{iso(f.name)}</Txt>
                      {!!f.frozen && <Icon name="snow" size={14} color={p.goldDark} />}
                    </Pressable>
                  ))}
                </View>
              </View>
            )}

            {canAct && !sel.phoneFull && <Button label={t.admReveal} icon="eye" kind="ghost" busy={busy === 'reveal'} disabled={!!busy} onPress={() => { void reveal(sel.id); }} style={{ minHeight: 46 }} />}

            {canAct && (
              <View style={{ gap: space.md, paddingTop: space.lg, borderTopWidth: 1, borderTopColor: p.line }}>
                {sel.suspended ? (
                  <Button label={t.admUnsuspend} kind="soft" busy={busy === 'unsuspend'} disabled={!!busy} onPress={() => { void act('unsuspend'); }} />
                ) : (
                  <View style={{ gap: space.sm }}>
                    <TextInput style={input} value={reason} onChangeText={setReason} maxLength={300} placeholder={t.admNote} placeholderTextColor={p.muted} accessibilityLabel={t.admNote} />
                    <TextInput style={input} value={days} onChangeText={v => setDays(digits(v))} keyboardType="number-pad" maxLength={4} placeholder={t.admDays} placeholderTextColor={p.muted} accessibilityLabel={t.admDays} />
                    <Button label={t.admSuspend} busy={busy === 'suspend'} disabled={!!busy} onPress={() => { Keyboard.dismiss(); void act('suspend', { reason, days: Number(days) || 0 }); }} />
                  </View>
                )}
                <Button label={t.admRevoke} kind="soft" busy={busy === 'revoke-sessions'} disabled={!!busy} onPress={() => { void act('revoke-sessions'); }} />
                {sel.banned
                  ? <Button label={t.ppUnban} kind="soft" busy={busy === 'unban'} disabled={!!busy} onPress={() => { void act('unban'); }} />
                  : confirm === 'ban' ? question('ban')
                  : <Button label={t.ppBan} icon="ban" kind="danger" disabled={!!busy} onPress={() => { Keyboard.dismiss(); setConfirm('ban'); }} />}
                {role === 'owner' && (confirm === 'delete' ? question('delete')
                  : <Button label={t.ppDelete} icon="trash" kind="danger" disabled={!!busy} onPress={() => { Keyboard.dismiss(); setConfirm('delete'); }} />)}
              </View>
            )}

            <View style={{ paddingTop: space.lg, borderTopWidth: 1, borderTopColor: p.line }}>
              <NotesBox key={sel.id} id={sel.id} notes={sel.notes ?? []} reload={() => { void read(sel.id); }} />
            </View>
          </View>
        )}
      </Sheet>
    </FadeIn>
  );
}
