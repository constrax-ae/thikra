// Apple Push Notification service (APNs), spoken to directly: no third party between this server and Apple.
// The server signs a short token with the team's push key (the .p8 from the Apple Developer account, Keys) and sends each
// notification over HTTP/2 to Apple. Settings (Plesk → Node.js → Environment; the key as a Secret):
//   THIKRA_APNS_KEY_ID    the key's 10-character id (shown next to the key in the developer account)
//   THIKRA_APNS_TEAM_ID   the team's 10-character id (Membership details)
//   THIKRA_APNS_KEY       the .p8 file's text (-----BEGIN PRIVATE KEY----- …); "\n" written as two characters is accepted
//   THIKRA_APNS_KEY_FILE  …or the path of the .p8 file instead
//   THIKRA_APNS_TOPIC     the app's bundle id (default family.tamtim.app)
// A phone tells the server which of Apple's two services its token belongs to: 'production' (TestFlight, the App Store) or
// 'sandbox' (a development build). If Apple says a token is not one of its own there, the other service is tried once and the
// right one is remembered (a release build installed straight from Xcode is a 'sandbox' phone that looks like production).

import { connect, type ClientHttp2Session } from 'node:http2';
import { createPrivateKey, createSign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';

export type ApnsEnv = 'production' | 'sandbox';
export interface ApnsMessage { title: string; body: string; threadId: string; data: Record<string, unknown>; collapseId?: string;
  /** The number for the app icon: everything still unread, not an increment. */ badge?: number;
  /** 'message': the app's Reply / Mark as read actions. `mutable`: the notification extension may redraw it (sender photo). */
  category?: string; mutable?: boolean }
/** What Apple said about one notification. */
export type ApnsResult = { ok: true } | { ok: false; status: number; reason: string };

const HOST: Record<ApnsEnv, string> = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' };

interface Config { keyId: string; teamId: string; key: KeyObject; topic: string }
/**
 * The .p8 key as Apple gives it, however a hosting panel stored it: a one-line field turns its line breaks into spaces or a
 * literal "\\n", and some keep only the base64 body. The body is taken out and the PEM rebuilt with proper 64-character lines.
 */
export function normalPem(raw: string): string {
  const body = raw.replace(/\\n/g, '\n').replace(/-----(BEGIN|END) [A-Z ]*PRIVATE KEY-----/g, '').replace(/[^A-Za-z0-9+/=]/g, '');
  return `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g)?.join('\n') ?? ''}\n-----END PRIVATE KEY-----\n`;
}
let config: Config | null | undefined;
/** The settings, read once. Null when push to iPhones is not set up on this server. */
export function apnsConfig(): Config | null {
  if (config !== undefined) return config;
  const keyId = process.env.THIKRA_APNS_KEY_ID?.trim(), teamId = process.env.THIKRA_APNS_TEAM_ID?.trim();
  let pem = process.env.THIKRA_APNS_KEY?.trim();
  if (!pem && process.env.THIKRA_APNS_KEY_FILE) { try { pem = readFileSync(process.env.THIKRA_APNS_KEY_FILE, 'utf8'); } catch { pem = undefined; } }
  if (!keyId || !teamId || !pem) return (config = null);
  try {
    const key = createPrivateKey(normalPem(pem));
    return (config = { keyId, teamId, key, topic: process.env.THIKRA_APNS_TOPIC?.trim() || 'family.tamtim.app' });
  } catch (e) {
    console.error('[apns] the push key could not be read:', (e as Error).message);
    return (config = null);
  }
}
/** Tests: forget the settings so they are read again. */
export const resetApnsConfig = () => { config = undefined; jwt = null; };

// Apple wants the signed token refreshed between 20 and 60 minutes; 50 it is.
let jwt: { value: string; at: number } | null = null;
const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');
export function apnsToken(c: Config, now = Date.now()): string {
  if (jwt && now - jwt.at < 50 * 60_000) return jwt.value;
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: c.keyId }));
  const claims = b64url(JSON.stringify({ iss: c.teamId, iat: Math.floor(now / 1000) }));
  const sig = createSign('sha256').update(`${head}.${claims}`).sign({ key: c.key, dsaEncoding: 'ieee-p1363' });
  jwt = { value: `${head}.${claims}.${b64url(sig)}`, at: now };
  return jwt.value;
}

/** The notification as Apple wants it. Custom data goes under "body": that is where the app's notification library reads it. */
export function apnsPayload(m: ApnsMessage): string {
  // `badge` is the whole unread count, not an increment, so a phone that missed a notification still lands on the
  // right number. Left out when the server did not work one out.
  return JSON.stringify({ aps: { alert: { title: m.title, body: m.body }, sound: 'default', 'thread-id': m.threadId, ...(m.badge !== undefined ? { badge: m.badge } : {}),
    ...(m.category ? { category: m.category } : {}), ...(m.mutable ? { 'mutable-content': 1 } : {}) }, body: m.data });
}

const sessions = new Map<ApnsEnv, ClientHttp2Session>();
function session(env: ApnsEnv): ClientHttp2Session {
  const s = sessions.get(env);
  if (s && !s.closed && !s.destroyed) return s;
  const fresh = connect(HOST[env]);
  fresh.on('error', () => { sessions.delete(env); });
  fresh.on('close', () => { if (sessions.get(env) === fresh) sessions.delete(env); });
  fresh.setTimeout(5 * 60_000, () => fresh.close());   // an idle connection is let go; the next notification opens a new one
  sessions.set(env, fresh);
  return fresh;
}

