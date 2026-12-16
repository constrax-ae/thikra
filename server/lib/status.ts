import { all, run } from '../db.ts';
import { dropBlobIfUnused } from './deletes.ts';

// Taking statuses down (by their poster, at the end of their 24 hours, or with the account). No routes here, so the
// account routes can use it without registering the status routes ahead of the sign-in check.

/** Delete statuses and, where nothing else uses them, their files. */
export async function removeStatuses(rows: Array<Record<string, unknown>>) {
  for (const s of rows) run('DELETE FROM statuses WHERE id = ?', s.id);
  for (const s of rows) for (const h of [s.blob_hash, s.thumb_hash]) if (typeof h === 'string' && h) await dropBlobIfUnused(h);
}
/** Statuses past their 24 hours go, files and all. Returns how many. */
export async function sweepStatuses(): Promise<number> {
  const due = all("SELECT id, blob_hash, thumb_hash FROM statuses WHERE expires_at <= datetime('now')");
  await removeStatuses(due);
  return due.length;
}
