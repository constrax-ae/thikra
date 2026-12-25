// Event memories on the server (Nabeel's "Temtem – Intelligent Event Memory & Family Tree", phases 1–4). The rules in
// core/memory.ts decide what a message says; this file keeps the record: one memory per event, linked to the family-tree
// people it belongs to, holding the photos and videos shared with it, every message that told of it, and the history of
// every correction. A language model, where one is configured and the `memory_ai` switch is on, rewrites the title and
// description and may withdraw a memory the rules took for an event; without one, everything here still works on rules.

import { all, one, run, type Row } from '../db.ts';
import { excerpt } from '../../core/excerpt.ts';
import { THRESHOLDS, normalize, type Category, type Sensitivity } from '../../core/agent.ts';
import { eventDay, eventTense, familyOf, memoryTitle, namedPeople, plannedDay, questionFor, sameEvent, writerTookPart, type EventShape, type PersonLink, type TreePerson } from '../../core/memory.ts';
import { callModel, configured as aiConfigured, jsonFromText } from './ai.ts';
import { flag } from './ops.ts';
import { isEncrypted } from './e2ee.ts';
import { isManager, systemMessage } from './helpers.ts';

export const MEMORY_CATEGORIES: readonly Category[] = ['birthday', 'birth', 'marriage', 'graduation', 'achievement', 'travel', 'health', 'passing', 'family_news'];
/** Photos sent by the same person this close to their telling of an event belong to it ("here are the pictures"). */
const MEDIA_WINDOW_MIN = 30;

// ---- Nabeel's open questions: the defaults until he decides. Each is this one constant (or the admin switch named). ----------
/** Who may correct a memory. 'managers_and_tellers': the family's managers and anyone whose message told of it. 'everyone': every member. */
export const MEMORY_EDITORS: 'managers_and_tellers' | 'everyone' = 'managers_and_tellers';
/** Whether a person's photos stay in memories after they delete the message, when they have not chosen (each person can switch it in their privacy settings). */
export const KEEP_PHOTOS_DEFAULT = false;
/** A plan waits this many days past its day to be confirmed, then goes quietly (switch `memory_pending` off to stop keeping plans at all). */
export const PENDING_GRACE_DAYS = 7;
/** A plan that names no day waits this many days from when it was told. */
export const PENDING_NO_DAY_DAYS = 14;
/** The most questions the agent puts in one family's chat a day (switch `memory_ask` off to stop asking in the chat; the archive still shows them). */
export const MAX_ASKS_PER_DAY = 3;

export const treeOf = (circleId: number): TreePerson[] =>
  all('SELECT id, name, user_id AS userId FROM persons WHERE circle_id = ? ORDER BY id', circleId) as unknown as TreePerson[];

function note(entryId: number, actor: 'agent' | 'model' | 'person', field: string, before: unknown, after: unknown, userId: number | null = null) {
  const s = (v: unknown) => v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v);
  run('INSERT INTO memory_history (entry_id, actor, user_id, field, before, after) VALUES (?, ?, ?, ?, ?, ?)', entryId, actor, userId, field, s(before), s(after));
}

/** Link a person to a memory. A person already linked as the main person stays the main person; a participant outranks a relative. */
function linkPerson(entryId: number, personId: number, role: 'primary' | 'participant') {
  if (role === 'primary') {
    run("UPDATE memory_people SET role = 'participant' WHERE entry_id = ? AND role = 'primary' AND person_id != ?", entryId, personId);
    run("INSERT INTO memory_people (entry_id, person_id, role) VALUES (?, ?, 'primary') ON CONFLICT (entry_id, person_id) DO UPDATE SET role = 'primary'", entryId, personId);
  } else run("INSERT INTO memory_people (entry_id, person_id, role) VALUES (?, ?, 'participant') ON CONFLICT (entry_id, person_id) DO UPDATE SET role = CASE WHEN role = 'relative' THEN 'participant' ELSE role END", entryId, personId);
}

export const linksOf = (circleId: number): PersonLink[] => all(
  `SELECT l.person_id AS person, l.related_id AS related, l.kind FROM person_links l JOIN persons p ON p.id = l.person_id WHERE p.circle_id = ?`, circleId) as unknown as PersonLink[];

/**
 * The main person's parents and siblings join a memory as relatives (spec §5: a birthday belongs to the child, the parents
 * and the siblings). Only from links a person set in the tree; rebuilt whenever those links change.
 */
export function linkRelatives(entryId: number, links?: PersonLink[]) {
  const e = one('SELECT circle_id FROM archive_entries WHERE id = ?', entryId);
  if (!e) return;
  run("DELETE FROM memory_people WHERE entry_id = ? AND role = 'relative'", entryId);
  const primary = one("SELECT person_id FROM memory_people WHERE entry_id = ? AND role = 'primary'", entryId)?.person_id as number | undefined;
  if (!primary) return;
  const f = familyOf(primary, links ?? linksOf(e.circle_id));
  for (const id of [...f.parents, ...f.siblings]) run("INSERT OR IGNORE INTO memory_people (entry_id, person_id, role) VALUES (?, ?, 'relative')", entryId, id);
}
/** After the tree's links change: every memory of the family gets its relatives again. */
export function relinkCircle(circleId: number) {
  const links = linksOf(circleId);
  for (const r of all("SELECT id FROM archive_entries WHERE circle_id = ? AND kind = 'event' AND deleted_at IS NULL ORDER BY id DESC LIMIT 5000", circleId)) linkRelatives(r.id as number, links);
}

