// The admin area's Reports page (You → Admin → Reports), as the web's admin "Reports" tab: what members reported and what was
// decided. This is the one place an admin sees message text (only reported messages), and the server audits every look.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, View } from 'react-native';
import { TextInput } from './Text';
import { api } from './api';
import { codeOf, Gate, SkLine, useAdmin, words } from './AdminKit';
import { toast } from './feedback';
import { fmtDate } from './fmt';
import { Icon } from './icons';
import { iso, t } from './i18n';
import { font, radius, space, usePalette } from './theme';
import { Badge, Button, FadeIn, Group, Muted, Sheet, Skeleton, Txt } from './ui';

type Status = 'open' | 'escalated' | 'resolved';
interface Report { id: number; reason: string; note: string | null; snapshot: string | null; status: Status; action: string | null; resolution: string | null; createdAt: string; reporter: string | null; reported: string | null; resolvedBy: string | null; messageId: number | null; reportedUserId: number | null }

const ACTIONS = ['dismiss', 'warn', 'remove_message', 'suspend_user', 'ban', 'escalate'] as const;
type Action = typeof ACTIONS[number];
/** These touch a person: the server asks for the user-moderation permission as well. */
const PERSON_ACTIONS: Action[] = ['suspend_user', 'ban'];
const FILTERS = ['all', 'open', 'escalated', 'resolved'] as const;
type Filter = typeof FILTERS[number];
const TONE = { open: 'warn', escalated: 'bad', resolved: 'good' } as const;
/** The server's times are UTC, "YYYY-MM-DD HH:MM:SS". */
const when = (s: string) => {
  const d = new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? s : fmtDate(d, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
};

function Pill({ label, on, onPress, disabled }: { label: string; on: boolean; onPress: () => void; disabled?: boolean }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="radio" accessibilityState={{ checked: on, disabled }} accessibilityLabel={label}
      style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: space.lg, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
        borderColor: on ? p.green : p.line, backgroundColor: on ? p.greenSoft : pressed ? p.pressed : 'transparent' })}>
      <Txt weight={on ? 'bold' : 'regular'} style={{ fontSize: 14.5, color: on ? p.onSoft : p.ink }}>{label}</Txt>
    </Pressable>
  );
}

