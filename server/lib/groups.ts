import { all, one, run, type Row } from '../db.ts';
import { live, memberJoined } from '../live.ts';
import { circleChanged, ensurePerson, systemMessage } from './helpers.ts';
import { memberAdded } from './e2ee.ts';

// ---- groups: joining ---------------------------------------------------------------------------

/** GRP-01: the specification's proposed ceiling for one chat. */
export const MAX_MEMBERS = 256;
/** Is there room for one more? (Checked before anyone is let in, by every path: invite link, approval, direct add.) */
export const chatIsFull = (circleId: number) =>
  Number(one('SELECT COUNT(*) AS n FROM circle_members WHERE circle_id = ?', circleId)!.n) >= MAX_MEMBERS;

/** Where the chat is now, so a member added here reads only from this point on when the group says 'since_join'. */
const hereNow = (circleId: number) => Number(one('SELECT COALESCE(MAX(seq), 0) AS s FROM messages WHERE circle_id = ?', circleId)!.s) || 0;

/**
 * Put a person into a chat as an ordinary member, with the notice everyone sees. (The one way a member is added by
 * invite, approval, or by a member who chose them from their contacts.) `joined_seq` records where they came in, so a
 * group whose history policy is 'since_join' can keep what was said before them to itself (GRP-02).
 *
 * `by` is the member who added them: the chat then says "X added Y" instead of "Y joined", as in WhatsApp.
 */
export function addMember(circleId: number, user: Row, by?: Row) {
  run("INSERT INTO circle_members (circle_id, user_id, role, joined_seq, request, invited_by) VALUES (?, ?, 'member', ?, 0, ?) ON CONFLICT(circle_id, user_id) DO UPDATE SET request = 0",
    circleId, user.id, hereNow(circleId), by ? by.id : null);
  run('DELETE FROM join_requests WHERE circle_id = ? AND user_id = ?', circleId, user.id);
  ensurePerson(circleId, user);
  memberJoined(circleId, [user.id as number]);
  if (by) systemMessage(circleId, 'added', { by: by.id as number, name: by.name as string, who: user.name as string, uid: user.id as number });
  else systemMessage(circleId, 'joined', { by: user.id as number, name: user.name as string });
  circleChanged(circleId);
  memberAdded(circleId, user.id as number);   // an encrypted chat: a device of the group must add this person's devices
}

/**
 * A member chose someone from their contacts who does not share a chat with them yet: the group waits for that
 * person's answer instead of pulling them in. The row exists (so the invitation can be shown, read and answered,
 * exactly like a message request from a stranger) but it stays out of their chat list, wakes no phone, sends no
 * read receipt, and is in no encryption group until they accept — `requests/:id/accept` finishes the join.
 * Asking a second time after a refusal simply puts the invitation back.
 */
export function inviteMember(circleId: number, user: Row, by: Row) {
  run("INSERT INTO circle_members (circle_id, user_id, role, joined_seq, request, invited_by) VALUES (?, ?, 'member', ?, 1, ?) ON CONFLICT(circle_id, user_id) DO UPDATE SET request = 1, invited_by = excluded.invited_by",
    circleId, user.id, hereNow(circleId), by.id);
  run('DELETE FROM join_requests WHERE circle_id = ? AND user_id = ?', circleId, user.id);
  memberJoined(circleId, [user.id as number]);   // their own screen hears about the invitation; the chat itself is told nothing
}

/** The owner and admins of a chat. */
export const managersOf = (circleId: number): number[] =>
  all("SELECT user_id AS id FROM circle_members WHERE circle_id = ? AND role IN ('owner','admin')", circleId).map(r => r.id as number);

/** The list of people waiting for approval changed: only the managers are told (an ordinary member never learns who asked). */
export const tellManagers = (circleId: number) => live.publishTo(managersOf(circleId), { t: 'join_requests', circle: circleId });
