// Firebase Cloud Messaging (Android), spoken to directly with the project's service account: no third party in between.
// Settings (Plesk → Node.js → Environment, as a Secret):
//   THIKRA_FCM_SERVICE_ACCOUNT       the service account's JSON (Firebase console → Project settings → Service accounts → Generate key)
//   THIKRA_FCM_SERVICE_ACCOUNT_FILE  …or the path of that JSON file
// The message is a data message in the shape the app's notification library shows by itself (title, message, body = the data),
// so a tap opens the chat exactly as on the iPhone.

import { createPrivateKey, createSign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';

export interface FcmMessage { title: string; body: string; tag: string; data: Record<string, unknown>;
  /** Seconds Google keeps it for a phone that is off: a ring is worthless once the ring time is over. */ ttl?: number }
interface Account { projectId: string; email: string; key: KeyObject; tokenUri: string }

let account: Account | null | undefined;
export function fcmConfig(): Account | null {
  if (account !== undefined) return account;
  let raw = process.env.THIKRA_FCM_SERVICE_ACCOUNT?.trim();
  if (!raw && process.env.THIKRA_FCM_SERVICE_ACCOUNT_FILE) { try { raw = readFileSync(process.env.THIKRA_FCM_SERVICE_ACCOUNT_FILE, 'utf8'); } catch { raw = undefined; } }
  if (!raw) return (account = null);
  try {
    const j = JSON.parse(raw);
    return (account = { projectId: String(j.project_id), email: String(j.client_email), key: createPrivateKey(String(j.private_key)), tokenUri: String(j.token_uri || 'https://oauth2.googleapis.com/token') });
  } catch (e) {
    console.error('[fcm] the service account could not be read:', (e as Error).message);
    return (account = null);
  }
}
export const resetFcmConfig = () => { account = undefined; access = null; };

let access: { value: string; until: number } | null = null;
async function accessToken(a: Account): Promise<string> {
  if (access && Date.now() < access.until) return access.value;
  const now = Math.floor(Date.now() / 1000);
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({ iss: a.email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: a.tokenUri, iat: now, exp: now + 3600 })}`;
  const assertion = `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(a.key).toString('base64url')}`;
  const res = await fetch(a.tokenUri, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`fcm_auth_${res.status}`);
  access = { value: j.access_token, until: Date.now() + (Number(j.expires_in) || 3600) * 1000 - 5 * 60_000 };
  return access.value;
}

/** The message as Google wants it: data only, so the app's notification library builds the notification (and its tap). */
export function fcmBody(token: string, m: FcmMessage) {
  return { message: { token, android: { priority: 'HIGH', ttl: `${m.ttl ?? 86400}s` },
    data: { title: m.title, message: m.body, body: JSON.stringify(m.data), channelId: 'messages', sound: 'default', tag: m.tag, threadIdentifier: m.tag,
      // The WhatsApp-style fields (sender, chat, kind, preview, avatar, act…) also flat, as strings, for the app's MessagingStyle.
      // `body` above keeps the same object as JSON for builds that read only that.
      ...Object.fromEntries(Object.entries(m.data).filter(([k, v]) => v !== undefined && v !== null && !['title', 'message', 'body', 'tag'].includes(k)).map(([k, v]) => [k, String(v)])) } } };
}

export type FcmSend = (token: string, m: FcmMessage) => Promise<'ok' | 'gone'>;
const sendOnce: FcmSend = async (token, m) => {
  const a = fcmConfig();
  if (!a) throw new Error('fcm_not_configured');
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(a.projectId)}/messages:send`, {
    method: 'POST', headers: { authorization: `Bearer ${await accessToken(a)}`, 'content-type': 'application/json' }, body: JSON.stringify(fcmBody(token, m)),
  });
  if (res.ok) return 'ok';
  const j: any = await res.json().catch(() => ({}));
  const code = j?.error?.details?.find?.((d: any) => d?.errorCode)?.errorCode ?? j?.error?.status;
  if (res.status === 404 || code === 'UNREGISTERED' || (res.status === 400 && code === 'INVALID_ARGUMENT' && /token/i.test(String(j?.error?.message)))) return 'gone';
  throw new Error(`fcm_${res.status}_${code ?? ''}`);
};
let send: FcmSend = sendOnce;
export const setFcmSend = (s: FcmSend | null) => { send = s ?? sendOnce; };
export const fcmSend: FcmSend = (token, m) => send(token, m);
