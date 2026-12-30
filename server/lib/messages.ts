import { flag } from './ops.ts';
import { THRESHOLDS, assess, normalize, type Sensitivity } from '../../core/agent.ts';
import { eventTense } from '../../core/memory.ts';
import { attachMessage, localDay, recordEvent } from './memory.ts';
import { followUp } from './memoryAgent.ts';
import { all, one, run } from '../db.ts';
import { gate } from '../../core/gate.ts';
import { isReadOnly } from '../billing.ts';
import { isEncrypted } from './e2ee.ts';
import { freezeExcerpt } from './excerpt.ts';

// ---- messages -----------------------------------------------------------------

export const MSG_COLS = `m.id, m.seq, m.rev, m.user_id AS userId, u.name AS author, m.kind, m.body, m.transcript,
  m.audio_path IS NOT NULL AS hasAudio, m.archive_status AS archiveStatus, m.score, m.category, m.reason, m.created_at AS createdAt,
  m.deleted_at IS NOT NULL AS deleted, m.deleted_by AS deletedBy, m.reply_to AS replyToId, m.edited_at AS editedAt, m.forward_count AS forwardCount, m.sealed_on AS sealedOn,
  m.expires_at AS expiresAt, m.expired_at IS NOT NULL AS expired, m.view_once AS viewOnce,
  m.ciphertext, m.enc_kind AS encKind, m.epoch, m.ctl_target AS target`;
export function analyze(circleId: number, messageId: number, text: string, manual = false) {
  if (isEncrypted(circleId)) return;   // the server cannot read an encrypted chat, and nothing is derived from it
  const circle = one('SELECT sensitivity, agent_active, agent_mode FROM circles WHERE id = ?', circleId)!;
  if (!circle.agent_active || !flag('agent_enabled') || isReadOnly(circleId)) return;
  followUp(circleId, messageId, text);   // a correction or a reply about a memory goes to the model (server/lib/memoryAgent.ts)

  // AI gate: only messages with a usable signal go further. A manual request skips the gate
  // (the engine's absolute floor still applies). Gated-out messages stay ordinary chat.
  if (!manual) {
    const recent = all(
      "SELECT COALESCE(NULLIF(body, ''), transcript) AS t FROM messages WHERE circle_id = ? AND kind != 'system' AND id < ? ORDER BY id DESC LIMIT 30",
      circleId, messageId).map(row => normalize(String(row.t ?? '')));
    const g = gate(text, { recent });
    if (!g.pass || !g.routes.includes('archive')) {
      run("UPDATE messages SET archive_status = 'none', score = NULL, category = NULL, reason = ? WHERE id = ?", `gate:${g.reason}`, messageId);
      return;
    }
  }

  const r = assess(text, circle.sensitivity as Sensitivity, manual);
  // A nightly circle does not write memories during the day: what the rules would have kept is only flagged, and the night review
  // (server/lib/nightly.ts) deals with it after the circle's midnight. A live circle (the default) goes on as before.
  if (!manual && circle.agent_mode === 'nightly' && r.verdict === 'archived') {
    run("UPDATE messages SET archive_status = 'flagged', score = ?, category = ?, reason = ? WHERE id = ?", r.score, r.category, r.reason, messageId);
    return;
  }
  documentAssessed(circleId, messageId, text, r, circle.sensitivity as Sensitivity, manual);
}

/** What the rules do with a message they judged: a plan waits, a "what if" is dropped, an event becomes a memory. Live circles call it at once, nightly ones at night. */
export function documentAssessed(circleId: number, messageId: number, text: string, r: ReturnType<typeof assess>, sensitivity: Sensitivity, manual: boolean) {
  // Only an event that happened becomes a memory (event-memory spec §2–3): "we are celebrating tomorrow" and "what if…"
  // are kept out, unless someone asked by hand. Death and illness are states, not plans, and are never held back by tense.
  if (r.verdict === 'archived' && !manual && r.category !== 'passing' && r.category !== 'health') {
    const tense = eventTense(text);
    if (tense === 'planned' || tense === 'hypothetical') {
      // A plan waits as a memory to be confirmed (phase 3); a "what if" is nothing to keep.
      const keep = tense === 'planned' && flag('memory_pending');
      run("UPDATE messages SET archive_status = 'skipped', score = ?, category = ?, reason = ? WHERE id = ?",
        r.score, r.category, `agent:${keep ? 'pending' : tense}:${r.score}:${THRESHOLDS[sensitivity] ?? THRESHOLDS.medium}`, messageId);
      if (keep) recordEvent(circleId, messageId, text, r.category, false, true);
      return;
    }
  }
  run('UPDATE messages SET archive_status = ?, score = ?, category = ?, reason = ? WHERE id = ?',
    r.verdict, r.score, r.category, r.reason, messageId);
  if (r.verdict === 'archived') recordEvent(circleId, messageId, text, r.category, manual);
}

