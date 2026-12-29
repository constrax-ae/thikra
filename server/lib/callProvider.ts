// Which path a call's voice takes, and the STUN/TURN servers it needs (Voice Calling Migration V2.1).
//
// The voice goes straight between the two devices (WebRTC, DTLS-SRTP). When a direct path cannot be found (CGNAT, strict
// firewalls) it goes through Cloudflare's TURN relay, still encrypted end to end. Agora is the old path: it stays only
// while THIKRA_CALL_PROVIDER=agora, or by default while Agora's keys are set and Cloudflare's are not, so the switch is made
// by adding the Cloudflare keys (and can be undone by setting THIKRA_CALL_PROVIDER=agora).
//
// Settings (Node.js → Environment):
//   CLOUDFLARE_TURN_KEY_ID      the TURN key's id (Cloudflare dashboard → Realtime → TURN Server)
//   CLOUDFLARE_TURN_KEY_TOKEN   the TURN key's API token (a Secret: it never leaves the server)
//   THIKRA_TURN_TTL             how long a device's relay credentials last, seconds (default 4 h; 60 s .. 48 h)
//   THIKRA_ICE_RELAY_ONLY=1     every call goes through the relay, so neither side learns the other's IP address
//   THIKRA_CALL_PROVIDER        webrtc | agora (default: see above)
//   THIKRA_STUN_URLS, THIKRA_TURN_URLS + THIKRA_TURN_SECRET   a self-hosted STUN/TURN instead (coturn use-auth-secret)
import { createHmac } from 'node:crypto';
import { agoraConfigured } from './agora.ts';
import { count } from '../metrics.ts';

export type IceServer = { urls: string[]; username?: string; credential?: string };
export interface IceConfig { iceServers: IceServer[]; ttl: number; turn: boolean; relayOnly: boolean; iceTransportPolicy?: 'relay' }

const env = (k: string) => (process.env[k] ?? '').trim();
const list = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean);

export const cloudflareTurnConfigured = () => !!env('CLOUDFLARE_TURN_KEY_ID') && !!env('CLOUDFLARE_TURN_KEY_TOKEN');

/** 'webrtc' (direct, with the relay as fallback) or 'agora'. */
export function callProvider(): 'webrtc' | 'agora' {
  const set = env('THIKRA_CALL_PROVIDER').toLowerCase();
  if (set === 'webrtc') return 'webrtc';
  if (set === 'agora') return agoraConfigured() ? 'agora' : 'webrtc';
  return agoraConfigured() && !cloudflareTurnConfigured() ? 'agora' : 'webrtc';
}
/** One-to-one and group calls may use Agora right now. */
export const agoraForCalls = () => callProvider() === 'agora' && agoraConfigured();

const ttl = () => Math.min(172_800, Math.max(60, Number(env('THIKRA_TURN_TTL')) || 14_400));
const relayOnly = () => env('THIKRA_ICE_RELAY_ONLY') === '1';

/** STUN, plus a self-hosted TURN with short-lived credentials when one is set (the standard TURN REST scheme). */
export function staticIce(userId: number): IceConfig {
  const stun = list(env('THIKRA_STUN_URLS'));
  const out: IceServer[] = [{ urls: stun.length ? stun : ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443'] }];
  const turnUrls = list(env('THIKRA_TURN_URLS')), secret = env('THIKRA_TURN_SECRET');
  const life = ttl();
  if (turnUrls.length && secret) {
    const username = `${Math.floor(Date.now() / 1000) + life}:${userId}`;
    out.push({ urls: turnUrls, username, credential: createHmac('sha1', secret).update(username).digest('base64') });
  }
  const turn = out.length > 1;
  return { iceServers: out, ttl: life, turn, relayOnly: turn && relayOnly(), ...(turn && relayOnly() ? { iceTransportPolicy: 'relay' as const } : {}) };
}

/** Tests replace Cloudflare's endpoint. */
let fetchImpl: typeof fetch = (...a) => fetch(...a);
export function setTurnFetch(f: typeof fetch | null) { fetchImpl = f ?? ((...a) => fetch(...a)); }

const isServer = (x: unknown): x is IceServer => !!x && typeof x === 'object' && Array.isArray((x as IceServer).urls)
  && (x as IceServer).urls.every(u => typeof u === 'string' && /^(stun|turns?):/.test(u));

/**
 * The servers a device needs before it opens a call: Cloudflare's STUN and TURN (credentials made for this request and
 * valid for THIKRA_TURN_TTL), or the static set when Cloudflare is not configured or does not answer within 5 s.
 * Cloudflare's own token is only sent to Cloudflare; the device gets a username and password that expire.
 */
export async function iceFor(userId: number): Promise<IceConfig> {
  if (!cloudflareTurnConfigured()) return staticIce(userId);
  const life = ttl();
  try {
    const r = await fetchImpl(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env('CLOUDFLARE_TURN_KEY_ID'))}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { authorization: `Bearer ${env('CLOUDFLARE_TURN_KEY_TOKEN')}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ttl: life }),
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) throw new Error(`cloudflare turn ${r.status}`);
    const j = await r.json() as { iceServers?: unknown };
    const raw = Array.isArray(j.iceServers) ? j.iceServers : j.iceServers ? [j.iceServers] : [];
    const servers = raw.filter(isServer).map(s => ({ urls: s.urls, ...(s.username ? { username: String(s.username), credential: String(s.credential ?? '') } : {}) }));
    const turn = servers.some(s => s.urls.some(u => u.startsWith('turn')) && s.username);
    if (!turn) throw new Error('cloudflare turn: no relay in the answer');
    count('turn_credentials_ok');
    return { iceServers: servers, ttl: life, turn: true, relayOnly: relayOnly(), ...(relayOnly() ? { iceTransportPolicy: 'relay' as const } : {}) };
  } catch (e) {
    count('turn_credentials_failed');
    console.warn('[turn] Cloudflare credentials failed; calls use STUN only this time:', (e as Error)?.message ?? e);
    const s = staticIce(userId);
    // Relay-only means no device ever learns the other's address: without a relay the call fails rather than going direct.
    return relayOnly() ? { ...s, relayOnly: true, iceTransportPolicy: 'relay' as const } : s;
  }
}
