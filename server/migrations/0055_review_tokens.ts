import type { Db } from '../db.ts';

/** 0055: what each night review cost in model tokens, so a circle's monthly share can be held to a budget (docs/FAMILY-AGENT-NIGHTLY-DESIGN.md, section 11). */
export function reviewTokens(db: Db) {
  const cols = db.prepare('PRAGMA table_info(agent_reviews)').all().map(r => String(r.name));
  if (!cols.includes('input_tokens')) db.exec('ALTER TABLE agent_reviews ADD COLUMN input_tokens INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('output_tokens')) db.exec('ALTER TABLE agent_reviews ADD COLUMN output_tokens INTEGER NOT NULL DEFAULT 0');
}