/** The photos and videos of one message that can be kept with a memory: never a view-once file, never a document or a voice note. */
const keepableMedia = (messageId: number) => all(
  `SELECT d.id FROM media d JOIN messages m ON m.id = d.message_id
    WHERE d.message_id = ? AND d.kind IN ('image','video') AND d.thumb_of IS NULL AND m.view_once = 0 AND m.deleted_at IS NULL`, messageId).map(r => r.id as number);

function attachMessage(entryId: number, messageId: number) {
  run('INSERT OR IGNORE INTO memory_sources (entry_id, message_id) VALUES (?, ?)', entryId, messageId);
  for (const id of keepableMedia(messageId)) run('INSERT OR IGNORE INTO memory_media (entry_id, media_id) VALUES (?, ?)', entryId, id);
}

/** Photos the same person sent just before telling of the event, not yet part of any memory: "(photos)… we celebrated yesterday". */
function attachEarlierPhotos(entryId: number, circleId: number, msg: Row) {
  const earlier = all(
    `SELECT m.id FROM messages m WHERE m.circle_id = ? AND m.user_id = ? AND m.id < ? AND m.deleted_at IS NULL AND m.view_once = 0
        AND m.created_at >= datetime(?, ?) AND EXISTS (SELECT 1 FROM media d WHERE d.message_id = m.id AND d.kind IN ('image','video'))
        AND NOT EXISTS (SELECT 1 FROM memory_sources s JOIN archive_entries e ON e.id = s.entry_id WHERE s.message_id = m.id AND e.deleted_at IS NULL)`,
    circleId, msg.user_id, msg.id, msg.created_at, `-${MEDIA_WINDOW_MIN} minutes`);
  for (const r of earlier) attachMessage(entryId, r.id as number);
}

/** What a memory looks like to the duplicate check. */
function shapeOf(e: Row): EventShape {
  const people = all('SELECT person_id, role FROM memory_people WHERE entry_id = ?', e.id);
  return {
    category: e.category as Category | null, date: String(e.event_date),
    people: people.map(p => p.person_id as number), primary: (people.find(p => p.role === 'primary')?.person_id as number | undefined) ?? null,
    text: `${e.title} ${e.summary}`,
  };
}

export interface Recorded { entryId: number; merged: boolean }

/** A memory is visible to: everyone in the family, unless restricted; then managers, the people it was shared with, and its tellers. */
export const VISIBLE_SQL = `(e.restricted = 0 OR ? OR EXISTS (SELECT 1 FROM memory_access ma WHERE ma.entry_id = e.id AND ma.user_id = ?)
  OR EXISTS (SELECT 1 FROM memory_sources vs JOIN messages vm ON vm.id = vs.message_id WHERE vs.entry_id = e.id AND vm.user_id = ?))`;
export const visibleArgs = (role: string, userId: number) => [isManager(role) ? 1 : 0, userId, userId];

/**
 * A message the agent judged to be a family event becomes a memory, or joins the memory of the same event when one
 * already exists (the same birthday told again, with new photos or a new name, stays one memory). A plan (`pending`)
 * becomes a memory waiting to be confirmed; a later telling that it happened confirms it. Returns null when the
 * message already belongs to a memory.
 */
