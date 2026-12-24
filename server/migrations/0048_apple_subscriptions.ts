import type { Db } from '../db.ts';

/**
 * 0048: storage plans bought in the iPhone app (TAM-15). One row per Apple subscription (its original transaction id), naming
 * the family it pays for, so Apple's later notifications (renewed, expired, refunded) reach the right family. Apple's own
 * notification ids are kept once, so a notification Apple sends twice is applied once.
 */
export function appleSubscriptions(db: Db) {
  db.exec(`CREATE TABLE IF NOT EXISTS apple_subscriptions (
    original_transaction_id TEXT PRIMARY KEY,
    circle_id INTEGER NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    product_id TEXT NOT NULL,
    expires_at TEXT,
    environment TEXT,
    revoked INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS apple_subscriptions_circle ON apple_subscriptions (circle_id)');
  db.exec(`CREATE TABLE IF NOT EXISTS apple_notifications (
    uuid TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    received_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
}
