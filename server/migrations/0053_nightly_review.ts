import type { Db } from '../db.ts';

/**
 * 0053: the nightly review (docs/FAMILY-AGENT-NIGHTLY-DESIGN.md).
 * - circles.agent_mode: 'live' (every message is judged when it arrives, as before) or 'nightly' (the agent only flags during the day and the day is reviewed after the circle's midnight).
 * - circles.timezone: the circle's own time zone (an IANA name); NULL means the server default.
 * - agent_reviews: one row per circle and local day that the night job has dealt with, so a day is never reviewed twice, with the counts it saw.
 */
export function nightlyReview(db: Db) {
  const cols = db.prepare('PRAGMA table_info(circles)').all().map(r => String(r.name));
  if (!cols.includes('agent_mode')) db.exec("ALTER TABLE circles ADD COLUMN agent_mode TEXT NOT NULL DEFAULT 'live'");
  if (!cols.includes('timezone')) db.exec('ALTER TABLE circles ADD COLUMN timezone TEXT');
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_reviews (
      circle_id INTEGER NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
      day TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('closed','reviewed')),
      reason TEXT NOT NULL,
      note TEXT,
      messages INTEGER NOT NULL DEFAULT 0,
      images INTEGER NOT NULL DEFAULT 0,
      videos INTEGER NOT NULL DEFAULT 0,
      voice INTEGER NOT NULL DEFAULT 0,
      replies INTEGER NOT NULL DEFAULT 0,
      flagged INTEGER NOT NULL DEFAULT 0,
      entries INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (circle_id, day)
    );
  `);
}