export function recordEvent(circleId: number, messageId: number, text: string, category: Category | null, manual: boolean, pending = false): Recorded | null {
  if (one('SELECT 1 FROM memory_sources s JOIN archive_entries e ON e.id = s.entry_id WHERE s.message_id = ? AND e.deleted_at IS NULL', messageId)) return null;
  const msg = one('SELECT m.id, m.user_id, m.created_at, u.name AS author FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.id = ?', messageId)!;
  const tree = treeOf(circleId);
  const named = namedPeople(text, tree);
  const writer = tree.find(p => p.userId != null && p.userId === msg.user_id);
  const people = [...named];
  if (writer && writerTookPart(text) && !people.includes(writer.id)) people.push(writer.id);
  const primary = named[0] ?? null;
  const sentDay = String(msg.created_at).slice(0, 10);
  const planned = pending ? plannedDay(text, sentDay) : null;
  const day = pending ? { date: planned ?? sentDay, from: (planned ? 'text' : 'message') as 'text' | 'message' } : eventDay(text, sentDay);
  const shape: EventShape = { category, date: day.date, people, primary, text };

  // A plan only ever joins another plan (told twice). It must never join a memory that is already confirmed: it would add its
  // "tomorrow" to that memory as a source and move the confirmed memory's day into the future.
  const near = category ? all(
    `SELECT * FROM archive_entries WHERE circle_id = ? AND kind = 'event' AND deleted_at IS NULL AND declined = 0 AND category = ?
        AND (? = 0 OR confirmation = 'pending')
        AND event_date BETWEEN date(?, '-30 days') AND date(?, '+30 days') ORDER BY id DESC LIMIT 50`, circleId, category, pending ? 1 : 0, day.date, day.date) : [];
  const same = near.find(e => sameEvent(shapeOf(e), shape));
  if (same) {
    attachMessage(same.id, messageId);
    attachEarlierPhotos(same.id, circleId, msg);
    for (const id of people) linkPerson(same.id, id, id === primary && !shapeOf(same).primary ? 'primary' : 'participant');
    if (same.confirmation === 'pending' && !pending) {
      // "We celebrated yesterday" after "we are celebrating tomorrow": the plan happened.
      const date = day.from === 'text' ? day.date : (same.event_date <= sentDay ? same.event_date : sentDay);
      run("UPDATE archive_entries SET confirmation = 'confirmed', pending_until = NULL, event_date = ?, date_source = ?, updated_at = datetime('now') WHERE id = ?",
        date, day.from === 'text' ? 'text' : (same.date_source ?? 'message'), same.id);
      // The words of the telling that it happened replace the plan's ("we are celebrating tomorrow"), unless a person or the model wrote them.
      if ((same.writer ?? 'rules') === 'rules')
        run('UPDATE archive_entries SET message_id = ?, summary = ? WHERE id = ?', messageId, `${msg.author}: ${excerpt(text, 400)}`, same.id);
      if (date !== same.event_date) note(same.id, 'agent', 'eventDate', same.event_date, date);   // the day moved: the history says from where to where
      note(same.id, 'agent', 'confirmed', null, messageId);
    } else if (day.from === 'text' && (same.date_source ?? 'message') === 'message' && day.date !== same.event_date && same.confirmation !== 'pending') {
      // The first telling only had the day it was sent; this one says which day it really was.
      note(same.id, 'agent', 'eventDate', same.event_date, day.date);
      run("UPDATE archive_entries SET event_date = ?, date_source = 'text', question = CASE WHEN question = 'when' THEN NULL ELSE question END, updated_at = datetime('now') WHERE id = ?", day.date, same.id);
    }
    if (same.question === 'who' && primary) run('UPDATE archive_entries SET question = NULL WHERE id = ?', same.id);
    note(same.id, 'agent', 'merged', null, messageId);
    linkRelatives(same.id);
    if (aiConfigured() && flag('memory_ai')) void refineMemory(same.id).catch(e => console.error('[memory ai]', e?.message ?? e));
    return { entryId: same.id, merged: true };
  }

  const primaryName = primary ? tree.find(p => p.id === primary)!.name : null;
  const title = memoryTitle(category, primaryName, text) ?? excerpt(text, 60);
  const question = pending ? null : questionFor(category, primary, tree.length, eventTense(text), day.from);
  const until = pending ? shiftDay(planned ?? sentDay, planned ? PENDING_GRACE_DAYS : PENDING_NO_DAY_DAYS) : null;
  const entryId = Number(run(
    `INSERT INTO archive_entries (circle_id, message_id, title, summary, category, event_date, source, date_source, writer, updated_at, confirmation, pending_until, question)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'rules', datetime('now'), ?, ?, ?)`,
    circleId, messageId, title, `${msg.author}: ${excerpt(text, 400)}`, category, day.date, manual ? 'manual' : 'auto', day.from,
    pending ? 'pending' : 'confirmed', until, question).lastInsertRowid);
  attachMessage(entryId, messageId);
  attachEarlierPhotos(entryId, circleId, msg);
  for (const id of people) linkPerson(entryId, id, id === primary ? 'primary' : 'participant');
  linkRelatives(entryId);
  if (question) askInChat(circleId, entryId, title);
  if (aiConfigured() && flag('memory_ai')) void refineMemory(entryId).catch(e => console.error('[memory ai]', e?.message ?? e));
  return { entryId, merged: false };
}

