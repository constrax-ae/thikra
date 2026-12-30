import { eraseMessage, DELETE_WINDOW_MS, MANAGER_DELETE_WINDOW_MS, dropBlobIfUnused, toMs } from '../lib/deletes.ts';
import { all, one, run } from '../db.ts';
import { archiveByRequest, withdrawArchive } from '../lib/messages.ts';
import { app } from '../app.ts';
import { circleAccess, isManager, membership, poke, tx } from '../lib/helpers.ts';
import { isReadOnly } from '../billing.ts';
import { sqlTime } from '../lib/moments.ts';
import { isEncrypted } from '../lib/e2ee.ts';

app.delete('/api/messages/:mid', async c => {
  const m = one('SELECT id, circle_id, user_id, kind, created_at, deleted_at, sealed_on FROM messages WHERE id = ?', Number(c.req.param('mid')));
  const user = c.get('user');
  const member = m && membership(m.circle_id, user.id);
  if (!m || !member || m.kind === 'system' || m.deleted_at) return c.json({ error: 'not_found' }, 404);
  // An opened sealed message belongs to the family's memory: nobody can erase it except its own author, if it opened by mistake
  // (owner's rule, 2026-10-19). Not the owner, not an admin, and no time limit for the author.
  if (m.sealed_on) { if (m.user_id !== user.id) return c.json({ error: 'sealed_protected' }, 403); }
  else {
    // A one-to-one chat has no admins: whoever started it is recorded as its "owner", but that gives no power over the other
    // person's messages. Only a group or circle's managers may take back someone else's message.
    const direct = one('SELECT kind FROM circles WHERE id = ?', m.circle_id)?.kind === 'direct';
    const manager = !direct && isManager(member.role);
    if (!manager && m.user_id !== user.id) return c.json({ error: 'forbidden' }, 403);
    const window = manager ? MANAGER_DELETE_WINDOW_MS : DELETE_WINDOW_MS;
    if (Date.now() - toMs(m.created_at) > window) return c.json({ error: 'delete_window_closed' }, 403);
  }

  await eraseMessage(m, user.id);
  return c.json({ ok: true });
});
app.post('/api/messages/:mid/hide', c => {
  const m = one('SELECT id, circle_id, kind FROM messages WHERE id = ?', Number(c.req.param('mid')));
  if (!m || !membership(m.circle_id, c.get('user').id) || m.kind === 'system') return c.json({ error: 'not_found' }, 404);
  run('INSERT OR IGNORE INTO message_hidden (user_id, message_id) VALUES (?, ?)', c.get('user').id, m.id);
  return c.json({ ok: true });
});
// Lets open chats learn that a message was deleted without reloading everything. Call without `since` to get
// the server clock, then pass back the `now` of the previous answer.
app.get('/api/circles/:id/deletions', c => {
  const a = circleAccess(c);
  if (!a) return c.json({ error: 'not_found' }, 404);
  const now = sqlTime(Date.now());
  const since = c.req.query('since');
  if (!since || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(since)) return c.json({ items: [], now });
  const items = all('SELECT id, deleted_by AS by FROM messages WHERE circle_id = ? AND deleted_at >= ?', a.circleId, since);
  return c.json({ items, now });
});
// Documenting on request. The author of the message, or a manager, asks; the agent never refuses (no minimum score, text or a file); only a manager can
// refuse, by removing the entry. The entry appears at once and its short explanation is written in the night review.
app.post('/api/messages/:mid/archive', c => {
  const m = one('SELECT id, circle_id, user_id, kind, view_once FROM messages WHERE id = ? AND deleted_at IS NULL', Number(c.req.param('mid')));
  const member = m && membership(m.circle_id, c.get('user').id);
  if (!m || !member || m.kind === 'system') return c.json({ error: 'not_found' }, 404);
  if (m.user_id !== c.get('user').id && !isManager(member.role)) return c.json({ error: 'forbidden' }, 403);
  if (m.view_once) return c.json({ error: 'view_once' }, 409);   // a view-once photo is never kept, so it cannot become a memory
  if (isEncrypted(m.circle_id)) return c.json({ error: 'encrypted_chat' }, 409);   // nothing is read from an encrypted chat
  if (isReadOnly(m.circle_id)) return c.json({ error: 'archive_readonly' }, 402);
  const r = archiveByRequest(m.circle_id, m.id, c.get('user').id);
  if ('error' in r) return c.json({ error: r.error }, 409);
  poke(m.circle_id);
  return c.json({ ...one('SELECT archive_status AS archiveStatus, score, reason FROM messages WHERE id = ?', m.id), entryId: r.entryId, storageFull: r.storageFull });
});
// Taking the request back: the author or a manager.
app.delete('/api/messages/:mid/archive', c => {
  const m = one('SELECT id, circle_id, user_id FROM messages WHERE id = ?', Number(c.req.param('mid')));
  const member = m && membership(m.circle_id, c.get('user').id);
  if (!m || !member) return c.json({ error: 'not_found' }, 404);
  if (m.user_id !== c.get('user').id && !isManager(member.role)) return c.json({ error: 'forbidden' }, 403);
  const r = withdrawArchive(m.id, isManager(member.role));
  if (r.removed === 0 && r.refused > 0) return c.json({ error: 'forbidden' }, 403);
  poke(m.circle_id);
  return c.json({ ok: true });
});

