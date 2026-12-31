// The admin Overview (You → Admin → Overview), as the web's admin "Overview" tab: the numbers everyone with a role sees, the
// families list (super admin and admin), and for the super admin the earnings, server health and backups. Counts and
// metadata only. Arabic and English only, as the web's admin screens.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { api } from './api';
import { codeOf, Gate, SkLine, useAdmin, words } from './AdminKit';
import { toast } from './feedback';
import { Icon, type IconName } from './icons';
import { isRtl, iso, locale, ltr, t } from './i18n';
import { radius, space, usePalette } from './theme';
import { Badge, Button, Card, FadeIn, Group, Muted, Skeleton, Txt } from './ui';

interface Stats { users: number; circles: number; activeCircles: number; messages: number; archived: number }
interface Lat { n: number; p50: number | null; p95: number | null }
interface Health { uptimeSeconds: number; gauges: { connections: number }; latency: Record<string, Lat> }
interface Backup { id: string; createdAt: string; dbBytes: number; counts: { messages: number }; files: number }
interface AdminCircle { id: number; name: string; agentActive: number; members: number; archived: number }
interface Offsite { ready: boolean; lastSnapshotAt: string | null; lastError: string | null; restoredAt: string | null }
interface Money { currency: string; amount: number; count: number }
interface EarningsData { mode: 'test' | 'live'; total: Money[]; thisMonth: Money[]; last30: Money[]; today: Money[]; refunded: Money[]; monthly: Array<Money & { month: string }>; byPlan: Array<Money & { plan: string }>; apple: { active: number; monthlyAtListPrice: number; currency: string }; paidFamilies: number }

const num = (n: number) => n.toLocaleString(locale());
const cash = (amount: number, currency: string, whole = false) => {
  try { return new Intl.NumberFormat(locale(), { style: 'currency', currency, ...(whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}) }).format(amount); }
  catch { return `${num(amount)} ${currency}`; }
};
const money = (rows: Money[]) => (rows.length ? rows.map(r => cash(r.amount, r.currency)).join(' · ') : '0');
const count = (rows: Money[]) => rows.reduce((n, r) => n + r.count, 0);

/** Asks the server once (and again on `reload`); a refusal the admin area does not take over is said in a toast. */
function useLoad<T>(path: string, on: boolean) {
  const { refused } = useAdmin();
  const refusedRef = useRef(refused); refusedRef.current = refused;
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState('');
  const reload = useCallback(async () => {
    setFailed('');
    try { setData(await api<T>(path)); }
    catch (e) { const c = codeOf(e); if (!refusedRef.current(c)) { setFailed(c); toast(words(c)); } }
  }, [path]);
  useEffect(() => { if (on) void reload(); }, [on, reload]);
  return { data, failed, reload };
}