const shiftDay = (day: string, days: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

/** The agent asks its question in the family chat, once per memory and at most MAX_ASKS_PER_DAY a day per family; the archive shows it either way. */
function askInChat(circleId: number, entryId: number, title: string) {
  if (!flag('memory_ask')) return;
  const today = Number(one("SELECT COUNT(*) n FROM archive_entries WHERE circle_id = ? AND asked = 1 AND created_at >= datetime('now', '-1 day')", circleId)!.n);
  if (today >= MAX_ASKS_PER_DAY) return;
  run('UPDATE archive_entries SET asked = 1 WHERE id = ?', entryId);
  systemMessage(circleId, 'memoryAsk', { title: excerpt(title, 60), id: entryId });
}

/**
 * Photos sent right after telling of an event join that memory ("we celebrated yesterday" … then the pictures, with no
 * caption). Only the same person's photos, only within half an hour, and only while the agent is documenting.
 */
export function attachLaterMedia(circleId: number, userId: number, messageId: number) {
  if (isEncrypted(circleId) || !flag('agent_enabled') || !one("SELECT 1 FROM circles WHERE id = ? AND agent_active = 1 AND kind = 'circle'", circleId)) return;
  if (one('SELECT 1 FROM memory_sources WHERE message_id = ?', messageId)) return;
  if (!keepableMedia(messageId).length) return;
  const msg = one('SELECT created_at FROM messages WHERE id = ?', messageId);
  if (!msg) return;
  const e = one(
    `SELECT e.id FROM archive_entries e JOIN memory_sources s ON s.entry_id = e.id JOIN messages m ON m.id = s.message_id
      WHERE e.circle_id = ? AND e.kind = 'event' AND e.deleted_at IS NULL AND e.declined = 0 AND m.user_id = ? AND m.id < ?
        AND m.created_at >= datetime(?, ?) ORDER BY m.id DESC LIMIT 1`, circleId, userId, messageId, msg.created_at, `-${MEDIA_WINDOW_MIN} minutes`);
  if (!e) return;
  attachMessage(e.id, messageId);
  note(e.id, 'agent', 'media', null, messageId);
}

/** Whether a person keeps their photos in memories after deleting the message (their own choice, else KEEP_PHOTOS_DEFAULT). */
export const keepsPhotos = (userId: number | null | undefined) => {
  if (!userId) return false;
  const v = one('SELECT keep_memory_photos AS k FROM users WHERE id = ?', userId)?.k;
  return v === null || v === undefined ? KEEP_PHOTOS_DEFAULT : v === 1;
};

/**
 * A message is being erased for everyone: it stops being a source, and its photos leave every memory, unless its sender
 * chose to keep their photos in memories and the sender (or the family) is the one deleting: then the photos stay with the
 * memory, detached from the message and counted in the family's storage. A memory that other messages also told keeps
 * living on them (a rules-written description is rewritten from the next one, so the erased words go); a memory that
 * keeps photos keeps living on them, described by its title alone; any other memory is left for the caller to remove.
 */
export function forgetMessage(messageId: number, deletedBy: number | null = null) {
  const m = one('SELECT user_id, circle_id FROM messages WHERE id = ?', messageId);
  const byFamily = deletedBy != null && !!m && (deletedBy === m.user_id || !!one('SELECT 1 FROM circle_members WHERE circle_id = ? AND user_id = ?', m.circle_id, deletedBy));
  const keep = !!m && byFamily && keepsPhotos(m.user_id as number);
  const linked = all('SELECT DISTINCT d.id FROM media d JOIN memory_media mm ON mm.media_id = d.id WHERE d.message_id = ?', messageId).map(r => r.id as number);
  if (keep && linked.length) {
    const marks = linked.map(() => '?').join(',');
    run(`UPDATE media SET message_id = NULL, archived = 1 WHERE id IN (${marks}) OR thumb_of IN (${marks})`, ...linked, ...linked);
  } else run('DELETE FROM memory_media WHERE media_id IN (SELECT id FROM media WHERE message_id = ?)', messageId);
  run('DELETE FROM memory_sources WHERE message_id = ?', messageId);
  for (const e of all("SELECT id, title, writer FROM archive_entries WHERE message_id = ? AND deleted_at IS NULL AND kind = 'event'", messageId)) {
    const next = one(
      `SELECT m.id, COALESCE(NULLIF(m.body, ''), m.transcript, '') AS text, u.name AS author FROM memory_sources s JOIN messages m ON m.id = s.message_id
         LEFT JOIN users u ON u.id = m.user_id WHERE s.entry_id = ? AND m.deleted_at IS NULL ORDER BY m.id LIMIT 1`, e.id);
    const rules = (e.writer ?? 'rules') === 'rules';
    if (next) {
      run('UPDATE archive_entries SET message_id = ? WHERE id = ?', next.id, e.id);
      if (rules) run('UPDATE archive_entries SET summary = ? WHERE id = ?', `${next.author}: ${excerpt(String(next.text), 400)}`, e.id);
    } else if (one('SELECT 1 FROM memory_media WHERE entry_id = ?', e.id)) {
      run('UPDATE archive_entries SET message_id = NULL WHERE id = ?', e.id);
      if (rules) run('UPDATE archive_entries SET summary = title WHERE id = ?', e.id);
      note(e.id, 'agent', 'keptPhotos', null, null);
    }
  }
}

// ---- plans waiting to be confirmed (phase 3) -------------------------------------------------------------------------------

/** Plans nobody confirmed in time go quietly (kept in the history, gone from the family's view). */
export function expirePending(circleId: number) {
  const due = all("SELECT id FROM archive_entries WHERE circle_id = ? AND confirmation = 'pending' AND deleted_at IS NULL AND pending_until < date('now')", circleId);
  for (const r of due) { run("UPDATE archive_entries SET deleted_at = datetime('now') WHERE id = ?", r.id); note(r.id as number, 'agent', 'expired', null, null); }
}

/** A family member says the plan happened. The day stays the planned one (even one still ahead: they confirm the plan as made); a day they give wins. */
export function confirmPending(e: Row, userId: number, eventDate: string | null, today: string): 'invalid_memory' | null {
  if (e.confirmation !== 'pending') return null;
  if (eventDate !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || Number.isNaN(Date.parse(eventDate)) || eventDate > today)) return 'invalid_memory';
  const date = eventDate ?? String(e.event_date);
  run("UPDATE archive_entries SET confirmation = 'confirmed', pending_until = NULL, event_date = ?, date_source = ?, updated_at = datetime('now') WHERE id = ?",
    date, eventDate ? 'person' : (e.date_source ?? 'message'), e.id);
  note(e.id, 'person', 'confirmed', e.event_date, date, userId);
  return null;
}
/** The plan did not happen: it goes, and the history says who said so. */
export function dropPending(e: Row, userId: number) {
  run("UPDATE archive_entries SET deleted_at = datetime('now') WHERE id = ?", e.id);
  note(e.id, 'person', 'notHappened', null, null, userId);
}

// ---- the agent's question, answered (phase 3) -----------------------------------------------------------------------------

/** Someone in the family answers the agent: whose event it was, or which day. Or says they don't know, and the question goes. */
export function answerQuestion(e: Row, userId: number, b: { primary?: unknown; eventDate?: unknown; skip?: unknown }, today: string): EditError | null {
  if (!e.question) return null;
  if (b.skip === true) { run('UPDATE archive_entries SET question = NULL WHERE id = ?', e.id); note(e.id, 'person', 'questionSkipped', e.question, null, userId); return null; }
  if (e.question === 'who') {
    const id = Number(b.primary);
    if (!treeOf(e.circle_id).some(p => p.id === id)) return 'unknown_person';
    return editMemory(e, userId, { primary: id }, today);
  }
  return editMemory(e, userId, { eventDate: b.eventDate }, today);
}

