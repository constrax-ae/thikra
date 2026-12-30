// How calls connect, for the owner (Voice Calling Migration V2.1, monitoring and cost control). Each device reports its
// side of a call once, at the end (POST /api/calls/report, from WebRTC getStats()); the admin Ops page reads the totals:
// direct vs relayed, success, set-up time, quality, reconnections, relay traffic and its cost, against what Agora would cost.
import { all, run } from '../db.ts';
import { callProvider } from './callProvider.ts';

const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(v, max) : null);
const pick = <T extends string>(v: unknown, ok: readonly T[]): T | null => (ok.includes(v as T) ? (v as T) : null);

// The calls each person took part in, for the last day: a report is only taken for one of them (in memory; a report for a
// call from before a restart of the server is dropped, which only loses a figure).
const seen = new Map<string, { users: Set<number>; at: number }>();
export function rememberCall(id: string, users: number[]) {
  const now = Date.now();
  const e = seen.get(id) ?? { users: new Set<number>(), at: now };
  for (const u of users) e.users.add(u);
  e.at = now; seen.set(id, e);
  if (seen.size > 5000) for (const [k, v] of seen) if (now - v.at > 86_400_000) seen.delete(k);
}
export function resetSeenCalls() { seen.clear(); }

/** One device's report of one call. Returns false when it is not a report. */
export function saveCallReport(userId: number, b: Record<string, unknown>): boolean {
  const call = typeof b.call === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(b.call) ? b.call : null;
  if (!call || !seen.get(call)?.users.has(userId)) return false;
  const path = pick(b.path, ['direct', 'relay', 'agora', 'none'] as const);
  const outcome = pick(b.outcome, ['ok', 'failed', 'dropped'] as const);
  const platform = pick(b.platform, ['web', 'ios', 'android'] as const);
  if (!call || !path || !outcome || !platform) return false;
  const int = (v: unknown, max: number) => { const n = num(v, max); return n === null ? null : Math.round(n); };
  const secs = int(b.secs, 86_400) ?? 0;
  // Voice through the relay is about 12 kB a second; 64 kB a second for every second of the call is far above it.
  const relayMax = Math.max(1, secs) * 64_000;
  run(`INSERT INTO call_quality (call_id, user_id, grp, platform, provider, path, proto, outcome, setup_ms, secs, rtt_ms, jitter_ms, loss_pct, relay_bytes, reconnects, reconnects_ok)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (call_id, user_id) DO UPDATE SET   -- left a group call and joined again: the later stretch is added, not dropped
         secs = MIN(86400, call_quality.secs + excluded.secs), relay_bytes = MIN(5529600000, call_quality.relay_bytes + excluded.relay_bytes),
         reconnects = MIN(1000, call_quality.reconnects + excluded.reconnects), reconnects_ok = MIN(1000, call_quality.reconnects_ok + excluded.reconnects_ok),
         path = CASE WHEN call_quality.path = 'none' THEN excluded.path ELSE call_quality.path END,
         outcome = CASE WHEN call_quality.outcome = 'ok' THEN 'ok' ELSE excluded.outcome END
       WHERE excluded.grp = 1   -- a one-to-one call is reported once; a repeat of it is not counted twice`,
    call, userId, b.group === true ? 1 : 0, platform, path === 'agora' ? 'agora' : callProvider(), path, pick(b.proto, ['udp', 'tcp', 'tls'] as const), outcome,
    int(b.setupMs, 600_000), secs, int(b.rttMs, 60_000), int(b.jitterMs, 60_000), num(b.lossPct, 100),
    int(b.relayBytes, relayMax) ?? 0, int(b.reconnects, 1000) ?? 0, int(b.reconnectsOk, 1000) ?? 0);
  return true;
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);

/** Totals for the last `days` days. */
export function callQualitySummary(days = 30) {
  const since = `-${Math.max(1, Math.min(365, Math.round(days)))} days`;
  const rows = all(`SELECT call_id, path, proto, outcome, setup_ms, secs, rtt_ms, jitter_ms, loss_pct, relay_bytes, reconnects, reconnects_ok
    FROM call_quality WHERE at >= datetime('now', ?)`, since) as Array<Record<string, any>>;
  const connected = rows.filter(r => r.outcome !== 'failed');
  const direct = connected.filter(r => r.path === 'direct').length, relay = connected.filter(r => r.path === 'relay').length;
  const setups = rows.map(r => r.setup_ms).filter((n): n is number => typeof n === 'number').sort((a, b) => a - b);
  const p95 = setups.length ? setups[Math.min(setups.length - 1, Math.ceil(setups.length * 0.95) - 1)] : null;
  const avg = (k: string) => { const v = connected.map(r => r[k]).filter((n): n is number => typeof n === 'number'); return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null; };
  const participantMinutes = rows.reduce((a, r) => a + (r.secs ?? 0), 0) / 60;
  const longest = new Map<string, number>();
  for (const r of rows) longest.set(r.call_id, Math.max(longest.get(r.call_id) ?? 0, r.secs ?? 0));
  const relayGB = rows.reduce((a, r) => a + (r.relay_bytes ?? 0), 0) / 1e9;
  const turnUsdPerGB = Number(process.env.THIKRA_TURN_USD_PER_GB) || 0.05;
  const agoraUsdPer1000 = Number(process.env.THIKRA_AGORA_USD_PER_1000_MIN) || 0.99;
  const reconnects = rows.reduce((a, r) => a + (r.reconnects ?? 0), 0), reconnectsOk = rows.reduce((a, r) => a + (r.reconnects_ok ?? 0), 0);
  const turnUSD = Math.round(relayGB * turnUsdPerGB * 100) / 100, agoraUSD = Math.round((participantMinutes / 1000) * agoraUsdPer1000 * 100) / 100;
  return {
    days, provider: callProvider(),
    calls: longest.size, reports: rows.length,
    minutes: Math.round([...longest.values()].reduce((a, b) => a + b, 0) / 60),
    successPct: pct(connected.length, rows.length),
    failed: rows.length - connected.length, dropped: rows.filter(r => r.outcome === 'dropped').length,
    directPct: pct(direct, connected.length), relayPct: pct(relay, connected.length),
    relayByProto: { udp: connected.filter(r => r.path === 'relay' && r.proto === 'udp').length, tcp: connected.filter(r => r.path === 'relay' && r.proto === 'tcp').length, tls: connected.filter(r => r.path === 'relay' && r.proto === 'tls').length },
    setupP95Ms: p95, rttMs: avg('rtt_ms'), jitterMs: avg('jitter_ms'), lossPct: avg('loss_pct'),
    reconnects, reconnectPct: pct(reconnectsOk, reconnects),
    relayGB: Math.round(relayGB * 1000) / 1000,
    turnUSD, agoraUSD, savedUSD: Math.round((agoraUSD - turnUSD) * 100) / 100,
  };
}
