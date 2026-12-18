import type { Db } from '../db.ts';

/**
 * 0043: "Delete chat" for one person, as in WhatsApp: the chat is cleared for them and leaves their list, and comes back
 * by itself with the next message (QA #30). Nothing changes for the other person.
 */
export function chatDeleted(db: Db) {
  db.exec('ALTER TABLE chat_prefs ADD COLUMN deleted_chat INTEGER NOT NULL DEFAULT 0');
}
