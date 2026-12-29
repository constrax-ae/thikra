// What every WebRTC call on the phone shares, one-to-one (calls.tsx) and group (groupCalls.tsx): the STUN/TURN servers the
// server hands out for each call, the voice settings written into the offer and answer, the numbers read from the
// connection while it is up, and the report sent when the call is over (server/lib/callProvider.ts, callQuality.ts).
// The voice goes straight between the phones; through Cloudflare's relay only when no direct path is found.

import { Platform } from 'react-native';
import { api } from './api';

type RN = typeof import('react-native-webrtc');
let lib: RN | null = null;
try { lib = require('react-native-webrtc') as RN; } catch { lib = null; }
/** The native WebRTC module, or null on an app build made before it was added. */
export const webrtc = lib;
export type PC = InstanceType<RN['RTCPeerConnection']>;
export type Stream = InstanceType<RN['MediaStream']>;

// ---- the servers a call needs ------------------------------------------------------------------------------------------
export interface IceConfig {
  iceServers: Array<{ urls: string[]; username?: string; credential?: string }>;
  /** How long the relay's username and password last, in seconds. */ ttl?: number;
  turn?: boolean; relayOnly?: boolean; iceTransportPolicy?: 'relay'; provider?: 'webrtc' | 'agora';
}
/** Asked for again for every call: the relay's credentials are made for one request and expire. */
export const fetchIce = (): Promise<IceConfig | null> => api<IceConfig>('/calls/ice').catch(() => null);
/** What RTCPeerConnection is given: the servers, and "relay only" when the server asks for it (neither side sees the other's address). */
export const pcConfig = (c: IceConfig) => ({ iceServers: c.iceServers, ...(c.iceTransportPolicy ? { iceTransportPolicy: c.iceTransportPolicy } : {}) });
/**
 * A call longer than the credentials' life: fresh ones are fetched shortly before they run out and given to the open
 * connections, so a reconnection late in a long call can still reach the relay. Returns the function that stops it.
 */
export function keepIceFresh(pcs: () => PC[], ttl: number | undefined): () => void {
  const every = Math.max(60, (ttl && ttl > 0 ? ttl : 14_400) - 120) * 1000;
  const id = setInterval(() => {
    void fetchIce().then(c => {
      if (!c) return;
      for (const p of pcs()) { try { (p as any).setConfiguration?.(pcConfig(c)); } catch { /* closed meanwhile */ } }
    });
  }, every);
  return () => clearInterval(id);
}

// ---- the voice -----------------------------------------------------------------------------------------------------------
/** The microphone, with the phone's echo cancelling, noise suppression and automatic gain left on. Sound only: no camera. */
export async function openMic(): Promise<Stream | null> {
  if (!lib) return null;
  try {
    return await lib.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } as never, video: false }) as Stream;
  } catch { return null; }
}
const OPUS: Record<string, string> = { useinbandfec: '1', usedtx: '1', stereo: '0', 'sprop-stereo': '0', maxaveragebitrate: '32000' };
/**
 * Opus set up for speech before the description is applied: one channel, about 32 kbit/s, lost packets repaired from the
 * next one (in-band FEC), and nothing sent during silence (DTX). An SDP without Opus is returned as it came.
 */
export function voiceSdp(sdp: string | undefined | null): string {
  const s = sdp ?? '';
  const pt = /a=rtpmap:(\d+) opus\/48000/i.exec(s)?.[1];
  if (!pt) return s;
  const nl = s.includes('\r\n') ? '\r\n' : '\n';
  const lines = s.split(/\r?\n/);
  const merge = (old: string) => {
    const kv = new Map<string, string>();
    for (const part of old.split(';')) { const [k, v] = part.trim().split('='); if (k) kv.set(k, v ?? ''); }
    for (const [k, v] of Object.entries(OPUS)) kv.set(k, v);
    return [...kv].map(([k, v]) => (v === '' ? k : `${k}=${v}`)).join(';');
  };
  const at = lines.findIndex(l => l.startsWith(`a=fmtp:${pt} `));
  if (at >= 0) lines[at] = `a=fmtp:${pt} ${merge(lines[at]!.slice(`a=fmtp:${pt} `.length))}`;
  else {
    const map = lines.findIndex(l => new RegExp(`^a=rtpmap:${pt} opus/48000`, 'i').test(l));
    lines.splice(map + 1, 0, `a=fmtp:${pt} ${merge('')}`);
  }
  return lines.join(nl);
}

