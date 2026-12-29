import { bodyLimit } from 'hono/body-limit';
import { app } from '../app.ts';
import { limited } from '../lib/helpers.ts';
import { activeIn, beat, declineGroupCall, joinGroupCall, leaveGroupCall, relaySignal, renewPass, ringMore, startGroupCall, CALL_ID } from '../lib/groupCalls.ts';

// ---- group voice calls (TAM-09): lib/groupCalls.ts -----------------------------------------------------------------------
// Ringing and "who is in the call" come on the call events channel (GET /api/calls/events: gcall_ring, gcall_stop,
// gcall_state, gcall_end, and gcall_sig in mesh calls). Start and join answer with the call, its mode ('mesh': peer to peer,
// set up through /signal; 'agora': the old path, with an Agora pass) and the audio key.
type Out = { error: string; status: number } | Record<string, unknown>;
const reply = (c: any, out: Out | null) => {
  c.header('cache-control', 'no-store');
  if (!out) return c.json({ error: 'not_found' }, 404);
  if ('error' in out && 'status' in out) return c.json({ error: out.error }, out.status);
  return c.json(out);
};
const idOf = (c: any) => { const id = c.req.param('id'); return CALL_ID.test(id) ? id : ''; };

/** Start a call in a group chat (or join the one going on there). Body {circle, id}: the id is made by the device. */
app.post('/api/groupcalls', async c => {
  const u = c.get('user');
  if (await limited(`gcall:${u.id}`, 10, 10 * 60_000)) return c.json({ error: 'too_many_requests' }, 429);
  const b = await c.req.json().catch(() => ({}));
  return reply(c, startGroupCall(u.id, Number(b.circle), String(b.id ?? '')));
});
/** The call going on in a chat, if any: {call: State | null}. */
app.get('/api/groupcalls/active', c => {
  c.header('cache-control', 'no-store');
  return c.json({ call: activeIn(c.get('user').id, Number(c.req.query('circle'))) });
});
app.post('/api/groupcalls/:id/join', async c => {
  const u = c.get('user');
  if (await limited(`gcalljoin:${u.id}`, 30, 10 * 60_000)) return c.json({ error: 'too_many_requests' }, 429);
  return reply(c, joinGroupCall(u.id, idOf(c)));
});
app.post('/api/groupcalls/:id/leave', c => reply(c, leaveGroupCall(c.get('user').id, idOf(c))));
app.post('/api/groupcalls/:id/decline', c => reply(c, declineGroupCall(c.get('user').id, idOf(c))));
/** Ring more members of the chat. Body {users: [ids]}. */
app.post('/api/groupcalls/:id/ring', async c => {
  const u = c.get('user');
  if (await limited(`gcallring:${u.id}`, 30, 10 * 60_000)) return c.json({ error: 'too_many_requests' }, 429);
  const b = await c.req.json().catch(() => ({}));
  return reply(c, ringMore(u.id, idOf(c), b.users));
});
/** Still here (every ~10 s while in the call). Body {muted}. Answers with the call's state. */
app.post('/api/groupcalls/:id/beat', async c => {
  const b = await c.req.json().catch(() => ({}));
  return reply(c, beat(c.get('user').id, idOf(c), b.muted));
});
/** A fresh Agora token, before the old one runs out. */
app.get('/api/groupcalls/:id/agora', async c => {
  const u = c.get('user');
  if (await limited(`agora:${u.id}`, 60, 10 * 60_000)) return c.json({ error: 'too_many_requests' }, 429);
  return reply(c, renewPass(u.id, idOf(c)));
});
/** Mesh calls: a set-up message to one other person in the call. Body {to, sig}. */
app.post('/api/groupcalls/:id/signal', bodyLimit({ maxSize: 72 * 1024, onError: c => c.json({ error: 'invalid_request' }, 413) }), async c => {
  const u = c.get('user');
  if (await limited(`gcallsig:${u.id}`, 900, 60_000)) return c.json({ error: 'too_many_requests' }, 429);   // ICE candidates come in bursts, per person
  const b = await c.req.json().catch(() => ({}));
  // Per person written to as well, so one participant cannot fill another's queue of waiting events.
  if (Number.isInteger(b.to) && await limited(`gcallsig:${u.id}:${b.to}`, 300, 60_000)) return c.json({ error: 'too_many_requests' }, 429);
  return reply(c, relaySignal(u.id, idOf(c), b.to, b.sig));
});