/** The memory a message already belongs to (as its first telling or a later one), if any. */
const memoryOf = (messageId: number) => one(
  `SELECT e.id FROM memory_sources s JOIN archive_entries e ON e.id = s.entry_id WHERE s.message_id = ? AND e.deleted_at IS NULL AND e.kind = 'event' ORDER BY e.id LIMIT 1`, messageId)
  ?? one("SELECT id FROM archive_entries WHERE message_id = ? AND deleted_at IS NULL AND kind = 'event' ORDER BY id LIMIT 1", messageId);

export type RequestError = 'agent_off' | 'no_content';
/**
 * Documenting on request (docs/FAMILY-AGENT-NIGHTLY-DESIGN.md, 3b): the author of a message, or a manager, asks. Never refused by the rules: no minimum
 * score, any text, a photo, a video or a voice note. It becomes a memory at once (with the rules' people, day and duplicate check when it has words),
 * and every photo and video of the message joins it, above the memory's cap. Asking again adds only what the first time missed.
 * Storage: memory photos are the chat's own files (no copy), so a request never runs into the storage quota (`storageFull` stays false).
 */
export function archiveByRequest(circleId: number, messageId: number, _actorId: number): { error: RequestError } | { entryId: number; storageFull: boolean } {
  const circle = one('SELECT sensitivity, agent_active FROM circles WHERE id = ?', circleId)!;
  if (!circle.agent_active || !flag('agent_enabled')) return { error: 'agent_off' };
  const msg = one('SELECT m.id, m.kind, m.body, m.transcript, m.created_at, u.name AS author FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.id = ? AND m.deleted_at IS NULL', messageId)!;
  const text = String(msg.body || msg.transcript || '').trim();
  const kinds = new Set(all("SELECT kind FROM media WHERE message_id = ? AND kind IN ('image','video','audio') AND thumb_of IS NULL", messageId).map(r => r.kind === 'audio' ? 'voice' : String(r.kind)));
  if (msg.kind === 'voice') kinds.add('voice');
  if (!text && !kinds.size) return { error: 'no_content' };
  const sens = circle.sensitivity as Sensitivity;
  const r = text ? assess(text, sens, true) : null;
  let entryId = Number(memoryOf(messageId)?.id ?? 0);
  if (!entryId && text) entryId = recordEvent(circleId, messageId, text, r?.verdict === 'rejected' ? null : r?.category ?? null, true)?.entryId ?? 0;
  if (!entryId) {
    // A photo, a video or a voice note with no words: the memory's title is a marker the screen puts into the reader's language.
    const title = kinds.size === 1 ? `media:${[...kinds][0]}` : 'media:mixed';
    entryId = Number(run(
      `INSERT INTO archive_entries (circle_id, message_id, title, summary, category, event_date, source, date_source, writer, updated_at, confirmation)
       VALUES (?, ?, ?, ?, NULL, ?, 'manual', 'message', 'rules', datetime('now'), 'confirmed')`,
      circleId, messageId, title, String(msg.author ?? ''), localDay(String(msg.created_at))).lastInsertRowid);
  }
  attachMessage(entryId, messageId, true);       // the message is a source, and every photo and video it carries joins, above the cap
  freezeExcerpt(entryId, circleId, messageId);   // the conversation may have grown since the memory was written
  run("UPDATE messages SET archive_status = 'archived', score = ?, category = ?, reason = ? WHERE id = ?",
    r?.score ?? 0, r?.category ?? null, `agent:archivedManual:${r?.score ?? 0}:${THRESHOLDS[sens] ?? THRESHOLDS.medium}`, messageId);
  return { entryId, storageFull: false };
}

/**
 * Take a documenting request back: the memory made from this message goes and the message is an ordinary one again.
 * A protected memory (an opened sealed letter) is never touched here. A member who is not a manager may take back only what was made by a request
 * (`source = 'manual'`); a memory the agent wrote by itself is removed by a manager, like any other. Returns how many were removed and how many were refused.
 */
export function withdrawArchive(messageId: number, manager: boolean): { removed: number; refused: number } {
  let removed = 0, refused = 0;
  for (const e of all('SELECT id, source, protected FROM archive_entries WHERE message_id = ? AND deleted_at IS NULL', messageId)) {
    if (e.protected || (!manager && e.source !== 'manual')) { refused++; continue; }
    run("UPDATE archive_entries SET deleted_at = datetime('now') WHERE id = ?", e.id);
    removed++;
  }
  if (!removed && !refused) {
    // The message only joined a memory another message told first: it leaves that memory (it and its photos), the memory stays.
    const media = all('SELECT id FROM media WHERE message_id = ?', messageId).map(r => Number(r.id));
    for (const s of all("SELECT s.entry_id AS id FROM memory_sources s JOIN archive_entries e ON e.id = s.entry_id WHERE s.message_id = ? AND e.deleted_at IS NULL AND e.protected = 0", messageId)) {
      run('DELETE FROM memory_sources WHERE entry_id = ? AND message_id = ?', s.id, messageId);
      if (media.length) run(`DELETE FROM memory_media WHERE entry_id = ? AND media_id IN (${media.map(() => '?').join(',')})`, s.id, ...media);
      removed++;
    }
  }
  if (removed > 0 && refused === 0) run("UPDATE messages SET archive_status = 'none', score = NULL, category = NULL, reason = NULL WHERE id = ?", messageId);
  return { removed, refused };
}