// ---- what the connection says about itself -------------------------------------------------------------------------------
export interface Sample {
  /** Straight between the phones, or through the relay. */ path: 'direct' | 'relay';
  /** How the relay is reached (udp, tcp, or tcp inside TLS); for a direct path, the path's own protocol. */ proto: 'udp' | 'tcp' | 'tls' | null;
  rttMs: number | null; jitterMs: number | null; lossPct: number | null;
  /** The pair of addresses in use, and the bytes that went over it. */ pair: string; bytes: number;
  /** How loud the other side is right now (0..1), for the "talking" ring. */ level: number;
}
/** Read the connection's numbers now. Null while no path is chosen yet, or once it is closed. */
export async function readStats(pc: PC | null | undefined): Promise<Sample | null> {
  if (!pc) return null;
  try {
    const report: any = await (pc as any).getStats();
    const all: any[] = [];
    report.forEach((s: any) => all.push(s));
    const byId = new Map(all.map(s => [s.id, s]));
    const transport = all.find(s => s.type === 'transport' && s.selectedCandidatePairId);
    const pair = (transport && byId.get(transport.selectedCandidatePairId))
      ?? all.find(s => s.type === 'candidate-pair' && (s.selected === true || (s.nominated && s.state === 'succeeded')));
    if (!pair) return null;
    const loc = byId.get(pair.localCandidateId), rem = byId.get(pair.remoteCandidateId);
    const relay = loc?.candidateType === 'relay' || rem?.candidateType === 'relay';
    const raw = String((loc?.candidateType === 'relay' && loc?.relayProtocol) || loc?.protocol || '').toLowerCase();
    const proto = raw === 'udp' || raw === 'tcp' || raw === 'tls' ? raw : null;
    const inb = all.find(s => s.type === 'inbound-rtp' && (s.kind ?? s.mediaType) === 'audio');
    const remIn = all.find(s => s.type === 'remote-inbound-rtp' && (s.kind ?? s.mediaType) === 'audio');
    const rtt = typeof pair.currentRoundTripTime === 'number' ? pair.currentRoundTripTime : typeof remIn?.roundTripTime === 'number' ? remIn.roundTripTime : null;
    const lost = Number(inb?.packetsLost ?? 0), got = Number(inb?.packetsReceived ?? 0);
    return {
      path: relay ? 'relay' : 'direct', proto,
      rttMs: rtt === null ? null : Math.round(rtt * 1000),
      jitterMs: typeof inb?.jitter === 'number' ? Math.round(inb.jitter * 1000) : null,
      lossPct: got + lost > 0 ? Math.round((Math.max(0, lost) / (got + lost)) * 1000) / 10 : null,
      pair: String(pair.id ?? ''), bytes: Number(pair.bytesSent ?? 0) + Number(pair.bytesReceived ?? 0),
      level: typeof inb?.audioLevel === 'number' ? inb.audioLevel : 0,
    };
  } catch { return null; }
}

/** One call's numbers, kept while it runs (the connection can be gone by the time the call ends). */
export interface Meter {
  /** When the answer was sent or received, and when the voice path came up. */ answeredAt: number; connectedAt: number;
  reconnects: number; reconnectsOk: number;
  last: Sample | null;
  /** Bytes that went through the relay, by address pair (a reconnection can choose another pair). */ relay: Map<string, number>;
}
export const newMeter = (): Meter => ({ answeredAt: 0, connectedAt: 0, reconnects: 0, reconnectsOk: 0, last: null, relay: new Map() });
/** Take a reading into the meter. Returns it (null when there was none). */
export async function measure(m: Meter, pc: PC | null | undefined, key = ''): Promise<Sample | null> {
  const s = await readStats(pc);
  if (!s) return null;
  m.last = s;
  if (s.path === 'relay') m.relay.set(key + s.pair, s.bytes);
  return s;
}

/**
 * Tell the server how this call went on this phone (once, at the end): direct or relayed, how long it took to come up,
 * the quality, the bytes through the relay, and the reconnections. It is for the owner's cost and quality page; a report
 * that does not arrive changes nothing for the people in the call.
 */
export function reportCall(o: { call: string; group: boolean; meter: Meter; agora?: boolean; secs: number; outcome: 'ok' | 'failed' | 'dropped' }) {
  const m = o.meter, s = m.last;
  const up = m.connectedAt > 0;
  const body = {
    call: o.call, group: o.group, platform: Platform.OS === 'android' ? 'android' : 'ios',
    path: o.agora ? 'agora' : up && s ? s.path : up ? 'direct' : 'none',
    ...(s?.proto && !o.agora ? { proto: s.proto } : {}),
    outcome: o.outcome,
    ...(up && m.answeredAt ? { setupMs: Math.max(0, m.connectedAt - m.answeredAt) } : {}),
    secs: Math.max(0, Math.round(o.secs)),
    ...(s?.rttMs != null ? { rttMs: s.rttMs } : {}), ...(s?.jitterMs != null ? { jitterMs: s.jitterMs } : {}), ...(s?.lossPct != null ? { lossPct: s.lossPct } : {}),
    relayBytes: [...m.relay.values()].reduce((a, b) => a + b, 0),
    reconnects: m.reconnects, reconnectsOk: m.reconnectsOk,
  };
  if (__DEV__) console.log('[call] report', JSON.stringify(body));
  void api('/calls/report', { body }).catch(() => { /* the call is over either way */ });
}