// ---- by hand: photos, merging, who may see (phases 2 and 4) ----------------------------------------------------------------

/** Photos and videos of this family, shared in its chat (never view-once), that a person adds to a memory. Returns how many were added. */
export function addMedia(e: Row, userId: number, ids: number[]): number {
  let added = 0;
  for (const id of ids) {
    const ok = one(`SELECT d.id FROM media d JOIN messages m ON m.id = d.message_id WHERE d.id = ? AND d.circle_id = ? AND d.kind IN ('image','video') AND d.thumb_of IS NULL
                     AND m.view_once = 0 AND m.deleted_at IS NULL`, id, e.circle_id);
    if (ok && run('INSERT OR IGNORE INTO memory_media (entry_id, media_id) VALUES (?, ?)', e.id, id).changes) { added++; note(e.id, 'person', 'mediaAdded', null, id, userId); }
  }
  return added;
}
export function removeMedia(e: Row, userId: number, mediaId: number): boolean {
  const r = run('DELETE FROM memory_media WHERE entry_id = ? AND media_id = ?', e.id, mediaId);
  if (r.changes) note(e.id, 'person', 'mediaRemoved', mediaId, null, userId);
  return r.changes > 0;
}

/** Two memories of one event become one: the other's messages, photos and people move into `into`, and the other goes. */
export function mergeInto(from: Row, into: Row, userId: number) {
  run('INSERT OR IGNORE INTO memory_sources (entry_id, message_id) SELECT ?, message_id FROM memory_sources WHERE entry_id = ?', into.id, from.id);
  run('INSERT OR IGNORE INTO memory_media (entry_id, media_id) SELECT ?, media_id FROM memory_media WHERE entry_id = ?', into.id, from.id);
  const hasPrimary = !!one("SELECT 1 FROM memory_people WHERE entry_id = ? AND role = 'primary'", into.id);
  for (const p of all("SELECT person_id, role FROM memory_people WHERE entry_id = ? AND role != 'relative'", from.id))
    linkPerson(into.id, p.person_id as number, p.role === 'primary' && !hasPrimary ? 'primary' : 'participant');
  if (!into.location && from.location) run('UPDATE archive_entries SET location = ? WHERE id = ?', from.location, into.id);
  if (into.confirmation === 'pending' && from.confirmation === 'confirmed')
    run("UPDATE archive_entries SET confirmation = 'confirmed', pending_until = NULL, event_date = ? WHERE id = ?", from.event_date, into.id);
  run("UPDATE archive_entries SET deleted_at = datetime('now') WHERE id = ?", from.id);
  run("UPDATE archive_entries SET updated_at = datetime('now') WHERE id = ?", into.id);
  linkRelatives(into.id);
  note(into.id, 'person', 'mergedFrom', from.title, into.title, userId);
  note(from.id, 'person', 'mergedInto', null, into.id, userId);
}

/** Who may see a memory: everyone (an empty list), or only these members of the family (managers and its tellers always can). */
export function setAccess(e: Row, userId: number, userIds: number[]): 'invalid_value' | null {
  const members = new Set(all('SELECT user_id FROM circle_members WHERE circle_id = ?', e.circle_id).map(r => r.user_id as number));
  const ids = [...new Set(userIds)];
  if (ids.some(id => !members.has(id))) return 'invalid_value';
  const before = all('SELECT user_id FROM memory_access WHERE entry_id = ? ORDER BY user_id', e.id).map(r => r.user_id as number);
  run('DELETE FROM memory_access WHERE entry_id = ?', e.id);
  for (const id of ids) run('INSERT INTO memory_access (entry_id, user_id) VALUES (?, ?)', e.id, id);
  run('UPDATE archive_entries SET restricted = ? WHERE id = ?', ids.length ? 1 : 0, e.id);
  if (JSON.stringify(before) !== JSON.stringify(ids.sort((a, b) => a - b))) note(e.id, 'person', 'access', before, ids, userId);
  return null;
}

/** May this person correct this memory? See MEMORY_EDITORS. */
export function canEditMemory(e: Row, role: string, userId: number): boolean {
  if (e.kind !== 'event') return false;
  if (MEMORY_EDITORS === 'everyone' || isManager(role)) return true;
  return !!one('SELECT 1 FROM memory_sources s JOIN messages m ON m.id = s.message_id WHERE s.entry_id = ? AND m.user_id = ?', e.id, userId);
}

// ---- the family tree (phase 2) ------------------------------------------------------------------------------------------------

