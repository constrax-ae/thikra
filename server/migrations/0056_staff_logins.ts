import type { Db } from '../db.ts';

/**
 * 0056: email and password sign-in for staff (admins), so they do not need a WhatsApp code.
 *
 * A separate table, one row per staff account that signs in by email. The phone number stays the way in for everybody else.
 * An admin added by email who has no Tamtim account gets a bare users row: users.phone is NOT NULL UNIQUE (from the baseline,
 * and rebuilding that table would touch every foreign key in the database), so that row holds a placeholder "staff:<letters>"
 * that no phone number can ever normalise to. Contacts, search and phone sign-in all match normalised numbers only, so such
 * an account can never sign in by phone or be found as a person.
 *
 * `disabled_at`: the person was removed from the team. The row stays (the address is not reused for a new account by accident).
 */
export function staffLogins(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS staff_logins (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      pw_hash TEXT NOT NULL,
      must_change INTEGER NOT NULL DEFAULT 1,
      fails INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER,
      disabled_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_login_at TEXT
    );
  `);
}
