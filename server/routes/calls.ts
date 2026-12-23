import { app } from '../app.ts';
import { limited } from '../lib/helpers.ts';
import { callHistory, iceServers } from '../lib/calls.ts';
import { CLIENT, leavePoll, pollEvents, pollFrame, pollVisible, toPollClients } from '../lib/call-poll.ts';
import { membership } from '../lib/helpers.ts';
import { publish } from '../live.ts';
import { all, one } from '../db.ts';

// ---- voice calls (trial): the list of STUN/TURN servers a call needs ---------------------------------
// Signalling itself is on the live socket (docs/LIVE-FRAMES.md). The TURN secret never leaves the server: only a username and credential valid for an hour.
app.get('/api/calls/ice', async c => {
  const u = c.get('user');
  if (await limited(`ice:${u.id}`, 30, 10 * 60_000)) return c.json({ error: 'too_many_requests' }, 429);
  c.header('cache-control', 'no-store');
  return c.json(iceServers(u.id));
});

// ---- the same signalling over plain HTTP (TAM-08), for hosts that refuse WebSocket upgrades (tamtim.com) ----------------
// `client` is a random id the device makes once per app start (8–64 of A–Z a–z 0–9 _ -). The frames are the socket's
// (call_offer, call_answer, call_ice, call_end; and back: call_incoming, call_answer, call_ice, call_end, call_taken).
// A device keeps one GET /api/calls/events waiting to be rung; one that stops asking for 45 s is treated as gone.
app.post('/api/calls/frame', async c => {
  const u = c.get('user');
  const b = await c.req.json().catch(() => ({}));
  if (typeof b.client !== 'string' || !CLIENT.test(b.client) || typeof b.frame !== 'object' || !b.frame || !String(b.frame.t ?? '').startsWith('call_')) return c.json({ error: 'invalid_request' }, 400);
  if (await limited(`callframe:${u.id}`, 600, 60_000)) return c.json({ error: 'too_many_requests' }, 429);   // ICE candidates come in bursts
  await pollFrame(u.id, b.client, b.frame);
  return c.json({ ok: true });
});
app.get('/api/calls/events', async c => {
  const u = c.get('user');
  const client = c.req.query('client') ?? '';
  if (!CLIENT.test(client)) return c.json({ error: 'invalid_request' }, 400);
  c.header('cache-control', 'no-store');
  return c.json({ events: await pollEvents(u.id, client, c.req.raw.signal) });
});

// ---- what the live socket carries, for a page without one (tamtim.com): "on screen" and "typing" ----------------
// The answers (presence, typing) come back on GET /api/calls/events, the request such a page already keeps waiting.
app.post('/api/live/frame', async c => {
  const u = c.get('user');
  const b = await c.req.json().catch(() => ({}));
  const f = b.frame;
  if (typeof b.client !== 'string' || !CLIENT.test(b.client) || typeof f !== 'object' || !f) return c.json({ error: 'invalid_request' }, 400);
  if (f.t === 'visible') { pollVisible(u.id, b.client, f.on === true); return c.json({ ok: true }); }
  if (f.t === 'typing') {
    const circle = Number(f.circle);
    if (!Number.isInteger(circle) || !membership(circle, u.id)) return c.json({ error: 'not_found' }, 404);
    if (await limited(`typing:${u.id}`, 2, 1000)) return c.json({ ok: true });   // as on the socket: at most twice a second
    const name = (one('SELECT name FROM users WHERE id = ?', u.id)?.name as string | undefined) ?? '';
    const typing = { t: 'typing', circle, user: u.id, name, on: f.on !== false, kind: f.kind === 'voice' ? 'voice' : 'text' };
    publish(circle, typing, undefined, u.id);   // pages with a socket
    toPollClients(all('SELECT user_id FROM circle_members WHERE circle_id = ? AND request = 0 AND user_id != ?', circle, u.id).map(r => r.user_id as number), typing);
    return c.json({ ok: true });
  }
  return c.json({ error: 'invalid_request' }, 400);
});

/** My call history, newest first (the Calls tab). */
app.get('/api/calls/history', c => {
  c.header('cache-control', 'no-store');
  return c.json(callHistory(c.get('user').id, Number(c.req.query('limit')) || 100));
});

/** The app is going to the background: stop counting it as there to be rung (its calls ring by VoIP push meanwhile). */
app.post('/api/calls/leave', async c => {
  const b = await c.req.json().catch(() => ({}));
  if (typeof b.client === 'string' && CLIENT.test(b.client)) leavePoll(c.get('user').id, b.client);
  return c.json({ ok: true });
});