/** One number with its label. */
function Stat({ label, value, icon, good, hint }: { label: string; value: string; icon?: IconName; good?: boolean; hint?: string }) {
  const p = usePalette();
  return (
    <Card style={{ flexGrow: 1, flexBasis: '46%', padding: space.md, gap: 5 }}>
      <View accessible accessibilityLabel={[label, value, hint].filter(Boolean).join(', ')} style={{ gap: 5 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {!!icon && <Icon name={icon} size={15} color={p.muted} />}
          <Muted numberOfLines={2} style={{ flex: 1, fontSize: 13, lineHeight: 18 }}>{label}</Muted>
        </View>
        <Txt weight="bold" numberOfLines={2} adjustsFontSizeToFit style={{ fontSize: 22, lineHeight: 30, color: good ? p.green : p.ink }}>{ltr(value)}</Txt>
        {!!hint && <Muted style={{ fontSize: 12, lineHeight: 17 }}>{hint}</Muted>}
      </View>
    </Card>
  );
}

const grid = { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm } as const;

/** The number tiles while they load: the real tile's shape (a small icon and the label, the number, the line under it). */
const LABEL_W = ['52%', '64%', '58%', '46%', '60%'] as const;
function TileSkeletons({ n, icons, hints = 0 }: { n: number; /** These tiles carry an icon. */ icons?: boolean; /** How many of the first tiles carry a line under the number. */ hints?: number }) {
  return (
    <View style={grid} accessibilityRole="progressbar" accessibilityLabel={t.loading}>
      {Array.from({ length: n }, (_, i) => (
        <Card key={i} style={{ flexGrow: 1, flexBasis: '46%', padding: space.md, gap: 5 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {icons && <Skeleton height={15} width={15} radius={5} />}
            <SkLine flex w={LABEL_W[i % LABEL_W.length]} h={10} box={18} />
          </View>
          <SkLine w={i % 2 ? '34%' : '46%'} h={20} box={30} r={7} />
          {i < hints && <SkLine w="58%" h={9} box={17} />}
        </Card>
      ))}
    </View>
  );
}

/** A list in a card while it loads: a round or square mark, two lines, and what sits at the row's end. */
function RowSkeletons({ n, mark, round, minHeight, end }: { n: number; mark: number; round?: boolean; minHeight: number; end: [number, number] }) {
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={t.loading}>
      {Array.from({ length: n }, (_, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight, paddingHorizontal: space.lg, paddingVertical: 9 }}>
          <Skeleton height={mark} width={mark} radius={round ? mark / 2 : 6} />
          <View style={{ flex: 1, gap: 3 }}>
            <SkLine w={i % 2 ? '48%' : '60%'} h={12} box={19} />
            <SkLine w={i % 2 ? '70%' : '56%'} h={10} box={16} />
          </View>
          <Skeleton height={end[1]} width={end[0]} radius={end[1] / 2} />
        </View>
      ))}
    </View>
  );
}

/** Earnings while they load: the four tiles, the twelve months, the plans, and Apple's count. */
const MONTH_W = ['18%', '34%', '26%', '48%', '40%', '62%', '54%', '70%', '58%', '82%', '74%', '90%'] as const;
function EarningsSkeleton() {
  return (
    <View style={{ gap: space.sm }} accessibilityRole="progressbar" accessibilityLabel={t.loading}>
      <TileSkeletons n={4} hints={4} />
      <Card style={{ padding: space.md, gap: space.sm }}>
        <SkLine w="34%" h={11} box={20} />
        {MONTH_W.map((w, i) => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 22 }}>
            <View style={{ width: 52 }}><Skeleton height={9} width={30} radius={4} /></View>
            <View style={{ flex: 1 }}><Skeleton height={10} width={w} radius={5} /></View>
            <View style={{ minWidth: 64, alignItems: 'flex-end' }}><Skeleton height={9} width={44} radius={4} /></View>
          </View>
        ))}
      </Card>
      <Card style={{ padding: space.md, gap: 6 }}>
        <SkLine w="30%" h={11} box={20} />
        {[0, 1].map(i => (
          <View key={i} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', height: 19 }}>
            <Skeleton height={10} width={64} radius={5} /><Skeleton height={10} width={92} radius={5} />
          </View>
        ))}
      </Card>
      <Card style={{ padding: space.md, gap: 6 }}>
        <SkLine w="44%" h={11} box={20} />
        <SkLine w="52%" h={10} box={19} />
        <SkLine w="92%" h={9} box={18} /><SkLine w="66%" h={9} box={18} />
      </Card>
    </View>
  );
}

/** A heading with its one-line note, over a block that is not a list of rows. */
function Heading({ title, note }: { title: string; note?: string }) {
  return (
    <View style={{ gap: 3, paddingHorizontal: space.xs }}>
      <Txt weight="bold" accessibilityRole="header" style={{ fontSize: 17 }}>{title}</Txt>
      {!!note && <Muted style={{ fontSize: 13, lineHeight: 18 }}>{note}</Muted>}
    </View>
  );
}

function Retry({ code, onPress }: { code: string; onPress: () => void }) {
  return (
    <Card style={{ gap: space.md }}>
      <Muted style={{ textAlign: 'center' }}>{words(code)}</Muted>
      <Button label={t.tryAgain} kind="soft" onPress={onPress} />
    </Card>
  );
}

/** A coloured line that says how something stands. */
function Notice({ text, good }: { text: string; good?: boolean }) {
  const p = usePalette();
  return (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: good ? p.greenSoft : p.fill }}>
      <Icon name={good ? 'check' : 'alert'} size={16} color={good ? p.onSoft : p.goldDark} />
      <Txt size="small" style={{ flex: 1, color: good ? p.onSoft : p.goldDark }}>{text}</Txt>
    </View>
  );
}