/** Memories whose messages name this person, not yet linked to them: offered when someone is added to the tree (spec §7). */
export function memorySuggestions(personId: number): Row[] {
  const p = one('SELECT id, circle_id FROM persons WHERE id = ?', personId);
  if (!p) return [];
  const tree = treeOf(p.circle_id);
  const out: Row[] = [];
  for (const e of all(`SELECT e.id, e.title, e.event_date AS eventDate FROM archive_entries e WHERE e.circle_id = ? AND e.kind = 'event' AND e.deleted_at IS NULL
                         AND NOT EXISTS (SELECT 1 FROM memory_people mp WHERE mp.entry_id = e.id AND mp.person_id = ? AND mp.role != 'relative') ORDER BY e.event_date DESC LIMIT 500`, p.circle_id, personId)) {
    const texts = all("SELECT COALESCE(NULLIF(m.body, ''), m.transcript, '') AS t FROM memory_sources s JOIN messages m ON m.id = s.message_id WHERE s.entry_id = ? AND m.deleted_at IS NULL", e.id);
    if (texts.some(r => namedPeople(String(r.t), tree).includes(personId))) out.push(e);
  }
  return out;
}
/** Link a person to memories a manager picked from the suggestions. Main person where the memory has none, else one who was there. */
export function linkSuggested(personId: number, entryIds: number[], userId: number): number {
  const p = one('SELECT circle_id FROM persons WHERE id = ?', personId);
  if (!p) return 0;
  const offered = new Set(memorySuggestions(personId).map(e => e.id as number));
  let n = 0;
  for (const id of entryIds) {
    if (!offered.has(id)) continue;
    const hasPrimary = !!one("SELECT 1 FROM memory_people WHERE entry_id = ? AND role = 'primary'", id);
    linkPerson(id, personId, hasPrimary ? 'participant' : 'primary');
    if (!hasPrimary) run("UPDATE archive_entries SET question = CASE WHEN question = 'who' THEN NULL ELSE question END WHERE id = ?", id);
    linkRelatives(id);
    note(id, 'person', hasPrimary ? 'participant' : 'primary', null, personId, userId);
    n++;
  }
  return n;
}

// ---- reading -------------------------------------------------------------------------------------------------------------

export interface MemoryDetails {
  people: Array<{ id: number; name: string; role: 'primary' | 'participant' | 'relative' }>;
  photos: Array<{ id: number; kind: 'image' | 'video'; thumb: number | null }>;
  sources: number;
  location: string | null;
  dateSource: string | null;
  edited: boolean;
  confirmation: 'confirmed' | 'pending';
  pendingUntil: string | null;
  question: 'who' | 'when' | null;
  restricted: boolean;
  access: number[];
}

/** People, photos and sources for a page of memories, in three queries whatever the page size. */
export function memoryDetails(ids: number[]): Map<number, MemoryDetails> {
  const out = new Map<number, MemoryDetails>();
  if (!ids.length) return out;
  const marks = ids.map(() => '?').join(',');
  for (const r of all(`SELECT id, location, date_source, writer, confirmation, pending_until, question, restricted FROM archive_entries WHERE id IN (${marks})`, ...ids))
    out.set(r.id as number, {
      people: [], photos: [], sources: 0, location: (r.location as string) ?? null, dateSource: (r.date_source as string) ?? null, edited: r.writer === 'person',
      confirmation: r.confirmation === 'pending' ? 'pending' : 'confirmed', pendingUntil: (r.pending_until as string) ?? null,
      question: r.question === 'who' || r.question === 'when' ? r.question : null, restricted: r.restricted === 1, access: [],
    });
  for (const r of all(`SELECT mp.entry_id, p.id, p.name, mp.role FROM memory_people mp JOIN persons p ON p.id = mp.person_id WHERE mp.entry_id IN (${marks})
                        ORDER BY CASE mp.role WHEN 'primary' THEN 0 WHEN 'participant' THEN 1 ELSE 2 END, p.name`, ...ids))
    out.get(r.entry_id as number)?.people.push({ id: r.id as number, name: String(r.name), role: r.role as 'primary' | 'participant' | 'relative' });
  for (const r of all(`SELECT entry_id, user_id FROM memory_access WHERE entry_id IN (${marks}) ORDER BY user_id`, ...ids)) out.get(r.entry_id as number)?.access.push(r.user_id as number);
  for (const r of all(
    `SELECT mm.entry_id, d.id, d.kind, (SELECT t.id FROM media t WHERE t.thumb_of = d.id LIMIT 1) AS thumb
       FROM memory_media mm JOIN media d ON d.id = mm.media_id WHERE mm.entry_id IN (${marks}) ORDER BY d.id`, ...ids))
    out.get(r.entry_id as number)?.photos.push({ id: r.id as number, kind: r.kind as 'image' | 'video', thumb: (r.thumb as number) ?? null });
  for (const r of all(`SELECT entry_id, COUNT(*) n FROM memory_sources WHERE entry_id IN (${marks}) GROUP BY entry_id`, ...ids)) {
    const d = out.get(r.entry_id as number); if (d) d.sources = Number(r.n);
  }
  return out;
}

export const memoryHistory = (entryId: number) => all(
  `SELECT h.id, h.actor, h.field, h.before, h.after, h.at, u.name AS byName FROM memory_history h LEFT JOIN users u ON u.id = h.user_id
    WHERE h.entry_id = ? ORDER BY h.id DESC LIMIT 100`, entryId);

// ---- a person's corrections ------------------------------------------------------------------------------------------------

export interface MemoryEdit { title?: unknown; summary?: unknown; eventDate?: unknown; location?: unknown; category?: unknown; primary?: unknown; participants?: unknown }
export type EditError = 'invalid_memory' | 'unknown_person';

/**
 * A family member corrects a memory: its title, description, day, place, kind, main person or the others who took part.
 * Every change is kept in the memory's history (who, when, before, after). People must already be in this family's tree.
 */
