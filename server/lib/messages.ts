import { flag } from './ops.ts';
import { THRESHOLDS, assess, normalize, type Sensitivity } from '../../core/agent.ts';
import { eventTense } from '../../core/memory.ts';
import { recordEvent } from './memory.ts';
import { followUp } from './memoryAgent.ts';
import { all, one, run } from '../db.ts';
import { gate } from '../../core/gate.ts';
import { isReadOnly } from '../billing.ts';
import { isEncrypted } from './e2ee.ts';

// ---- messages -----------------------------------------------------------------

export const MSG_COLS = `m.id, m.seq, m.rev, m.user_id AS userId, u.name AS author, m.kind, m.body, m.transcript,
  m.audio_path IS NOT NULL AS hasAudio, m.archive_status AS archiveStatus, m.score, m.category, m.reason, m.created_at AS createdAt,
  m.deleted_at IS NOT NULL AS deleted, m.deleted_by AS deletedBy, m.reply_to AS replyToId, m.edited_at AS editedAt, m.forward_count AS forwardCount, m.sealed_on AS sealedOn,
  m.expires_at AS expiresAt, m.expired_at IS NOT NULL AS expired, m.view_once AS viewOnce,
  m.ciphertext, m.enc_kind AS encKind, m.epoch, m.ctl_target AS target`;
export function analyze(circleId: number, messageId: number, text: string, manual = false) {
  if (isEncrypted(circleId)) return;   // the server cannot read an encrypted chat, and nothing is derived from it
  const circle = one('SELECT sensitivity, agent_active FROM circles WHERE id = ?', circleId)!;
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
  // Only an event that happened becomes a memory (event-memory spec §2–3): "we are celebrating tomorrow" and "what if…"
  // are kept out, unless someone asked by hand. Death and illness are states, not plans, and are never held back by tense.
  if (r.verdict === 'archived' && !manual && r.category !== 'passing' && r.category !== 'health') {
    const tense = eventTense(text);
    if (tense === 'planned' || tense === 'hypothetical') {
      // A plan waits as a memory to be confirmed (phase 3); a "what if" is nothing to keep.
      const keep = tense === 'planned' && flag('memory_pending');
      run("UPDATE messages SET archive_status = 'skipped', score = ?, category = ?, reason = ? WHERE id = ?",
        r.score, r.category, `agent:${keep ? 'pending' : tense}:${r.score}:${THRESHOLDS[circle.sensitivity as Sensitivity] ?? THRESHOLDS.medium}`, messageId);
      if (keep) recordEvent(circleId, messageId, text, r.category, false, true);
      return;
    }
  }
  run('UPDATE messages SET archive_status = ?, score = ?, category = ?, reason = ? WHERE id = ?',
    r.verdict, r.score, r.category, r.reason, messageId);
  if (r.verdict === 'archived') recordEvent(circleId, messageId, text, r.category, manual);
}
