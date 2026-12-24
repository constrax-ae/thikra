// Web Push (notifications when the app is closed). Standards-based (VAPID + RFC 8291 encryption): no account with Apple or Google is
// needed, the push service cannot read the payload, and it works for the web app on Android Chrome, desktop, and installed iOS web apps.
// The phone app uses Apple (APNs) and Google (FCM) directly, through the same `notify` decision logic (below).

import webpush from 'web-push';
import { one, run, all } from './db.ts';
import { apnsConfig, apnsSend, type ApnsEnv } from './apns.ts';
import { fcmConfig, fcmSend } from './fcm.ts';

export interface PushPayload { title: string; body: string; circle: number; tag: string; url?: string; enc?: 1;
  /** Everything still unread, for the number on the app icon (plan §24). */ badge?: number;
  /** A chat message, drawn by the phone as WhatsApp does (the iPhone's notification extension, Android's MessagingStyle):
   *  `category` 'message' gives it Reply and Mark as read; `act` is the signed token those use (server/lib/pushActions.ts). */
  category?: 'message' | 'call'; messageId?: number; chatName?: string; isGroup?: boolean; senderId?: number; senderName?: string;
  /** Path of a one-day signed link to the sender's photo (no session needed). */ avatar?: string;
  kind?: string; preview?: string; unread?: number; act?: string }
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
// A phone's push token is kept in the same table as a browser's subscription, so every rule about who is woken (muted
// chats, "mentions only", blocks, requests, previews, encrypted chats) applies to phones unchanged. Its endpoint says where
// it goes: `apns:<production|sandbox>:<token>` for an iPhone (sent straight to Apple, server/apns.ts) or `fcm:<token>` for
// Android (straight to Google, server/fcm.ts). No third party sits between this server and Apple or Google.
export type PhoneDevice = { kind: 'apns'; env: ApnsEnv; token: string } | { kind: 'fcm'; token: string };
export const phoneEndpoint = (d: PhoneDevice) => d.kind === 'apns' ? `apns:${d.env}:${d.token}` : `fcm:${d.token}`;
export function phoneDevice(endpoint: string): PhoneDevice | null {
  const a = /^apns:(production|sandbox):([0-9a-f]{64,200})$/.exec(endpoint);
  if (a) return { kind: 'apns', env: a[1] as ApnsEnv, token: a[2]! };
  const f = /^fcm:(.+)$/.exec(endpoint);
  return f ? { kind: 'fcm', token: f[1]! } : null;
}
/** What a phone sends (POST /api/push/device): its own push token, which platform, and for an iPhone which of Apple's services. */
export function phoneFromRequest(b: any): PhoneDevice | null {
  if (b?.platform === 'ios' && typeof b.token === 'string' && /^[0-9a-fA-F]{64,200}$/.test(b.token))
    return { kind: 'apns', env: b.env === 'sandbox' ? 'sandbox' : 'production', token: b.token.toLowerCase() };
  if (b?.platform === 'android' && typeof b.token === 'string' && /^[A-Za-z0-9_:\-]{20,4096}$/.test(b.token)) return { kind: 'fcm', token: b.token };
  return null;
}
/** Sends to one phone. Returns the device it reached (an iPhone may turn out to be on Apple's other service) or 'gone'. */
export type PhoneTransport = (d: PhoneDevice, payload: PushPayload) => Promise<PhoneDevice | 'gone'>;
/** Kept for callers that throw it: the token is no longer valid. */
export class GoneToken extends Error {}
const defaultPhoneTransport: PhoneTransport = async (d, p) => {
  // The badge travels in the data too: iOS sets it from `aps`, and Android has no badge of its own, so the app
  // puts the number on its icon itself when it reads the notification.
  const data = phoneData(p);
  if (d.kind === 'apns') {
    const r = await apnsSend(d.env, d.token, { title: p.title, body: p.body, threadId: p.tag, badge: p.badge, data, ...(p.category ? { category: p.category, mutable: true } : {}) });
    return r === 'gone' ? 'gone' : { ...d, env: r };
  }
  return (await fcmSend(d.token, { title: p.title, body: p.body, tag: p.tag, data })) === 'gone' ? 'gone' : d;
};
/** This server as phones reach it. THIKRA_PUSH_BASE when the API is not at the public address (a local test server). */
const pushBase = () => (process.env.THIKRA_PUSH_BASE ?? process.env.THIKRA_PUBLIC_URL ?? 'https://tamtim.com').replace(/\/$/, '');
/** What a phone gets besides the title and body. The old fields stay (circle, enc, url, badge) so builds already installed still work. */
export function phoneData(p: PushPayload): Record<string, unknown> {
  const extra = Object.fromEntries((['category', 'messageId', 'chatName', 'isGroup', 'senderId', 'senderName', 'kind', 'preview', 'unread', 'act'] as const)
    .filter(k => p[k] !== undefined).map(k => [k, p[k]]));
  return {
    circle: p.circle, ...(p.enc ? { enc: 1 } : {}), ...(p.url ? { url: p.url } : {}), ...(p.badge !== undefined ? { badge: p.badge } : {}), ...extra,
    // The photo as a full address: the notification extension knows no server of its own.
    ...(p.avatar ? { avatar: `${pushBase()}${p.avatar}` } : {}),
    // Where Reply and Mark as read go (POST {api}/api/push/act/…): the phone's native code has no server address of its own.
    ...(p.act ? { api: pushBase() } : {}),
  };
}
let phoneTransport: PhoneTransport = defaultPhoneTransport;
export const setPhoneTransport = (t: PhoneTransport | null) => { phoneTransport = t ?? defaultPhoneTransport; };
export function savePhone(userId: number, d: PhoneDevice, ua: string) {
  // The same iPhone token on the other Apple service is the same phone: keep one row.
  if (d.kind === 'apns') run('DELETE FROM push_subscriptions WHERE endpoint = ?', phoneEndpoint({ ...d, env: d.env === 'production' ? 'sandbox' : 'production' }));
  saveSubscription(userId, { endpoint: phoneEndpoint(d), keys: { p256dh: '', auth: '' } }, ua);
}
export function removePhone(userId: number, d: PhoneDevice) {
  if (d.kind === 'apns') for (const env of ['production', 'sandbox'] as const) removeSubscription(userId, phoneEndpoint({ ...d, env }));
  else removeSubscription(userId, phoneEndpoint(d));
}
/** Is sending to phones set up on this server? (The settings page and the start-up log say so.) */
export const phonePushReady = () => ({ ios: !!apnsConfig(), android: !!fcmConfig() });
const quiet = new Set<string>();
const logOnce = (why: string) => { if (!quiet.has(why)) { quiet.add(why); console.warn(`[push] ${why}`); } };

