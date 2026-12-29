import { app } from '../app.ts';
import { limited } from '../lib/helpers.ts';
import { callParticipants } from '../lib/calls.ts';
import { agoraPass } from '../lib/agora.ts';
import { agoraForCalls } from '../lib/callProvider.ts';

// ---- Agora: a token to join one call's audio channel ------------------------------------------------------------------
// Only the caller or the callee, only while the call exists (ringing or going on). The callee may join while it still rings,
// so that answering starts the sound at once: there is nothing to hear in the channel before the answer, because neither
// side sends its microphone until then (the caller starts on call_answer, the callee on answering; web/src/CallUi.tsx,
// mobile/src/calls.tsx), and the audio's key is in the offer the callee already holds. A call that was declined, missed or
// ended has no token any more. `configured: false` (no keys, or calls moved to WebRTC + Cloudflare TURN: lib/callProvider.ts)
// means: the voice goes peer to peer, through the TURN relay when needed.
app.get('/api/calls/agora', c => c.json({ configured: agoraForCalls() }));
app.get('/api/calls/:id/agora', async c => {
  const u = c.get('user');
  if (await limited(`agora:${u.id}`, 60, 10 * 60_000)) return c.json({ error: 'too_many_requests' }, 429);
  if (!agoraForCalls()) return c.json({ error: 'agora_off' }, 503);
  const id = c.req.param('id');
  const call = /^[A-Za-z0-9_-]{8,64}$/.test(id) ? callParticipants(id) : null;
  if (!call || (u.id !== call.caller && u.id !== call.callee)) return c.json({ error: 'not_found' }, 404);
  c.header('cache-control', 'no-store');
  return c.json(agoraPass(id, u.id));
});
