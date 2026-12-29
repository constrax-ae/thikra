import type { Db } from '../db.ts';

/**
 * 0051: one row per device per call with how the call's media connection went (Voice Calling Migration V2.1, monitoring):
 * the path (direct or through the TURN relay, and the relay's transport), set-up time, round trip, jitter, loss, bytes that
 * went through the relay, reconnections, and how it ended. Written by the apps at the end of a call (POST /api/calls/report);
 * read as totals on the admin Ops page. No audio, no message content, no IP addresses.
 */
export function callQuality(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS call_quality (
      id INTEGER PRIMARY KEY,
      call_id TEXT NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      grp INTEGER NOT NULL DEFAULT 0,
      platform TEXT NOT NULL,
      provider TEXT NOT NULL,
      path TEXT NOT NULL,
      proto TEXT,
      outcome TEXT NOT NULL,
      setup_ms INTEGER,
      secs INTEGER NOT NULL DEFAULT 0,
      rtt_ms INTEGER,
      jitter_ms INTEGER,
      loss_pct REAL,
      relay_bytes INTEGER NOT NULL DEFAULT 0,
      reconnects INTEGER NOT NULL DEFAULT 0,
      reconnects_ok INTEGER NOT NULL DEFAULT 0,
      at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (call_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS call_quality_at ON call_quality(at);
  `);
}
