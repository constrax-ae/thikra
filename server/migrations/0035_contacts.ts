import type { Db } from '../db.ts';

/**
 * 0035: who put this person in this chat.
 *  - circle_members.invited_by — the member who added them. For someone who did not already share a chat
 *    with that member, the row starts as a waiting invitation (request = 1), and this column is the one
 *    thing that says whose invitation it is, so the accept / decline / report screen can name them.
 *    Null for everyone who joined by the invite link or an approval, and for the people already in a chat.
 */
export function contacts(db: Db) {
  const cols = db.prepare('PRAGMA table_info(circle_members)').all().map(r => String(r.name));
  if (!cols.includes('invited_by')) db.exec('ALTER TABLE circle_members ADD COLUMN invited_by INTEGER');
}
