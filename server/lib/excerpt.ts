import { all, one, run } from '../db.ts';
import { parseTime } from './tz.ts';

/** Lines kept per event, and how the conversation around the announcing message is found (tune). */
export const EXCERPT_MAX = 30;
export const EXCERPT_BEFORE = 4;
export const EXCERPT_GAP_MS = 30 * 60_000;

type Line = { id: number; userId: number | null; author: string; body: string; at: string; t: number; text: boolean };

/** The messages next to one in the same chat, walking away from it while no pause is longer than the gap. Lines with no words still keep the walk going. */
function walk(circleId: number, from: number, dir: 'before' | 'after', fromTime: number, afterId: number): Line[] {
  const rows = all(
    `SELECT m.id, m.user_id AS userId, u.name AS author, m.body, m.transcript, m.created_at AS at
       FROM messages m LEFT JOIN users u ON u.id = m.user_id
      WHERE m.circle_id = ? AND m.id ${dir === 'before' ? '<' : '>'} ? AND m.id > ? AND m.kind != 'system' AND m.deleted_at IS NULL
      ORDER BY m.id ${dir === 'before' ? 'DESC' : 'ASC'} LIMIT 200`, circleId, from, afterId);
  const out: Line[] = [];
  let prev = fromTime;
  for (const r of rows) {
    const t = parseTime(String(r.at));
    if (Math.abs(t - prev) > EXCERPT_GAP_MS) break;
    prev = t;
    const body = String(r.body || r.transcript || '').trim();
    out.push({ id: Number(r.id), userId: r.userId == null ? null : Number(r.userId), author: String(r.author ?? ''), body, at: String(r.at), t, text: body.length > 0 });
  }
  return out;
}

/**
 * Freezes the conversation around a message into an event: up to four lines before it, the message itself, and the lines after it, thirty in all.
 * Lines that are already kept (and their hidden mark) are left as they are, so it is safe to run again when the conversation has grown.
 */
export function freezeExcerpt(entryId: number, circleId: number, anchorId: number) {
  const a = all('SELECT m.id, m.user_id AS userId, u.name AS author, m.body, m.transcript, m.created_at AS at FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.id = ? AND m.circle_id = ? AND m.deleted_at IS NULL', anchorId, circleId)[0];
  if (!a) return;
  const t0 = parseTime(String(a.at));
  const afterId = Number(one('SELECT agent_from_id AS a FROM circles WHERE id = ?', circleId)?.a ?? 0);   // nothing from before the agent was switched on is ever read
  const anchorBody = String(a.body || a.transcript || '').trim();
  const before = walk(circleId, anchorId, 'before', t0, afterId).filter(l => l.text).slice(0, EXCERPT_BEFORE).reverse();
  const roomAfter = EXCERPT_MAX - before.length - (anchorBody ? 1 : 0);
  const after = walk(circleId, anchorId, 'after', t0, afterId).filter(l => l.text).slice(0, Math.max(0, roomAfter));
  const lines: Array<Line & { anchor: boolean }> = [...before.map(l => ({ ...l, anchor: false }))];
  if (anchorBody) lines.push({ id: anchorId, userId: a.userId == null ? null : Number(a.userId), author: String(a.author ?? ''), body: anchorBody, at: String(a.at), t: t0, text: true, anchor: true });
  lines.push(...after.map(l => ({ ...l, anchor: false })));
  for (const l of lines) {
    run('INSERT OR IGNORE INTO archive_excerpt (entry_id, message_id, user_id, author, body, sent_at, anchor) VALUES (?, ?, ?, ?, ?, ?, ?)',
      entryId, l.id, l.userId, l.author, l.body, l.at, l.anchor ? 1 : 0);
  }
}

/**
 * Freezes exactly the conversation a reviewer pointed at: the text lines from the first message to the last, thirty at most.
 * When it is longer, the window keeps the announcing line (`anchorId`) in view.
 */
export function freezeRange(entryId: number, circleId: number, firstId: number, lastId: number, anchorId: number | null) {
  const rows = all(
    `SELECT m.id, m.user_id AS userId, u.name AS author, COALESCE(NULLIF(m.body, ''), m.transcript, '') AS body, m.created_at AS at
       FROM messages m LEFT JOIN users u ON u.id = m.user_id
      WHERE m.circle_id = ? AND m.id BETWEEN ? AND ? AND m.kind != 'system' AND m.deleted_at IS NULL ORDER BY m.id`, circleId, firstId, lastId)
    .filter(r => String(r.body).trim());
  let start = 0;
  if (rows.length > EXCERPT_MAX) {
    const at = anchorId === null ? 0 : Math.max(0, rows.findIndex(r => Number(r.id) === anchorId));
    start = Math.max(0, Math.min(at - EXCERPT_BEFORE, rows.length - EXCERPT_MAX));
  }
  for (const r of rows.slice(start, start + EXCERPT_MAX)) {
    run('INSERT OR IGNORE INTO archive_excerpt (entry_id, message_id, user_id, author, body, sent_at, anchor) VALUES (?, ?, ?, ?, ?, ?, ?)',
      entryId, r.id, r.userId ?? null, String(r.author ?? ''), String(r.body).trim(), r.at, Number(r.id) === anchorId ? 1 : 0);
  }
}