export type ApnsSend = (env: ApnsEnv, token: string, m: ApnsMessage) => Promise<ApnsResult>;
const sendOnce: ApnsSend = (env, token, m) => new Promise((resolve, reject) => {
  const c = apnsConfig();
  if (!c) { reject(new Error('apns_not_configured')); return; }
  let req;
  try {
    req = session(env).request({
      ':method': 'POST', ':path': `/3/device/${token}`,
      authorization: `bearer ${apnsToken(c)}`, 'apns-topic': c.topic, 'apns-push-type': 'alert', 'apns-priority': '10',
      'apns-expiration': String(Math.floor(Date.now() / 1000) + 24 * 3600),
      ...(m.collapseId ? { 'apns-collapse-id': m.collapseId.slice(0, 64) } : {}),
      'content-type': 'application/json',
    });
  } catch (e) { sessions.delete(env); reject(e); return; }
  let status = 0, text = '';
  req.setTimeout(15_000, () => { req.close(); reject(new Error('apns_timeout')); });
  req.on('response', h => { status = Number(h[':status']); });
  req.setEncoding('utf8');
  req.on('data', d => { text += d; });
  req.on('end', () => {
    if (status === 200) { resolve({ ok: true }); return; }
    let reason = '';
    try { reason = String(JSON.parse(text).reason ?? ''); } catch { /* no body */ }
    resolve({ ok: false, status, reason: reason || `status_${status}` });
  });
  req.on('error', reject);
  req.end(apnsPayload(m));
});
let send: ApnsSend = sendOnce;
/** Tests replace Apple with a fake. */
export const setApnsSend = (s: ApnsSend | null) => { send = s ?? sendOnce; };

/** Apple's answers that mean this token will never work again (the app was removed, or the token is not a token). */
export const isDeadToken = (r: ApnsResult) => !r.ok && (r.status === 410 || r.reason === 'Unregistered' || r.reason === 'BadDeviceToken' || r.reason === 'DeviceTokenNotForTopic');

/**
 * Send one notification. Returns the service it went through (possibly the other one), or 'gone' when Apple says the token is
 * dead on both. Any other failure (no settings, Apple down, a bad key) throws.
 */
export async function apnsSend(env: ApnsEnv, token: string, m: ApnsMessage): Promise<ApnsEnv | 'gone'> {
  const first = await send(env, token, m);
  if (first.ok) return env;
  if (first.reason === 'BadDeviceToken') {
    const other: ApnsEnv = env === 'production' ? 'sandbox' : 'production';
    const second = await send(other, token, m);
    if (second.ok) return other;
    if (isDeadToken(second)) return 'gone';
    throw new Error(`apns_${second.status}_${second.reason}`);
  }
  if (isDeadToken(first)) return 'gone';
  throw new Error(`apns_${first.status}_${first.reason}`);
}

// ---- VoIP pushes (Apple PushKit), for calls -----------------------------------------------------------------------------
// A VoIP push wakes the app even when it is closed; the app must then show the call through CallKit at once. Topic is the
// bundle id with ".voip", push type "voip"; never stored by Apple for later (a call that rang a minute ago is no call).
export type ApnsVoipSend = (env: ApnsEnv, token: string, payload: Record<string, unknown>) => Promise<ApnsResult>;
const voipOnce: ApnsVoipSend = (env, token, payload) => new Promise((resolve, reject) => {
  const c = apnsConfig();
  if (!c) { reject(new Error('apns_not_configured')); return; }
  let req;
  try {
    req = session(env).request({
      ':method': 'POST', ':path': `/3/device/${token}`,
      authorization: `bearer ${apnsToken(c)}`, 'apns-topic': `${c.topic}.voip`, 'apns-push-type': 'voip', 'apns-priority': '10',
      'apns-expiration': '0', 'content-type': 'application/json',
    });
  } catch (e) { sessions.delete(env); reject(e); return; }
  let status = 0, text = '';
  req.setTimeout(15_000, () => { req.close(); reject(new Error('apns_timeout')); });
  req.on('response', h => { status = Number(h[':status']); });
  req.setEncoding('utf8');
  req.on('data', d => { text += d; });
  req.on('end', () => {
    if (status === 200) { resolve({ ok: true }); return; }
    let reason = '';
    try { reason = String(JSON.parse(text).reason ?? ''); } catch { /* no body */ }
    resolve({ ok: false, status, reason: reason || `status_${status}` });
  });
  req.on('error', reject);
  req.end(JSON.stringify({ aps: {}, ...payload }));
});
let voipSend: ApnsVoipSend = voipOnce;
/** Tests replace Apple with a fake. */
export const setApnsVoipSend = (s: ApnsVoipSend | null) => { voipSend = s ?? voipOnce; };
/** One VoIP push; the service it went through, or 'gone' when the token is dead on both. Other failures throw. */
export async function apnsVoip(env: ApnsEnv, token: string, payload: Record<string, unknown>): Promise<ApnsEnv | 'gone'> {
  const first = await voipSend(env, token, payload);
  if (first.ok) return env;
  if (first.reason === 'BadDeviceToken') {
    const other: ApnsEnv = env === 'production' ? 'sandbox' : 'production';
    const second = await voipSend(other, token, payload);
    if (second.ok) return other;
    if (isDeadToken(second)) return 'gone';
    throw new Error(`apns_voip_${second.status}_${second.reason}`);
  }
  if (isDeadToken(first)) return 'gone';
  throw new Error(`apns_voip_${first.status}_${first.reason}`);
}
