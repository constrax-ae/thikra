// Voice calls (trial): the parts of the call screen that are plain logic, so they can be tested without a browser.
// The rest (the peer connection, the sheet) is in CallUi.tsx. Design: docs/superpowers/specs/2026-11-19-calls-design.md.

/**
 * Whether a call can be STARTED from the app. Voice calls were left out at first (UI-02); the 18 Dec 2026
 * requirements (TAM-08) bring 1:1 voice calls back, so the header has its call button. No video, ever.
 */
export const CALLS_IN_UI = true;

/** The DTLS fingerprint of an SDP (the first `a=fingerprint:` line), upper case, or null. */
export function fingerprintOf(sdp: string): string | null {
  // More than one DIFFERENT fingerprint in one SDP is refused: a decoy first line would make both codes match while the browser uses another key.
  const all = new Set([...sdp.matchAll(/^a=fingerprint:\S+\s+([0-9A-Fa-f:]+)/gm)].map(m => m[1].toUpperCase()));
  return all.size === 1 ? [...all][0] : null;
}

/**
 * A short code both people read aloud. Both phones hash the two DTLS fingerprints (sorted, so the order does not matter) and show 15 digits.
 * If the codes differ, someone in the middle changed a key. Null when an SDP carries no fingerprint.
 */
export async function safetyCode(sdpA: string, sdpB: string): Promise<string | null> {
  const a = fingerprintOf(sdpA), b = fingerprintOf(sdpB);
  if (!a || !b) return null;
  const data = new TextEncoder().encode(`tamtim-call-v1|${[a, b].sort().join('|')}`);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  let n = 0n;
  for (let i = 0; i < 7; i++) n = (n << 8n) | BigInt(h[i]);      // 56 bits
  const digits = (n % 10n ** 15n).toString().padStart(15, '0');   // 15 digits, about 49.8 bits
  return `${digits.slice(0, 5)} ${digits.slice(5, 10)} ${digits.slice(10)}`;
}

export type Quality = 'good' | 'weak' | 'bad';
export function gradeQuality(s: { rttMs: number | null; lossPct: number | null }): Quality | null {
  const { rttMs, lossPct } = s;
  if (rttMs === null && lossPct === null) return null;
  if ((rttMs ?? 0) > 400 || (lossPct ?? 0) > 10) return 'bad';
  if ((rttMs ?? 0) > 200 || (lossPct ?? 0) > 3) return 'weak';
  return 'good';
}

export interface StatsMark { lost: number; got: number }
/** Round trip (ms) from the active candidate pair, else the remote report; loss (%) over what arrived since `prev`. */
export function readQuality(report: Iterable<any>, prev: StatsMark | null): { rttMs: number | null; lossPct: number | null; next: StatsMark | null } {
  let pair: number | null = null, remote: number | null = null, lost = 0, got = 0, seen = false;
  for (const r of report) {
    if (r.type === 'candidate-pair' && (r.nominated || r.selected) && r.state === 'succeeded' && typeof r.currentRoundTripTime === 'number') pair = r.currentRoundTripTime;
    else if (r.type === 'remote-inbound-rtp' && r.kind === 'audio' && typeof r.roundTripTime === 'number') remote = r.roundTripTime;
    else if (r.type === 'inbound-rtp' && r.kind === 'audio') { seen = true; lost += r.packetsLost ?? 0; got += r.packetsReceived ?? 0; }
  }
  const rtt = pair ?? remote;
  const next = seen ? { lost, got } : prev;
  let lossPct: number | null = null;
  if (seen) {
    const dl = lost - (prev?.lost ?? 0), dg = got - (prev?.got ?? 0);
    if (dl + dg > 0) lossPct = Math.max(0, Math.round((dl / (dl + dg)) * 100));
  }
  return { rttMs: rtt === null ? null : Math.round(rtt * 1000), lossPct, next };
}

