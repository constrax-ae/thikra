import type { Db } from '../db.ts';

/**
 * 0040: message_cards gains the 'status' type — a reply to someone's status carries the status quoted above the words
 * (who, its kind, its words, a small picture), as WhatsApp shows it, and keeps it after the 24 hours. SQLite cannot
 * widen a CHECK, so the table is rebuilt as in 0031; nothing points at it, so copying the rows across is the whole of it.
 */
export function statusReplyCards(db: Db) {
  const sql = String(db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'message_cards'").all()[0]?.sql ?? '');
  if (!sql || sql.includes("'status'")) return;
  db.exec(`CREATE TABLE message_cards_new (
    message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('link','gif','sticker','contact','location','live','status')),
    data TEXT NOT NULL
  )`);
  db.exec('INSERT INTO message_cards_new (message_id, type, data) SELECT message_id, type, data FROM message_cards');
  db.exec('DROP TABLE message_cards');
  db.exec('ALTER TABLE message_cards_new RENAME TO message_cards');
}
