import type { Db } from '../db.ts';

/**
 * 0044: Status, the rest of WhatsApp's (TAM-10):
 *  - a voice status (kind 'voice'). The kind is checked by the table, and SQLite cannot change a CHECK in place, so the
 *    table is rebuilt the safe way (new table, copy, drop, rename, with foreign keys off so the views and likes that point
 *    at it are kept);
 *  - who may see a status, as WhatsApp's "Status privacy": everyone allowed by the audience (family / friends / both),
 *    "everyone except…" or "only share with…". The choice is a setting of the poster, and each status keeps the list it
 *    was posted with (a later change does not reach back, as in WhatsApp);
 *  - muting a person's status: their updates move to "Muted updates" for the one who muted them.
 */
export function statusMore(db: Db) {
  const kinds = String((db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'statuses'").get() as { sql?: string } | undefined)?.sql ?? '');
  if (!kinds.includes("'voice'")) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      BEGIN;
      CREATE TABLE statuses_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('text','image','video','voice')),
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
        expires_at TEXT NOT NULL,
        privacy TEXT NOT NULL DEFAULT 'audience' CHECK (privacy IN ('audience','except','only'))
      );
      INSERT INTO statuses_new (id, user_id, kind, body, bg, blob_hash, mime, size, width, height, duration_ms, thumb_hash, audience, created_at, expires_at)
        SELECT id, user_id, kind, body, bg, blob_hash, mime, size, width, height, duration_ms, thumb_hash, audience, created_at, expires_at FROM statuses;
      DROP TABLE statuses;
      ALTER TABLE statuses_new RENAME TO statuses;
      CREATE INDEX IF NOT EXISTS statuses_user ON statuses(user_id, expires_at);
      CREATE INDEX IF NOT EXISTS statuses_expiry ON statuses(expires_at);
      COMMIT;
      PRAGMA foreign_keys = ON;
    `);
    const broken = db.prepare('PRAGMA foreign_key_check').all();
    if (broken.length) throw new Error(`statuses rebuild left ${broken.length} broken references`);
  }
  db.exec(`
    -- The people on a status's "except" or "only" list, as it was when the status was posted.
    CREATE TABLE IF NOT EXISTS status_people (
      status_id INTEGER NOT NULL REFERENCES statuses(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (status_id, user_id)
    );
    -- The poster's setting for new statuses: the mode, and the people on each list (both lists are kept, as WhatsApp keeps them).
    CREATE TABLE IF NOT EXISTS status_privacy (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      mode TEXT NOT NULL DEFAULT 'audience' CHECK (mode IN ('audience','except','only'))
    );
    CREATE TABLE IF NOT EXISTS status_privacy_people (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      list TEXT NOT NULL CHECK (list IN ('except','only')),
      person_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, list, person_id)
    );
    -- Whose updates I muted.
    CREATE TABLE IF NOT EXISTS status_mutes (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      muted_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, muted_id)
    );
  `);
}
