import type { Db } from '../db.ts';

/**
 * 0045, for Nabeel's requirements:
 *  - reminders kept by the server (TAM-03..05): made by hand or suggested from a chat (rule-based now, the AI model once
 *    there is a key), delivered when due even with the app closed, with the people a shared one is for;
 *  - a call log (TAM-08 Calls tab): who called whom, in which chat, how it ended and for how long;
 *  - mentions in a status (TAM-10).
 * Only new tables and one new column on users, so nothing that exists is touched.
 */
export function remindersCalls(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      notes TEXT,
      due_at TEXT NOT NULL,                       -- ISO, UTC
      tz TEXT NOT NULL DEFAULT 'UTC',             -- the owner's zone when set: a repeat keeps its local time
      repeat TEXT CHECK (repeat IN ('daily','weekly','monthly','yearly')),
      state TEXT NOT NULL DEFAULT 'scheduled' CHECK (state IN ('suggested','scheduled','done','dismissed')),
      snoozed_until TEXT,
      source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','ai')),
      circle_id INTEGER REFERENCES circles(id) ON DELETE SET NULL,
      message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
      shared INTEGER NOT NULL DEFAULT 0,
      client_id TEXT,                             -- a device's own id for it: creating it twice makes it once
      fired_at TEXT,                              -- when this occurrence was delivered
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS reminders_owner ON reminders(owner_id, state, due_at);
    CREATE INDEX IF NOT EXISTS reminders_due ON reminders(state, due_at);
    CREATE UNIQUE INDEX IF NOT EXISTS reminders_client ON reminders(owner_id, client_id) WHERE client_id IS NOT NULL;
    -- One suggestion per person per message: a message read twice does not suggest twice.
    CREATE UNIQUE INDEX IF NOT EXISTS reminders_from_message ON reminders(owner_id, message_id) WHERE source = 'ai' AND message_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS reminder_people (
      reminder_id INTEGER NOT NULL REFERENCES reminders(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (reminder_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS call_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      circle_id INTEGER REFERENCES circles(id) ON DELETE SET NULL,
      caller_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      callee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      outcome TEXT NOT NULL CHECK (outcome IN ('answered','missed','declined')),
      secs INTEGER NOT NULL DEFAULT 0,
      at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS call_log_caller ON call_log(caller_id, at);
    CREATE INDEX IF NOT EXISTS call_log_callee ON call_log(callee_id, at);
    CREATE TABLE IF NOT EXISTS status_mentions (
      status_id INTEGER NOT NULL REFERENCES statuses(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (status_id, user_id)
    );
  `);
  const cols = (db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map(c => c.name);
  // Reminder suggestions from chats: on unless the person turns them off ("within user-enabled settings").
  if (!cols.includes('reminder_suggestions')) db.exec('ALTER TABLE users ADD COLUMN reminder_suggestions INTEGER NOT NULL DEFAULT 1');
  // The person's time zone (IANA, sent by their phone or browser): "tomorrow at 5" means 5 where they are.
  if (!cols.includes('tz')) db.exec('ALTER TABLE users ADD COLUMN tz TEXT');
}
