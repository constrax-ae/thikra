import type { Db } from '../db.ts';

/**
 * 0050: the family-memory agent's decisions (the client's TamTim Family Memory prompt). A memory now carries the status the
 * agent gave it (`memory_status`: upcoming | completed | postponed | cancelled; null on older rows, read from `confirmation`),
 * how precisely its day is known (`date_precision`: day | month | year | none, null = day), the stated wording when the day
 * could not be resolved (`event_date_text`), and event-specific facts as a JSON object (`details`). `event_date` stays NOT NULL:
 * it is the day the archive sorts by; with precision `none` (a postponed event, or one whose day is unknown) it is only that.
 * `memory_deferrals` remembers announcements the agent deferred for clarification, so a reply such as "قصدي يزن" within two
 * days is read together with the announcement.
 */
export function memoryDecisions(db: Db) {
  const add = (sql: string) => {
    try { db.exec(sql); } catch (e) { if (!/duplicate column/i.test(String((e as Error)?.message ?? e))) throw e; }   // only "already there" is fine
  };
  add('ALTER TABLE archive_entries ADD COLUMN memory_status TEXT');
  add('ALTER TABLE archive_entries ADD COLUMN date_precision TEXT');
  add('ALTER TABLE archive_entries ADD COLUMN event_date_text TEXT');
  add('ALTER TABLE archive_entries ADD COLUMN details TEXT');
  db.exec(`
    CREATE TABLE IF NOT EXISTS memory_deferrals (
      circle_id INTEGER NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
      message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (circle_id, message_id)
    );
  `);
}
