import type { Db } from '../db.ts';

/**
 * 0041: one-to-one chats no longer wait as message requests (WhatsApp lets a message from someone new straight in).
 * The ones still waiting (request = 1) arrive now. A chat that was turned down (2) stays turned down, and a group
 * invitation is not touched.
 */
export function directRequestsThrough(db: Db) {
  db.exec(`UPDATE circle_members SET request = 0
            WHERE request = 1 AND circle_id IN (SELECT id FROM circles WHERE kind = 'direct')`);
}