export function AdminReports() {
  const p = usePalette();
  const { role, refused } = useAdmin();
  const canAct = role !== 'support';        // the server's 'reports.act' (and 'users.act' for suspend and ban)
  const [list, setList] = useState<Report[] | null>(null);
  /** Why the first load failed ('' when it did not). */
  const [gate, setGate] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sheet, setSheet] = useState(false);
  const [target, setTarget] = useState<Report | null>(null);
  const [action, setAction] = useState<Action>('dismiss');
  const [note, setNote] = useState('');
  const [days, setDays] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const loaded = useRef(false);
  const refusedRef = useRef(refused); refusedRef.current = refused;

  const load = useCallback(async () => {
    try { const rows = await api<Report[]>('/admin/reports'); loaded.current = true; setList(rows); setGate(''); }
    catch (e) {
      const c = codeOf(e);
      if (refusedRef.current(c)) return;
      if (loaded.current) toast(words(c)); else setGate(c);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // Every report starts from a clean form: a "ban" picked for one person must not be waiting on the next.
  function decideOn(r: Report) { setTarget(r); setAction('dismiss'); setNote(''); setDays(''); setError(''); setSheet(true); }

  async function apply() {
    if (!target || busy) return;
    Keyboard.dismiss();
    setBusy(true); setError('');
    try {
      await api(`/admin/reports/${target.id}/action`, { body: { action, note, ...(action === 'suspend_user' && Number(days) > 0 ? { days: Number(days) } : {}) } });
      setSheet(false);
      await load();
    }
    catch (e) { const c = codeOf(e); if (!refused(c)) setError(words(c)); }
    finally { setBusy(false); }
  }

  if (gate) return (
    <Gate icon="shield" title={words(gate)} body={t.admLoadFailed}>
      <Button label={t.tryAgain} kind="soft" onPress={() => { setGate(''); void load(); }} />
    </Gate>
  );
  const about = (
    <View style={{ flexDirection: 'row', gap: space.sm }}>
      <Icon name="info" size={16} color={p.muted} />
      <Muted style={{ flex: 1, lineHeight: 19 }}>{t.admReportsNote}</Muted>
    </View>
  );
  // While it loads: the note as it will stand, and reports in their real shape (status and reason, when, who, the message, Decide).
  if (!list) return (
    <View style={{ gap: space.lg }}>
      {about}
      <View accessibilityRole="progressbar" accessibilityLabel={t.loading}>
        <Group>
          {[0, 1, 2].map(i => (
            <View key={i} style={{ gap: space.sm, padding: space.lg }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <Skeleton height={22} width={64} radius={11} /><SkLine flex w={i === 1 ? '44%' : '58%'} h={13} box={22} />
              </View>
              <SkLine w="36%" h={9} box={16} />
              <SkLine w={i === 2 ? '72%' : '88%'} h={10} box={19} />
              <Skeleton height={38} radius={radius.md} />
              {canAct && <Skeleton height={44} width={112} radius={radius.md + 2} />}
            </View>
          ))}
        </Group>
      </View>
    </View>
  );

  const shown = filter === 'all' ? list : list.filter(r => r.status === filter);
  const input = { minHeight: 50, borderWidth: 1, borderColor: p.line, borderRadius: radius.md + 2, paddingHorizontal: space.md, fontSize: 16, ...font.regular, color: p.ink, backgroundColor: p.fill };
  const person = (name: string | null | undefined) => (name ? iso(name) : '—');
  const reason = (r: Report) => (t.reportReasons as Record<string, string>)[r.reason] ?? r.reason;

  return (
    <FadeIn style={{ gap: space.lg }}>
      {about}
      {list.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }} accessibilityRole="radiogroup">
          {FILTERS.map(f => <Pill key={f} label={f === 'all' ? t.albumAll : t.admStatus[f]} on={filter === f} onPress={() => setFilter(f)} />)}
        </View>
      )}
      {shown.length === 0 ? (
        <Group>
          <View style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.xl, paddingHorizontal: space.lg }}>
            <Icon name="alert" size={24} color={p.muted} />
            <Muted style={{ textAlign: 'center' }}>{t.noReports}</Muted>
          </View>
        </Group>
      ) : (
        <Group>
          {shown.map(r => (
            <View key={r.id} style={{ gap: space.sm, padding: space.lg }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm }}>
                <Badge tone={TONE[r.status]}>{t.admStatus[r.status]}</Badge>
                <Txt weight="bold" style={{ fontSize: 16, flexShrink: 1 }}>{reason(r)}</Txt>
              </View>
              {!!r.createdAt && <Muted style={{ fontSize: 12.5 }}>{when(r.createdAt)}</Muted>}
              <Muted style={{ fontSize: 13.5, lineHeight: 19 }}>
                {`${t.reportedBy}: `}<Txt style={{ fontSize: 13.5 }}>{person(r.reporter)}</Txt>
                {` · ${t.reportedUser}: `}<Txt style={{ fontSize: 13.5 }}>{person(r.reported)}</Txt>
                {r.action ? ` · ${(t.admActions as Record<string, string>)[r.action] ?? r.action}${r.resolvedBy ? ` (${iso(r.resolvedBy)})` : ''}` : ''}
              </Muted>
              {!!r.snapshot && (
                <View style={{ borderStartWidth: 4, borderColor: p.line, backgroundColor: p.fill, borderTopEndRadius: radius.md, borderBottomEndRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm }}>
                  <Txt selectable style={{ fontSize: 15, lineHeight: 22 }}>{r.snapshot}</Txt>
                </View>
              )}
              {!!r.note && <Muted style={{ lineHeight: 20 }}>{r.note}</Muted>}
              {!!r.resolution && (
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <Icon name="pen" size={15} color={p.muted} />
                  <Muted style={{ flex: 1, lineHeight: 20 }}>{r.resolution}</Muted>
                </View>
              )}
              {canAct && r.status !== 'resolved' && <Button label={t.admDecide} icon="pen" kind="soft" onPress={() => decideOn(r)} style={{ minHeight: 44, alignSelf: 'flex-start' }} />}
            </View>
          ))}
        </Group>
      )}
      <Sheet open={sheet} onClose={() => setSheet(false)} title={t.admDecide}>
        {target && (
          <View style={{ gap: space.md, paddingBottom: space.sm }}>
            <Muted style={{ lineHeight: 19 }}>{`${reason(target)} · ${t.reportedUser}: ${person(target.reported)}`}</Muted>
            <View style={{ gap: space.sm }}>
              <Txt weight="medium" style={{ fontSize: 14 }}>{t.admAction}</Txt>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }} accessibilityRole="radiogroup">
                {ACTIONS.filter(a => canAct || !PERSON_ACTIONS.includes(a)).map(a => <Pill key={a} label={t.admActions[a]} on={action === a} disabled={busy} onPress={() => { setAction(a); setError(''); }} />)}
              </View>
            </View>
            {action === 'suspend_user' && (
              <TextInput style={input} value={days} onChangeText={v => setDays(v.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/\D/g, ''))}
                keyboardType="number-pad" placeholder={t.admDays} placeholderTextColor={p.muted} accessibilityLabel={t.admDays} />
            )}
            <TextInput style={input} value={note} onChangeText={setNote} maxLength={500} placeholder={t.admNote} placeholderTextColor={p.muted} accessibilityLabel={t.admNote} />
            {action === 'ban' && (
              <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: p.danger, backgroundColor: p.dangerSoft }}>
                <Icon name="alert" size={18} color={p.danger} />
                <Txt style={{ flex: 1, fontSize: 14.5, lineHeight: 20 }}>{t.admBanWarn}</Txt>
              </View>
            )}
            {!!error && <Txt size="small" color="danger" accessibilityLiveRegion="polite">{error}</Txt>}
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button label={t.cancel} kind="ghost" disabled={busy} onPress={() => setSheet(false)} />
              <Button label={t.admApply} kind={action === 'ban' ? 'danger' : 'primary'} busy={busy} onPress={() => { void apply(); }} style={{ flex: 1 }} />
            </View>
          </View>
        )}
      </Sheet>
    </FadeIn>
  );
}
