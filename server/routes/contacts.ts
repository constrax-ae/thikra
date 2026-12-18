import { mayAddToGroup, photoSql } from '../lib/audience.ts';
import { all, one, type Row } from '../db.ts';
import { app } from '../app.ts';
import { addMember, chatIsFull, inviteMember } from '../lib/groups.ts';
import { circleAccess, isFrozen, isManager, limited, normPhone } from '../lib/helpers.ts';
import { knownTo } from '../lib/circles.ts';
import { count } from '../metrics.ts';

// ---- contacts ----------------------------------------------------------------------------------
// Two routes, both answering the same question from the client's side: "which of the people I already know are
// here?" What travels is phone numbers in canonical form and nothing else — no names, no address-book entries —
// and the server keeps no record of what was asked. On a phone the app sends the numbers of the contacts the
// system let it read (on iOS the person may grant only some of them); on the web the person types or pastes them.
//
// Both routes answer "is this number registered", so both are rate-limited twice over: per ten minutes, so no
// client can hammer them, and per day, so an account cannot quietly map a country's numbers over weeks. The
// limits are far above any real address book and far below useful enumeration.

/** Numbers in one lookup. A full address book is sent in pages of this size. */
const MAX_LOOKUP = 500;
/** Lookups per ten minutes, and per day: 20,000 numbers in a sitting (the first read of a very big address book; the app
 *  keeps the answers for half a day, so later openings ask about little or nothing), 60,000 in a day. */
const LOOKUPS_10M = 40;
const LOOKUPS_DAY = 120;
/** People added to a group in one go. */
const MAX_ADD = 50;

/**
 * The numbers of one request in canonical form, de-duplicated, keeping the spelling the client sent so it can match
 * the answer back to its own row. Anything that cannot be a phone number is dropped, and so is the caller's own
 * number: almost every address book holds it, and it is neither a contact to chat with nor a person to invite.
 */
function asked(list: unknown, limit: number, mine: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!Array.isArray(list)) return out;
  for (const raw of list.slice(0, limit)) {
    const phone = normPhone(String(raw ?? ''));
    if (phone && phone !== mine && !out.has(phone)) out.set(phone, String(raw));
  }
  return out;
}

/**
 * The people behind these numbers, where they have an account. Someone who blocked you, or whom you blocked, is
 * reported as not being here at all: a block must not become a way of confirming that a number is registered.
 */
function peopleBehind(phones: string[], meId: number): Map<string, Row> {
  if (!phones.length) return new Map();
  const rows = all(
    `SELECT id, name, phone, ${photoSql(meId)} AS avatarAt FROM users
      WHERE phone IN (${phones.map(() => '?').join(',')}) AND id != ?
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id = users.id AND b.blocked_id = ?) OR (b.user_id = ? AND b.blocked_id = users.id))`,
    ...phones, meId, meId, meId);
  return new Map(rows.map(r => [String(r.phone), r]));
}

/**
 * Which of these numbers are on Tamtim, with the name and photo the person chose themselves. The client sends only
 * the contacts it was told to check, and nothing is stored: the answer is computed and forgotten.
 * Rate-limited, like /api/direct, so the route cannot be walked through to map a country's numbers.
 */
app.post('/api/contacts/lookup', async c => {
  const u = c.get('user');
  const b = await c.req.json().catch(() => ({}));
  if (!Array.isArray(b.phones)) return c.json({ error: 'invalid_request' }, 400);
  if (b.phones.length > MAX_LOOKUP) return c.json({ error: 'too_many_numbers' }, 413);
  if (await limited(`contacts:${u.id}`, LOOKUPS_10M, 10 * 60_000)
   || await limited(`contacts-day:${u.id}`, LOOKUPS_DAY, 24 * 3600_000)) return c.json({ error: 'too_many_requests' }, 429);
  const want = asked(b.phones, MAX_LOOKUP, String(u.phone));
  const found = peopleBehind([...want.keys()], u.id as number);
  count('contacts_lookup');
  return c.json({
    contacts: [...want].map(([phone, given]) => {
      const row = found.get(phone);
      return row
        ? { phone: given, e164: phone, onTamtim: true, id: row.id, name: row.name, avatarAt: row.avatarAt ?? null }
        : { phone: given, e164: phone, onTamtim: false };
    }),
  });
});

