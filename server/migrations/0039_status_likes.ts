import type { Db } from '../db.ts';

/** 0039: a status can be liked (WhatsApp's heart): kept on the view, seen only by the poster, in their viewers list. */
export function statusLikes(db: Db) {
  const have = db.prepare('PRAGMA table_info(status_views)').all().map(r => String(r.name));
  if (!have.includes('liked_at')) db.exec('ALTER TABLE status_views ADD COLUMN liked_at TEXT');
}