export function editMemory(e: Row, userId: number, b: MemoryEdit, today: string): EditError | null {
  const str = (v: unknown, max: number) => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : undefined;
  const changes: Array<[string, string, unknown, unknown]> = [];   // column, field, before, after
  const title = str(b.title, 80), summary = typeof b.summary === 'string' ? b.summary.trim().slice(0, 500) : undefined;
  if (b.title !== undefined && !title) return 'invalid_memory';
  if (b.summary !== undefined && !summary) return 'invalid_memory';
  if (title !== undefined && title !== e.title) changes.push(['title', 'title', e.title, title]);
  if (summary !== undefined && summary !== e.summary) changes.push(['summary', 'summary', e.summary, summary]);
  if (b.eventDate !== undefined) {
    const d = typeof b.eventDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.eventDate) && !Number.isNaN(Date.parse(b.eventDate)) ? b.eventDate : null;
    if (!d || d > today) return 'invalid_memory';
    if (d !== e.event_date) changes.push(['event_date', 'eventDate', e.event_date, d]);
  }
  if (b.location !== undefined) {
    const loc = b.location === null ? null : str(b.location, 80) || null;
    if (loc !== (e.location ?? null)) changes.push(['location', 'location', e.location ?? null, loc]);
  }
  if (b.category !== undefined) {
    if (typeof b.category !== 'string' || !(MEMORY_CATEGORIES as readonly string[]).includes(b.category)) return 'invalid_memory';
    if (b.category !== e.category) changes.push(['category', 'category', e.category, b.category]);
  }
  const tree = new Set(treeOf(e.circle_id).map(p => p.id));
  const primary = b.primary === undefined ? undefined : b.primary === null ? null : Number(b.primary);
  const participants = b.participants === undefined ? undefined : Array.isArray(b.participants) ? [...new Set(b.participants.map(Number))] : null;
  if (participants === null) return 'invalid_memory';
  if ((primary != null && !tree.has(primary)) || participants?.some(id => !tree.has(id))) return 'unknown_person';

  for (const [col, field, before, after] of changes) {
    run(`UPDATE archive_entries SET ${col} = ? WHERE id = ?`, after, e.id);
    note(e.id, 'person', field, before, after, userId);
  }
  if (changes.some(c => c[0] === 'title' || c[0] === 'summary')) run("UPDATE archive_entries SET writer = 'person' WHERE id = ?", e.id);
  if (changes.some(c => c[0] === 'event_date')) run("UPDATE archive_entries SET date_source = 'person', question = CASE WHEN question = 'when' THEN NULL ELSE question END WHERE id = ?", e.id);

  if (primary !== undefined || participants !== undefined) {
    const said = () => all("SELECT person_id, role FROM memory_people WHERE entry_id = ? AND role != 'relative' ORDER BY person_id", e.id).map(r => ({ id: r.person_id as number, role: r.role as string }));
    const was = said();
    const curPrimary = was.find(p => p.role === 'primary')?.id ?? null;
    const nextPrimary = primary === undefined ? curPrimary : primary;
    const others = (participants ?? was.filter(p => p.role === 'participant').map(p => p.id)).filter(id => id !== nextPrimary);
    run('DELETE FROM memory_people WHERE entry_id = ?', e.id);
    if (nextPrimary != null) linkPerson(e.id, nextPrimary, 'primary');
    for (const id of others) linkPerson(e.id, id, 'participant');
    if (nextPrimary != null) run("UPDATE archive_entries SET question = CASE WHEN question = 'who' THEN NULL ELSE question END WHERE id = ?", e.id);
    linkRelatives(e.id);
    const now = said();
    if (JSON.stringify(was) !== JSON.stringify(now)) note(e.id, 'person', 'people', was, now, userId);
  }
  run("UPDATE archive_entries SET updated_at = datetime('now') WHERE id = ?", e.id);
  return null;
}

// ---- the language model (only where one is configured and `memory_ai` is on) ------------------------------------------------

/** A ceiling on model calls a day for memories, whatever happens (THIKRA_AI_MEMORY_DAILY, default 500). */
let budget = { day: '', used: 0 };
const takeBudget = () => {
  const day = new Date().toISOString().slice(0, 10), cap = Number(process.env.THIKRA_AI_MEMORY_DAILY) || 500;
  if (budget.day !== day) budget = { day, used: 0 };
  if (budget.used >= cap) return false;
  budget.used++; return true;
};
export const resetMemoryBudget = () => { budget = { day: '', used: 0 }; };

export const MEMORY_PROMPT = `You are Tamtim's family memory agent: a careful family historian, not a conversation logger. You read messages from a family chat that simple rules think tell of one family event. Decide whether they tell of a real, meaningful event that HAS ALREADY HAPPENED. Plans, questions, greetings, hypothetical examples, guesses and casual talk are not events. Messages are in Arabic (any dialect) or English.
Never invent anything. A field the messages do not state is null. People may only be chosen from the family list you are given, by their exact name there; never guess who someone is, and never assume a relationship.
Answer with a JSON object only:
{"event": true|false, "status": "confirmed"|"planned"|"hypothetical"|"unclear", "category": "birthday"|"birth"|"marriage"|"graduation"|"achievement"|"travel"|"health"|"passing"|"family_news", "title": "a short title in the messages' language, 2-7 words, e.g. Ahmed's 12th birthday", "description": "one or two sentences in the messages' language, saying only what the messages say", "date": "YYYY-MM-DD" or null, "location": "a place the messages name" or null, "primary": "the name from the family list the event is about" or null, "participants": ["other names from the family list who took part"]}
"date" is the day the event happened, resolved against the day the message was sent ("yesterday" is the day before). If the messages do not say, use null: the day a photo was uploaded is not the day of the event.`;

interface ModelMemory { event?: boolean; status?: string; category?: string; title?: string; description?: string; date?: string | null; location?: string | null; primary?: string | null; participants?: unknown }

