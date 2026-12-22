import { app } from '../app.ts';
import { limited } from '../lib/helpers.ts';
import { callHistory, iceServers } from '../lib/calls.ts';
import { CLIENT, leavePoll, pollEvents, pollFrame } from '../lib/call-poll.ts';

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
