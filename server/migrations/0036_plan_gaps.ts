import type { Db } from '../db.ts';

/**
 * 0036: the last three things the chat plan asks for that the schema had no room for.
 *  - users.link_previews — plan §15 "a setting to turn previews off". With it off the server never fetches the
 *    page behind a link this person sends, and no card is attached.
 *  - users.wallpaper — plan §22 "for one chat or for all chats". A chat's own choice (chat_prefs.wallpaper) wins;
 *    null there means "follow my default", and the value 'none' is how one chat says plain.
 *  - wallpapers — plan §22 "or your own photo". One row per picture a person uploaded, so a chat can point at it
 *    with the value 'photo:<id>'. Only the owner can see or use their own.
 */
export function planGaps(db: Db) {
  const cols = (t: string) => db.prepare(`PRAGMA table_info(${t})`).all().map(r => String(r.name));
  const users = cols('users');
  if (!users.includes('link_previews')) db.exec('ALTER TABLE users ADD COLUMN link_previews INTEGER NOT NULL DEFAULT 1');
  if (!users.includes('wallpaper')) db.exec('ALTER TABLE users ADD COLUMN wallpaper TEXT');
  db.exec(`CREATE TABLE IF NOT EXISTS wallpapers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    blob_hash TEXT NOT NULL,
    mime TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS wallpapers_user ON wallpapers (user_id, id)');
}
