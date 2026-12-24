// iPhones' VoIP tokens (migration 0046) and the push that rings a phone whose app is closed (TAM-08).
import { all, run } from '../db.ts';
import { apnsConfig, apnsVoip, type ApnsEnv } from '../apns.ts';
import { one } from '../db.ts';
import { fcmConfig, fcmSend } from '../fcm.ts';
import { phoneData, phoneDevice, type PushPayload } from '../push.ts';
import { actToken, avatarPath } from './pushActions.ts';
import { words } from './texts.ts';

const TOKEN = /^[0-9a-fA-F]{64,200}$/;
export function saveVoipToken(userId: number, token: unknown, env: unknown): boolean {
  if (typeof token !== 'string' || !TOKEN.test(token) || (env !== 'production' && env !== 'sandbox')) return false;
  run(`INSERT INTO voip_tokens (token, user_id, env) VALUES (?, ?, ?)
       ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id, env = excluded.env`, token.toLowerCase(), userId, env);
  return true;
}
export const removeVoipToken = (userId: number, token: unknown) => {
  if (typeof token === 'string') run('DELETE FROM voip_tokens WHERE user_id = ? AND token = ?', userId, token.toLowerCase());
};
/** Whether this person has an iPhone that can be rung by push (and this server can send to Apple). */
export const canRingByPush = (userId: number) => (!!apnsConfig() && all('SELECT 1 FROM voip_tokens WHERE user_id = ? LIMIT 1', userId).length > 0)
  || (!!fcmConfig() && androidTokens(userId).length > 0);
const androidTokens = (userId: number) => all("SELECT endpoint FROM push_subscriptions WHERE user_id = ? AND endpoint LIKE 'fcm:%'", userId)
  .map(r => phoneDevice(String(r.endpoint))).filter((d): d is { kind: 'fcm'; token: string } => d?.kind === 'fcm');

/** Ring every phone of `userId` with the app closed: iPhones by VoIP push (CallKit), Android phones by a high-priority data
 *  push the app turns into its full-screen call (kind 'incoming_call'). Returns how many pushes Apple and Google accepted. */
export async function ringByPush(userId: number, payload: Record<string, unknown>): Promise<number> {
  let sent = await ringAndroid(userId, payload);
  for (const r of all('SELECT token, env FROM voip_tokens WHERE user_id = ?', userId)) {
    try {
      const went = await apnsVoip(r.env as ApnsEnv, String(r.token), payload);
      if (went === 'gone') { run('DELETE FROM voip_tokens WHERE token = ?', r.token); continue; }
      run("UPDATE voip_tokens SET env = ?, last_ok_at = datetime('now') WHERE token = ?", went, r.token);
      sent++;
    } catch (e) { console.error('[voip]', (e as Error).message); }
  }
  return sent;
}

const RING_SECONDS = () => Math.max(10, Math.round((Number(process.env.THIKRA_CALL_RING_MS) || 45_000) / 1000));
/** What an Android phone gets for a call, in the same fields as a message (server/push.ts phoneData), plus `call` and `circleId`. */
function callPayload(userId: number, p: Record<string, unknown>, kind: 'incoming_call' | 'call_ended'): PushPayload {
  const circle = Number(p.circle), from = Number(p.from_id) || 0;
  const u = one('SELECT lang FROM users WHERE id = ?', userId);
  const seq = Number(one('SELECT COALESCE(MAX(seq), 0) AS s FROM messages WHERE circle_id = ?', circle)?.s ?? 0);
  const photo = from && one('SELECT 1 FROM users WHERE id = ? AND avatar_hash IS NOT NULL', from);
  return {
    title: String(p.name ?? 'Tamtim'), body: kind === 'incoming_call' ? words(u?.lang).call : '', circle, tag: `call-${p.call}`,
    category: 'call', kind, chatName: p.name ? String(p.name) : undefined, isGroup: !!p.group,
    ...(from ? { senderId: from, senderName: String(p.name ?? '') } : {}), ...(photo ? { avatar: avatarPath(userId, from) } : {}),
    act: actToken(userId, circle, seq),
  };
}
async function ringAndroid(userId: number, p: Record<string, unknown>, kind: 'incoming_call' | 'call_ended' = 'incoming_call'): Promise<number> {
  if (!fcmConfig()) return 0;
  const payload = callPayload(userId, p, kind);
  const data = { ...phoneData(payload), call: String(p.call ?? ''), circleId: payload.circle, ...(p.reason ? { reason: String(p.reason) } : {}) };
  let sent = 0;
  for (const d of androidTokens(userId)) {
    try {
      const r = await fcmSend(d.token, { title: payload.title, body: payload.body, tag: payload.tag, data, ttl: kind === 'incoming_call' ? RING_SECONDS() : 60 });
      if (r === 'gone') { run('DELETE FROM push_subscriptions WHERE endpoint = ?', `fcm:${d.token}`); continue; }
      sent++;
    } catch (e) { console.error('[call push]', (e as Error).message); }
  }
  return sent;
}
/** The ring is over: an Android phone still showing the call stops (kind 'call_ended'; iPhones hear it through CallKit's own path). */
export const stopRingByPush = (userId: number, p: Record<string, unknown>) => { void ringAndroid(userId, p, 'call_ended').catch(() => 0); };