/** Earnings for the super admin: card / Google Pay payments by currency, the last 12 months, and Apple's subscriptions counted. */
function Earnings() {
  const p = usePalette();
  const { data: d, failed, reload } = useLoad<EarningsData>('/admin/earnings', true);
  const main = d?.monthly[0]?.currency ?? 'USD';
  const months = Array.from({ length: 12 }, (_, i) => { const x = new Date(); x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() - 11 + i); return x.toISOString().slice(0, 7); });
  const per = months.map(m => (d?.monthly ?? []).filter(r => r.month === m && r.currency === main).reduce((n, r) => n + r.amount, 0));
  const top = Math.max(...per, 0);
  const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(locale(), { month: 'short', timeZone: 'UTC' });
  return (
    <View style={{ gap: space.sm }}>
      <Heading title={t.admEarnTitle} note={t.admEarnNote} />
      {!d ? (failed ? <Retry code={failed} onPress={() => { void reload(); }} /> : <EarningsSkeleton />) : (
        <FadeIn style={{ gap: space.sm }}>
          {d.mode === 'test' && <Notice text={t.admEarnTest} />}
          <View style={grid}>
            <Stat label={t.admEarnTotal} value={money(d.total)} icon="star" good hint={`${num(count(d.total))} ${t.admEarnPayments}`} />
            <Stat label={t.admEarnMonth} value={money(d.thisMonth)} hint={`${num(count(d.thisMonth))} ${t.admEarnPayments}`} />
            <Stat label={t.admEarn30} value={money(d.last30)} hint={`${t.admEarnToday}: ${ltr(money(d.today))}`} />
            <Stat label={t.admEarnFamilies} value={num(d.paidFamilies)} icon="group" hint={count(d.refunded) ? `${t.admEarnRefunded}: ${ltr(money(d.refunded))}` : undefined} />
          </View>
          <Card style={{ padding: space.md, gap: space.sm }}>
            <Muted accessibilityRole="header">{t.admEarnByMonth}</Muted>
            {top === 0 ? <Muted style={{ textAlign: 'center', paddingVertical: space.md }}>{t.admEarnNone}</Muted> : months.map((m, i) => (
              <View key={m} accessible accessibilityLabel={`${monthName(m)}: ${cash(per[i], main, true)}`} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 22 }}>
                <Muted numberOfLines={1} style={{ width: 52, fontSize: 12 }}>{monthName(m)}</Muted>
                <View style={{ flex: 1, height: 10, flexDirection: 'row' }}>
                  <View style={{ width: `${per[i] ? Math.max(per[i] / top * 100, 3) : 1}%`, height: 10, borderRadius: 5, backgroundColor: per[i] ? p.brand : p.line }} />
                </View>
                <Muted numberOfLines={1} style={{ minWidth: 64, fontSize: 12, textAlign: isRtl ? 'left' : 'right' }}>{per[i] ? ltr(cash(per[i], main, true)) : ''}</Muted>
              </View>
            ))}
          </Card>
          <Card style={{ padding: space.md, gap: 6 }}>
            <Muted accessibilityRole="header">{t.admEarnByPlan}</Muted>
            {d.byPlan.length === 0 ? <Muted>{t.admEarnNone}</Muted> : d.byPlan.map(r => (
              <View key={r.plan + r.currency} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.md }}>
                <Txt size="small" style={{ textTransform: 'capitalize' }}>{r.plan || '–'}</Txt>
                <Txt size="small">{ltr(`${money([r])} · ${num(r.count)}`)}</Txt>
              </View>
            ))}
          </Card>
          <Card style={{ padding: space.md, gap: 6 }}>
            <Muted accessibilityRole="header">{t.admEarnApple}</Muted>
            <Txt size="small"><Txt size="small" weight="bold">{num(d.apple.active)}</Txt>{` · ${ltr(cash(d.apple.monthlyAtListPrice, d.apple.currency))} ${t.admEarnPerMonth}`}</Txt>
            <Muted style={{ fontSize: 12.5, lineHeight: 18 }}>{t.admEarnAppleNote}</Muted>
          </Card>
        </FadeIn>
      )}
    </View>
  );
}

