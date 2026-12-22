import { app } from '../app.ts';
import { setPushRinger } from '../lib/calls.ts';
import { canRingByPush, removeVoipToken, ringByPush, saveVoipToken } from '../lib/voip.ts';
import { one } from '../db.ts';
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
app.get('/api/push/status', c => c.json({ devices: one('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?', c.get('user').id)!.n }));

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
setPushRinger({ can: canRingByPush, ring: ringByPush });
