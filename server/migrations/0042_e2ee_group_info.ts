import type { Db } from '../db.ts';

/**
 * 0042: the "how to join" of each encrypted chat (an MLS GroupInfo, public by design: it holds no message key). A member's device leaves it after
 * each key change, so a person's new or reinstalled phone can join the chat by itself, as on WhatsApp, without waiting for anyone to be online.
 */
export function e2eeGroupInfo(db: Db) {
  db.exec(`CREATE TABLE IF NOT EXISTS e2ee_group_info (
    circle_id INTEGER PRIMARY KEY REFERENCES circles(id) ON DELETE CASCADE,
    epoch INTEGER NOT NULL,
    device_id INTEGER NOT NULL,
    data BLOB NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
}
