import { app } from '../app.ts';
import { declineFromNotification, ringingFromNotification, setPushRinger } from '../lib/calls.ts';
import { canRingByPush, removeVoipToken, ringByPush, saveVoipToken, stopRingByPush } from '../lib/voip.ts';
import { one } from '../db.ts';
import { blobs } from '../storage.ts';
import { sniff } from '../sniff.ts';
import { maySeePhoto } from '../lib/audience.ts';
import { isFrozen, limited, markRead, PostRefused } from '../lib/helpers.ts';
import { EncryptedChat } from '../lib/e2ee.ts';
import { sendText } from '../lib/moments.ts';
import { unreadTotal } from '../lib/push.ts';
import { avatarOk, readAct } from '../lib/pushActions.ts';
import { MAX_TEXT } from '../../core/format.ts';
import { phoneFromRequest, phonePushReady, removePhone, removeSubscription, savePhone, saveSubscription, vapidPublicKey } from '../push.ts';

// ---- notifications (Web Push) ---------------------------------------------------------------

app.get('/api/push/key', c => c.json({ key: vapidPublicKey() }));
app.post('/api/push/subscribe', async c => {
  const b = await c.req.json().catch(() => ({}));
  const ok = typeof b.endpoint === 'string' && /^https:\/\//.test(b.endpoint) && b.endpoint.length < 1000
    && typeof b.keys?.p256dh === 'string' && typeof b.keys?.auth === 'string';
  if (!ok) return c.json({ error: 'invalid_subscription' }, 400);
  saveSubscription(c.get('user').id, { endpoint: b.endpoint, keys: { p256dh: b.keys.p256dh, auth: b.keys.auth } }, c.req.header('user-agent') ?? '');
  return c.json({ ok: true });
});
app.delete('/api/push/subscribe', async c => {
  const b = await c.req.json().catch(() => ({}));
  if (typeof b.endpoint === 'string') removeSubscription(c.get('user').id, b.endpoint);
  return c.json({ ok: true });
});
// The phone app: its own push token from Apple or Google ({ token, platform: 'ios' | 'android', env?: 'production' | 'sandbox' }).
// Sending it again (a new token, a reinstall) just refreshes it.
app.post('/api/push/device', async c => {
  const d = phoneFromRequest(await c.req.json().catch(() => ({})));
  if (!d) return c.json({ error: 'invalid_subscription' }, 400);
  savePhone(c.get('user').id, d, c.req.header('user-agent') ?? '');
  return c.json({ ok: true, ready: phonePushReady()[d.kind === 'apns' ? 'ios' : 'android'] });
});
app.delete('/api/push/device', async c => {
  const d = phoneFromRequest(await c.req.json().catch(() => ({})));
  if (d) removePhone(c.get('user').id, d);
  return c.json({ ok: true });
});
app.get('/api/push/status', c => c.json({ devices: one('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?', c.get('user').id)!.n, unread: unreadTotal(c.get('user').id) }));

// ---- calls with the app closed (TAM-08) ------------------------------------------------------------------------------
// The iPhone's VoIP token (Apple PushKit): { token, env: 'production' | 'sandbox' }. Used only to ring a call.
app.post('/api/push/voip', async c => {
  const b = await c.req.json().catch(() => ({}));
  if (!saveVoipToken(c.get('user').id, b.token, b.env)) return c.json({ error: 'invalid_request' }, 400);
  return c.json({ ok: true });
});
app.delete('/api/push/voip', async c => {
  const b = await c.req.json().catch(() => ({}));
  removeVoipToken(c.get('user').id, b.token);
  return c.json({ ok: true });
});
setPushRinger({ can: canRingByPush, ring: ringByPush, stop: stopRingByPush });