/** Server health, read again every ten seconds while the page is open. */
function ServerHealth() {
  const { refused } = useAdmin();
  const refusedRef = useRef(refused); refusedRef.current = refused;
  const [h, setH] = useState<Health | null>(null);
  const [failed, setFailed] = useState('');
  const load = useCallback(async () => {
    try { setH(await api<Health>('/admin/metrics')); setFailed(''); }
    // Said on the page, not in a toast: a toast every ten seconds would cover everything else.
    catch (e) { const c = codeOf(e); if (!refusedRef.current(c)) setFailed(c); }
  }, []);
  useEffect(() => { void load(); const timer = setInterval(() => { void load(); }, 10_000); return () => clearInterval(timer); }, [load]);
  return (
    <View style={{ gap: space.sm }}>
      <Heading title={t.healthTitle} note={t.healthNote} />
      {!h ? (failed ? <Retry code={failed} onPress={() => { void load(); }} /> : <TileSkeletons n={5} hints={3} />) : (
        <View style={grid}>
          {([[t.msgStore, h.latency.store_ms], [t.msgFanout, h.latency.fanout_ms], [t.httpTime, h.latency.http_ms]] as Array<[string, Lat | undefined]>).map(([label, l]) => (
            <Stat key={label} label={label} value={l ? `${l.p50 ?? '–'} / ${l.p95 ?? '–'}` : '–'} hint="p50 / p95 ms" />
          ))}
          <Stat label={t.liveConnections} value={num(h.gauges.connections)} good />
          <Stat label={t.uptime} value={num(Math.round(h.uptimeSeconds / 60))} />
        </View>
      )}
    </View>
  );
}

/** Backups: whether the off-server copy works, the list, take one now, verify one. */
function Backups() {
  const p = usePalette();
  const { refused } = useAdmin();
  const off = useLoad<Offsite>('/admin/offsite', true).data;
  const { data: list, failed, reload } = useLoad<Backup[]>('/admin/backups', true);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState<string[]>([]);
  const [verdict, setVerdict] = useState<Record<string, boolean>>({});
  async function backupNow() {
    if (busy) return;
    setBusy(true);
    try { await api('/admin/backups', { method: 'POST', body: {} }); await reload(); }
    catch (e) { const c = codeOf(e); if (!refused(c)) toast(words(c)); }
    finally { setBusy(false); }
  }
  async function verify(id: string) {
    setChecking(v => [...v, id]);
    try { const r = await api<{ ok: boolean }>(`/admin/backups/${encodeURIComponent(id)}/verify`, { body: {} }); setVerdict(v => ({ ...v, [id]: r.ok })); }
    catch (e) { const c = codeOf(e); if (!refused(c)) toast(words(c)); }
    finally { setChecking(v => v.filter(x => x !== id)); }
  }
  const offText = off && [
    off.ready ? `${t.offReady} · ${off.lastSnapshotAt ? `${t.offLast}: ${ltr(`${off.lastSnapshotAt.replace('T', ' ').slice(0, 16)} UTC`)}` : t.offWaiting}` : t.offNot,
    off.lastError, off.restoredAt ? t.offRestored : '',
  ].filter(Boolean).join(' · ');
  return (
    <View style={{ gap: space.sm }}>
      <Heading title={t.backupsTitle} note={t.backupNote} />
      {!!off && !!offText && <Notice text={offText} good={off.ready && !off.lastError} />}
      <Button label={t.backupNow} icon="plus" kind="soft" busy={busy} onPress={() => { void backupNow(); }} />
      {!list ? (failed ? <Retry code={failed} onPress={() => { void reload(); }} /> : (
        <Group><RowSkeletons n={3} mark={20} minHeight={64} end={[58, 30]} /></Group>
      )) : (
        <Group>
          {list.length === 0 ? <Muted style={{ textAlign: 'center', padding: space.lg, lineHeight: 20 }}>{t.backupNone}</Muted> : list.map(b => (
            <View key={b.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 64, paddingHorizontal: space.lg, paddingVertical: 10 }}>
              <Icon name="archive" size={20} color={p.muted} />
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <Txt weight="medium" style={{ fontSize: 14 }}>{ltr(b.id)}</Txt>
                <Muted style={{ fontSize: 12.5 }}>{`${num(b.counts.messages)} · ${num(b.files)} ${t.backupFiles} · ${ltr(`${num(Math.round(b.dbBytes / 1024))} KB`)}`}</Muted>
                {verdict[b.id] !== undefined && (
                  <View accessibilityLiveRegion="polite" style={{ alignSelf: 'flex-start' }}>
                    <Badge tone={verdict[b.id] ? 'good' : 'bad'}>{verdict[b.id] ? t.backupVerified : t.backupFailed}</Badge>
                  </View>
                )}
              </View>
              <Button label={t.backupVerify} kind="ghost" busy={checking.includes(b.id)} onPress={() => { void verify(b.id); }} style={{ minHeight: 44 }} />
            </View>
          ))}
        </Group>
      )}
    </View>
  );
}

