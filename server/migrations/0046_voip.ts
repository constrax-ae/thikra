import type { Db } from '../db.ts';

/**
 * 0046: iPhones' VoIP push tokens (Apple PushKit), kept apart from the ordinary push tokens: a VoIP push wakes the app
 * and must show an incoming call at once, so it is used for calls and nothing else (TAM-08, ringing with the app closed).
 */
export function voip(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS voip_tokens (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      env TEXT NOT NULL CHECK (env IN ('production','sandbox')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_ok_at TEXT
    );
    CREATE INDEX IF NOT EXISTS voip_tokens_user ON voip_tokens(user_id);
  `);
}
