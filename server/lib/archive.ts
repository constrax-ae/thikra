import { type Context } from 'hono';
import { type Env } from '../app.ts';
import { all, one, run, type Row } from '../db.ts';
import { isManager, membership } from './helpers.ts';
import { parseParties, setConflictStage, settleConflicts } from './moments.ts';
import { VISIBLE_SQL, expirePending, visibleArgs } from './memory.ts';

// ---- archive ------------------------------------------------------------------

/** archive_entries.kind of the old conversation moments ('event' is a family event), as an SQL list. */
const MOMENT_KINDS = "'funny', 'debate', 'conflict'";

/** What one member may see of a circle's archive: declined entries never; a fresh conflict stays hidden for 24h from everyone but managers and its parties. */
export function archiveFor(circleId: number, role: string, userId: number, q = "", waiting = false): Row[] {
  try { settleConflicts(circleId); } catch (e) { console.error('[moments]', e); }
  try { expirePending(circleId); } catch (e) { console.error('[memory]', e); }
  const cols = `e.id, e.title, e.summary, e.category, e.event_date AS eventDate, e.source, e.kind, e.status, e.parties, e.protected,
    (e.visible_after IS NOT NULL AND e.visible_after > datetime('now')) AS pending,
    COALESCE(e.memory_status, CASE WHEN e.confirmation = 'pending' THEN 'upcoming' ELSE 'completed' END) AS memoryStatus,
    COALESCE(e.date_precision, 'day') AS datePrecision, e.event_date_text AS eventDateText`;
  // Plans waiting to be confirmed are a list of their own (`waiting`); a restricted memory only for the people it is shared with.
  // Conversation moments (a funny exchange, a debate, a quarrel) are not family events: ones recorded before are never shown.
  // A postponed or cancelled event is 'confirmed' (it was a confirmed plan): it stays in the archive with its status, never on the waiting card.
  const where = `e.circle_id = ? AND e.deleted_at IS NULL AND e.declined = 0 AND e.kind NOT IN (${MOMENT_KINDS}) AND e.confirmation = ? AND ${VISIBLE_SQL}`;
  const args = [circleId, waiting ? 'pending' : 'confirmed', ...visibleArgs(role, userId)];
  const rows = q
    ? all(`SELECT ${cols} FROM archive_entries e WHERE ${where} AND (e.title LIKE ? OR e.summary LIKE ?) ORDER BY e.event_date DESC, e.id DESC`, ...args, `%${q}%`, `%${q}%`)
    : all(`SELECT ${cols} FROM archive_entries e WHERE ${where} ORDER BY e.event_date DESC, e.id DESC`, ...args);
  return rows
    .map(({ parties, ...r }) => ({ ...r, pending: !!r.pending, protected: !!r.protected, canAct: r.kind === 'conflict' && (isManager(role) || parseParties(parties).includes(userId)) }))
    .filter(r => !r.pending || r.canAct);
}
export function conflictAction(c: Context<Env>, action: 'decline' | 'resolve') {
  const e = one("SELECT * FROM archive_entries WHERE id = ? AND kind = 'conflict' AND deleted_at IS NULL", Number(c.req.param('eid')));
  const user = c.get('user');
  const m = e && membership(e.circle_id, user.id);
  if (!e || !m) return c.json({ error: 'not_found' }, 404);
  if (!isManager(m.role) && !parseParties(e.parties).includes(user.id)) return c.json({ error: 'forbidden' }, 403);
  if (action === 'decline') run('UPDATE archive_entries SET declined = 1 WHERE id = ?', e.id);
  else if (e.status === 'open') setConflictStage(e, 'resolved');
  return c.json({ ok: true });
}
// Import: the client reads a chat export on the user's own device and sends only the events the
// user ticked. Managers only, since it writes into the shared archive. Duplicates are skipped.
export const CATEGORIES = new Set(['birthday', 'birth', 'marriage', 'graduation', 'achievement', 'travel', 'health', 'passing', 'family_news', 'engagement', 'pregnancy', 'career', 'gathering']);