/** Send one notification to every device of a user. Dead subscriptions (gone/expired) are removed. Returns how many went out. */
export async function pushToUser(userId: number, payload: PushPayload): Promise<number> {
  let sent = 0;
  for (const s of all('SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?', userId)) {
    try {
      const phone = phoneDevice(String(s.endpoint));
      if (phone) {
        const r = await phoneTransport(phone, payload);
        if (r === 'gone') { run('DELETE FROM push_subscriptions WHERE endpoint = ?', s.endpoint); continue; }
        const moved = phoneEndpoint(r);
        if (moved !== s.endpoint) { run('DELETE FROM push_subscriptions WHERE endpoint = ?', moved); run('UPDATE push_subscriptions SET endpoint = ? WHERE endpoint = ?', moved, s.endpoint); s.endpoint = moved; }
      } else if (/^(apns|fcm|expo):/.test(String(s.endpoint))) {
        run('DELETE FROM push_subscriptions WHERE endpoint = ?', s.endpoint);   // an old Expo token, or one this server cannot read
        continue;
      } else {
        // A browser gets exactly what its service worker reads and nothing else: the badge is the phone's app icon
        // (plan §24), and an extra field here would travel to every browser for nothing.
        const { badge, category, messageId, chatName, isGroup, senderId, senderName, avatar, kind, preview, unread, act, ...web } = payload;
        await transport({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(web));
      }
      run("UPDATE push_subscriptions SET last_ok_at = datetime('now') WHERE endpoint = ?", s.endpoint);
      sent++;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410 || e instanceof GoneToken) run('DELETE FROM push_subscriptions WHERE endpoint = ?', s.endpoint);
      else if (/_not_configured$/.test(String(e?.message))) logOnce(`${e.message}: a phone is waiting for notifications, but this server has no ${String(e.message).startsWith('apns') ? 'Apple push key (THIKRA_APNS_*)' : 'Firebase service account (THIKRA_FCM_*)'}`);
      else console.error('[push]', e?.statusCode ?? e?.message);
    }
  }
  return sent;
}
