import type { Db } from '../db.ts';

/**
 * 0038: Status, as WhatsApp's: a photo, a short video or a few words on a colour, seen for 24 hours by the people the
 * poster chose: their family (people in one of their family circles), their friends (people they chat with one to
 * one), or both. Who saw it is kept per status, for the poster only. The file is a blob like any other.
 */
export function status(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS statuses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('text','image','video')),
      body TEXT,
      bg TEXT,
      blob_hash TEXT REFERENCES blobs(hash),
      mime TEXT,
      size INTEGER,
      width INTEGER,
      height INTEGER,
      duration_ms INTEGER,
      thumb_hash TEXT REFERENCES blobs(hash),
      audience TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('family','friends','all')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS statuses_user ON statuses(user_id, expires_at);
    CREATE INDEX IF NOT EXISTS statuses_expiry ON statuses(expires_at);
    CREATE TABLE IF NOT EXISTS status_views (
      status_id INTEGER NOT NULL REFERENCES statuses(id) ON DELETE CASCADE,
      viewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      viewed_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (status_id, viewer_id)
    );
  `);
}