/**
 * The model's reading of a memory the rules made. A memory it says is no event (a plan, a "what if") is withdrawn,
 * unless a person asked for it or has already corrected it; otherwise it gets the model's title, description, day,
 * place and people (only people the tree holds). Anything unexpected from the model leaves the rules' memory as it is.
 */
export async function refineMemory(entryId: number, fetchFn: typeof fetch = fetch) {
  if (!takeBudget()) return;
  const e = one("SELECT * FROM archive_entries WHERE id = ? AND deleted_at IS NULL AND kind = 'event'", entryId);
  if (!e || e.writer === 'person') return;
  const sources = all(
    `SELECT m.id, COALESCE(NULLIF(m.body, ''), m.transcript, '') AS text, m.created_at, m.score, u.name AS author FROM memory_sources s JOIN messages m ON m.id = s.message_id
       LEFT JOIN users u ON u.id = m.user_id WHERE s.entry_id = ? AND m.deleted_at IS NULL ORDER BY m.id LIMIT 6`, entryId);
  if (!sources.length) return;
  const tree = treeOf(e.circle_id);
  const photos = Number(one('SELECT COUNT(*) n FROM memory_media WHERE entry_id = ?', entryId)!.n);
  const turn = await callModel({
    system: MEMORY_PROMPT, json: true, maxTokens: 500,
    messages: [{ role: 'user', text: [
      `Family list: ${tree.length ? tree.map(p => p.name).join(', ') : '(empty)'}`,
      `Photos or videos shared with these messages: ${photos}`,
      'Messages:',
      ...sources.map(s => `- [sent ${String(s.created_at).slice(0, 10)} by ${s.author ?? 'someone'}] ${String(s.text).slice(0, 600)}`),
    ].join('\n') }],
  }, fetchFn);
  const m = jsonFromText<ModelMemory>(turn.text);
  if (typeof m?.event !== 'boolean') return;
  const now = one("SELECT * FROM archive_entries WHERE id = ? AND deleted_at IS NULL", entryId);
  if (!now || now.writer === 'person') return;   // a person got there while the model was thinking: their words win

  if (m.event && m.status === 'planned' && flag('memory_pending') && now.source !== 'manual') {
    // A plan, not yet an event: it waits to be confirmed like any other plan (phase 3), instead of being withdrawn.
    if (now.confirmation !== 'pending') {
      run("UPDATE archive_entries SET confirmation = 'pending', pending_until = ? WHERE id = ?", shiftDay(String(now.event_date), PENDING_NO_DAY_DAYS), entryId);
      note(entryId, 'model', 'pending', null, null);
    }
    return;
  }
  if (!m.event || m.status === 'planned' || m.status === 'hypothetical') {
    if (now.source === 'manual') return;   // a person asked for this one
    run("UPDATE archive_entries SET deleted_at = datetime('now') WHERE id = ?", entryId);
    note(entryId, 'model', 'withdrawn', null, m.status ?? 'not_event');
    const sens = (one('SELECT sensitivity FROM circles WHERE id = ?', now.circle_id)?.sensitivity ?? 'medium') as Sensitivity;
    for (const s of sources) run("UPDATE messages SET archive_status = 'skipped', reason = ? WHERE id = ?", `agent:${m.status === 'hypothetical' ? 'hypothetical' : 'planned'}:${Number(s.score ?? 0)}:${THRESHOLDS[sens]}`, s.id);
    return;
  }
  if (m.status !== 'confirmed') return;   // unclear: keep what the rules wrote (asking the family is a later phase)

  const set = (col: string, field: string, value: unknown) => {
    if (value === undefined || value === now[col]) return;
    run(`UPDATE archive_entries SET ${col} = ? WHERE id = ?`, value, entryId);
    note(entryId, 'model', field, now[col], value);
  };
  const clean = (v: unknown, max: number) => typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, max) : undefined;
  set('title', 'title', clean(m.title, 80));
  set('summary', 'summary', clean(m.description, 500));
  if (typeof m.category === 'string' && (MEMORY_CATEGORIES as readonly string[]).includes(m.category)) set('category', 'category', m.category);
  const today = new Date().toISOString().slice(0, 10);
  if (now.date_source !== 'person' && typeof m.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(m.date) && !Number.isNaN(Date.parse(m.date)) && m.date <= today) {
    set('event_date', 'eventDate', m.date);
    if (m.date !== now.event_date) run("UPDATE archive_entries SET date_source = 'model' WHERE id = ?", entryId);
  }
  if (!now.location) set('location', 'location', clean(m.location, 80));
  const byName = new Map(tree.map(p => [normalize(p.name), p.id]));
  const pick = (v: unknown) => typeof v === 'string' ? byName.get(normalize(v)) : undefined;   // a name the tree does not hold names nobody
  const primary = pick(m.primary);
  const hadPrimary = one("SELECT 1 FROM memory_people WHERE entry_id = ? AND role = 'primary'", entryId);
  if (primary && !hadPrimary) { linkPerson(entryId, primary, 'primary'); note(entryId, 'model', 'primary', null, primary); }
  for (const id of (Array.isArray(m.participants) ? m.participants : []).map(pick).filter((x): x is number => !!x)) {
    if (!one('SELECT 1 FROM memory_people WHERE entry_id = ? AND person_id = ?', entryId, id)) { linkPerson(entryId, id, 'participant'); note(entryId, 'model', 'participant', null, id); }
  }
  run("UPDATE archive_entries SET writer = 'model', updated_at = datetime('now') WHERE id = ?", entryId);
}
