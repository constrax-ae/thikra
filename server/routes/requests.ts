import { REPORT_REASONS } from '../lib/safety.ts';
import { one, run } from '../db.ts';
import { app } from '../app.ts';
import { count } from '../metrics.ts';
import { circleChanged, ensurePerson, limited, systemMessage } from '../lib/helpers.ts';
import { isEncrypted, memberAdded } from '../lib/e2ee.ts';
import { forgetPresence } from '../lib/presence.ts';
import { evict } from '../live.ts';

// ---- message requests --------------------------------------------------------------------------
// Two things arrive this way, and both are answered here. A one-to-one chat from someone you do not know is a
// message request (see directChat). An invitation into a group from a member you do not share a chat with yet is
// the same thing in group form (see inviteMember): it waits outside your list until you answer it, and a stranger
// therefore cannot push you into a group. Only the person it was sent to can answer, and only while it waits.

/** The request waiting for you in this chat, with who sent it; undefined if there is none. */
function pending(c: { req: { param: (k: string) => string }; get: (k: 'user') => { id: number } }) {
  const id = Number(c.req.param('id'));
  const me = c.get('user').id;
  if (!Number.isInteger(id)) return undefined;
  const row = one(`SELECT cm.request, cm.invited_by AS invitedBy, ci.kind,
                          (SELECT o.user_id FROM circle_members o WHERE o.circle_id = cm.circle_id AND o.user_id != cm.user_id ORDER BY o.joined_at LIMIT 1) AS peer
                     FROM circle_members cm JOIN circles ci ON ci.id = cm.circle_id AND ci.deleted_at IS NULL
                    WHERE cm.circle_id = ? AND cm.user_id = ?`, id, me);
  if (!row || row.request !== 1) return undefined;
  // A one-to-one chat has exactly one other person in it; a group invitation names whoever sent it.
  const sender = row.kind === 'direct' ? row.peer : row.invitedBy;
  return sender ? { circleId: id, me, sender: Number(sender), group: row.kind !== 'direct' } : undefined;
}

/** Turning a request down: a group invitation goes away entirely, a one-to-one chat remembers the refusal. */
function refuse(p: { circleId: number; me: number; group: boolean }) {
  if (!p.group) { run('UPDATE circle_members SET request = 2 WHERE circle_id = ? AND user_id = ?', p.circleId, p.me); return; }
  run('DELETE FROM circle_members WHERE circle_id = ? AND user_id = ?', p.circleId, p.me);
  evict(p.circleId, p.me);   // their open connections stop hearing this group now, not at the next reconnect
}

// Accept: the chat joins your list like any other, and from now on it behaves like one (notifications, read receipts).
// A group invitation accepted is the moment you really join: the chat says so, and an encrypted group now adds your devices.
app.post('/api/requests/:id/accept', c => {
  const p = pending(c);
  if (!p) return c.json({ error: 'not_found' }, 404);
  run('UPDATE circle_members SET request = 0 WHERE circle_id = ? AND user_id = ?', p.circleId, p.me);
  if (p.group) {
    const me = one('SELECT id, name FROM users WHERE id = ?', p.me)!;
    ensurePerson(p.circleId, me);
    systemMessage(p.circleId, 'joined', { by: me.id, name: me.name });
    circleChanged(p.circleId);
    memberAdded(p.circleId, p.me);
  }
  count('request_accepted');
  return c.json({ ok: true });
});
/**
 * Refuse: the chat leaves your list and stays out of it. The sender is not told, and is not blocked unless you ask.
 * A one-to-one chat keeps the refusal on the row, so the same person cannot simply make it again. A group
 * invitation is removed instead, which leaves you out of the group altogether — out of its member list and free
 * to join later by its link. Someone who keeps inviting you is stopped by blocking them, which this screen offers.
 */
app.post('/api/requests/:id/decline', async c => {
  const p = pending(c);
  if (!p) return c.json({ error: 'not_found' }, 404);
  const b = await c.req.json().catch(() => ({}));
  refuse(p);
  if (b.block === true) {
    run('INSERT OR IGNORE INTO blocks (user_id, blocked_id) VALUES (?, ?)', p.me, p.sender);
    forgetPresence(p.me, [p.sender]); forgetPresence(p.sender, [p.me]);
  }
  count('request_declined');
  return c.json({ ok: true });
});
// Report: the platform admins receive the sender and, for an encrypted chat, only the words the reporting device chose
// to send (it decrypted them; the report says they are unverified). Reporting also declines and blocks.
app.post('/api/requests/:id/report', async c => {
  const p = pending(c);
  if (!p) return c.json({ error: 'not_found' }, 404);
  const b = await c.req.json().catch(() => ({}));
  if (!REPORT_REASONS.has(b.reason)) return c.json({ error: 'invalid_report' }, 400);
  if (await limited(`report:${p.me}`, 10, 3600_000)) return c.json({ error: 'too_many_requests' }, 429);
  const encrypted = isEncrypted(p.circleId);
  const last = one("SELECT id, body FROM messages WHERE circle_id = ? AND user_id = ? AND kind != 'system' AND deleted_at IS NULL ORDER BY id DESC LIMIT 1", p.circleId, p.sender);
  const snapshot = encrypted ? (typeof b.snapshot === 'string' ? b.snapshot.slice(0, 4000) : '') : String(last?.body ?? '').slice(0, 4000);
  run('INSERT OR IGNORE INTO reports (reporter_id, reported_user_id, circle_id, message_id, reason, note, snapshot, unverified) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    p.me, p.sender, p.circleId, last?.id ?? null, b.reason, 'message request', snapshot, encrypted ? 1 : 0);
  refuse(p);
  run('INSERT OR IGNORE INTO blocks (user_id, blocked_id) VALUES (?, ?)', p.me, p.sender);
  forgetPresence(p.me, [p.sender]); forgetPresence(p.sender, [p.me]);
  count('report_filed');
  return c.json({ ok: true });
});
