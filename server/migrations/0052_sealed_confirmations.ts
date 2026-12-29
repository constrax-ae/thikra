import type { Db } from '../db.ts';

/**
 * 0052: the writer of a sealed letter that opens at an event or after their death chooses how many different members must
 * confirm, in the chat, that it happened (1 to 5; from Naser's family-agent handover, owner decision). NULL keeps the earlier
 * automatic rule, so letters written before keep behaving as they did.
 */
export function sealedConfirmations(db: Db) {
  const cols = db.prepare('PRAGMA table_info(sealed_messages)').all().map(r => String((r as { name: unknown }).name));
  if (!cols.includes('confirmations')) db.exec('ALTER TABLE sealed_messages ADD COLUMN confirmations INTEGER');
}
