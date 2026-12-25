import type { Db } from '../db.ts';

/**
 * 0049: event memories (Nabeel's "Temtem – Intelligent Event Memory & Family Tree", phase 1). An archive entry becomes a
 * memory of one event: where it happened, who from the family tree it belongs to (one main person and the others who
 * took part), the photos and videos that were shared with it, every message that told of it (so the same event told
 * twice is one memory), and the history of every correction made to it. One event is stored once and linked to many people.
 * Also: plans waiting to be confirmed (`confirmation`, `pending_until`), the agent's open question (`question`), memories
 * restricted to some family members (`restricted`, `memory_access`), parent and spouse links between family-tree people
 * (`person_links`, always set by a person), and each person's choice to keep their photos in memories after deleting the message.
 */
export function eventMemory(db: Db) {
  const add = (sql: string) => { try { db.exec(sql); } catch { /* column already there */ } };
  add('ALTER TABLE archive_entries ADD COLUMN location TEXT');
  add('ALTER TABLE archive_entries ADD COLUMN date_source TEXT');   // text | message | person | model: where the event's day came from
  add('ALTER TABLE archive_entries ADD COLUMN writer TEXT');        // rules | model | person: who wrote the title and description last
  add('ALTER TABLE archive_entries ADD COLUMN updated_at TEXT');
  add("ALTER TABLE archive_entries ADD COLUMN confirmation TEXT NOT NULL DEFAULT 'confirmed'");   // confirmed | pending (a plan waiting to happen)
  add('ALTER TABLE archive_entries ADD COLUMN pending_until TEXT');                              // a plan nobody confirms is dropped quietly after this day
  add('ALTER TABLE archive_entries ADD COLUMN question TEXT');                                   // who | when: what the agent asked the family
  add('ALTER TABLE archive_entries ADD COLUMN asked INTEGER NOT NULL DEFAULT 0');                // the question was put in the chat
  add('ALTER TABLE archive_entries ADD COLUMN restricted INTEGER NOT NULL DEFAULT 0');           // only the people in memory_access (and managers, and its tellers) see it
  add('ALTER TABLE users ADD COLUMN keep_memory_photos INTEGER');                                // null: the default in server/lib/memory.ts
  db.exec(`
    CREATE TABLE IF NOT EXISTS memory_people (
      entry_id INTEGER NOT NULL REFERENCES archive_entries(id) ON DELETE CASCADE,
      person_id INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('primary','participant','relative')),   -- relative: linked through the tree (parents, siblings), not said to be there
      PRIMARY KEY (entry_id, person_id)
    );
    CREATE INDEX IF NOT EXISTS memory_people_person ON memory_people(person_id);
    CREATE TABLE IF NOT EXISTS memory_media (
      entry_id INTEGER NOT NULL REFERENCES archive_entries(id) ON DELETE CASCADE,
      media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
      added_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (entry_id, media_id)
    );
    CREATE INDEX IF NOT EXISTS memory_media_media ON memory_media(media_id);
    CREATE TABLE IF NOT EXISTS memory_sources (
      entry_id INTEGER NOT NULL REFERENCES archive_entries(id) ON DELETE CASCADE,
      message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      PRIMARY KEY (entry_id, message_id)
    );
    CREATE INDEX IF NOT EXISTS memory_sources_message ON memory_sources(message_id);
    CREATE TABLE IF NOT EXISTS memory_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_id INTEGER NOT NULL REFERENCES archive_entries(id) ON DELETE CASCADE,
      actor TEXT NOT NULL CHECK (actor IN ('agent','model','person')),
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      field TEXT NOT NULL,
      before TEXT,
      after TEXT,
      at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS memory_history_entry ON memory_history(entry_id, id);
    CREATE TABLE IF NOT EXISTS memory_access (
      entry_id INTEGER NOT NULL REFERENCES archive_entries(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (entry_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS person_links (
      person_id INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
      related_id INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('parent','spouse')),   -- parent: related_id is person_id's parent
      PRIMARY KEY (person_id, related_id, kind)
    );
    CREATE INDEX IF NOT EXISTS person_links_related ON person_links(related_id);
    CREATE INDEX IF NOT EXISTS archive_pending ON archive_entries(circle_id, confirmation);
  `);
  // Entries made before this told of one message each: that message is their source.
  db.exec('INSERT OR IGNORE INTO memory_sources (entry_id, message_id) SELECT id, message_id FROM archive_entries WHERE message_id IS NOT NULL AND message_id IN (SELECT id FROM messages)');
}
