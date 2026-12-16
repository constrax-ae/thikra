import { all, run } from '../db.ts';
import { e2eeEnabled } from './e2ee.ts';
import { circleChanged, systemMessage } from './helpers.ts';

// ---- chats made before encryption was switched on ------------------------------------------------------------------------------------------
// A one-to-one chat or an ordinary group made while the server had encryption off stays readable: its type was fixed when it was made. WhatsApp has no
// readable chats, so these move to encryption IN PLACE, once, one way: from the switch on, every new message is encrypted on the devices; the messages
// from before stay as they were (as WhatsApp's own switch-over did) and a notice in the chat marks the line. Nothing ever goes back from encrypted to readable.
// The chat's keys are made by the first member's device that opens it (epoch 0: nobody has started it yet), exactly as for a chat made encrypted.
//
// Left readable, on purpose:
// - family circles: the memory archive, the agent and the yearly book read them on the server;
// - a one-to-one chat whose two people already have an encrypted chat with each other: switching it would give the pair two encrypted chats;
// - a chat with a sealed letter still waiting to open in it: the server posts that letter's words, which it cannot do into an encrypted chat.

export type Skip = 'has_encrypted_pair' | 'sealed_waiting';
export interface OldChat { id: number; kind: 'direct' | 'group'; members: number; messages: number; skip: Skip | null }

/** Every readable one-to-one chat and ordinary group, with why it would be left alone (null: it can switch). */
export function oldChats(): OldChat[] {
  return all(
    `SELECT c.id, c.kind,
            (SELECT COUNT(*) FROM circle_members m WHERE m.circle_id = c.id) AS members,
            (SELECT COUNT(*) FROM messages x WHERE x.circle_id = c.id AND x.kind != 'system') AS messages,
            CASE
              WHEN c.kind = 'direct' AND EXISTS (
                SELECT 1 FROM circles d
                 WHERE d.kind = 'direct' AND d.encrypted = 1 AND d.deleted_at IS NULL AND d.id != c.id
                   AND (SELECT COUNT(*) FROM circle_members dm WHERE dm.circle_id = d.id AND dm.user_id IN (SELECT user_id FROM circle_members WHERE circle_id = c.id))
                     = (SELECT COUNT(*) FROM circle_members WHERE circle_id = c.id)
                   AND (SELECT COUNT(*) FROM circle_members WHERE circle_id = c.id) > 0) THEN 'has_encrypted_pair'
              WHEN EXISTS (SELECT 1 FROM sealed_messages s WHERE s.status IN ('sealed', 'waiting')
                             AND (s.circle_id = c.id OR (c.kind = 'direct' AND s.recipient_id IS NOT NULL
                                  AND s.author_id IN (SELECT user_id FROM circle_members WHERE circle_id = c.id)
                                  AND s.recipient_id IN (SELECT user_id FROM circle_members WHERE circle_id = c.id)))) THEN 'sealed_waiting'
              ELSE NULL END AS skip
       FROM circles c
      WHERE c.deleted_at IS NULL AND c.encrypted = 0 AND c.kind IN ('direct', 'group')
      ORDER BY c.id`) as unknown as OldChat[];
}

/** Switch one chat to encryption. Returns false when it is not one that may switch (or encryption is off on this server). */
export function encryptOldChat(circleId: number): boolean {
  if (!e2eeEnabled()) return false;
  const c = oldChats().find(x => x.id === circleId);
  if (!c || c.skip) return false;
  const r = run("UPDATE circles SET encrypted = 1, e2ee_epoch = 0, e2ee_min_epoch = 0 WHERE id = ? AND encrypted = 0 AND kind IN ('direct', 'group') AND deleted_at IS NULL", circleId);
  if (Number(r.changes) !== 1) return false;
  // A stale commit log could only exist from a test; a chat that was never encrypted has none, and its first commit must be epoch 1.
  run('DELETE FROM e2ee_commits WHERE circle_id = ?', circleId);
  systemMessage(circleId, 'encrypted');
  circleChanged(circleId);
  return true;
}

/** Switch every chat that may switch, except the ones listed. Returns what was switched and what was left, with why. */
export function encryptOldChats(except: number[] = []): { switched: number[]; left: Array<{ id: number; why: Skip | 'kept' }> } {
  const switched: number[] = [], left: Array<{ id: number; why: Skip | 'kept' }> = [];
  if (!e2eeEnabled()) return { switched, left };
  for (const c of oldChats()) {
    if (c.skip) { left.push({ id: c.id, why: c.skip }); continue; }
    if (except.includes(c.id)) { left.push({ id: c.id, why: 'kept' }); continue; }   // the owner asked to keep these readable for now (a demo's chats)
    if (encryptOldChat(c.id)) switched.push(c.id);
  }
  return { switched, left };
}