/**
 * CHAT-01 "clear history": hide everything said in this chat up to now, for ME. It is a cutoff kept on my membership,
 * not a delete — nobody else's copy changes, nothing leaves the server, and the next message arrives as usual. The
 * chat itself stays in the list (deleting the chat is a different thing, and for a family circle a heavier one).
 */
app.post('/api/circles/:id/clear', async c => {
  const a = circleAccess(c);
  if (!a) return c.json({ error: 'not_found' }, 404);
  const top = Number(one('SELECT COALESCE(MAX(seq), 0) AS s FROM messages WHERE circle_id = ?', a.circleId)!.s) || 0;
  run('INSERT OR IGNORE INTO chat_prefs (user_id, circle_id) VALUES (?, ?)', a.user.id, a.circleId);
  run('UPDATE chat_prefs SET clear_through = MAX(COALESCE(clear_through, 0), ?), deleted_chat = 0 WHERE user_id = ? AND circle_id = ?', top, a.user.id, a.circleId);
  // The marks move with it: what I have chosen not to see cannot count as unread.
  run('UPDATE circle_members SET read_seq = MAX(read_seq, ?), delivered_seq = MAX(delivered_seq, ?) WHERE circle_id = ? AND user_id = ?', top, top, a.circleId, a.user.id);
  return c.json({ clearedThrough: top });
});
/**
 * "Delete chat" (QA #30): a one-to-one chat is cleared for me and leaves my list until the next message, as in WhatsApp.
 * Only mine: the other person keeps everything. A group is left first (WhatsApp asks the same), so it is refused here.
 */
app.post('/api/circles/:id/delete-chat', async c => {
  const a = circleAccess(c);
  if (!a) return c.json({ error: 'not_found' }, 404);
  if (one('SELECT kind FROM circles WHERE id = ?', a.circleId)?.kind !== 'direct') return c.json({ error: 'not_direct' }, 409);
  const top = Number(one('SELECT COALESCE(MAX(seq), 0) AS s FROM messages WHERE circle_id = ?', a.circleId)!.s) || 0;
  run('INSERT OR IGNORE INTO chat_prefs (user_id, circle_id) VALUES (?, ?)', a.user.id, a.circleId);
  run('UPDATE chat_prefs SET clear_through = MAX(COALESCE(clear_through, 0), ?), deleted_chat = 1, pinned_at = NULL, archived = 0, favourite = 0, marked_unread = 0 WHERE user_id = ? AND circle_id = ?', top, a.user.id, a.circleId);
  run('UPDATE circle_members SET read_seq = MAX(read_seq, ?), delivered_seq = MAX(delivered_seq, ?) WHERE circle_id = ? AND user_id = ?', top, top, a.circleId, a.user.id);
  return c.json({ deleted: true });
});
