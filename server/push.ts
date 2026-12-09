// Web Push (notifications when the app is closed). Standards-based (VAPID + RFC 8291 encryption): no account with Apple or Google is
// needed, the push service cannot read the payload, and it works for the web app on Android Chrome, desktop, and installed iOS web apps.
// The native app will use APNs/FCM later through the same `notify` decision logic.

import webpush from 'web-push';
import { one, run, all } from './db.ts';

export interface PushPayload { title: string; body: string; circle: number; tag: string; url?: string; enc?: 1 }
export type Transport = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<void>;

// VAPID keys identify this server to push services. Generated once and kept in the database so subscriptions survive restarts.
function vapid() {
  const get = (k: string) => one('SELECT value FROM settings WHERE key = ?', k)?.value as string | undefined;
  let pub = get('vapid_public'), priv = get('vapid_private');
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    pub = k.publicKey; priv = k.privateKey;
    run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', 'vapid_public', pub);
    run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', 'vapid_private', priv);
  }
  return { pub, priv };
}
export const vapidPublicKey = () => vapid().pub;

const defaultTransport: Transport = async (sub, payload) => {
  const { pub, priv } = vapid();
  await webpush.sendNotification(sub, payload, { vapidDetails: { subject: process.env.THIKRA_PUSH_SUBJECT ?? 'mailto:admin@thikra.invalid', publicKey: pub, privateKey: priv }, TTL: 60 * 60 * 24 });
};
let transport: Transport = defaultTransport;
/** Tests replace the network with a fake. */
export const setTransport = (t: Transport | null) => { transport = t ?? defaultTransport; };

export function saveSubscription(userId: number, sub: { endpoint: string; keys: { p256dh: string; auth: string } }, ua: string) {
  run(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, ua) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, ua = excluded.ua`,
    userId, sub.endpoint, sub.keys.p256dh, sub.keys.auth, ua.slice(0, 200));
}
export const removeSubscription = (userId: number, endpoint: string) => run('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?', userId, endpoint);

// ---- the phone app (iOS / Android) -----------------------------------------------------------------------------
// A phone's push token is kept in the same table as a browser's subscription, its endpoint written `expo:<token>`, so
// every rule about who is woken (muted chats, "mentions only", blocks, requests, previews, encrypted chats) applies to
// phones unchanged. It is sent through Expo's push service, which hands it to Apple (APNs) or Google (FCM); for that the
// app's build must be registered with Expo (EAS) with the Apple push key / Google credentials. Nothing else is needed here.
export const PHONE_PREFIX = 'expo:';
export const isPhoneToken = (t: unknown): t is string => typeof t === 'string' && /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$/.test(t);
export type PhoneTransport = (token: string, payload: PushPayload) => Promise<void>;
/** Thrown by a phone transport when the token is no longer valid (the app was removed, the token replaced). */
export class GoneToken extends Error {}
const defaultPhoneTransport: PhoneTransport = async (token, p) => {
  const res = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ to: token, title: p.title, body: p.body, sound: 'default', priority: 'high', threadId: p.tag,
      data: { circle: p.circle, ...(p.enc ? { enc: 1 } : {}), ...(p.url ? { url: p.url } : {}) } }),
  });
  const json: any = await res.json().catch(() => ({}));
  const ticket = Array.isArray(json?.data) ? json.data[0] : json?.data;
  if (ticket?.status === 'error') {
    if (ticket?.details?.error === 'DeviceNotRegistered') throw new GoneToken();
    throw new Error(ticket?.message ?? 'expo_push_error');
  }
  if (!res.ok) throw new Error(`expo_push_${res.status}`);
};
let phoneTransport: PhoneTransport = defaultPhoneTransport;
export const setPhoneTransport = (t: PhoneTransport | null) => { phoneTransport = t ?? defaultPhoneTransport; };
export function savePhoneToken(userId: number, token: string, ua: string) {
  saveSubscription(userId, { endpoint: PHONE_PREFIX + token, keys: { p256dh: '', auth: '' } }, ua);
}
export const removePhoneToken = (userId: number, token: string) => removeSubscription(userId, PHONE_PREFIX + token);

/** Send one notification to every device of a user. Dead subscriptions (gone/expired) are removed. Returns how many went out. */
export async function pushToUser(userId: number, payload: PushPayload): Promise<number> {
  let sent = 0;
  for (const s of all('SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?', userId)) {
    try {
      if (String(s.endpoint).startsWith(PHONE_PREFIX)) await phoneTransport(String(s.endpoint).slice(PHONE_PREFIX.length), payload);
      else await transport({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload));
      run("UPDATE push_subscriptions SET last_ok_at = datetime('now') WHERE endpoint = ?", s.endpoint);
      sent++;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410 || e instanceof GoneToken) run('DELETE FROM push_subscriptions WHERE endpoint = ?', s.endpoint);
      else console.error('[push]', e?.statusCode ?? e?.message);
    }
  }
  return sent;
}