export const clock = (secs: number) => {
  const s = Math.max(0, Math.floor(secs)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
};

/** Which text explains how a call ended (a key of t.calls). */
export function endKey(reason: string): string {
  switch (reason) {
    case 'declined': return 'declined';
    case 'timeout': return 'noAnswer';
    case 'busy': return 'busy';
    case 'offline': return 'offline';
    case 'lost': return 'lost';
    case 'failed': return 'failed';
    case 'blocked': return 'blocked';
    case 'frozen': return 'frozen';
    case 'maintenance': return 'maintenance';
    case 'in_call': return 'inCall';
    case 'rate_limited': return 'rateLimited';
    case 'not_allowed': case 'bad_request': return 'notAllowed';
    default: return 'ended';
  }
}

/**
 * The voice settings for Opus (Voice Calling Migration V2.1): mono, in-band forward error correction (a lost packet is
 * rebuilt from the next), DTX (nearly nothing is sent while nobody speaks) and a bitrate cap made for speech; the codec
 * still adapts below it on a weak network. Written into the opus a=fmtp line of a description we make, before it is set and
 * sent: the other side then sends that way too. A description without opus is left as it is.
 */
/**
 * The microphone, with a time limit: a browser or system that never answers (a stuck device, a prompt that was hidden)
 * would otherwise leave the call on "Connecting the sound…" for ever. A minute while the person is being asked, 10 s
 * when permission was already given. A stream that comes after the limit is stopped at once.
 */
export async function micWithin(constraints: MediaStreamConstraints, asking: boolean): Promise<MediaStream> {
  const ms = asking ? 60_000 : 10_000;
  let late = false, timer: ReturnType<typeof setTimeout> | undefined;
  const got = navigator.mediaDevices.getUserMedia(constraints).then(s => { if (late) { s.getTracks().forEach(x => x.stop()); } return s; });
  const limit = new Promise<never>((_, no) => { timer = setTimeout(() => { late = true; no(Object.assign(new Error('the microphone did not answer'), { name: 'TimeoutError' })); }, ms); });
  try { return await Promise.race([got, limit]); } finally { clearTimeout(timer); }
}

export function voiceSdp(sdp: string): string {
  const pt = /^a=rtpmap:(\d+) opus\/48000/im.exec(sdp)?.[1];
  if (!pt) return sdp;
  const want: Record<string, string> = { useinbandfec: '1', usedtx: '1', stereo: '0', 'sprop-stereo': '0', maxaveragebitrate: '32000' };
  const line = new RegExp(`^a=fmtp:${pt} (.*)$`, 'm');
  const m = line.exec(sdp);
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n';
  if (!m) return sdp.replace(new RegExp(`^(a=rtpmap:${pt} opus/48000[^\\r\\n]*)`, 'm'), `$1${eol}a=fmtp:${pt} ${Object.entries(want).map(([k, v]) => `${k}=${v}`).join(';')}`);
  const params = new Map(m[1].trim().split(';').filter(Boolean).map(p => { const i = p.indexOf('='); return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as [string, string]; }));
  for (const [k, v] of Object.entries(want)) params.set(k, v);
  return sdp.replace(line, `a=fmtp:${pt} ${[...params].map(([k, v]) => `${k}=${v}`).join(';')}`);
}

export interface CallPath { path: 'direct' | 'relay' | 'none'; proto?: 'udp' | 'tcp' | 'tls'; relayBytes: number; rttMs: number | null; jitterMs: number | null; lossPct: number | null }
/** How the call's media goes right now, from getStats(): straight between the devices or through the TURN relay (and how). */
export function readPath(report: Iterable<any>): CallPath {
  const all = [...report];
  const byId = new Map(all.map(r => [r.id, r]));
  const transport = all.find(r => r.type === 'transport' && r.selectedCandidatePairId);
  const pair = (transport && byId.get(transport.selectedCandidatePairId)) ?? all.find(r => r.type === 'candidate-pair' && (r.selected || r.nominated) && r.state === 'succeeded');
  let lost = 0, got = 0, jitter: number | null = null;
  for (const r of all) if (r.type === 'inbound-rtp' && r.kind === 'audio') { lost += r.packetsLost ?? 0; got += r.packetsReceived ?? 0; if (typeof r.jitter === 'number') jitter = r.jitter; }
  const lossPct = lost + got > 0 ? Math.round((lost / (lost + got)) * 1000) / 10 : null;
  if (!pair) return { path: 'none', relayBytes: 0, rttMs: null, jitterMs: jitter === null ? null : Math.round(jitter * 1000), lossPct };
  const local = byId.get(pair.localCandidateId), remote = byId.get(pair.remoteCandidateId);
  const relayed = local?.candidateType === 'relay' || remote?.candidateType === 'relay';
  const rp = String(local?.relayProtocol ?? '').toLowerCase();
  const proto = relayed ? (rp === 'tls' ? 'tls' : rp === 'tcp' ? 'tcp' : rp === 'udp' ? 'udp' : undefined) : undefined;
  return {
    path: relayed ? 'relay' : 'direct', ...(proto ? { proto } : {}),
    relayBytes: relayed ? (pair.bytesSent ?? 0) + (pair.bytesReceived ?? 0) : 0,
    rttMs: typeof pair.currentRoundTripTime === 'number' ? Math.round(pair.currentRoundTripTime * 1000) : null,
    jitterMs: jitter === null ? null : Math.round(jitter * 1000), lossPct,
  };
}
