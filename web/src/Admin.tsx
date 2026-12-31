import { Icon, Wordmark, type IconName } from './icons';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, ApiError, type Me } from './api';
import { intlLocale, useI18n } from './i18n';
import { memberCount } from './plural';
import { deviceName } from './Sessions';
import { Dialog } from './Dialog';
import { TableSkeleton, Badge, Toggle, Skeleton, Spinner } from './States';
import { PageHead, Panel, Stat, Empty, Hint, Status, PinSetup, CodeGate, Initial, SearchBar, Facts } from './AdminUi';
import { Picker } from './Picker';
import { NewPassword, TempPasswordBox, adminErrText } from './AdminSignIn';
import { excerpt } from '../../core/excerpt.ts';

interface Stats { users: number; circles: number; activeCircles: number; messages: number; archived: number; byCategory: Array<{ category: string; n: number }> }
interface Lat { n: number; p50: number | null; p95: number | null }
interface Health { uptimeSeconds: number; gauges: { connections: number }; latency: Record<string, Lat> }
interface Backup { id: string; createdAt: string; dbBytes: number; counts: { messages: number }; files: number }
interface AdminCircle { id: number; name: string; sensitivity: string; agentActive: number; members: number; archived: number }

interface Money { currency: string; amount: number; count: number }
interface EarningsData { mode: 'test' | 'live'; total: Money[]; thisMonth: Money[]; last30: Money[]; today: Money[]; refunded: Money[]; monthly: Array<Money & { month: string }>; byPlan: Array<Money & { plan: string }>; apple: { active: number; monthlyAtListPrice: number; currency: string }; paidFamilies: number }
/** Total earnings for the super admin: Stripe card / Google Pay payments by currency, a 12-month bar strip, and Apple's subscriptions counted. */
function Earnings() {
  const { t, lang } = useI18n();
  const [d, setD] = useState<EarningsData>();
  useEffect(() => { api<EarningsData>('/admin/earnings').then(setD).catch(() => {}); }, []);
  const money = (rows: Money[] | undefined) => !rows?.length ? '0' : rows.map(r => new Intl.NumberFormat(intlLocale(lang), { style: 'currency', currency: r.currency }).format(r.amount)).join(' · ');
  const count = (rows: Money[] | undefined) => (rows ?? []).reduce((n, r) => n + r.count, 0);
  if (!d) return <div className="grid grid-cols-2 md:grid-cols-4 gap-3" aria-hidden>{Array.from({ length: 4 }, (_, i) => <div key={i} className="card px-4 py-3.5 space-y-3"><Skeleton className="h-3 w-20" /><Skeleton className="h-6 w-24" /></div>)}</div>;
  const main = d.monthly.length ? d.monthly[0].currency : 'USD';
  const months = Array.from({ length: 12 }, (_, i) => { const x = new Date(); x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() - 11 + i); return x.toISOString().slice(0, 7); });
  const per = months.map(m => d.monthly.filter(r => r.month === m && r.currency === main).reduce((n, r) => n + r.amount, 0));
  const top = Math.max(...per, 0);
  const fmt = (n: number) => new Intl.NumberFormat(intlLocale(lang), { style: 'currency', currency: main, maximumFractionDigits: 0 }).format(n);
  return (
    <Panel title={t.admEarnTitle} note={t.admEarnNote}>
      {d.mode === 'test' && <div role="status" className="mb-3 text-body rounded-xl px-3 py-2 bg-warn-soft text-warn">{t.admEarnTest}</div>}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label={t.admEarnTotal} value={<span dir="ltr">{money(d.total)}</span>} icon="star" tone="good" hint={`${count(d.total)} ${t.admEarnPayments}`} />
        <Stat label={t.admEarnMonth} value={<span dir="ltr">{money(d.thisMonth)}</span>} hint={`${count(d.thisMonth)} ${t.admEarnPayments}`} />
        <Stat label={t.admEarn30} value={<span dir="ltr">{money(d.last30)}</span>} hint={`${t.admEarnToday}: ${money(d.today)}`} />
        <Stat label={t.admEarnFamilies} value={d.paidFamilies.toLocaleString(intlLocale(lang))} icon="group" hint={count(d.refunded) ? `${t.admEarnRefunded}: ${money(d.refunded)}` : undefined} />
      </div>
      <div className="mt-5">
        <p className="text-caption text-ink-3 mb-2">{t.admEarnByMonth}</p>
        {top === 0 ? <Empty>{t.admEarnNone}</Empty> : (
          <div className="flex items-end gap-1.5 h-32" dir="ltr" role="img" aria-label={t.admEarnByMonth}>
            {months.map((m, i) => (
              <div key={m} className="flex-1 flex flex-col items-center gap-1 min-w-0" title={`${m}: ${fmt(per[i])}`}>
                <span className="text-[10px] text-ink-3 tabular-nums">{per[i] ? fmt(per[i]) : ''}</span>
                <div className="w-full rounded-t-md bg-green/80" style={{ height: `${top ? Math.max(per[i] / top * 88, per[i] ? 4 : 1) : 1}px` }} />
                <span className="text-[10px] text-ink-3">{new Date(`${m}-01T00:00:00Z`).toLocaleDateString(intlLocale(lang), { month: 'short', timeZone: 'UTC' })}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="mt-5 grid md:grid-cols-2 gap-3">
        <div className="card px-4 py-3">
          <p className="text-caption text-ink-3 mb-1.5">{t.admEarnByPlan}</p>
          {d.byPlan.length === 0 ? <p className="text-body text-ink-3">{t.admEarnNone}</p> : d.byPlan.map(r => (
            <p key={r.plan + r.currency} className="text-body flex justify-between gap-3"><span className="capitalize">{r.plan || '–'}</span><span dir="ltr" className="tabular-nums">{money([r])} · {r.count}</span></p>
          ))}
        </div>
        <div className="card px-4 py-3">
          <p className="text-caption text-ink-3 mb-1.5">{t.admEarnApple}</p>
          <p className="text-body"><b className="tabular-nums">{d.apple.active.toLocaleString(intlLocale(lang))}</b> · <span dir="ltr">{new Intl.NumberFormat(intlLocale(lang), { style: 'currency', currency: d.apple.currency }).format(d.apple.monthlyAtListPrice)}</span> {t.admEarnPerMonth}</p>
          <p className="text-caption text-ink-3 mt-1">{t.admEarnAppleNote}</p>
        </div>
      </div>
    </Panel>
  );
}

function Overview({ role }: { role: Role }) {
  const { t, lang } = useI18n();
  const [off, setOff] = useState<{ kind: string; ready: boolean; lastSnapshotAt: string | null; lastError: string | null; restoredAt: string | null } | null>(null);
  useEffect(() => { if (role === 'owner') api<NonNullable<typeof off>>('/admin/offsite').then(setOff).catch(() => {}); }, [role]);
  const [stats, setStats] = useState<Stats>();
  const [circles, setCircles] = useState<AdminCircle[]>([]);
  const [health, setHealth] = useState<Health>();
  const [backups, setBackups] = useState<Backup[]>([]);
  const [verdict, setVerdict] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const loadBackups = () => api<Backup[]>('/admin/backups').then(setBackups).catch(() => {});
  useEffect(() => {
    api<Stats>('/admin/stats').then(setStats).catch(() => {});
    if (role !== 'support') api<AdminCircle[]>('/admin/circles').then(setCircles).catch(() => {});
    if (role === 'owner') { loadBackups(); const load = () => api<Health>('/admin/metrics').then(setHealth).catch(() => {}); load(); const timer = setInterval(load, 10_000); return () => clearInterval(timer); }
    return undefined;
  }, []);
  if (!stats) return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3" aria-hidden>{Array.from({ length: 5 }, (_, i) => <div key={i} className="card px-4 py-3.5 space-y-3"><Skeleton className="h-3 w-20" /><Skeleton className="h-6 w-16" /></div>)}</div>
      <TableSkeleton rows={4} cols={3} />
    </div>
  );

  const tiles: Array<[string, number, IconName]> = [
    [t.users, stats.users, 'you'], [t.admAllChats, stats.circles, 'chats'], [t.activeCircles, stats.activeCircles, 'group'],
    [t.messages, stats.messages, 'send'], [t.archivedCount, stats.archived, 'archive'],
  ];
  const num = (n: number) => n.toLocaleString(intlLocale(lang));
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        {tiles.map(([label, n, icon], i) => <Stat key={label} label={label} value={num(n)} icon={icon} tone={i === 0 ? 'good' : 'plain'} />)}
      </div>
      <Hint>{t.adminNote}</Hint>
      {role === 'owner' && <Earnings />}
      {health && (
        <Panel title={t.healthTitle} note={t.healthNote}>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
            {([[t.msgStore, health.latency.store_ms], [t.msgFanout, health.latency.fanout_ms], [t.httpTime, health.latency.http_ms]] as Array<[string, Lat | undefined]>).map(([label, l]) => (
              <Stat key={label} label={label} value={l ? `${l.p50 ?? '–'} / ${l.p95 ?? '–'}` : '–'} hint="p50 / p95 ms" />
            ))}
            <Stat label={t.liveConnections} value={health.gauges.connections} tone="good" />
            <Stat label={t.uptime} value={Math.round(health.uptimeSeconds / 60)} />
          </div>
        </Panel>
      )}
      <Panel title={t.backupsTitle} note={t.backupNote} flush
        actions={<button className="btn btn-ghost !py-1.5" disabled={busy} onClick={async () => { setBusy(true); try { await api('/admin/backups', { method: 'POST', body: {} }); await loadBackups(); } finally { setBusy(false); } }}>
          <span className="inline-flex items-center gap-2">{busy ? <Spinner /> : <Icon name="plus" className="w-4 h-4" />}{t.backupNow}</span></button>}>
        {off && (
          <p role="status" className={`m-4 mb-0 text-body rounded-xl px-3 py-2 ${off.ready && !off.lastError ? 'bg-green-soft text-green' : 'bg-warn-soft text-warn'}`}>
            {off.ready ? `${t.offReady}${off.lastSnapshotAt ? ` · ${t.offLast}: ${off.lastSnapshotAt.replace('T', ' ').slice(0, 16)} UTC` : ` · ${t.offWaiting}`}` : t.offNot}{off.lastError ? ` · ${off.lastError}` : ''}{off.restoredAt ? ` · ${t.offRestored}` : ''}
          </p>
        )}
        {backups.length === 0 ? <Empty icon="archive">{t.backupNone}</Empty> : (
          <ul className="divide-y divide-line">
            {backups.map(b => (
              <li key={b.id} className="px-4 sm:px-5 py-3 flex items-center gap-3 text-body">
                <span className="w-9 h-9 shrink-0 rounded-xl bg-[var(--color-selected)] text-muted flex items-center justify-center" aria-hidden><Icon name="archive" className="w-4.5 h-4.5" /></span>
                <span className="flex-1 min-w-0"><b dir="ltr" className="block truncate font-medium">{b.id}</b><span className="text-preview text-muted">{b.counts.messages} · {b.files} {t.backupFiles} · {Math.round(b.dbBytes / 1024)} KB</span></span>
                {verdict[b.id] && <Badge tone={verdict[b.id] === 'ok' ? 'good' : 'bad'}>{verdict[b.id] === 'ok' ? t.backupVerified : t.backupFailed}</Badge>}
                <button className="btn btn-ghost !py-1 text-body" onClick={async () => { const r = await api<{ ok: boolean }>(`/admin/backups/${encodeURIComponent(b.id)}/verify`, { body: {} }); setVerdict(v => ({ ...v, [b.id]: r.ok ? 'ok' : 'bad' })); }}>{t.backupVerify}</button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {circles.length > 0 && (
        <Panel title={t.admAllChats} flush>
          <ul className="divide-y divide-line">
            {circles.map(c => (
              <li key={c.id} className="px-4 sm:px-5 py-3 flex items-center gap-3">
                <span className="w-9 h-9 shrink-0 rounded-full bg-green-soft text-green flex items-center justify-center font-semibold" aria-hidden>{c.name.trim().charAt(0) || '·'}</span>
                <b className="flex-1 min-w-0 truncate font-medium">{c.name}</b>
                <span className="hidden sm:inline text-preview text-muted whitespace-nowrap">{c.members} {t.members} · {c.archived} {t.archivedCount}</span>
                <Badge tone={c.agentActive ? 'warn' : 'neutral'}>{c.agentActive ? t.agentOn : t.agentOff}</Badge>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

type Role = 'owner' | 'moderator' | 'support';
type Tab = 'security' | 'ops' | 'announce' | 'families' | 'agent' | 'support' | 'storage' | 'overview' | 'analytics' | 'reports' | 'users' | 'audit' | 'staff' | 'settings';
/** What each role sees (the server enforces it; this only hides what would be refused). */
/** One icon per section. The menu was plain text while every other list in the app is
 *  icon-led, which made the admin area look like a different product. */
const TAB_ICON: Record<Tab, IconName> = {
  agent: 'sparkle', overview: 'memory', support: 'envelope', storage: 'storage',
  analytics: 'star', reports: 'alert', users: 'you', families: 'group',
  announce: 'bell', ops: 'tools', security: 'shield', audit: 'book',
  staff: 'key', settings: 'palette',
};

const TABS: Record<Role, Tab[]> = { owner: ['agent', 'overview', 'support', 'storage', 'analytics', 'reports', 'users', 'families', 'announce', 'ops', 'security', 'audit', 'staff', 'settings'], moderator: ['agent', 'overview', 'support', 'analytics', 'reports', 'users', 'families', 'security', 'audit', 'staff'], support: ['overview', 'support', 'users', 'security', 'staff'] };

interface Report { id: number; reason: string; note: string | null; snapshot: string | null; status: 'open' | 'escalated' | 'resolved'; action: string | null; resolution: string | null; createdAt: string; reporter: string | null; reported: string | null; resolvedBy: string | null; messageId: number | null; reportedUserId: number | null }
interface Person { lastActive?: string | null; familiesOf?: Array<{ id: number; name: string; role: string; frozen: boolean }>; notes?: Array<{ id: number; body: string; createdAt: string; author: string | null }>; openReportsAgainst?: number; supportCases?: number; id: number; name: string; phone: string; phoneFull?: string; lang: string; region: string | null; createdAt: string; role: Role | null; suspended: boolean; suspendedUntil: string | null; suspendedReason: string | null; circles: number; messages?: number; reportsAgainst?: number; activeSessions?: number; hasPin?: boolean; banned?: boolean }
interface AuditRow { id: number; actor: string | null; actorRole: string | null; action: string; targetType: string | null; targetId: string | null; detail: Record<string, unknown> | null; createdAt: string }

const useFail = () => { const { t } = useI18n(); return (e: unknown) => t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic; };

function ReportsTab() {
  const { t } = useI18n();
  const fail = useFail();
  const [list, setList] = useState<Report[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [action, setAction] = useState('dismiss');
  const [note, setNote] = useState('');
  const [days, setDays] = useState('');
  const [error, setError] = useState('');
  const load = () => api<Report[]>('/admin/reports').then(setList).catch(() => setList(l => l ?? []));
  useEffect(() => { load(); }, []);
  async function decide(r: Report) {
    setError('');
    try { await api(`/admin/reports/${r.id}/action`, { body: { action, note, ...(action === 'suspend_user' && Number(days) > 0 ? { days: Number(days) } : {}) } }); setOpen(null); setNote(''); setDays(''); load(); }
    catch (e) { setError(fail(e)); }
  }
  const tone = { open: 'warn', escalated: 'bad', resolved: 'good' } as const;
  return (
    <section className="space-y-4">
      <Hint>{t.admReportsNote}</Hint>
      {list === null ? <TableSkeleton rows={4} cols={3} /> : list.length === 0 ? <Empty boxed icon="alert">{t.noReports}</Empty> : (
        <ul className="card divide-y divide-line overflow-hidden">
          {list.map(r => (
            <li key={r.id} className={`px-4 sm:px-5 py-4 space-y-2 ${open === r.id ? 'bg-[var(--color-selected)]/50' : ''}`}>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={tone[r.status]}>{t.admStatus[r.status]}</Badge>
                <b className="text-body font-medium text-ink">{t.reportReasons[r.reason]}</b>
                <span className="text-preview text-muted ms-auto" dir="ltr">{r.createdAt?.slice(0, 16).replace('T', ' ')}</span>
              </div>
              <div className="text-preview text-muted">{t.reportedBy}: <span className="text-ink">{r.reporter ?? '—'}</span> · {t.reportedUser}: <span className="text-ink">{r.reported ?? '—'}</span>
                {r.action && <> · → {t.admActions[r.action] ?? r.action}{r.resolvedBy ? ` (${r.resolvedBy})` : ''}</>}
              </div>
              {r.snapshot && <blockquote className="whitespace-pre-wrap break-words text-body border-s-4 border-line bg-paper rounded-e-lg px-3 py-2">{r.snapshot}</blockquote>}
              {r.note && <p className="text-body text-muted">{r.note}</p>}
              {r.resolution && <p className="text-body text-muted flex items-start gap-1.5"><Icon name="pen" className="w-4 h-4 shrink-0 mt-0.5" />{r.resolution}</p>}
              {r.status !== 'resolved' && (open === r.id ? (
                <div className="space-y-2 pt-2 max-w-xl">
                  <Picker label={t.admAction} value={action} onChange={setAction}
                    options={['dismiss', 'warn', 'remove_message', 'suspend_user', 'ban', 'escalate'].map(a => ({ value: a, label: t.admActions[a] }))} />
                  {action === 'suspend_user' && <input className="field" inputMode="numeric" placeholder={t.admDays} value={days} onChange={e => setDays(e.target.value.replace(/\D/g, ''))} />}
                  <input className="field" placeholder={t.admNote} maxLength={500} value={note} onChange={e => setNote(e.target.value)} />
                  {action === 'ban' && <p className="text-preview text-danger">{t.admBanWarn}</p>}
                  {error && <p role="alert" className="text-body text-danger">{error}</p>}
                  <div className="flex gap-2"><button className="btn btn-ghost" onClick={() => setOpen(null)}>{t.cancel}</button><button className={`btn flex-1 ${action === 'ban' ? 'btn-danger' : ''}`} onClick={() => decide(r)}>{t.admApply}</button></div>
                </div>
              ) : <button className="btn btn-ghost !py-1.5 text-body" onClick={() => { setOpen(r.id); setError(''); }}><span className="inline-flex items-center gap-1.5"><Icon name="pen" className="w-4 h-4" />{t.admDecide}</span></button>)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface Note { id: number; body: string; createdAt: string; author: string | null }
interface Family { periodEnd?: string | null; id: number; name: string; kind: string; members: number; archived: number; openReports: number; lastActivity: string | null; frozen: boolean; frozenReason: string | null; plan: string; status: string; usedGB: number; quotaGB: number; percent: number; bonusGB?: number; agentActive?: boolean; membersList?: Array<{ id: number; name: string; phone: string; role: string; suspended: boolean }>; notes?: Note[]; history?: Array<{ action: string; createdAt: string; actor: string | null }>; supportCases?: number }

/** Two taps for anything that cannot be undone: the first arms the button, the second does it. */
function useArm() {
  const [armed, setArmed] = useState('');
  return { armed, tap: (key: string, go: () => void) => { if (armed === key) { setArmed(''); go(); } else setArmed(key); } };
}

function NotesBox({ type, id, notes, reload }: { type: 'user' | 'circle'; id: number; notes: Note[]; reload: () => void }) {
  const { t } = useI18n();
  const fail = useFail();
  const [body, setBody] = useState('');
  const [err, setErr] = useState('');
  async function add() { if (!body.trim()) return; setErr(''); try { await api('/admin/notes', { body: { type, id, body } }); setBody(''); reload(); } catch (e) { setErr(fail(e)); } }
  return (
    <div className="space-y-2">
      <h3 className="text-preview font-semibold text-muted">{t.ppNotes}</h3>
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); add(); }}><input className="field" aria-label={t.ppNotes} placeholder={t.ppNotePh} value={body} maxLength={1000} onChange={e => setBody(e.target.value)} /><button className="btn btn-ghost shrink-0 px-5" disabled={!body.trim()}>{t.ppAddNote}</button></form>
      {err && <p role="status" className="text-body text-danger">{err}</p>}
      <ul className="space-y-2">{notes.map(n => <li key={n.id} className="text-body rounded-xl bg-[var(--color-selected)] px-3 py-2"><div className="whitespace-pre-wrap break-words">{n.body}</div><div className="mt-0.5 text-caption text-muted">{n.author ?? '—'} · <bdi dir="ltr">{n.createdAt}</bdi></div></li>)}</ul>
    </div>
  );
}

function Chips({ value, options, onPick }: { value: string; options: Record<string, string>; onPick: (k: string) => void }) {
  return <div className="flex gap-1.5 overflow-x-auto pb-1">{Object.entries(options).map(([k, label]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onPick(k)} className={`px-3 py-1.5 rounded-full text-preview whitespace-nowrap border transition-[background-color,border-color,color] duration-[var(--dur-instant)] ease-[var(--ease-standard)] ${value === k ? 'bg-brand text-white border-brand font-bold' : 'border-line text-muted hover:border-green/50 hover:text-green'}`}>{label}</button>)}</div>;
}

function UsersTab({ role, onFamily }: { role: Role; onFamily: (id: number) => void }) {
  const { t } = useI18n();
  const fail = useFail();
  const arm = useArm();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [list, setList] = useState<Person[] | null>(null);
  const [more, setMore] = useState(false);
  const [sel, setSel] = useState<Person | null>(null);
  const [reason, setReason] = useState('');
  const [days, setDays] = useState('');
  const [msg, setMsg] = useState('');
  const query = (f: string, before?: number) => `/admin/users?q=${encodeURIComponent(q.trim())}${f !== 'all' ? `&filter=${f}` : ''}${before ? `&before=${before}` : ''}`;
  const search = (f = filter) => api<Person[]>(query(f)).then(r => { setList(r); setMore(r.length === 50); }).catch(() => setList([]));
  const loadMore = () => list?.length && api<Person[]>(query(filter, list[list.length - 1].id)).then(r => { setList([...list, ...r]); setMore(r.length === 50); }).catch(() => {});
  useEffect(() => { search(); }, []);
  const open = (id: number, reveal = false) => api<Person>(`/admin/users/${id}${reveal ? '?reveal=1' : ''}`).then(setSel).catch(e => setMsg(fail(e)));
  async function act(path: string, body: unknown = {}) {
    if (!sel) return; setMsg('');
    try { await api(`/admin/users/${sel.id}/${path}`, { body }); if (path === 'delete') { setSel(null); } else await open(sel.id); search(); setMsg(t.admDone); } catch (e) { setMsg(fail(e)); }
  }
  const canAct = role !== 'support';
  return (
    <section className="space-y-4">
      <SearchBar value={q} onChange={setQ} onSubmit={() => { setSel(null); search(); }} placeholder={t.admSearchPeople} button={t.search} />
      <Chips value={filter} options={t.ppPeopleFilters} onPick={k => { setFilter(k); setSel(null); search(k); }} />
      <Hint>{t.admPeopleNote}</Hint>
      {sel ? (
        <div className="card overflow-hidden animate-fade-in">
          <div className="flex items-center gap-3 px-4 sm:px-5 py-4 border-b border-line">
            <Initial name={sel.name} className="w-12 h-12 text-title" />
            <span className="flex-1 min-w-0">
              <span className="flex flex-wrap items-center gap-2"><b className="truncate text-header font-semibold text-ink">{sel.name}</b>
                {sel.role && <Badge tone="warn">{t.admRoles[sel.role]}</Badge>}{sel.suspended && <Badge tone="bad">{t.admSuspended}</Badge>}{sel.banned && <Badge tone="bad">{t.ppBannedTag}</Badge>}</span>
              <span className="block text-preview text-muted"><bdi dir="ltr">{sel.phoneFull ?? sel.phone}</bdi></span>
            </span>
            <button className="btn btn-ghost !py-1.5 shrink-0" onClick={() => setSel(null)}><span className="inline-flex items-center gap-1.5"><Icon name="arrow-start" className="w-4 h-4" />{t.back}</span></button>
          </div>
          <div className="px-4 sm:px-5 py-4 space-y-5">
            <Facts items={[
              [t.admCircles, sel.circles], [t.admMessages, sel.messages ?? '—'],
              [t.admReportsAgainst, `${sel.reportsAgainst ?? '—'} (${t.ppOpenReports}: ${sel.openReportsAgainst ?? 0})`],
              [t.admSessions, sel.activeSessions ?? '—'],
              [t.admPin, sel.hasPin ? <span className="inline-flex items-center gap-1 text-green"><Icon name="check" className="w-4 h-4" />{t.admStaffPinOk}</span> : '—'],
              [t.ppSupportCases, sel.supportCases ?? 0], [t.ppLastActive, sel.lastActive ?? '—'],
            ]} />
            {sel.suspended && <p className="text-body rounded-xl bg-danger-soft text-danger px-3 py-2">{t.admSuspended}{sel.suspendedUntil ? ` → ${sel.suspendedUntil}` : ''}{sel.suspendedReason ? `: ${sel.suspendedReason}` : ''}</p>}
            {(sel.familiesOf?.length ?? 0) > 0 && (
              <div className="space-y-2"><h3 className="text-preview font-semibold text-muted">{t.ppFamilies}</h3>
                <div className="flex flex-wrap gap-2">{sel.familiesOf!.map(f => <button key={f.id} className="btn btn-ghost !py-1.5 text-preview" onClick={() => onFamily(f.id)}><span className="inline-flex items-center gap-1.5"><Icon name="group" className="w-4 h-4" />{f.name}{f.frozen && <Icon name="snow" className="w-3.5 h-3.5" />}</span></button>)}</div></div>
            )}
            {role !== 'support' && !sel.phoneFull && <button className="btn btn-ghost !py-1.5 text-body" onClick={() => open(sel.id, true)}><span className="inline-flex items-center gap-1.5"><Icon name="eye" className="w-4 h-4" />{t.admReveal}</span></button>}
            {canAct && (
              <div className="space-y-3 pt-4 border-t border-line">
                {sel.suspended
                  ? <button className="btn btn-ghost w-full" onClick={() => act('unsuspend')}>{t.admUnsuspend}</button>
                  : <div className="flex flex-wrap gap-2"><input className="field flex-1 min-w-[12rem] !w-auto" aria-label={t.admNote} placeholder={t.admNote} value={reason} onChange={e => setReason(e.target.value)} /><input className="field !w-40 shrink-0" inputMode="numeric" aria-label={t.admDays} title={t.admDays} placeholder={t.admDays} value={days} onChange={e => setDays(e.target.value.replace(/\D/g, ''))} /><button className="btn shrink-0 px-5" onClick={() => act('suspend', { reason, days: Number(days) || 0 })}>{t.admSuspend}</button></div>}
                <div className="grid gap-2 sm:grid-cols-2">
                  <button className="btn btn-ghost w-full" onClick={() => act('revoke-sessions')}>{t.admRevoke}</button>
                  {sel.banned
                    ? <button className="btn btn-ghost w-full" onClick={() => act('unban')}>{t.ppUnban}</button>
                    : <button className={`btn btn-ghost w-full text-danger ${arm.armed === 'ban' ? 'btn-armed' : ''}`} onClick={() => arm.tap('ban', () => act('ban', { reason }))}>{arm.armed === 'ban' ? t.ppTapAgain : t.ppBan}</button>}
                  {role === 'owner' && <button className={`btn btn-ghost w-full text-danger ${arm.armed === 'del' ? 'btn-armed' : ''}`} onClick={() => arm.tap('del', () => act('delete', { confirm: true, reason }))}>{arm.armed === 'del' ? t.ppTapAgain : t.ppDelete}</button>}
                  {role === 'owner' && (
                    <div className="flex items-center gap-2 rounded-full border border-line ps-4 pe-1 py-1"><span className="text-body flex-1 text-ink">{t.admRole}</span>
                      <Picker className="!w-auto" align="end" label={t.admRole} value={sel.role ?? ''} onChange={v => act('role', { role: v || null })}
                        options={[{ value: '', label: t.admNoRole }, ...(['owner', 'moderator', 'support'] as Role[]).map(r => ({ value: r, label: t.admRoles[r] }))]} /></div>
                  )}
                </div>
              </div>
            )}
            <div className="pt-4 border-t border-line"><NotesBox type="user" id={sel.id} notes={sel.notes ?? []} reload={() => open(sel.id)} /></div>
            <Status msg={msg} ok={t.admDone} />
          </div>
        </div>
      ) : list === null ? <TableSkeleton rows={6} cols={3} /> : list.length === 0 ? <Empty boxed icon="you">{t.admNoPeople}</Empty> : (
        <>
          <ul className="card divide-y divide-line overflow-hidden">
            {list.map(u => (
              <li key={u.id}><button className="row-interactive w-full px-4 py-3 text-start flex items-center gap-3" onClick={() => { setMsg(''); open(u.id); }}>
                <Initial name={u.name} />
                <span className="flex-1 min-w-0"><b className="block truncate font-medium text-ink">{u.name}</b><span className="block truncate text-preview text-muted"><bdi dir="ltr">{u.phone}{u.lastActive ? ` · ${u.lastActive}` : ''}</bdi></span></span>
                {u.role && <Badge tone="warn">{t.admRoles[u.role]}</Badge>}
                {u.suspended && <Badge tone="bad">{t.admSuspended}</Badge>}
                <Icon name="chevron-end" className="w-4 h-4 text-muted shrink-0" />
              </button></li>
            ))}
          </ul>
          {more && <button className="btn btn-ghost w-full" onClick={loadMore}>{t.ppMore}</button>}
        </>
      )}
    </section>
  );
}

function FamiliesTab({ role, focus }: { role: Role; focus: number | null }) {
  const { t, lang } = useI18n();
  const fail = useFail();
  const arm = useArm();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [list, setList] = useState<Family[] | null>(null);
  const [more, setMore] = useState(false);
  const [sel, setSel] = useState<Family | null>(null);
  const [reason, setReason] = useState('');
  const [bonus, setBonus] = useState('');
  const [planSel, setPlanSel] = useState('free');
  const [until, setUntil] = useState('');
  const [planReason, setPlanReason] = useState('');
  const [msg, setMsg] = useState('');
  const query = (f: string, before?: number) => `/admin/families?q=${encodeURIComponent(q.trim())}${f !== 'all' ? `&filter=${f}` : ''}${before ? `&before=${before}` : ''}`;
  const search = (f = filter) => api<Family[]>(query(f)).then(r => { setList(r); setMore(r.length === 50); }).catch(() => setList([]));
  const loadMore = () => list?.length && api<Family[]>(query(filter, list[list.length - 1].id)).then(r => { setList([...list, ...r]); setMore(r.length === 50); }).catch(() => {});
  const open = (id: number) => api<Family>(`/admin/families/${id}`).then(f => { setSel(f); setBonus(String(f.bonusGB ?? 0)); setPlanSel(f.plan); setUntil(f.periodEnd ?? ''); setPlanReason(''); }).catch(e => setMsg(fail(e)));
  useEffect(() => { search(); }, []);
  useEffect(() => { if (focus) open(focus); }, [focus]);
  async function act(path: string, body: unknown) {
    if (!sel) return; setMsg('');
    try { await api(`/admin/families/${sel.id}/${path}`, { body }); await open(sel.id); search(); setMsg(t.admDone); } catch (e) { setMsg(fail(e)); }
  }
  async function saveBonus() { if (!sel) return; setMsg(''); try { await api(`/admin/circles/${sel.id}/plan`, { body: { plan: planSel, until: planSel === 'free' ? null : until || null, bonusGB: Number(bonus) || 0, reason: planReason } }); await open(sel.id); setMsg(t.admDone); } catch (e) { setMsg(fail(e)); } }
  const bar = (f: Family) => <div className="h-2 rounded-full bg-paper border border-line overflow-hidden"><div className={`h-full rounded-full transition-[width] duration-[var(--dur-slow)] ${f.percent >= 95 ? 'bg-danger' : f.percent >= 80 ? 'bg-gold' : 'bg-green'}`} style={{ width: `${Math.max(2, Math.min(100, f.percent))}%` }} /></div>;
  return (
    <section className="space-y-3">
      <SearchBar value={q} onChange={setQ} onSubmit={() => { setSel(null); search(); }} placeholder={t.ppSearchFam} button={t.search} />
      <Chips value={filter} options={t.ppFamFilters} onPick={k => { setFilter(k); setSel(null); search(k); }} />
      {sel ? (
        <div className="card p-4 sm:p-5 space-y-4 animate-fade-in">
          <div className="flex items-center gap-3 pb-4 border-b border-line"><Initial name={sel.name} className="w-12 h-12 text-title" /><span className="flex-1 min-w-0 flex flex-wrap items-center gap-2"><b className="truncate text-header font-semibold text-ink">{sel.name}</b><Badge tone={sel.plan === 'free' ? 'neutral' : 'good'}>{t.plans[sel.plan] ?? sel.plan}</Badge>{sel.frozen && <Badge tone="warn">{t.ppFrozen}</Badge>}</span><button className="btn btn-ghost !py-1.5 shrink-0" onClick={() => setSel(null)}><span className="inline-flex items-center gap-1.5"><Icon name="arrow-start" className="w-4 h-4" />{t.back}</span></button></div>
          <div className="text-body text-muted space-y-1">
            <div>{memberCount(sel.members, lang, t.ppMembersWord, t.ppMemberWord)} · {sel.archived} {t.ppArchived} · {t.ppOpenReports}: {sel.openReports} · {t.ppSupportCases}: {sel.supportCases ?? 0}</div>
            <div>{t.ppStorage}: {sel.usedGB} / {sel.quotaGB} GB ({sel.plan}{sel.status === 'readonly' ? ` · ${t.ppReadonly}` : ''})</div>
            {bar(sel)}
            {sel.frozenReason && <div className="text-gold-dark">{sel.frozenReason}</div>}
          </div>
          {role !== 'support' && (
            <div className="space-y-2">
              {sel.frozen
                ? <button className="btn btn-ghost w-full" onClick={() => act('freeze', { on: false })}>{t.ppUnfreeze}</button>
                : <div className="flex gap-2"><input className="field" placeholder={t.ppReason} value={reason} onChange={e => setReason(e.target.value)} /><button className="btn shrink-0" onClick={() => arm.tap('freeze', () => act('freeze', { on: true, reason }))}>{arm.armed === 'freeze' ? t.ppTapAgain : t.ppFreeze}</button></div>}
              {role === 'owner' && (
                <div className="card p-2 space-y-2">
                  <div className="text-preview text-muted">{t.capStatus[sel.status] ?? sel.status}{sel.periodEnd ? ` · ${sel.periodEnd}` : ''}</div>
                  <div className="flex gap-2 items-center"><span className="text-body w-20">{t.capPlan}</span><Picker className="flex-1" label={t.capPlan} value={planSel} onChange={setPlanSel} options={['free', 'family', 'heritage'].map(p => ({ value: p, label: t.plans[p] }))} /></div>
                  {planSel !== 'free' && <div className="flex gap-2 items-center"><span className="text-body w-20">{t.capUntil}</span><input className="field !py-1" type="date" dir="ltr" value={until} onChange={e => setUntil(e.target.value)} /></div>}
                  <div className="flex gap-2 items-center"><span className="text-body flex-1">{t.ppBonus}</span><input className="field !w-24 !py-1" inputMode="decimal" value={bonus} onChange={e => setBonus(e.target.value.replace(/[^\d.]/g, ''))} /></div>
                  <input className="field !py-1" placeholder={t.capReasonPh} value={planReason} onChange={e => setPlanReason(e.target.value)} />
                  <button className="btn" onClick={saveBonus}>{t.capSave}</button>
                  <p className="text-caption text-muted">{t.capGraceNote}</p>
                </div>
              )}
            </div>
          )}
          <div className="space-y-1.5">
            <h3 className="text-preview font-semibold text-muted">{t.ppMembers}</h3>
            <ul className="card divide-y divide-line">
              {(sel.membersList ?? []).map(m => (
                <li key={m.id} className="px-3 py-2.5 flex flex-wrap items-center gap-2 text-body">
                  <Initial name={m.name} className="w-8 h-8 text-preview" />
                  <span className="flex-1 min-w-[8rem]"><b className="block truncate font-medium">{m.name}</b><span className="text-preview text-muted" dir="ltr">{m.phone}</span></span>
                  <span className="text-caption text-muted">{m.role === 'owner' ? t.ppOwner : m.role === 'admin' ? t.ppAdminRole : t.ppMemberRole}</span>
                  {role !== 'support' && m.role !== 'owner' && <>
                    <button className="btn btn-ghost !py-0.5 text-preview" onClick={() => arm.tap(`own${m.id}`, () => act('transfer', { userId: m.id, reason }))}>{arm.armed === `own${m.id}` ? t.ppTapAgain : t.ppMakeOwner}</button>
                    <button className="btn btn-ghost !py-0.5 text-preview text-danger" onClick={() => arm.tap(`rm${m.id}`, () => act('remove-member', { userId: m.id, reason }))}>{arm.armed === `rm${m.id}` ? t.ppTapAgain : t.ppRemove}</button>
                  </>}
                </li>
              ))}
            </ul>
          </div>
          <NotesBox type="circle" id={sel.id} notes={sel.notes ?? []} reload={() => open(sel.id)} />
          {(sel.history?.length ?? 0) > 0 && <div className="space-y-1"><b className="text-body">{t.ppHistory}</b><ul className="text-preview text-muted space-y-0.5">{sel.history!.map((h, i) => <li key={i}>{h.createdAt} · {h.action} · {h.actor ?? '—'}</li>)}</ul></div>}
          <Status msg={msg} ok={t.admDone} />
        </div>
      ) : list === null ? <TableSkeleton rows={6} cols={3} /> : list.length === 0 ? <Empty boxed icon="group">{t.ppNoFamilies}</Empty> : (
        <>
          <ul className="card p-1.5 space-y-0.5">
            {list.map(f => (
              <li key={f.id}><button className="row-interactive w-full p-3.5 text-start space-y-2 rounded-xl" onClick={() => { setMsg(''); open(f.id); }}>
                <span className="flex items-center gap-3">
                  <Initial name={f.name} className="w-9 h-9" />
                  <b className="flex-1 truncate text-ink font-medium">{f.name}</b>
                  {/* The plan was buried in the grey meta line, which is the one thing this
                      list is scanned for. */}
                  <Badge tone={f.plan === 'free' ? 'neutral' : 'good'}>{t.plans[f.plan] ?? f.plan}</Badge>
                  {f.frozen && <Badge tone="warn">{t.ppFrozen}</Badge>}
                  {f.openReports > 0 && <Badge tone="bad">{f.openReports}</Badge>}
                </span>
                <span className="flex items-center justify-between gap-3 text-preview text-muted">
                  <span className="truncate">{memberCount(f.members, lang, t.ppMembersWord, t.ppMemberWord)}{f.lastActivity ? ` · ${f.lastActivity.slice(0, 10)}` : ''}</span>
                  <span className="shrink-0 tabular-nums" dir="ltr">{f.usedGB}/{f.quotaGB} GB</span>
                </span>
                {bar(f)}
              </button></li>
            ))}
          </ul>
          {more && <button className="btn btn-ghost w-full" onClick={loadMore}>{t.ppMore}</button>}
        </>
      )}
    </section>
  );
}

function AuditTab() {
  const { t } = useI18n();
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [more, setMore] = useState(true);
  const [ready, setReady] = useState(false);
  const load = (before?: number) => api<AuditRow[]>(`/admin/audit?limit=50${before ? `&before=${before}` : ''}`).then(r => { setRows(p => before ? [...p, ...r] : r); setMore(r.length === 50); }).catch(() => setMore(false)).finally(() => setReady(true));
  useEffect(() => { load(); }, []);
  return (
    <section className="space-y-4">
      <Hint>{t.admAuditNote}</Hint>
      {!ready ? <TableSkeleton rows={6} cols={3} /> : rows.length === 0 ? <Empty boxed icon="book">{t.admNoAudit}</Empty> : (
        <ul className="card divide-y divide-line overflow-hidden">
          {rows.map(r => (
            <li key={r.id} className="px-4 sm:px-5 py-3 text-body flex items-start gap-3">
              <span className="mt-0.5 w-8 h-8 shrink-0 rounded-lg bg-[var(--color-selected)] text-muted flex items-center justify-center" aria-hidden><Icon name="book" className="w-4 h-4" /></span>
              <span className="flex-1 min-w-0">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><code dir="ltr" className="text-preview font-semibold text-ink bg-[var(--color-selected)] rounded-md px-1.5 py-0.5">{r.action}</code><span className="text-ink">{r.actor ?? '—'}</span>{r.actorRole && <Badge>{t.admRoles[r.actorRole] ?? r.actorRole}</Badge>}{r.targetType && <span className="text-preview text-muted" dir="ltr">{r.targetType} #{r.targetId}</span>}</span>
                {r.detail && <span className="block mt-1 text-caption text-muted font-mono truncate" dir="ltr" title={JSON.stringify(r.detail)}>{JSON.stringify(r.detail)}</span>}
              </span>
              <time className="shrink-0 text-preview text-muted tabular-nums" dir="ltr">{r.createdAt.slice(0, 16).replace('T', ' ')}</time>
            </li>
          ))}
        </ul>
      )}
      {more && rows.length > 0 && <button className="btn btn-ghost w-full" onClick={() => load(rows[rows.length - 1].id)}>{t.admMore}</button>}
    </section>
  );
}

type StaffRow = { id: number; name: string; phone: string; email?: string | null; signIn?: 'email' | 'phone'; role: Role; hasPin: boolean };
/** The admin team. A super admin (owner) adds someone by an email address (a staff account with a temporary password) or by the
 *  phone number they signed in with, changes their role, resets an email login's password, or removes them. */
function StaffTab({ role }: { role: Role }) {
  const { t } = useI18n();
  const boss = role === 'owner';
  const [list, setList] = useState<StaffRow[] | null>(null);
  const [meId, setMeId] = useState(0);
  const [by, setBy] = useState<'email' | 'phone'>('email');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [newRole, setNewRole] = useState<Role>('moderator');
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<StaffRow | null>(null);
  const [resetting, setResetting] = useState<StaffRow | null>(null);
  // A temporary password, shown once: in the add form, or under the row it was reset for.
  const [temp, setTemp] = useState<{ password: string; name: string; rowId?: number } | null>(null);
  const load = () => api<StaffRow[]>('/admin/staff').then(setList).catch(() => setList(l => l ?? []));
  useEffect(() => { load(); api<Me>('/me').then(m => setMeId(m.id)).catch(() => {}); }, []);
  const fail = (err: unknown) => (err instanceof ApiError && err.code === 'no_account' ? t.admNoAccount : adminErrText(t, err));
  async function add(e: React.FormEvent) {
    e.preventDefault(); if (busy) return;
    setBusy(true); setMsg(null); setTemp(null);
    try {
      if (by === 'email') {
        const r = await api<{ ok: true; id: number; tempPassword?: string }>('/admin/staff', { body: { email: email.trim(), name: name.trim(), role: newRole } });
        if (r.tempPassword) setTemp({ password: r.tempPassword, name: name.trim() || email.trim() });
        setMsg({ text: r.tempPassword ? t.admEmailAdded : t.admStaffAdded, ok: true });
        setEmail(''); setName('');
      } else {
        await api('/admin/staff', { body: { phone: phone.trim(), role: newRole } }); setPhone(''); setMsg({ text: t.admStaffAdded, ok: true });
      }
      load();
    } catch (err) { setMsg({ text: fail(err), ok: false }); }
    finally { setBusy(false); }
  }
  async function setRole(s: StaffRow, r: Role | null) {
    setMsg(null);
    try { await api(`/admin/users/${s.id}/role`, { body: { role: r } }); setRemoving(null); load(); } catch (err) { setMsg({ text: fail(err), ok: false }); }
  }
  async function resetPassword(s: StaffRow) {
    setMsg(null);
    try { const r = await api<{ tempPassword: string }>(`/admin/staff/${s.id}/reset-password`, { body: {} }); setResetting(null); setTemp({ password: r.tempPassword, name: s.name, rowId: s.id }); }
    catch (err) { setResetting(null); setMsg({ text: fail(err), ok: false }); }
  }
  const roles: Role[] = ['owner', 'moderator', 'support'];
  const roleOptions = roles.map(r => ({ value: r, label: t.admRoles[r] }));
  const tone = (r: Role) => (r === 'owner' ? 'good' : r === 'moderator' ? 'warn' : 'neutral') as 'good' | 'warn' | 'neutral';
  const sorted = list && [...list].sort((a, b) => Number(b.id === meId) - Number(a.id === meId) || roles.indexOf(a.role) - roles.indexOf(b.role) || a.name.localeCompare(b.name));
  const ready = by === 'email' ? !!email.trim() && !!name.trim() : !!phone.trim();
  const field = (label: string, icon: IconName, input: React.ReactNode) => (
    <label className="block space-y-1.5 min-w-0">
      <span className="block text-preview font-medium text-ink">{label}</span>
      <span className="relative block">
        <Icon name={icon} className="w-4.5 h-4.5 text-muted absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
        {input}
      </span>
    </label>
  );
  return (
    <section className="space-y-5">
      <Hint>{t.admStaffNote}</Hint>
      {boss && (
        <Panel title={t.admAddStaff} note={by === 'email' ? t.admStaffEmailHint : t.admStaffHint}>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-preview font-medium text-ink">{t.admAddBy}</span>
            <div role="radiogroup" aria-label={t.admAddBy} className="inline-flex rounded-full border border-line p-0.5 text-preview">
              {([['email', t.admByEmail, 'envelope'], ['phone', t.admByPhone, 'phone']] as const).map(([k, label, ic]) => (
                <button key={k} type="button" role="radio" aria-checked={by === k} onClick={() => { setBy(k); setMsg(null); setTemp(null); }}
                  className={`px-3.5 py-1.5 rounded-full inline-flex items-center gap-1.5 transition-colors duration-[var(--dur-instant)] ${by === k ? 'bg-green text-white font-semibold' : 'text-muted hover:text-ink'}`}>
                  <Icon name={ic} className="w-4 h-4" />{label}
                </button>
              ))}
            </div>
          </div>
          <form key={by} className={`grid gap-3 sm:items-end animate-fade-in ${by === 'email' ? 'sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_11rem_auto]' : 'sm:grid-cols-[minmax(0,1fr)_12rem_auto]'}`} onSubmit={add}>
            {by === 'email' ? (<>
              {field(t.admStaffName, 'you', <input className="field !ps-10" autoComplete="off" maxLength={60} value={name} onChange={e => { setName(e.target.value); setMsg(null); }} required />)}
              {field(t.admStaffEmail, 'envelope', <input className="field !ps-10" dir="ltr" type="email" inputMode="email" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="name@tamtim.com" maxLength={254} value={email} onChange={e => { setEmail(e.target.value); setMsg(null); }} required />)}
            </>) : field(t.admStaffPhone, 'phone', <input className="field !ps-10" dir="ltr" inputMode="tel" autoComplete="off" placeholder="+9665…" value={phone} onChange={e => { setPhone(e.target.value); setMsg(null); }} required />)}
            <div className="space-y-1.5 min-w-0">
              <span className="block text-preview font-medium text-ink">{t.admRole}</span>
              <Picker label={t.admRole} value={newRole} onChange={v => setNewRole(v as Role)} options={roleOptions} />
            </div>
            <button className="btn !py-[0.7rem] px-5" disabled={busy || !ready} aria-busy={busy || undefined}>
              <span className="inline-flex items-center justify-center gap-2">{busy ? <Spinner /> : <Icon name="user-plus" className="w-4.5 h-4.5" />}{t.admAdd}</span>
            </button>
          </form>
          <p className="text-caption text-muted">{t.admRoles[newRole]}: {t.admRoleNotes[newRole]}</p>
          {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-body flex items-center gap-1.5 ${msg.ok ? 'text-green' : 'text-danger'}`}><Icon name={msg.ok ? 'check' : 'alert'} className="w-4 h-4 shrink-0" />{msg.text}</p>}
          {temp && temp.rowId === undefined && <TempPasswordBox password={temp.password} name={temp.name} onClose={() => setTemp(null)} />}
        </Panel>
      )}
      {!boss && msg && <p role="alert" className="text-body text-danger">{msg.text}</p>}
      <Panel title={t.admTabs.staff} note={sorted ? t.admStaffCount.replace('{n}', String(sorted.length)) : undefined} flush>
        {sorted === null ? <div className="p-3"><TableSkeleton rows={3} cols={3} /></div> : sorted.length === 0 ? <Empty icon="key">{t.admStaffEmpty}</Empty> : (
          <ul className="divide-y divide-line">
            {sorted.map(s => {
              const me = s.id === meId;
              const asking = removing?.id === s.id;
              const askingReset = resetting?.id === s.id;
              const byEmail = s.signIn === 'email';
              return (
                <li key={s.id} className={`px-4 sm:px-5 py-3.5 transition-colors duration-[var(--dur-instant)] ${asking ? 'bg-danger-soft/60' : ''}`}>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span className="w-10 h-10 shrink-0 rounded-full bg-green-soft text-green flex items-center justify-center font-semibold" aria-hidden>{s.name.trim().charAt(0) || '·'}</span>
                    <span className="flex-1 min-w-[10rem]">
                      <span className="flex items-center gap-2 min-w-0">
                        <b className="truncate font-medium text-ink">{s.name}</b>
                        {me && <Badge tone="info">{t.admYou}</Badge>}
                      </span>
                      <span className="flex flex-wrap items-center gap-x-2 text-preview text-muted">
                        <span className="inline-flex items-center gap-1" title={byEmail ? t.admSignsInEmail : t.admSignsInPhone}>
                          <Icon name={byEmail ? 'envelope' : 'phone'} className="w-3.5 h-3.5" /><span className="sr-only">{byEmail ? t.admSignsInEmail : t.admSignsInPhone}: </span>
                          <span dir="ltr">{byEmail ? s.email : s.phone}</span>
                        </span>
                        <span aria-hidden>·</span>
                        {s.hasPin
                          ? <span className="inline-flex items-center gap-1 text-green"><Icon name="lock" className="w-3.5 h-3.5" />{t.admStaffPinOk}</span>
                          : <span className="inline-flex items-center gap-1 text-warn"><Icon name="alert" className="w-3.5 h-3.5" />{t.admNoPinYet}</span>}
                      </span>
                    </span>
                    {boss && !me ? (
                      <span className="flex items-center gap-2 ms-auto">
                        <Picker className="!w-40" align="end" label={`${t.admRole}: ${s.name}`} value={s.role} onChange={v => setRole(s, v as Role)} options={roleOptions} />
                        {byEmail && !askingReset && !asking && (
                          <button type="button" className="btn btn-ghost !py-2 !px-3" aria-label={`${t.admResetPw}: ${s.name}`} title={t.admResetPw} onClick={() => { setResetting(s); setRemoving(null); }}>
                            <span className="inline-flex items-center gap-1.5"><Icon name="key" className="w-4 h-4" /><span className="hidden lg:inline">{t.admResetPw}</span></span>
                          </button>
                        )}
                        {!asking && (
                          <button type="button" className="btn btn-ghost !py-2 !px-3 !text-danger" aria-label={`${t.admRemoveStaff}: ${s.name}`} onClick={() => { setRemoving(s); setResetting(null); }}>
                            <span className="inline-flex items-center gap-1.5"><Icon name="trash" className="w-4 h-4" /><span className="hidden lg:inline">{t.admRemoveStaff}</span></span>
                          </button>
                        )}
                      </span>
                    ) : <span className="ms-auto"><Badge tone={tone(s.role)}>{t.admRoles[s.role]}</Badge></span>}
                  </div>
                  {askingReset && (
                    <div role="alertdialog" aria-label={t.admResetPw} className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-card px-3 py-2.5 animate-fade-in">
                      <Icon name="key" className="w-4.5 h-4.5 text-gold-dark shrink-0" />
                      <span className="flex-1 min-w-[12rem] text-body text-ink">{t.admResetPwQ.replace('{name}', s.name)}</span>
                      <button type="button" className="btn btn-ghost !py-1.5" onClick={() => setResetting(null)}>{t.cancel}</button>
                      <button type="button" className="btn !py-1.5" autoFocus onClick={() => resetPassword(s)}>{t.admResetPw}</button>
                    </div>
                  )}
                  {temp?.rowId === s.id && <div className="mt-3"><TempPasswordBox password={temp.password} name={temp.name} onClose={() => setTemp(null)} /></div>}
                  {asking && (
                    <div role="alertdialog" aria-label={t.admRemoveStaff} className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-danger/30 bg-card px-3 py-2.5 animate-fade-in">
                      <Icon name="alert" className="w-4.5 h-4.5 text-danger shrink-0" />
                      <span className="flex-1 min-w-[12rem] text-body text-ink">{t.admRemoveStaffQ.replace('{name}', s.name)}</span>
                      <button type="button" className="btn btn-ghost !py-1.5" onClick={() => setRemoving(null)}>{t.cancel}</button>
                      <button type="button" className="btn btn-danger !py-1.5" autoFocus onClick={() => setRole(s, null)}>{t.admRemoveStaff}</button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </section>
  );
}

interface Analytics { days: Array<{ d: string; signups: number; dau: number; messages: number; circles: number }>; wau: number; mau: number; trackingSince: string | null; retention: Record<'d1' | 'd7' | 'd30', { cohort: number; kept: number; rate: number | null }>; sealed: Record<string, number>; archivedLast30: number }

/** A row of 30 thin bars: a quick read of a trend, with no chart library. */
function Bars({ values, label }: { values: number[]; label: string }) {
  const max = Math.max(1, ...values);
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-preview text-muted"><span>{label}</span><span dir="ltr">{values[values.length - 1]} · max {max}</span></div>
      <div className="flex items-end gap-[2px] h-12" dir="ltr" aria-hidden>{values.map((v, i) => <span key={i} className="flex-1 bg-green rounded-sm" style={{ height: `${Math.max(4, (v / max) * 100)}%`, opacity: i === values.length - 1 ? 1 : 0.55 }} />)}</div>
    </div>
  );
}

function AnalyticsTab() {
  const { t } = useI18n();
  const [a, setA] = useState<Analytics | null>(null);
  useEffect(() => { api<Analytics>('/admin/analytics').then(setA).catch(() => {}); }, []);
  if (!a) return <TableSkeleton rows={4} cols={4} />;
  const tiles: Array<[string, string | number]> = [[t.admWau, a.wau], [t.admMau, a.mau], [t.admRetD1, a.retention.d1.rate === null ? '–' : `${a.retention.d1.rate}%`], [t.admRetD7, a.retention.d7.rate === null ? '–' : `${a.retention.d7.rate}%`], [t.admRetD30, a.retention.d30.rate === null ? '–' : `${a.retention.d30.rate}%`]];
  return (
    <section className="space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">{tiles.map(([l, v], i) => <Stat key={l} label={l} value={v} tone={i < 2 ? 'good' : 'plain'} />)}</div>
      <Hint>{t.admAnalyticsNote}{a.trackingSince ? ` (${t.admSince} ${a.trackingSince})` : ''}</Hint>
      <div className="card p-4 sm:p-5 grid gap-5 lg:grid-cols-2">
        <Bars values={a.days.map(d => d.dau)} label={t.admDau} />
        <Bars values={a.days.map(d => d.signups)} label={t.admSignups} />
        <Bars values={a.days.map(d => d.messages)} label={t.admMsgsPerDay} />
        <Bars values={a.days.map(d => d.circles)} label={t.admNewCircles} />
      </div>
      <div className="text-body text-muted">{t.admSealedCounts}: {Object.entries(a.sealed).map(([k, n]) => `${t.admSealedState[k] ?? k} ${n}`).join(' · ') || '—'} · {t.admArchived30}: {a.archivedLast30}</div>
    </section>
  );
}

interface Flag { name: string; on: boolean; description: string }
interface SmsOps { provider: string; dailyCap: number; usedToday: number; allowedCodes: string[]; blockedCodes: string[]; countries: Array<{ code: string; sent: number; failed: number; blocked: number; capped: number; verified: number; completion: number | null }> }

function SettingsTab() {
  const { t } = useI18n();
  const fail = useFail();
  const [flags, setFlags] = useState<Flag[]>([]);
  const [sms, setSms] = useState<SmsOps | null>(null);
  const [blocked, setBlocked] = useState('');
  const [msg, setMsg] = useState('');
  const load = () => { api<Flag[]>('/admin/flags').then(setFlags).catch(() => {}); api<SmsOps>('/admin/sms').then(x => { setSms(x); setBlocked(x.blockedCodes.join(', ')); }).catch(() => {}); };
  useEffect(() => { load(); }, []);
  async function flip(f: Flag) { setMsg(''); try { await api(`/admin/flags/${f.name}`, { body: { on: !f.on } }); load(); } catch (e) { setMsg(fail(e)); } }
  async function saveBlocked() { setMsg(''); try { await api('/admin/sms/blocked', { body: { codes: blocked.split(/[ ,]+/).filter(Boolean) } }); setMsg(t.admDone); load(); } catch (e) { setMsg(fail(e)); } }
  return (
    <section className="space-y-4">
      <Panel title={t.admFlags} flush>
        {flags.length === 0 ? <div className="p-3"><TableSkeleton rows={4} cols={2} /></div> : <ul className="divide-y divide-line">
          {flags.map(f => (
            <li key={f.name} className="px-4 sm:px-5 py-3.5 flex items-start gap-4">
              <span className="flex-1 min-w-0"><b className="block font-medium text-ink">{t.admFlagText[f.name]?.[0] ?? f.name}</b><span className="block mt-0.5 text-preview text-muted max-w-[72ch]">{t.admFlagText[f.name]?.[1] ?? f.description}</span></span>
              <button role="switch" aria-checked={f.on} aria-label={t.admFlagText[f.name]?.[0] ?? f.name} onClick={() => flip(f)} className={`shrink-0 mt-0.5 w-12 h-7 rounded-full border transition-colors duration-[var(--dur-fast)] ${f.on ? 'bg-brand border-brand' : 'bg-line border-line'} relative`}><span className={`absolute top-0.5 w-6 h-6 rounded-full bg-white shadow-e1 transition-all duration-[var(--dur-fast)] ${f.on ? 'end-0.5' : 'start-0.5'}`} /></button>
            </li>
          ))}
        </ul>}
      </Panel>
      {sms && (
        <Panel title={t.admSms}>
          <p className="text-body text-muted" dir="ltr">{sms.provider} · {sms.usedToday} / {sms.dailyCap} {t.admToday}{sms.allowedCodes.length ? ` · allowed: ${sms.allowedCodes.join(',')}` : ''}</p>
          {/* Sticky header and zebra rows: this table is read by scanning down a column,
              and with many countries the header scrolls away without it. */}
          {sms.countries.length === 0 ? <Empty icon="envelope">{t.admNoSms}</Empty> : (
            <div className="rounded-xl border border-line overflow-x-auto max-h-96 overflow-y-auto"><table className="w-full text-body" dir="ltr">
              <thead className="sticky top-0 z-10 bg-[var(--color-rail)]"><tr className="text-muted text-preview uppercase tracking-wide"><th className="p-2 text-start">+</th><th className="p-2">sent</th><th className="p-2">verified</th><th className="p-2">%</th><th className="p-2">failed</th><th className="p-2">blocked</th></tr></thead>
              <tbody>{sms.countries.map(c => <tr key={c.code} className="border-t border-line text-center even:bg-paper/60"><td className="p-2 text-start font-bold">{c.code}</td><td>{c.sent}</td><td>{c.verified}</td><td>{c.completion ?? '–'}</td><td>{c.failed}</td><td>{c.blocked}</td></tr>)}</tbody></table></div>
          )}
          <label htmlFor="adm-blocked" className="block text-preview font-medium text-ink pt-1">{t.admBlockCodes}</label>
          <div className="flex gap-2"><input id="adm-blocked" className="field" dir="ltr" placeholder="e.g. 7, 234" value={blocked} onChange={e => setBlocked(e.target.value)} /><button className="btn shrink-0 px-5" onClick={saveBlocked}>{t.save}</button></div>
        </Panel>
      )}
      <Status msg={msg} ok={t.admDone} />
    </section>
  );
}

interface PlanRow { id: string; quotaBytes: number; priceMonthly: number; priceYearly: number; currency: string }
interface UsageRow { id: number; name: string; plan: string; status: string; bonusBytes: number; usedBytes: number; quotaBytes: number; members: number }
interface StorageReq { id: number; circleId: number; circle: string; requester: string | null; plan: string; note: string | null; createdAt: string }
const GBYTES = 1024 ** 3;
const gb = (n: number) => `${Math.round((n / GBYTES) * 10) / 10} GB`;

interface Capacity { families: number; byPlan: Record<string, number>; paying: number; grace: number; readonly: number; expiring: Array<{ id: number; name: string; plan: string; periodEnd: string; status: string }>; top: Array<{ id: number; name: string; plan: string; usedGB: number; quotaGB: number; percent: number }>; storedGB: number; costPerGB: number; estMonthlyCost: number; estMonthlyRevenue: Record<string, number>; orphans: { count: number; gb: number } }
function CapacityCard({ onFamily }: { onFamily: (id: number) => void }) {
  const { t } = useI18n();
  const fail = useFail();
  const [c, setC] = useState<Capacity | null>(null);
  const [unit, setUnit] = useState('');
  const [msg, setMsg] = useState('');
  const load = () => api<Capacity>('/admin/capacity').then(r => { setC(r); setUnit(String(r.costPerGB)); }).catch(() => {});
  useEffect(() => { load(); }, []);
  if (!c) return <TableSkeleton rows={3} cols={3} />;
  const money = Object.entries(c.estMonthlyRevenue).map(([cur, v]) => `${v} ${cur}`).join(' · ') || '0';
  const stat = (label: string, v: string | number) => <Stat label={label} value={v} />;
  return (
    <Panel title={t.capTitle}>
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        {stat(t.capStored, `${c.storedGB} GB`)}{stat(t.capCost, `$${c.estMonthlyCost}`)}{stat(t.capIncome, money)}
        {stat(t.capPaying, c.paying)}{stat(t.capGrace, c.grace)}{stat(t.capReadonly, c.readonly)}
      </div>
      <p className="text-preview text-muted">{t.capFamiliesPlan}: {Object.entries(c.byPlan).map(([k, v]) => `${t.plans[k]} ${v}`).join(' · ')}</p>
      <div className="flex gap-2 items-center"><span className="text-body flex-1">{t.capCostPer} ($)</span><input className="field !w-24" dir="ltr" inputMode="decimal" value={unit} onChange={e => setUnit(e.target.value.replace(/[^\d.]/g, ''))} /><button className="btn btn-ghost shrink-0" onClick={async () => { setMsg(''); try { await api('/admin/capacity/cost', { body: { perGB: Number(unit) } }); load(); setMsg(t.admDone); } catch (e) { setMsg(fail(e)); } }}>{t.save}</button></div>
      {c.expiring.length > 0 && <div className="space-y-1"><b className="text-body">{t.capExpiring}</b><div className="flex flex-wrap gap-1.5">{c.expiring.map(e => <button key={e.id} className="btn btn-ghost !py-1 text-preview" onClick={() => onFamily(e.id)}>{e.name} · <bdi dir="ltr">{e.periodEnd}</bdi></button>)}</div></div>}
      {c.top.length > 0 && <div className="space-y-1"><b className="text-body">{t.capTop}</b><ul className="text-body space-y-1">{c.top.map(f => <li key={f.id}><button className="w-full flex items-center gap-2 text-start" onClick={() => onFamily(f.id)}><span className="flex-1 truncate">{f.name}</span><span className="text-preview text-muted" dir="ltr">{f.usedGB}/{f.quotaGB} GB · {f.percent}%</span></button></li>)}</ul></div>}
      <p className="text-preview text-muted">{t.capOrphans}: {c.orphans.count} ({c.orphans.gb} GB)</p>
      <Status msg={msg} ok={t.admDone} />
    </Panel>
  );
}

interface PayRow { id: number; status: string; cents: number; currency: string; plan: string | null; periodEnd: string | null; createdAt: string; family: string | null; circleId: number | null; renewing?: boolean; refundable: boolean }
interface PriceRow { plan: string; interval: 'month' | 'year'; priceId: string | null; ourCents: number; currency: string; stripe?: { cents: number; currency: string; interval: string | null; active: boolean } | null; agrees?: boolean | null }
interface PayInfo { mode: 'test' | 'live'; keyConfigured: boolean; webhookConfigured: boolean; prices: PriceRow[]; paid30: Array<{ currency: string; amount: number; count: number }>; failed7: number; payments: PayRow[] }
function PaymentsCard() {
  const { t } = useI18n();
  const fail = useFail();
  const arm = useArm();
  const [p, setP] = useState<PayInfo | null>(null);
  const [msg, setMsg] = useState('');
  const load = () => api<PayInfo>('/admin/payments').then(setP).catch(() => {});
  useEffect(() => { load(); }, []);
  if (!p) return null;
  const ok = (v: boolean) => <span className={v ? 'text-green' : 'text-danger'}>{v ? t.pmOk : t.pmMissing}</span>;
  return (
    <Panel title={t.pmTitle}>
      <p className="text-body">{t.pmMode}: <b>{p.mode === 'test' ? t.pmTest : t.pmLive}</b> · {t.pmKey}: {ok(p.keyConfigured)} · {t.pmWebhook}: {ok(p.webhookConfigured)}</p>
      <p className="text-body">{t.pmPaid30}: <b dir="ltr">{p.paid30.length ? p.paid30.map(x => `${x.amount} ${x.currency.toUpperCase()} (${x.count})`).join(' · ') : '0'}</b> · {t.pmFailed7}: <b>{p.failed7}</b></p>
      {/* The four Prices. A Price whose amount differs from our own plan table would charge one number while the app shows
          another, so a mismatch is named here rather than discovered on someone's card statement. */}
      <ul className="space-y-1">{p.prices.map(r => {
        const label = `${t.plans[r.plan] ?? r.plan} · ${r.interval === 'year' ? t.pmYearly : t.pmMonthly}`;
        const state = !r.priceId ? { text: t.pmInline, cls: 'text-muted' }
          : r.agrees === true ? { text: t.pmPriceOk, cls: 'text-green' }
          : r.agrees === false ? { text: `${t.pmPriceDiffers}: ${(r.stripe!.cents / 100).toFixed(2)} ${r.stripe!.currency} ≠ ${(r.ourCents / 100).toFixed(2)} ${r.currency}`, cls: 'text-danger' }
          : { text: t.pmPriceUnknown, cls: 'text-danger' };
        return <li key={`${r.plan}${r.interval}`} className="text-body flex items-center gap-2">
          <span className="flex-1 min-w-0 truncate">{label}</span>
          <span className={`text-preview ${state.cls}`}>{state.text}</span>
          {r.priceId && <code className="text-caption text-muted" dir="ltr">{r.priceId}</code>}
        </li>;
      })}</ul>
      {p.payments.length === 0 ? <Empty icon="file">{t.pmNone}</Empty> : (
        <ul className="space-y-1.5">{p.payments.slice(0, 10).map((r, i, rows) => (
          <li key={r.id} className="text-body flex items-center gap-2"><span className="flex-1 min-w-0 truncate"><b>{r.family ?? '—'}</b> <span className="text-preview text-muted" dir="ltr">· {(r.cents / 100).toFixed(2)} {r.currency.toUpperCase()} · {t.pmStatus[r.status] ?? r.status} · {r.createdAt.slice(0, 10)}</span></span>
            {r.refundable && <button className="btn btn-ghost !py-0.5 text-preview text-danger" onClick={() => arm.tap(`rf${r.id}`, async () => { setMsg(''); try { await api(`/admin/payments/${r.id}/refund`, { body: {} }); setMsg(t.admDone); load(); } catch (e) { setMsg(fail(e)); } })}>{arm.armed === `rf${r.id}` ? t.ppTapAgain : t.pmRefund}</button>} {/* the newest paid row of a family carries the one switch for its subscription: stop renewing at the end of the paid period */}
            {r.circleId && r.renewing && r.status === 'paid' && rows.findIndex(x => x.circleId === r.circleId && x.status === 'paid') === i && <button className="btn btn-ghost !py-0.5 text-preview" onClick={() => arm.tap(`cs${r.circleId}`, async () => { setMsg(''); try { await api(`/admin/circles/${r.circleId}/cancel-subscription`, { body: {} }); setMsg(t.admDone); } catch (e) { setMsg(fail(e)); } })}>{arm.armed === `cs${r.circleId}` ? t.ppTapAgain : t.pmCancel}</button>}
          </li>
        ))}</ul>
      )}
      <Status msg={msg} ok={t.admDone} />
    </Panel>
  );
}

function StorageTab({ onFamily }: { onFamily: (id: number) => void }) {
  const { t } = useI18n();
  const fail = useFail();
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [edit, setEdit] = useState<Record<string, { quotaGB: string; priceMonthly: string; priceYearly: string; currency: string }>>({});
  const [circles, setCircles] = useState<UsageRow[]>([]);
  const [reqs, setReqs] = useState<StorageReq[]>([]);
  const [bonus, setBonus] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState('');
  const load = () => {
    api<{ plans: PlanRow[] }>('/admin/plans').then(r => { setPlans(r.plans); setEdit(Object.fromEntries(r.plans.map(p => [p.id, { quotaGB: String(Math.round((p.quotaBytes / GBYTES) * 100) / 100), priceMonthly: String(p.priceMonthly), priceYearly: String(p.priceYearly), currency: p.currency }]))); }).catch(() => {});
    api<{ circles: UsageRow[]; requests: StorageReq[] }>('/admin/storage').then(r => { setCircles(r.circles); setReqs(r.requests); }).catch(() => {});
  };
  useEffect(() => { load(); }, []);
  const run = async (fn: () => Promise<unknown>) => { setMsg(''); try { await fn(); setMsg(t.admDone); load(); } catch (e) { setMsg(fail(e)); } };
  const input = (id: string, k: 'quotaGB' | 'priceMonthly' | 'priceYearly' | 'currency', label: string) => (
    <label className="text-preview text-muted">{label}<input className="field !py-1 mt-0.5" dir="ltr" inputMode={k === 'currency' ? 'text' : 'decimal'} value={edit[id]?.[k] ?? ''} onChange={e => setEdit(p => ({ ...p, [id]: { ...p[id], [k]: e.target.value } }))} /></label>
  );
  return (
    <section className="space-y-4">
      <PaymentsCard />
      <CapacityCard onFamily={onFamily} />
      <Panel title={t.admPlansHead} note={t.admPlansNote}>
        <ul className="space-y-2">
          {plans.map(p => (
            <li key={p.id} className="card p-3 space-y-2">
              <b>{t.plans[p.id]}</b>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{input(p.id, 'quotaGB', t.admQuotaGb)}{input(p.id, 'priceMonthly', t.admPriceMonth)}{input(p.id, 'priceYearly', t.admPriceYear)}{input(p.id, 'currency', t.admCurrency)}</div>
              <button className="btn btn-ghost" onClick={() => run(() => api(`/admin/plans/${p.id}`, { body: { quotaGB: Number(edit[p.id].quotaGB), priceMonthly: Number(edit[p.id].priceMonthly), priceYearly: Number(edit[p.id].priceYearly), currency: edit[p.id].currency } }))}>{t.save}</button>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title={t.admRequestsHead}>
        {reqs.length === 0 ? <Empty icon="storage">{t.admNoRequests}</Empty> : (
          <ul className="space-y-2">{reqs.map(r => (
            <li key={r.id} className="card p-3 space-y-1">
              <div><b>{r.circle}</b> <span className="text-body text-muted">· {r.requester ?? '—'} · {t.plans[r.plan]}</span></div>
              {r.note && <p className="text-body text-muted">{r.note}</p>}
              <div className="text-preview text-muted" dir="ltr">{r.createdAt}</div>
              <div className="flex gap-2"><button className="btn" onClick={() => run(() => api(`/admin/storage-requests/${r.id}/decide`, { body: { grant: true } }))}>{t.admGrant}</button><button className="btn btn-ghost" onClick={() => run(() => api(`/admin/storage-requests/${r.id}/decide`, { body: { grant: false } }))}>{t.admDecline}</button></div>
            </li>
          ))}</ul>
        )}
      </Panel>
      <Panel title={t.admCirclesUsage}>
        {circles.length === 0 ? <Empty icon="group">{t.admNoCircles}</Empty> : (
          <ul className="space-y-2">{circles.map(c => {
            const pct = c.quotaBytes ? Math.min(100, Math.round((c.usedBytes / c.quotaBytes) * 100)) : 0;
            return (
              <li key={c.id} className="card p-3 space-y-1">
                <div className="flex items-center gap-2"><b className="flex-1 truncate">{c.name}</b><span className="text-preview text-muted">{c.members} · {t.plans[c.plan]}</span></div>
                <div className="h-2 rounded-full bg-line overflow-hidden"><div className={`h-full ${pct >= 100 ? 'bg-danger' : pct >= 80 ? 'bg-gold' : 'bg-brand'}`} style={{ width: `${pct}%` }} /></div>
                <div className="text-preview text-muted" dir="ltr">{gb(c.usedBytes)} / {gb(c.quotaBytes)} ({pct}%){c.bonusBytes ? ` · +${gb(c.bonusBytes)}` : ''}</div>
                <div className="flex flex-wrap items-center gap-2">
                  <Picker className="!w-auto" align="end" label={t.capPlan} value={c.plan} onChange={v => run(() => api(`/admin/circles/${c.id}/plan`, { body: { plan: v } }))} options={['free', 'family', 'heritage'].map(p => ({ value: p, label: t.plans[p] }))} />
                  <input className="field !w-24 !py-1" dir="ltr" inputMode="decimal" placeholder={t.admBonusGb} value={bonus[c.id] ?? ''} onChange={e => setBonus(p => ({ ...p, [c.id]: e.target.value }))} />
                  <button className="btn btn-ghost !py-1" disabled={bonus[c.id] === undefined || bonus[c.id] === ''} onClick={() => run(() => api(`/admin/circles/${c.id}/plan`, { body: { bonusGB: Number(bonus[c.id]) } }))}>{t.admSet}</button>
                </div>
              </li>
            );
          })}</ul>
        )}
      </Panel>
      <Status msg={msg} ok={t.admDone} />
    </section>
  );
}

interface SCase { id: number; subject: string; status: 'open' | 'answered' | 'closed'; person: string; phone: string; updatedAt: string; messages: number }
interface SDetail { id: number; subject: string; status: string; person: string; phone: string; lang: string; messages: Array<{ fromStaff: number; body: string; createdAt: string }> }
function SupportTab() {
  const { t, lang } = useI18n();
  const fail = useFail();
  const [list, setList] = useState<SCase[]>([]);
  const [filter, setFilter] = useState<'open' | 'answered' | 'closed' | ''>('open');
  const [open, setOpen] = useState<SDetail | null>(null);
  const [templates, setTemplates] = useState<Array<{ id: string; ar: string; en: string }>>([]);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const load = () => api<SCase[]>(`/admin/support${filter ? `?status=${filter}` : ''}`).then(setList).catch(() => setList([]));
  useEffect(() => { load(); }, [filter]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api<typeof templates>('/admin/support/templates').then(setTemplates).catch(() => {}); }, []);
  const show = (id: number) => { setMsg(''); setText(''); api<SDetail>(`/admin/support/${id}`).then(setOpen).catch(e => setMsg(fail(e))); };
  async function send() {
    if (!open || !text.trim()) return;
    try { await api(`/admin/support/${open.id}/reply`, { body: { body: text } }); show(open.id); load(); window.dispatchEvent(new Event('thikra:support')); } catch (e) { setMsg(fail(e)); }
  }
  async function close() { if (!open) return; try { await api(`/admin/support/${open.id}/close`, { body: {} }); setOpen(null); load(); window.dispatchEvent(new Event('thikra:support')); } catch (e) { setMsg(fail(e)); } }
  return (
    <section className="space-y-3">
      <Chips value={filter || 'all'} options={{ open: t.supportStatus.open, answered: t.supportStatus.answered, closed: t.supportStatus.closed, all: t.albumAll }} onPick={k => setFilter(k === 'all' ? '' : k as 'open' | 'answered' | 'closed')} />
      {list.length === 0 ? <Empty boxed icon="envelope">{t.admNoSupport}</Empty> : (
        <ul className="card divide-y divide-line overflow-hidden">{list.map(k => (
          <li key={k.id}><button className="row-interactive w-full px-4 sm:px-5 py-3 text-start flex items-center gap-3" onClick={() => show(k.id)}>
            <Initial name={k.person} />
            <span className="flex-1 min-w-0">
              <span className="flex items-center gap-2"><b className="flex-1 truncate font-medium text-ink">{k.subject}</b><Badge tone={k.status === 'open' ? 'warn' : k.status === 'answered' ? 'good' : 'neutral'}>{t.supportStatus[k.status]}</Badge></span>
              <span className="block truncate text-preview text-muted">{k.person} · <span dir="ltr">{k.phone}</span> · <span className="inline-flex items-center gap-1 align-middle"><Icon name="chats" className="w-3.5 h-3.5" />{k.messages}</span></span>
            </span>
          </button></li>
        ))}</ul>
      )}
      {open && (
        <Dialog onClose={() => setOpen(null)} label={open.subject}>
          <h2 className="text-title font-bold">{open.subject}</h2>
          <p className="text-preview text-muted">{open.person} · <span dir="ltr">{open.phone}</span> · {open.lang}</p>
          <ul className="mt-2 space-y-1 max-h-60 overflow-y-auto">{open.messages.map((m, i) => <li key={i} className={`text-body rounded-lg p-2 ${m.fromStaff ? 'bg-green-soft' : 'bg-card border border-line'}`}><span className="text-preview text-muted block">{m.fromStaff ? t.supportTeam : open.person}</span><span className="whitespace-pre-wrap break-words">{m.body}</span></li>)}</ul>
          {open.status !== 'closed' && (
            <div className="mt-3 space-y-2">
              {/* Picking a template fills the box; the control itself holds no value, so it
                  stays on its placeholder. The preview is cut on a word, not at character 60. */}
              <Picker label={t.admTemplate} value="" onChange={id => { const tp = templates.find(x => x.id === id); if (tp) setText(open.lang === 'en' ? tp.en : tp.ar); }}
                options={[{ value: '', label: t.admTemplate }, ...templates.map(x => ({ value: x.id, label: excerpt(lang !== 'ar' ? x.en : x.ar, 60) }))]} />
              <textarea className="field min-h-24" value={text} onChange={e => setText(e.target.value)} placeholder={t.supportReply} />
              <div className="flex gap-2"><button className="btn flex-1" onClick={send} disabled={!text.trim()}>{t.supportSend}</button><button className="btn btn-ghost" onClick={close}>{t.admClose}</button></div>
            </div>
          )}
          {msg && <p role="alert" className="text-body text-danger mt-2">{msg}</p>}
          <button className="btn btn-ghost w-full mt-2" onClick={() => setOpen(null)}>{t.cancel}</button>
        </Dialog>
      )}
    </section>
  );
}

interface DigestItem { code: string; sev: 'high' | 'medium' | 'low'; count: number; ar: string; en: string }
interface Proposal { id: number; kind: string; args: Record<string, unknown>; reason: string; source: string; status: string; title: { ar: string; en: string } }
function AgentTab() {
  const { t, lang } = useI18n();
  const fail = useFail();
  const [digest, setDigest] = useState<{ items: DigestItem[]; model: boolean } | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ answer: string; source: string } | null>(null);
  const [props, setProps] = useState<Proposal[]>([]);
  const [briefs, setBriefs] = useState<Array<{ id: number; at: string; kind: string; items: DigestItem[] }>>([]);
  const [msg, setMsg] = useState('');
  const l = lang !== 'ar' ? 'en' : 'ar';
  const load = () => { api<{ items: DigestItem[]; model: boolean }>('/admin/agent/digest').then(setDigest).catch(e => setMsg(fail(e))); api<Proposal[]>('/admin/agent/proposals?status=pending').then(setProps).catch(() => {}); api<typeof briefs>('/admin/agent/briefs').then(setBriefs).catch(() => {}); };
  useEffect(load, []);
  async function ask(question: string) {
    if (!question.trim() || busy) return;
    setBusy(true); setMsg('');
    try { setOut(await api<{ answer: string; source: string }>('/admin/agent/ask', { body: { question, lang: l } })); setQ(''); load(); } catch (e) { setMsg(fail(e)); } finally { setBusy(false); }
  }
  async function decide(id: number, verb: 'approve' | 'reject') {
    setMsg('');
    try { await api(`/admin/agent/proposals/${id}/${verb}`, { body: {} }); setMsg(t.admDone); } catch (e) { setMsg(fail(e)); }
    load();
  }
  const dot = { high: 'bg-danger', medium: 'bg-gold', low: 'bg-muted' } as const;
  return (
    <section className="space-y-4">
      <Hint>{t.agentHint}</Hint>
      <Panel title={t.agentToday}>
        {digest === null ? <TableSkeleton rows={4} cols={2} /> : digest.items.length === 0 ? <Empty icon="check">{t.agentQuiet}</Empty> : (
          <ul className="space-y-2">{digest.items.map(i => <li key={i.code} className="flex items-start gap-2.5 text-body"><span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dot[i.sev]}`} /><span>{i[l]}</span></li>)}</ul>
        )}
      </Panel>
      <form className="flex gap-2 items-center" onSubmit={e => { e.preventDefault(); ask(q); }}>
        <input className="field !rounded-full !h-11 !py-0" placeholder={t.agentPlaceholder} value={q} onChange={e => setQ(e.target.value)} maxLength={1000} />
        <button className="btn shrink-0 !h-11 !px-6" disabled={busy}>{t.agentSend}</button>
      </form>
      <div className="flex flex-wrap gap-1.5" aria-label={t.agentCmdsTitle}>
        {t.agentCmds.map(c => (
          <button key={c} type="button" onClick={() => ask(c)}
            className="shrink-0 h-8 px-3 rounded-full border border-line text-[0.8333rem] text-muted whitespace-nowrap
              hover:text-ink hover:bg-[var(--color-selected)] transition-colors duration-[var(--dur-instant)]">
            {c}
          </button>
        ))}
      </div>
      {out && (
        <div className="card p-4 space-y-1 border-s-4 !border-s-[var(--color-brand)] animate-fade-in">
          <p className="text-body whitespace-pre-wrap">{out.answer}</p>
          <p className="text-caption text-muted">{out.source === 'model' ? t.agentModel : t.agentRules}</p>
        </div>
      )}
      <div className="space-y-3">
        <h2 className="text-header font-semibold text-ink">{t.agentProposals}</h2>
        {props.length === 0 ? <Empty boxed icon="sparkle">{t.agentNoProposals}</Empty> : props.map(p => (
          <div key={p.id} className="card p-4 space-y-2">
            <div className="text-body"><b>{p.title[l]}</b> <span className="text-muted" dir="ltr">{Object.entries(p.args).map(([k, v]) => `${k}=${String(v)}`).join(' · ')}</span></div>
            {p.source === 'model' && <p className="text-caption text-danger">{t.agentFromModel}</p>}
            {p.reason && <p className="text-preview text-muted">{p.reason}</p>}
            <div className="flex gap-2 justify-end"><button className="btn btn-ghost" onClick={() => decide(p.id, 'reject')}>{t.agentReject}</button><button className="btn px-6" onClick={() => decide(p.id, 'approve')}>{t.agentApprove}</button></div>
          </div>
        ))}
      </div>
      <div className="space-y-3">
        <div className="flex items-center gap-2"><h2 className="text-header font-semibold text-ink flex-1">{t.agentBriefs}</h2><button className="btn btn-ghost !py-1 text-preview" onClick={async () => { setMsg(''); try { await api('/admin/agent/brief', { body: {} }); load(); } catch (e) { setMsg(fail(e)); } }}>{t.agentBriefNow}</button></div>
        <Hint>{t.agentBriefNote}</Hint>
        {briefs.slice(0, 4).map(b => (
          <details key={b.id} className="card px-4 py-3 text-body transition-colors duration-[var(--dur-instant)] hover:bg-[var(--color-selected)]">
            <summary className="cursor-pointer select-none"><b>{t.agentBriefKinds[b.kind] ?? b.kind}</b> <span className="text-preview text-muted" dir="ltr">{b.at.slice(0, 16)} · {b.items.length || t.agentCalm}</span></summary>
            <ul className="mt-1 space-y-1">{b.items.map(i => <li key={i.code} className="flex items-start gap-2"><span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dot[i.sev]}`} /><span>{i[l]}</span></li>)}</ul>
          </details>
        ))}
      </div>
      <Status msg={msg} ok={t.admDone} />
    </section>
  );
}

interface Aud { lang?: string; country?: string; plan?: string; managersOnly?: boolean }
interface AnnRow { id: number; titleAr: string; titleEn: string; level: string; status: string; endsAt: string; dismissed: number; accepted: number; audience: Aud }
interface BcRow { id: number; bodyAr: string; bodyEn: string; status: string; scheduledAt: string; sent: number; skipped: number; test: number }
interface Maint { on: boolean; from: string | null; until: string | null; messageAr: string; messageEn: string }

function AudiencePicker({ value, onChange }: { value: Aud; onChange: (a: Aud) => void }) {
  const { t } = useI18n();
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(); if (value.lang) q.set('lang', value.lang); if (value.country) q.set('country', value.country); if (value.plan) q.set('plan', value.plan); if (value.managersOnly) q.set('managersOnly', '1');
    api<{ count: number }>(`/admin/audience?${q}`).then(r => setN(r.count)).catch(() => setN(null));
  }, [value.lang, value.country, value.plan, value.managersOnly]);
  return (
    <div className="space-y-2">
      <b className="text-body">{t.anAudience}</b>
      <div className="grid grid-cols-2 gap-2">
        <Picker className="!w-auto" label={t.anLang} value={value.lang ?? ''} onChange={v => onChange({ ...value, lang: v || undefined })}
          options={[{ value: '', label: `${t.anLang}: ${t.anAny}` }, { value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }]} />
        <Picker className="!w-auto" label={t.anPlan} value={value.plan ?? ''} onChange={v => onChange({ ...value, plan: v || undefined })}
          options={[{ value: '', label: `${t.anPlan}: ${t.anAny}` }, ...['free', 'family', 'heritage'].map(p => ({ value: p, label: t.plans[p] }))]} />
        <input className="field !py-1" dir="ltr" inputMode="numeric" placeholder={t.anCountry} value={value.country ?? ''} onChange={e => onChange({ ...value, country: e.target.value.replace(/\D/g, '').slice(0, 4) || undefined })} />
        <Toggle checked={!!value.managersOnly} onChange={v => onChange({ ...value, managersOnly: v || undefined })} label={t.anManagers} />
      </div>
      <p className="text-preview text-muted">{t.anReach}: {n ?? '—'} {t.anPeople}</p>
    </div>
  );
}

function AnnounceTab() {
  const { t } = useI18n();
  const fail = useFail();
  const arm = useArm();
  const [msg, setMsg] = useState('');
  const [maint, setMaint] = useState<Maint | null>(null);
  const [mm, setMm] = useState({ ar: '', en: '', from: '', until: '' });
  const [notice, setNotice] = useState({ titleAr: '', titleEn: '', bodyAr: '', bodyEn: '', level: 'info', days: '7' });
  const [nAud, setNAud] = useState<Aud>({});
  const [bc, setBc] = useState({ ar: '', en: '', at: '' });
  const [bAud, setBAud] = useState<Aud>({});
  const [anns, setAnns] = useState<AnnRow[]>([]);
  const [bcs, setBcs] = useState<BcRow[]>([]);
  const load = () => {
    api<Maint>('/admin/maintenance').then(setMaint).catch(() => {});
    api<AnnRow[]>('/admin/announcements').then(setAnns).catch(() => {});
    api<BcRow[]>('/admin/broadcasts').then(setBcs).catch(() => {});
  };
  useEffect(load, []);
  const run = async (fn: () => Promise<unknown>, ok = t.admDone) => { setMsg(''); try { await fn(); setMsg(ok); load(); } catch (e) { setMsg(fail(e)); } };
  const iso = (v: string) => (v ? new Date(v).toISOString() : undefined);
  return (
    <section className="space-y-5">
      <Panel title={t.anMaint} note={t.anMaintNote}>
        <p className={`text-body ${maint?.on ? 'text-danger' : 'text-muted'}`}>{maint?.on ? t.anMaintOn : t.anMaintOff}{maint?.on && maint.from ? ` · ${maint.from}` : ''}{maint?.on && maint.until ? ` → ${maint.until}` : ''}</p>
        <div className="grid grid-cols-2 gap-2"><input className="field !py-1" placeholder={t.anMsgAr} value={mm.ar} onChange={e => setMm({ ...mm, ar: e.target.value })} /><input className="field !py-1" dir="ltr" placeholder={t.anMsgEn} value={mm.en} onChange={e => setMm({ ...mm, en: e.target.value })} />
          <label className="text-preview text-muted">{t.anFrom}<input className="field !py-1" type="datetime-local" dir="ltr" value={mm.from} onChange={e => setMm({ ...mm, from: e.target.value })} /></label><label className="text-preview text-muted">{t.anUntil}<input className="field !py-1" type="datetime-local" dir="ltr" value={mm.until} onChange={e => setMm({ ...mm, until: e.target.value })} /></label></div>
        <div className="flex gap-2">
          <button className="btn text-danger" onClick={() => arm.tap('maint', () => run(() => api('/admin/maintenance', { body: { on: true, messageAr: mm.ar, messageEn: mm.en, from: iso(mm.from), until: iso(mm.until) } })))}>{arm.armed === 'maint' ? t.ppTapAgain : t.anMaintSet}</button>
          {maint?.on && <button className="btn btn-ghost" onClick={() => run(() => api('/admin/maintenance', { body: { on: false } }))}>{t.anMaintStop}</button>}
        </div>
      </Panel>

      <Panel title={t.anNewNotice}>
        <div className="grid grid-cols-2 gap-2"><input className="field !py-1" placeholder={t.anTitleAr} value={notice.titleAr} onChange={e => setNotice({ ...notice, titleAr: e.target.value })} /><input className="field !py-1" dir="ltr" placeholder={t.anTitleEn} value={notice.titleEn} onChange={e => setNotice({ ...notice, titleEn: e.target.value })} />
          <textarea className="field !py-1" rows={3} placeholder={t.anBodyAr} value={notice.bodyAr} onChange={e => setNotice({ ...notice, bodyAr: e.target.value })} /><textarea className="field !py-1" dir="ltr" rows={3} placeholder={t.anBodyEn} value={notice.bodyEn} onChange={e => setNotice({ ...notice, bodyEn: e.target.value })} /></div>
        <div className="flex gap-2"><Picker className="!w-auto" label={t.anNewNotice} value={notice.level} onChange={v => setNotice({ ...notice, level: v })} options={Object.entries(t.anLevels).map(([k, v]) => ({ value: k, label: v as string }))} /><input className="field !w-24 !py-1" inputMode="numeric" aria-label={t.anDays} placeholder={t.anDays} value={notice.days} onChange={e => setNotice({ ...notice, days: e.target.value.replace(/\D/g, '') })} /></div>
        <AudiencePicker value={nAud} onChange={setNAud} />
        <button className="btn self-start" onClick={() => run(async () => { await api('/admin/announcements', { body: { ...notice, days: Number(notice.days) || 7, audience: nAud } }); setNotice({ titleAr: '', titleEn: '', bodyAr: '', bodyEn: '', level: 'info', days: '7' }); })}>{t.anPublish}</button>
        <ul className="space-y-1.5">{anns.length === 0 ? <li className="text-body text-muted">{t.anNone}</li> : anns.slice(0, 8).map(a => (
          <li key={a.id} className="text-body flex items-center gap-2"><span className="flex-1 truncate"><b>{a.titleAr || a.titleEn}</b> <span className="text-preview text-muted">· {t.anLevels[a.level]} · {t.anStatus[a.status]} · {a.dismissed} {t.anDismissed}{a.level === 'consent' ? ` · ${a.accepted} ${t.anAccepted}` : ''}</span></span>
            {a.status === 'active' && <button className="btn btn-ghost !py-0.5 text-preview" onClick={() => run(() => api(`/admin/announcements/${a.id}/cancel`, { body: {} }))}>{t.anCancel}</button>}</li>
        ))}</ul>
      </Panel>

      <Panel title={t.anBroadcast} note={t.anBcNote}>
        <div className="grid grid-cols-2 gap-2"><input className="field !py-1" maxLength={180} placeholder={t.anMsgAr} value={bc.ar} onChange={e => setBc({ ...bc, ar: e.target.value })} /><input className="field !py-1" dir="ltr" maxLength={180} placeholder={t.anMsgEn} value={bc.en} onChange={e => setBc({ ...bc, en: e.target.value })} /></div>
        <AudiencePicker value={bAud} onChange={setBAud} />
        <label className="text-preview text-muted block">{t.anAt}<input className="field !py-1" type="datetime-local" dir="ltr" value={bc.at} onChange={e => setBc({ ...bc, at: e.target.value })} /></label>
        <div className="flex gap-2">
          <button className="btn btn-ghost flex-1" onClick={async () => { setMsg(''); try { const r = await api<{ sent: number }>('/admin/broadcasts', { body: { bodyAr: bc.ar, bodyEn: bc.en, test: true } }); setMsg(r.sent ? t.anTestSent : t.anTestNone); load(); } catch (e) { setMsg(fail(e)); } }}>{t.anTest}</button>
          <button className="btn flex-1" onClick={() => arm.tap('bc', () => run(async () => { await api('/admin/broadcasts', { body: { bodyAr: bc.ar, bodyEn: bc.en, audience: bAud, at: iso(bc.at) } }); setBc({ ar: '', en: '', at: '' }); }))}>{arm.armed === 'bc' ? t.ppTapAgain : bc.at ? t.anSchedule : t.anSend}</button>
        </div>
        <ul className="space-y-1.5">{bcs.filter(b => !b.test).slice(0, 8).map(b => (
          <li key={b.id} className="text-body flex items-center gap-2"><span className="flex-1 truncate">{b.bodyAr} <span className="text-preview text-muted">· {t.anStatus[b.status]}{b.status === 'sent' ? ` · ${b.sent} ${t.anSent} · ${b.skipped} ${t.anSkipped}` : ` · ${b.scheduledAt}`}</span></span>
            {b.status === 'scheduled' && <button className="btn btn-ghost !py-0.5 text-preview" onClick={() => run(() => api(`/admin/broadcasts/${b.id}/cancel`, { body: {} }))}>{t.anCancel}</button>}</li>
        ))}</ul>
      </Panel>
      <Status msg={msg} ok={t.admDone} />
    </section>
  );
}

interface OpsInfo {
  jobs: Array<{ name: string; lastOkAt: string | null; lastRunAt: string | null; lastError: string | null; overdue: boolean; failing: boolean }>;
  errors: Array<{ id: number; at: string; kind: string; route: string | null; message: string }>; errors1h: number; errors24h: number;
  providers: { sms: { provider: string; real: boolean; usedToday: number; dailyCap: number }; push: { devices: number }; ai: { configured: boolean; provider: string | null; model: string | null }; offsite: { kind: string; ready: boolean; lastSnapshotAt: string | null; lastError: string | null }; payments: { connected: boolean; mode?: 'test' | 'live' | null; webhook?: boolean }; database: { megabytes: number | null } };
  costs: { hostingUSD: number; smsEachUSD: number; budgetUSD: number; smsMonth: number; smsCost: number; storageCost: number; aiCalls: number; aiCost: number; total: number; percentOfBudget: number | null };
  appConfig: { minVersion: string; latestVersion: string; messageAr: string; messageEn: string; iosUrl: string; androidUrl: string };
  restore: { pending: { id: string; at: string } | null; last: { at: string | null; id: string | null; error: string | null } };
  calls?: { days: number; provider: 'webrtc' | 'agora'; calls: number; minutes: number; successPct: number | null; failed: number; dropped: number; directPct: number | null; relayPct: number | null;
    relayByProto: { udp: number; tcp: number; tls: number }; setupP95Ms: number | null; rttMs: number | null; jitterMs: number | null; lossPct: number | null;
    reconnects: number; reconnectPct: number | null; relayGB: number; turnUSD: number; agoraUSD: number; savedUSD: number };
}
interface BackupRow { id: string; createdAt: string; counts: { users: number; messages: number }; files: number }

function OpsTab() {
  const { t, lang } = useI18n();
  const fail = useFail();
  const [o, setO] = useState<OpsInfo | null>(null);
  const [bk, setBk] = useState<BackupRow[]>([]);
  const [cost, setCost] = useState({ hostingUSD: '0', smsEachUSD: '0.05', budgetUSD: '0' });
  const [app, setApp] = useState({ minVersion: '', latestVersion: '', messageAr: '', messageEn: '', iosUrl: '', androidUrl: '' });
  const [word, setWord] = useState('');
  const [pick, setPick] = useState('');
  const [msg, setMsg] = useState('');
  const load = () => {
    api<OpsInfo>('/admin/ops').then(r => { setO(r); setCost({ hostingUSD: String(r.costs.hostingUSD), smsEachUSD: String(r.costs.smsEachUSD), budgetUSD: String(r.costs.budgetUSD) }); setApp(r.appConfig); }).catch(e => setMsg(fail(e)));
    api<BackupRow[]>('/admin/backups').then(setBk).catch(() => {});
  };
  useEffect(load, []);
  const run = async (fn: () => Promise<unknown>, ok = t.admDone) => { setMsg(''); try { await fn(); setMsg(ok); load(); } catch (e) { setMsg(fail(e)); } };
  if (!o) return msg ? <p role="status" className="text-body text-muted">{msg}</p> : null;
  const dot = (bad: boolean) => <span className={`inline-block h-2 w-2 rounded-full ${bad ? 'bg-danger' : 'bg-green'}`} />;
  const p = o.providers;
  const row = (label: string, ok: boolean, text: string) => <li className="flex items-center gap-2 text-body">{dot(!ok)}<span className="flex-1">{label}</span><span className="text-preview text-muted">{text}</span></li>;
  const pct = o.costs.percentOfBudget;
  return (
    <section className="space-y-5">
      <Panel title={t.opJobs}>
        <ul className="space-y-1.5">{o.jobs.map(j => (
          <li key={j.name} className="text-body"><div className="flex items-center gap-2">{dot(j.overdue || j.failing)}<b className="flex-1" dir="ltr">{j.name}</b><span className="text-preview text-muted">{j.failing ? t.opJobFail : j.overdue ? t.opJobLate : j.lastOkAt ? `${t.opJobOk}: ${new Date(j.lastOkAt).toLocaleTimeString(intlLocale(lang), { hour: '2-digit', minute: '2-digit' })}` : t.opJobNever}</span></div>
            {j.lastError && <div className="text-preview text-danger ps-4" dir="ltr">{j.lastError}</div>}</li>
        ))}</ul>
      </Panel>

      <Panel title={t.opErrors}>
        <p className="text-body">{t.opErr1h}: <b>{o.errors1h}</b> · {t.opErr24h}: <b>{o.errors24h}</b></p>
        {o.errors.length === 0 ? <Empty icon="check">{t.opNoErrors}</Empty> : <ul className="space-y-1 text-preview text-muted" dir="ltr">{o.errors.slice(0, 10).map(e => <li key={e.id}>{e.at.slice(5, 16)} · {e.kind}{e.route ? ` · ${e.route}` : ''} · {e.message}</li>)}</ul>}
      </Panel>

      <Panel title={t.opServices}>
        <ul className="space-y-1.5">
          {row(t.opSms, p.sms.real, p.sms.real ? `${p.sms.provider} · ${p.sms.usedToday}/${p.sms.dailyCap}` : t.opSmsFake)}
          {row(t.opPush, true, String(p.push.devices))}
          {/* Which provider and model, not just "on": the owner pays per provider and the rates differ, so the name is the useful fact. */}
          {row(t.opAi, p.ai.configured, p.ai.configured ? `${p.ai.provider} · ${p.ai.model}` : t.opAiOff)}
          {row(t.opOffsite, p.offsite.ready && !p.offsite.lastError, p.offsite.lastError ?? (p.offsite.lastSnapshotAt ? p.offsite.lastSnapshotAt.slice(0, 16) : p.offsite.kind))}
          {row(t.opPayments, p.payments.connected && !!p.payments.webhook, p.payments.connected ? `${p.payments.mode === 'live' ? t.pmLive : t.pmTest}${p.payments.webhook ? '' : ' · ' + t.pmWebhook + ': ' + t.pmMissing}` : t.opPaymentsOff)}
          {row(t.opDb, true, p.database.megabytes === null ? '—' : `${p.database.megabytes} MB`)}
        </ul>
      </Panel>

      {o.calls && (() => {
        const k = o.calls, v = (n: number | null, unit = '') => (n === null ? '—' : `${n}${unit}`);
        return (
          <Panel title={t.opCalls} testId="ops-calls">
            <p className="text-preview text-muted">{t.opCallsNote.replace('{days}', String(k.days))} · {k.provider === 'webrtc' ? t.opCallsWebrtc : t.opCallsAgora}</p>
            <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-body" dir="ltr">
              <li>{t.opCallsCount}: <b>{k.calls}</b> · {k.minutes} min</li>
              <li>{t.opCallsOk}: <b>{v(k.successPct, '%')}</b> · {t.opCallsDropped}: {k.dropped}</li>
              <li>{t.opCallsDirect}: <b>{v(k.directPct, '%')}</b></li>
              <li>{t.opCallsRelay}: <b>{v(k.relayPct, '%')}</b> (UDP {k.relayByProto.udp} · TCP {k.relayByProto.tcp} · TLS {k.relayByProto.tls})</li>
              <li>{t.opCallsSetup}: <b>{v(k.setupP95Ms === null ? null : Math.round(k.setupP95Ms / 100) / 10, ' s')}</b></li>
              <li>RTT {v(k.rttMs, ' ms')} · jitter {v(k.jitterMs, ' ms')} · loss {v(k.lossPct, '%')}</li>
              <li>{t.opCallsReconnect}: {k.reconnects} ({v(k.reconnectPct, '%')})</li>
              <li>TURN: {k.relayGB} GB · <b>${k.turnUSD}</b></li>
            </ul>
            <p className="text-body">{t.opCallsAgoraWould}: <b dir="ltr">${k.agoraUSD}</b> · {t.opCallsSaved}: <b dir="ltr" className="text-green">${k.savedUSD}</b></p>
          </Panel>
        );
      })()}

      <Panel title={t.opCosts}>
        <p className="text-body">{t.opTotal}: <b dir="ltr">${o.costs.total}</b>{pct !== null ? ` · ${pct}% ${t.opOfBudget}` : ''}</p>
        {pct !== null && <div className="h-2 rounded-full bg-line overflow-hidden"><div className={`h-full ${pct >= 100 ? 'bg-danger' : pct >= 80 ? 'bg-gold' : 'bg-green'}`} style={{ width: `${Math.min(100, pct)}%` }} /></div>}
        <p className="text-preview text-muted" dir="ltr">{t.opSmsCount}: {o.costs.smsMonth} (${o.costs.smsCost}) · {t.opStorageCost}: ${o.costs.storageCost} · {t.opAiCost}: ${o.costs.aiCost} ({o.costs.aiCalls} {t.opAiCalls})</p>
        <div className="grid grid-cols-3 gap-2">
          {([['hostingUSD', t.opHosting], ['smsEachUSD', t.opSmsEach], ['budgetUSD', t.opBudget]] as const).map(([k, label]) => <label key={k} className="text-preview text-muted">{label}<input className="field !py-1 mt-0.5" dir="ltr" inputMode="decimal" value={cost[k]} onChange={e => setCost({ ...cost, [k]: e.target.value.replace(/[^\d.]/g, '') })} /></label>)}
        </div>
        <button className="btn btn-ghost w-full" onClick={() => run(() => api('/admin/ops/costs', { body: { hostingUSD: Number(cost.hostingUSD), smsEachUSD: Number(cost.smsEachUSD), budgetUSD: Number(cost.budgetUSD) } }))}>{t.save}</button>
      </Panel>

      <Panel title={t.opApp} note={t.opAppNote}>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-preview text-muted">{t.opMin}<input className="field !py-1 mt-0.5" dir="ltr" placeholder="1.0.0" value={app.minVersion} onChange={e => setApp({ ...app, minVersion: e.target.value })} /></label>
          <label className="text-preview text-muted">{t.opLatest}<input className="field !py-1 mt-0.5" dir="ltr" placeholder="1.2.0" value={app.latestVersion} onChange={e => setApp({ ...app, latestVersion: e.target.value })} /></label>
          <input className="field !py-1" placeholder={t.opAppMsgAr} value={app.messageAr} onChange={e => setApp({ ...app, messageAr: e.target.value })} />
          <input className="field !py-1" dir="ltr" placeholder={t.opAppMsgEn} value={app.messageEn} onChange={e => setApp({ ...app, messageEn: e.target.value })} />
          <input className="field !py-1" dir="ltr" placeholder="https://apps.apple.com/app/…" aria-label="App Store" value={app.iosUrl} onChange={e => setApp({ ...app, iosUrl: e.target.value })} />
          <input className="field !py-1" dir="ltr" placeholder="https://play.google.com/store/apps/details?id=family.tamtim.app" aria-label="Google Play" value={app.androidUrl} onChange={e => setApp({ ...app, androidUrl: e.target.value })} />
        </div>
        <button className="btn btn-ghost w-full" onClick={() => run(() => api('/admin/ops/app-config', { body: app }))}>{t.save}</button>
      </Panel>

      <Panel title={t.opBackups} note={t.opRestoreNote}>
        {o.restore.pending && (
          <div className="rounded-xl border border-gold bg-gold/10 p-2 space-y-1.5"><p className="text-body">{t.opRestorePending}: <b dir="ltr">{o.restore.pending.id}</b></p>
            <button className="btn btn-ghost w-full" onClick={() => run(() => api('/admin/restore/cancel', { body: {} }))}>{t.opRestoreCancel}</button></div>
        )}
        {o.restore.last.at && <p className="text-preview text-muted">{t.opLastRestore}: <span dir="ltr">{o.restore.last.id} · {o.restore.last.at.slice(0, 16)}</span>{o.restore.last.error ? ` · ${o.restore.last.error}` : ''}</p>}
        {bk.length === 0 ? <Empty icon="archive">{t.opNoBackups}</Empty> : (
          <ul className="space-y-1">{bk.map(b => (
            <li key={b.id}><label className="flex items-center gap-2 text-body"><input type="radio" name="restore" checked={pick === b.id} onChange={() => setPick(b.id)} /><span className="flex-1" dir="ltr">{b.createdAt.slice(0, 16).replace('T', ' ')}</span><span className="text-preview text-muted">{b.counts.users} · {b.counts.messages} · {b.files}</span></label></li>
          ))}</ul>
        )}
        <div className="flex gap-2"><input className="field !py-1" dir="ltr" placeholder={t.opRestoreType} value={word} onChange={e => setWord(e.target.value)} /><button className="btn shrink-0 text-danger" disabled={!pick || word !== 'RESTORE'} onClick={() => run(async () => { await api(`/admin/backups/${pick}/restore`, { body: { confirm: word } }); setWord(''); }, t.opRestoreStaged)}>{t.opRestoreStage}</button></div>
      </Panel>
      <Status msg={msg} ok={t.admDone} />
    </section>
  );
}

interface SecStatus { totp: boolean; pending: boolean; verified: boolean; verifiedUntil: number | null; pin: boolean }
interface StaffSession { id: string; name: string; role: string; createdAt: string | null; agent: string | null; verified: boolean; current: boolean }
interface DataRequestRow { id: number; kind: string; status: string; dueAt: string; name: string; note: string | null; overdue: boolean }

function SecurityTab({ role, onUnlocked }: { role: Role; onUnlocked?: () => void }) {
  const { t } = useI18n();
  const fail = useFail();
  const [st, setSt] = useState<SecStatus | null>(null);
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [sessions, setSessions] = useState<StaffSession[]>([]);
  const [reqs, setReqs] = useState<DataRequestRow[]>([]);
  const [msg, setMsg] = useState('');
  const load = () => {
    api<SecStatus>('/admin/security/status').then(setSt).catch(e => setMsg(fail(e)));
    if (role === 'owner') api<StaffSession[]>('/admin/security/sessions').then(setSessions).catch(() => {});
    if (role !== 'support') api<DataRequestRow[]>('/admin/data-requests').then(setReqs).catch(() => {});
  };
  useEffect(load, []);
  const run = async (fn: () => Promise<unknown>, ok = t.admDone) => { setMsg(''); try { await fn(); setMsg(ok); setCode(''); load(); } catch (e) { setMsg(fail(e)); } };
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 6);
  return (
    <section className="space-y-5">
      <Panel title={t.secTotp} note={t.secTotpNote}>
        <p className={`text-body ${st?.totp ? 'text-green' : 'text-muted'}`}>{st?.totp ? t.secOn : t.secOff}{st?.totp && st.verified ? ` · ${t.secVerified}` : ''}</p>
        {!st?.totp && st?.pin && <input className="field text-center tracking-[0.4em]" dir="ltr" type="password" inputMode="numeric" placeholder={t.secPinAsk} value={pin} onChange={e => setPin(digits(e.target.value))} />}
        {!st?.totp && !setup && <button className="btn" onClick={() => run(async () => setSetup(await api<{ secret: string; uri: string }>('/admin/security/totp/start', { body: { pin } })), '')}>{t.secStart}</button>}
        {!st?.totp && setup && (
          <div className="space-y-2">
            <p className="text-preview text-muted">{t.secKey}</p>
            <p className="font-mono text-body break-all select-all card p-2" dir="ltr">{setup.secret}</p>
            <a className="text-preview text-green underline" href={setup.uri}>{t.secOpen}</a>
            <div className="flex gap-2"><input className="field text-center tracking-[0.4em]" dir="ltr" inputMode="numeric" placeholder={t.secCode} value={code} onChange={e => setCode(digits(e.target.value))} /><button className="btn shrink-0" onClick={() => run(async () => { await api('/admin/security/totp/enable', { body: { code, pin } }); setSetup(null); onUnlocked?.(); })}>{t.secEnable}</button></div>
          </div>
        )}
        {st?.totp && (
          <div className="flex gap-2"><input className="field text-center tracking-[0.4em]" dir="ltr" inputMode="numeric" placeholder={t.secCode} value={code} onChange={e => setCode(digits(e.target.value))} />
            <button className="btn btn-ghost shrink-0" onClick={() => run(async () => { await api('/admin/security/verify', { body: { code } }); onUnlocked?.(); })}>{t.secVerify}</button>
            <button className="btn btn-ghost shrink-0 text-danger" onClick={() => run(() => api('/admin/security/totp/disable', { body: { code } }))}>{t.secDisable}</button></div>
        )}
      </Panel>

      {role === 'owner' && (
        <Panel title={t.secSessions}>
          <ul className="space-y-1.5">{sessions.map(s => (
            <li key={s.id} className="text-body flex items-center gap-2"><span className="flex-1 min-w-0"><b>{s.name}</b> <span className="text-preview text-muted">· {t.admRoles[s.role as Role] ?? s.role}{s.verified && <Icon name="check" className="w-3.5 h-3.5 inline text-green ms-1" />}{s.current ? ` · ${t.secCurrent}` : ''}</span><span className="block text-preview text-muted truncate" dir="ltr">{s.createdAt ?? '—'} · <span title={s.agent ?? undefined}>{deviceName(s.agent, '—')}</span></span></span>
              {!s.current && <button className="btn btn-ghost !py-0.5 text-preview text-danger" onClick={() => run(() => api(`/admin/security/sessions/${s.id}/revoke`, { body: {} }))}>{t.secRevoke}</button>}</li>
          ))}</ul>
        </Panel>
      )}

      {role !== 'support' && (
        <Panel title={t.secRequests}>
          {reqs.length === 0 ? <Empty icon="shield">{t.secNoRequests}</Empty> : <ul className="space-y-1.5">{reqs.slice(0, 10).map(r => (
            <li key={r.id} className="text-body flex items-center gap-2"><span className="flex-1 min-w-0"><b>{r.name}</b> · {t.rightsKind[r.kind]} <span className="text-preview text-muted">· {t.rightsStatus[r.status]} · <bdi dir="ltr">{r.dueAt.slice(0, 10)}</bdi></span>{r.overdue && <span className="text-preview text-danger"> · {t.secOverdue}</span>}{r.note && <span className="block text-preview text-muted truncate">{r.note}</span>}</span>
              {r.status === 'open' && <><button className="btn !py-0.5 text-preview" onClick={() => run(() => api(`/admin/data-requests/${r.id}/resolve`, { body: { status: 'done' } }))}>{t.secDone}</button><button className="btn btn-ghost !py-0.5 text-preview" onClick={() => run(() => api(`/admin/data-requests/${r.id}/resolve`, { body: { status: 'rejected' } }))}>{t.secReject}</button></>}</li>
          ))}</ul>}
        </Panel>
      )}

      {role !== 'support' && (
        <Panel title={t.secAudit}><a className="btn btn-ghost block text-center" href="/api/admin/audit/export" download>{t.secAuditGet}</a></Panel>
      )}
      <Status msg={msg} ok={t.admDone} />
    </section>
  );
}

/** Arabic | English, always in reach on the admin screen (staff work on a desktop and switch as they need). */
function LangSwitch() {
  const { lang, setLang } = useI18n();
  return (
    <div role="group" aria-label="Language" className="inline-flex rounded-full border border-line p-0.5 text-preview shrink-0">
      {([['ar', 'العربية'], ['en', 'English']] as const).map(([k, label]) => (
        <button key={k} aria-pressed={lang === k} onClick={() => setLang(k)} className={`px-3 py-1 rounded-full ${lang === k ? 'bg-green text-white font-bold' : 'text-muted'}`}>{label}</button>
      ))}
    </div>
  );
}

export function Admin({ onBack, onHome, navSlot, onSignOut }: { onBack?: () => void; onHome?: () => void;
  /** Shown to an admin added by email, whose account is only this screen. */
  onSignOut?: () => void;
  /** The desktop shell's list pane: the sections are listed there (as Settings are), and the page fills the wide pane. */
  navSlot?: HTMLElement | null } = {}) {
  const { t } = useI18n();
  const [role, setRole] = useState<Role | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>('overview');
  const [openCases, setOpenCases] = useState(0);
  // '' = open; 'check' while the first probe is out (so no section fires requests that a lock would refuse);
  // 'pin' = this account has no PIN yet; 'totp' = the authenticator code for this session; 'setup' = turn the authenticator on.
  const [lock, setLock] = useState<'' | 'check' | 'password' | 'pin' | 'totp' | 'setup'>('check');
  const [byEmail, setByEmail] = useState(false);   // an email admin: the steps start with "a new password"
  const [opened, setOpened] = useState(0);   // bumps each time the panel unlocks, so counts that failed behind the lock load again
  const probe = () => api('/admin/stats').then(() => { setLock(''); setOpened(n => n + 1); }).catch(e => {
    const code = e instanceof ApiError ? e.code : '';
    if (code === 'password_change_required') setByEmail(true);
    setLock(code === 'password_change_required' ? 'password' : code === 'admin_requires_pin' ? 'pin' : code === 'admin_totp_required' ? 'totp' : code === 'admin_requires_totp' ? 'setup' : '');
  });
  const [focusFamily, setFocusFamily] = useState<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const paneTop = useRef<HTMLDivElement>(null);
  useEffect(() => { probe(); }, []);
  // A new section starts at its top (the page kept the scroll of the screen before it, so it opened half way down).
  useEffect(() => { if (!navSlot) window.scrollTo({ top: 0 }); }, [tab, navSlot]);
  useEffect(() => {
    if (lock) return undefined;
    const count = () => { api<unknown[]>('/admin/support?status=open').then(l => setOpenCases(l.length)).catch(() => {}); };
    count();
    window.addEventListener('thikra:support', count);   // a reply or a close in the Support section changes the count at once
    return () => window.removeEventListener('thikra:support', count);
  }, [tab, lock, opened]);
  useEffect(() => { api<Me>('/me').then(m => { const r = ((m as Me & { admin_role?: Role | null }).admin_role as Role) ?? (m.is_admin ? 'owner' : null); setRole(r);  }).catch(() => setRole(null)); }, []);
  if (!role) return null;
  const back = onBack && (
    <button type="button" onClick={onBack} aria-label={t.back} title={t.back}
      className="w-9 h-9 -ms-1 shrink-0 rounded-full text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
      <Icon name="arrow-start" className="w-5 h-5" />
    </button>
  );
  // A locked panel keeps the admin's own layout: the list pane says what is locked and the steps to open it,
  // the wide pane holds one centred card that does the unlocking right there.
  const locked = (icon: IconName, title: string, note: string, content: React.ReactNode, wide = false) => {
    const stepTexts = byEmail ? t.admLockedStepsPw : t.admLockedSteps;
    const steps = (lock === 'password' ? 0 : lock === 'pin' ? 0 : lock === 'check' ? -1 : 1) + (byEmail && lock !== 'password' && lock !== 'check' ? 1 : 0);
    const card = (
      <div className={`w-full ${wide ? 'admin-pane max-w-[720px]' : 'max-w-[460px]'} mx-auto card elevated-1 p-6 sm:p-8 space-y-6 animate-scale-in`}>
        <div className={`space-y-3 ${wide ? '' : 'text-center'}`}>
          <span className={`w-14 h-14 rounded-2xl bg-green-soft text-green flex items-center justify-center ${wide ? '' : 'mx-auto'}`} aria-hidden><Icon name={icon} className="w-7 h-7" /></span>
          <span className="inline-flex items-center gap-1.5 text-caption font-medium rounded-full bg-[var(--color-selected)] text-muted px-2.5 py-1"><Icon name="shield" className="w-3.5 h-3.5" />{t.admLockedWhy}</span>
          <h2 className="text-panel font-semibold text-ink leading-tight">{title}</h2>
          {note && <p className="text-body text-muted leading-relaxed">{note}</p>}
        </div>
        {content}
      </div>
    );
    const stepList = (
      <ol className="space-y-1 text-start">
        {stepTexts.map((s, i) => {
          const done = steps > i, now = steps === i;
          return (
            <li key={s} aria-current={now ? 'step' : undefined} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ${now ? 'bg-[var(--color-selected)]' : ''}`}>
              <span className={`w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-caption font-bold
                ${done ? 'bg-brand text-white' : now ? 'border-2 border-green text-green' : 'border border-line text-muted'}`}>
                {done ? <Icon name="check" className="w-3.5 h-3.5" /> : i + 1}
              </span>
              <span className={`text-body ${now ? 'text-ink font-medium' : done ? 'text-muted line-through decoration-line' : 'text-muted'}`}>{s}</span>
            </li>
          );
        })}
      </ol>
    );
    if (navSlot) return (
      <>
        {createPortal(
          <div className="flex flex-col min-h-0 flex-1 animate-slide-in [--slide-from:-0.75rem]">
            <div className="flex items-center gap-5 px-4 h-[60px] shrink-0">
              {back}
              <h1 className="min-w-0 flex-1 truncate text-panel font-semibold text-ink">{t.rowAdmin}</h1>
              <Badge tone="good">{t.admRoles[role]}</Badge>
            </div>
            <div className="px-4 pt-4 pb-6 space-y-4">
              <div className="flex items-center gap-3 px-3">
                <span className="w-10 h-10 shrink-0 rounded-full bg-[var(--color-selected)] text-muted flex items-center justify-center"><Icon name="lock" className="w-5 h-5" /></span>
                <span className="min-w-0"><b className="block text-title text-ink">{t.admLockedHead}</b><span className="block text-preview text-muted">{t.admLockedList}</span></span>
              </div>
              {stepList}
              {/* The sections that will appear, drawn quietly so the pane has its real shape before it opens. */}
              <div aria-hidden className="pt-2 border-t border-line space-y-0.5 opacity-50">
                {TABS[role].slice(0, 6).map(k => (
                  <div key={k} className="flex items-center gap-4 px-3 py-2.5 text-muted">
                    <Icon name={TAB_ICON[k]} className="w-5 h-5 shrink-0" />
                    <span className="text-body truncate">{t.admTabs[k]}</span>
                    <Icon name="lock" className="w-3.5 h-3.5 ms-auto shrink-0" />
                  </div>
                ))}
              </div>
            </div>
          </div>, navSlot)}
        <div className="h-full overflow-y-auto bg-paper animate-fade-in flex flex-col">
          <div className="sticky top-0 z-10 h-[60px] px-6 flex items-center gap-3 bg-[var(--color-rail)] border-b border-line shrink-0">
            <Icon name="lock" className="w-5 h-5 text-muted shrink-0" />
            <h2 className="min-w-0 flex-1 truncate text-title font-medium text-ink">{t.rowAdmin}</h2>
            <LangSwitch />
          </div>
          <div className="flex-1 flex items-center justify-center px-6 py-10">{card}</div>
        </div>
      </>
    );
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-3 pt-3">{back}<h1 className="flex-1 text-title font-bold text-ink">{t.rowAdmin}</h1><Badge tone="good">{t.admRoles[role]}</Badge><LangSwitch /></div>
        <div className="py-2">{card}</div>
      </div>
    );
  };
  if (lock === 'check') return locked('lock', t.admChecking, '', (
    <div role="status" aria-busy="true" className="space-y-3"><span className="sr-only">{t.admChecking}</span>
      <div className="flex justify-center gap-2.5" aria-hidden>{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="w-12 h-14 !rounded-xl" />)}</div>
      <Skeleton className="h-11 !rounded-full" />
    </div>
  ));
  if (lock === 'totp') return locked('key', t.secGateTitle, t.secGateNote, <CodeGate onDone={probe} />);
  if (lock === 'setup') return locked('shield', t.admTotpSetupTitle, t.admTotpSetupNote, <SecurityTab role={role} onUnlocked={probe} />, true);
  if (lock === 'password') return locked('key', t.admNewPwTitle, t.admNewPwNote, <NewPassword onDone={probe} />);
  if (lock === 'pin') return locked('lock', t.admPinTitle, t.admPinReason, <PinSetup onDone={probe} />);
  const tabs = TABS[role];
  const body = (<>
      <PageHead icon={TAB_ICON[tab]} title={t.admTabs[tab]} note={t.admTabNotes[tab]} />
      {tab === 'agent' && <AgentTab />}
      {tab === 'overview' && <Overview role={role} />}
      {tab === 'storage' && <StorageTab onFamily={id => { setFocusFamily(id); setTab('families'); }} />}
      {tab === 'support' && <SupportTab />}
      {tab === 'analytics' && <AnalyticsTab />}
      {tab === 'settings' && <SettingsTab />}
      {tab === 'reports' && <ReportsTab />}
      {tab === 'users' && <UsersTab role={role} onFamily={id => { setFocusFamily(id); setTab('families'); }} />}
      {tab === 'families' && <FamiliesTab role={role} focus={focusFamily} />}
      {tab === 'announce' && <AnnounceTab />}
      {tab === 'ops' && <OpsTab />}
      {tab === 'security' && <SecurityTab role={role} />}
      {tab === 'audit' && <AuditTab />}
      {tab === 'staff' && <StaffTab role={role} />}
  </>);
  if (navSlot) {
    const pick = (k: Tab) => { setTab(k); paneTop.current?.scrollTo({ top: 0 }); };
    return (
      <>
        {createPortal(
          // The list pane, as WhatsApp lays out Settings: "← Admin overview", then one row per section.
          <div className="flex flex-col min-h-0 flex-1 animate-slide-in [--slide-from:-0.75rem]">
            <div className="flex items-center gap-5 px-4 h-[60px] shrink-0">
              {onBack && <button type="button" onClick={onBack} aria-label={t.back} title={t.back}
                className="w-9 h-9 -ms-1 shrink-0 rounded-full text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
                <Icon name="arrow-start" className="w-5 h-5" />
              </button>}
              <h1 className="min-w-0 flex-1 truncate text-panel font-semibold text-ink">{t.rowAdmin}</h1>
              <Badge tone="good">{t.admRoles[role]}</Badge>
            </div>
            <nav role="tablist" aria-orientation="vertical" aria-label={t.rowAdmin} className="flex-1 min-h-0 overflow-y-auto pb-2">
              {tabs.map(k => (
                <button key={k} role="tab" aria-selected={tab === k} onClick={() => pick(k)}
                  className={`wa-set-row relative ${tab === k ? '!bg-[var(--color-selected)] before:absolute before:inset-y-2 before:start-0 before:w-1 before:rounded-e-full before:bg-brand' : ''}`}>
                  <Icon name={TAB_ICON[k]} className={`w-6 h-6 shrink-0 ${tab === k ? 'text-green' : 'text-muted'}`} />
                  <span className={`min-w-0 flex-1 truncate text-title text-ink ${tab === k ? 'font-medium' : ''}`}>{t.admTabs[k]}</span>
                  {k === 'support' && openCases > 0 && <span className="text-caption font-bold min-w-5 h-5 px-1.5 rounded-full bg-[var(--color-green)] text-[var(--color-on-green,#111b21)] flex items-center justify-center">{openCases}</span>}
                </button>
              ))}
            </nav>
          </div>, navSlot)}
        <div ref={paneTop} className="h-full overflow-y-auto bg-paper animate-fade-in">
          <div className="sticky top-0 z-10 h-[60px] px-6 flex items-center gap-3 bg-[var(--color-rail)] border-b border-line">
            <Icon name="tools" className="w-5 h-5 text-muted shrink-0" />
            <p className="min-w-0 flex-1 truncate text-title text-ink"><span className="text-muted">{t.rowAdmin}</span><Icon name="chevron-end" className="inline w-4 h-4 mx-1.5 text-muted align-[-2px]" /><span className="font-medium">{t.admTabs[tab]}</span></p>
            <LangSwitch />
            {onSignOut && <button type="button" onClick={onSignOut} className="btn btn-ghost shrink-0 !h-9 !px-3 inline-flex items-center gap-1.5">{t.logout}</button>}
          </div>
          <div className="admin-pane w-full px-4 sm:px-6 py-6 space-y-5">{body}</div>
        </div>
      </>
    );
  }
  return (
    <div className="space-y-3">
      <header className="sticky top-0 z-20 -mx-5 xl:-mx-7 px-5 xl:px-7 h-16 flex items-center gap-2 sm:gap-3 bg-paper/95 backdrop-blur border-b border-line">
        <button onClick={onHome} aria-label={t.appName} className="shrink-0"><Wordmark name={t.appName} className="h-7 w-auto" /></button>
        <span className="h-6 w-px bg-line shrink-0" aria-hidden />
        <h2 className="min-w-0 flex-1 truncate text-header font-semibold !text-ink">{t.rowAdmin}</h2>
        <span className="hidden sm:inline-flex"><Badge tone="good">{t.admRoles[role]}</Badge></span>
        <LangSwitch />
        {onSignOut && <button type="button" onClick={onSignOut} className="btn btn-ghost shrink-0 !h-9 !px-3 inline-flex items-center gap-1.5">{t.logout}</button>}
        {onBack && (
          <button onClick={onBack} aria-label={t.back}
            className="shrink-0 h-9 px-2.5 sm:px-3 rounded-full border border-line text-preview text-muted inline-flex items-center gap-1.5
              hover:text-ink hover:bg-[var(--color-selected)] transition-colors duration-[var(--dur-instant)]">
            <Icon name="arrow-start" className="w-4 h-4" /><span className="hidden sm:inline">{t.back}</span>
          </button>
        )}
      </header>
      {/* The menu is a vertical list at the side (the start side: right in Arabic, left in English). On a phone it folds into one button above the page. */}
      <div className="md:flex md:items-start md:gap-6">
        <button className="md:hidden w-full flex items-center justify-between card px-4 py-2.5 text-body font-bold" aria-expanded={menuOpen} onClick={() => setMenuOpen(o => !o)}>
          <span className="flex items-center gap-2"><Icon name={TAB_ICON[tab]} className="w-4.5 h-4.5" />{t.admTabs[tab]}</span><span aria-hidden>{menuOpen ? '▴' : '▾'}</span>
        </button>
        <nav role="tablist" aria-orientation="vertical" className={`${menuOpen ? 'flex' : 'hidden'} md:flex flex-col gap-0.5 mt-2 md:mt-0 md:w-56 md:shrink-0 md:sticky md:top-20 md:self-start md:max-h-[calc(100dvh-6rem)] md:overflow-y-auto bg-card border border-line rounded-2xl p-2 md:bg-transparent md:border-0 md:rounded-none md:p-0`}>
          {tabs.map(k => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setMenuOpen(false); }}
              className={`text-start px-3 py-2.5 rounded-xl text-body flex items-center gap-2.5 transition-colors duration-[var(--dur-instant)]
                ${tab === k ? 'bg-green-soft text-on-soft font-medium' : 'text-muted hover:bg-[var(--color-selected)] hover:text-ink'}`}>
              <Icon name={TAB_ICON[k]} className="w-4.5 h-4.5 shrink-0" />
              <span className="flex-1 truncate">{t.admTabs[k]}</span>
              {k === 'support' && openCases > 0 && <span className="text-caption font-bold min-w-5 text-center rounded-full bg-gold/25 text-gold-dark px-1.5">{openCases}</span>}
            </button>
          ))}
        </nav>
        <div className="admin-pane flex-1 min-w-0 mt-4 md:mt-0 md:border-s md:border-line md:ps-6 space-y-5 pb-10">
      {body}
        </div>
      </div>
    </div>
  );
}
