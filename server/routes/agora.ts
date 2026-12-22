import { app } from '../app.ts';
import { limited } from '../lib/helpers.ts';
import { callParticipants } from '../lib/calls.ts';
import { agoraConfigured, agoraPass } from '../lib/agora.ts';

// ---- Agora: a token to join one call's audio channel ------------------------------------------------------------------
// Only the caller or the callee, only while the call exists; the callee only once they have answered (state 'active'), so
// nobody can listen in before picking up. `configured: false` (no keys on this server) means: use the old peer-to-peer audio.
app.get('/api/calls/agora', c => c.json({ configured: agoraConfigured() }));
app.get('/api/calls/:id/agora', async c => {
  const u = c.get('user');
  if (await limited(`agora:${u.id}`, 60, 10 * 60_000)) return c.json({ error: 'too_many_requests' }, 429);
  if (!agoraConfigured()) return c.json({ error: 'agora_off' }, 503);
  const id = c.req.param('id');
  const call = /^[A-Za-z0-9_-]{8,64}$/.test(id) ? callParticipants(id) : null;
  if (!call || (u.id !== call.caller && u.id !== call.callee)) return c.json({ error: 'not_found' }, 404);
  if (u.id === call.callee && call.state !== 'active') return c.json({ error: 'not_answered' }, 409);
  c.header('cache-control', 'no-store');
  return c.json(agoraPass(id, u.id));
});
