import type { Db } from '../db.ts';

/**
 * 0054: the frozen text excerpt of an archive event (docs/FAMILY-AGENT-NIGHTLY-DESIGN.md, section 3a): the relevant lines of the conversation,
 * kept as text (who said it, what, when) so the event still reads the same later. The screen draws them as chat bubbles; they become an image only on export.
 * Deleting a message for everyone removes its line. `hidden` is set by the author of the line or a manager; the line is then shown to them only.
 */
export function archiveExcerpt(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS archive_excerpt (
      entry_id INTEGER NOT NULL REFERENCES archive_entries(id) ON DELETE CASCADE,
      message_id INTEGER NOT NULL,
      user_id INTEGER,
      author TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      sent_at TEXT NOT NULL,
      anchor INTEGER NOT NULL DEFAULT 0,
      hidden INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (entry_id, message_id)
    );
    CREATE INDEX IF NOT EXISTS idx_archive_excerpt_message ON archive_excerpt(message_id);
  `);
}
