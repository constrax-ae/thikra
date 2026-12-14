import type { Db } from '../db.ts';

/**
 * 0037: who may see a person's photo and "about" line, and who may put them straight into a group.
 * Each is 'everyone' (as it was), 'family' (people in one of their family circles) or 'nobody',
 * the same three answers as users.last_seen_privacy.
 */
export function privacyAudiences(db: Db) {
  const have = db.prepare('PRAGMA table_info(users)').all().map(r => String(r.name));
  for (const col of ['photo_privacy', 'about_privacy', 'group_add_privacy'])
    if (!have.includes(col)) db.exec(`ALTER TABLE users ADD COLUMN ${col} TEXT NOT NULL DEFAULT 'everyone'`);
}