// ---- what a notification can do by itself (server/lib/pushActions.ts) ---------------------------------------------------------
// No session: the signed token in the notification says who and which chat. The iPhone answers from its notification without
// opening the app, as WhatsApp does; Android uses the same routes.
function actFor(token: unknown) {
  const a = readAct(token);
  if (!a) return null;
  // Still in the chat, and still signed in somewhere: signing out everywhere ends what old notifications can do.
  if (!one('SELECT 1 FROM circle_members WHERE circle_id = ? AND user_id = ? AND request = 0', a.circle, a.user)) return null;
  if (!one("SELECT 1 FROM sessions WHERE user_id = ? LIMIT 1", a.user)) return null;
  return a;
}
app.post('/api/push/act/read', async c => {
  const b = await c.req.json().catch(() => ({}));
  const a = actFor(b.t);
  if (!a) return c.json({ error: 'invalid_token' }, 401);
  markRead(a.circle, a.user, a.seq);
  return c.json({ ok: true, unread: unreadTotal(a.user) });
});
app.post('/api/push/act/reply', async c => {
  const b = await c.req.json().catch(() => ({}));
  const a = actFor(b.t);
  if (!a) return c.json({ error: 'invalid_token' }, 401);
  const text = String(b.text ?? '').trim();
  if (!text) return c.json({ error: 'empty' }, 400);
  if (text.length > MAX_TEXT) return c.json({ error: 'too_long', max: MAX_TEXT }, 413);
  if (isFrozen(a.circle)) return c.json({ error: 'circle_frozen' }, 423);
  if (await limited(`act:${a.user}`, 30, 60_000)) return c.json({ error: 'too_many_requests' }, 429);
  const cmid = typeof b.client_msg_id === 'string' && b.client_msg_id.length <= 64 ? b.client_msg_id : null;   // a retry is not sent twice
  try {
    const sent = sendText(a.circle, a.user, text, cmid);
    markRead(a.circle, a.user, a.seq);   // answering reads what was answered, as WhatsApp does
    return c.json({ id: sent.id, seq: sent.seq, unread: unreadTotal(a.user) }, sent.duplicate ? 200 : 201);
  } catch (e: any) {
    if (e?.code === 'blocked') return c.json({ error: 'blocked' }, 403);
    if (e instanceof PostRefused) return c.json({ error: 'admins_only' }, 403);
    if (e instanceof EncryptedChat) return c.json({ error: 'encrypted_chat' }, 409);
    throw e;
  }
});
// Decline on a ringing call's notification (Android's full-screen call; answering opens tamtim://chat/<id>?open=call instead).
app.post('/api/push/act/decline', async c => {
  const b = await c.req.json().catch(() => ({}));
  const a = actFor(b.t);
  if (!a) return c.json({ error: 'invalid_token' }, 401);
  return c.json({ ok: true, declined: declineFromNotification(a.user, a.circle, typeof b.call === 'string' ? b.call : undefined) });
});
// The full-screen call is on an Android phone whose app is closed: the caller's "Calling…" becomes "Ringing…".
app.post('/api/push/act/ringing', async c => {
  const b = await c.req.json().catch(() => ({}));
  const a = actFor(b.t);
  if (!a) return c.json({ error: 'invalid_token' }, 401);
  return c.json({ ok: true, ringing: ringingFromNotification(a.user, a.circle, typeof b.call === 'string' ? b.call : undefined) });
});
app.get('/api/push/act/avatar/:id', async c => {
  const owner = Number(c.req.param('id')), reader = Number(c.req.query('r')), e = Number(c.req.query('e'));
  if (!Number.isInteger(owner) || !Number.isInteger(reader) || !avatarOk(reader, owner, e, c.req.query('s'))) return c.json({ error: 'not_found' }, 404);
  const row = maySeePhoto(reader, owner) ? one('SELECT avatar_hash FROM users WHERE id = ?', owner) : null;
  const data = row?.avatar_hash ? await blobs.get(row.avatar_hash) : null;
  if (!data) return c.json({ error: 'not_found' }, 404);
  return new Response(new Uint8Array(data), { headers: { 'content-type': sniff(data)?.mime ?? 'image/jpeg', 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=3600' } });
});
