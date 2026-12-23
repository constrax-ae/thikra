import type { Db } from '../db.ts';

/**
 * 0047: the morning summary of the day's reminders (TAM-05, "daily summary"). Off unless the person turns it on;
 * daily_summary_day is the local date it was last sent, so it goes once a day whatever the server's restarts.
 */
export function dailySummary(db: Db) {
  const cols = db.prepare('PRAGMA table_info(users)').all().map(r => String(r.name));
  if (!cols.includes('daily_summary')) db.exec('ALTER TABLE users ADD COLUMN daily_summary INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('daily_summary_day')) db.exec('ALTER TABLE users ADD COLUMN daily_summary_day TEXT');
}