/** The newest hundred families: names and counts only. */
function Families() {
  const p = usePalette();
  const { data: list, failed, reload } = useLoad<AdminCircle[]>('/admin/circles', true);
  if (!list) return failed ? <Retry code={failed} onPress={() => { void reload(); }} /> : (
    <Group title={t.admAllChats}><RowSkeletons n={4} mark={38} round minHeight={60} end={[54, 20]} /></Group>
  );
  if (!list.length) return null;
  return (
    <Group title={t.admAllChats}>
      {list.map(c => (
        <View key={c.id} accessible accessibilityLabel={`${c.name}, ${num(c.members)} ${t.members}, ${num(c.archived)} ${t.archivedCount}, ${c.agentActive ? t.admAgentOn : t.admAgentOff}`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60, paddingHorizontal: space.lg, paddingVertical: 8 }}>
          <View style={{ width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: p.greenSoft }}>
            <Txt weight="bold" style={{ color: p.onSoft }}>{c.name.trim().charAt(0) || '·'}</Txt>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Txt weight="medium" numberOfLines={1}>{iso(c.name)}</Txt>
            <Muted numberOfLines={1} style={{ fontSize: 12.5 }}>{`${num(c.members)} ${t.members} · ${num(c.archived)} ${t.archivedCount}`}</Muted>
          </View>
          <Badge tone={c.agentActive ? 'warn' : 'neutral'}>{c.agentActive ? t.admAgentOn : t.admAgentOff}</Badge>
        </View>
      ))}
    </Group>
  );
}

export function AdminOverview() {
  const p = usePalette();
  const { role } = useAdmin();
  const { data: stats, failed, reload } = useLoad<Stats>('/admin/stats', true);
  if (!stats && failed) return (
    <Gate icon="shield" title={words(failed)} body={t.admLoadFailed}>
      <Button label={t.tryAgain} kind="soft" onPress={() => { void reload(); }} />
    </Gate>
  );
  const tiles: Array<[string, number, IconName]> = stats ? [
    [t.users, stats.users, 'you'], [t.admAllChats, stats.circles, 'chats'], [t.activeCircles, stats.activeCircles, 'group'],
    [t.messages, stats.messages, 'send'], [t.archivedCount, stats.archived, 'archive'],
  ] : [];
  // The whole page stands from the first moment: each part waits in its own shape, so nothing below jumps when a part arrives.
  return (
    <FadeIn style={{ gap: space.lg }}>
      {stats ? (
        <View style={grid}>
          {tiles.map(([label, n, icon], i) => <Stat key={label} label={label} value={num(n)} icon={icon} good={i === 0} />)}
        </View>
      ) : <TileSkeletons n={5} icons />}
      <View style={{ flexDirection: 'row', gap: space.sm, paddingHorizontal: space.xs }}>
        <Icon name="info" size={16} color={p.muted} />
        <Muted style={{ flex: 1, fontSize: 13, lineHeight: 19 }}>{t.adminNote}</Muted>
      </View>
      {role === 'owner' && <Earnings />}
      {role === 'owner' && <ServerHealth />}
      {role === 'owner' && <Backups />}
      {role !== 'support' && <Families />}
    </FadeIn>
  );
}