/**
 * WhatsApp's "Add members": a member picks people from their contacts and the group takes them in.
 *
 * Who may: the group's own invite policy (`admins` or `members`) — the same rule as the invite link.
 * What happens to each person:
 *  - someone you already share a chat or a circle with is added straight away, and the chat says "you added them";
 *  - anyone else is invited and the group waits for their answer, so a stranger cannot push people into groups;
 *  - a block either way, a full chat, a number with no account, or an id of someone you do not know is
 *    reported back and nothing is done.
 * Numbers with no account come back under `notOnTamtim`, which is what the app turns into an SMS or WhatsApp invite.
 */
app.post('/api/circles/:id/members', async c => {
  const a = circleAccess(c);
  if (!a) return c.json({ error: 'not_found' }, 404);
  const circle = one('SELECT kind, invite_policy AS policy FROM circles WHERE id = ?', a.circleId)!;
  if (circle.kind === 'direct') return c.json({ error: 'forbidden' }, 403);   // a one-to-one chat has no members to add
  if (!isManager(a.role) && circle.policy !== 'members') return c.json({ error: 'forbidden' }, 403);
  if (isFrozen(a.circleId)) return c.json({ error: 'circle_frozen' }, 423);
  if (await limited(`addmem:${a.user.id}`, 20, 10 * 60_000)) return c.json({ error: 'too_many_requests' }, 429);
  const b = await c.req.json().catch(() => ({}));
  const want = asked(b.phones, MAX_ADD, String(a.user.phone));
  const ids = (Array.isArray(b.userIds) ? b.userIds : []).slice(0, MAX_ADD).map(Number).filter(Number.isInteger);
  if (!want.size && !ids.length) return c.json({ error: 'nobody_chosen' }, 400);

  const targets = new Map<number, { user: Row; phone?: string }>();
  const found = peopleBehind([...want.keys()], a.user.id as number);
  const notOnTamtim: string[] = [];
  const refused: string[] = [];
  for (const [phone, given] of want) {
    const row = found.get(phone);
    // A number with no account, and one hidden by a block, look the same from here on purpose (see peopleBehind).
    if (row) targets.set(row.id as number, { user: row, phone: given }); else notOnTamtim.push(given);
  }
  // Ids come from a lookup the caller already did, so the rule of /api/direct applies: an id alone is only
  // good for someone you share a chat or circle with. Otherwise ids could be walked through one by one.
  for (const id of ids) {
    if (targets.has(id) || id === a.user.id) continue;
    const row = knownTo(a.user.id as number, id) ? one('SELECT id, name FROM users WHERE id = ?', id) : undefined;
    if (row) targets.set(id, { user: row }); else refused.push(String(id));
  }

  const added: Row[] = [], invited: Row[] = [], already: Row[] = [], full: Row[] = [];
  for (const { user } of targets.values()) {
    const uid = user.id as number;
    if (uid === a.user.id) continue;
    // Already a member, or already holding an invitation they have not answered. (A refused invitation leaves no
    // row at all, so someone who said no can be asked once more — and can stop that for good by blocking.)
    if (one('SELECT 1 FROM circle_members WHERE circle_id = ? AND user_id = ?', a.circleId, uid)) { already.push({ id: uid, name: user.name }); continue; }
    if (chatIsFull(a.circleId)) { full.push({ id: uid, name: user.name }); continue; }
    // Someone they know may add them straight away, unless they asked to be asked (group_add_privacy).
    if (knownTo(uid, a.user.id as number) && mayAddToGroup(a.user.id as number, uid)) { addMember(a.circleId, user, a.user); added.push({ id: uid, name: user.name }); }
    else { inviteMember(a.circleId, user, a.user); invited.push({ id: uid, name: user.name }); }
  }
  count('members_added', added.length);
  // The same count the chat list and the chat's details give: an unanswered invitation is not a member yet.
  const members = one('SELECT COUNT(*) AS n FROM circle_members WHERE circle_id = ? AND request = 0', a.circleId)!.n;
  return c.json({ added, invited, already, full, refused, notOnTamtim, members });
});
