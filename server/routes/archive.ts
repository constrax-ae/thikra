import { CATEGORIES, archiveFor, conflictAction } from '../lib/archive.ts';
import { all, one, run, type Row } from '../db.ts';
import { eventMedia } from '../lib/albums.ts';
import { circleAccess, isManager, membership, systemMessage, tx } from '../lib/helpers.ts';
import { cleanDate } from '../lib/storage.ts';
import { isReadOnly } from '../billing.ts';
import { type Context } from 'hono';
import { app, type Env, today } from '../app.ts';
import {
  KEEP_PHOTOS_DEFAULT, VISIBLE_SQL, addMedia, answerQuestion, canEditMemory, confirmPending, dropPending, editMemory, keepsPhotos, memoryDetails,
  memoryHistory, mergeInto, removeMedia, setAccess, visibleArgs, type MemoryDetails, type MemoryEdit,
} from '../lib/memory.ts';

/** The memories of one family, with each one's people, photos and place, and whether this person may correct it. */
function withAll(rows: Row[], circleId: number, role: string, userId: number) {
  const media = eventMedia(circleId, rows as Array<{ id: number; eventDate: string }>);   // album pictures and voices from the days of each event
  const details = memoryDetails(rows.map(r => r.id as number));   // the people, photos and messages of each memory
  return rows.map(r => {
    const canEdit = canEditMemory(r, role, userId);
    const d = withDetails(details.get(r.id));
    return { ...r, media: media.get(r.id) ?? [], ...d, access: canEdit ? d.access : [], tellers: canEdit ? d.tellers : [], canEdit };
  });
}
app.get('/api/circles/:id/archive', c => {
  const a = circleAccess(c);
  if (!a) return c.json({ error: 'not_found' }, 404);
  let rows = archiveFor(a.circleId, a.role, a.user.id, (c.req.query('q') ?? '').trim());
  // The timeline by family member, year, kind of event, and with photos only (spec §8). A person's own timeline holds the
  // memories they are the main person of, took part in, or belong to through the tree (a child's birthday for the parents).
  const person = Number(c.req.query('person'));
  if (Number.isInteger(person) && person > 0) {
    const mine = new Set(all('SELECT mp.entry_id FROM memory_people mp JOIN persons p ON p.id = mp.person_id WHERE mp.person_id = ? AND p.circle_id = ?', person, a.circleId).map(r => r.entry_id as number));
    rows = rows.filter(r => mine.has(r.id));
  }
  const year = c.req.query('year');
  if (year && /^\d{4}$/.test(year)) rows = rows.filter(r => String(r.eventDate).startsWith(year));
  const category = c.req.query('category');
  if (category) rows = rows.filter(r => (r.category ?? 'other') === category);
  if (c.req.query('photos') === '1') {
    const withPhotos = new Set(all('SELECT DISTINCT mm.entry_id FROM memory_media mm JOIN archive_entries e ON e.id = mm.entry_id WHERE e.circle_id = ?', a.circleId).map(r => r.entry_id as number));
    rows = rows.filter(r => withPhotos.has(r.id));
  }
  return c.json(withAll(rows, a.circleId, a.role, a.user.id));
});
// What waits for the family: plans to confirm, and the agent's questions about memories (phase 3).
app.get('/api/circles/:id/archive/waiting', c => {
  const a = circleAccess(c);
  if (!a) return c.json({ error: 'not_found' }, 404);
  const pending = archiveFor(a.circleId, a.role, a.user.id, '', true);
  const asked = new Set(all("SELECT id FROM archive_entries WHERE circle_id = ? AND question IS NOT NULL AND deleted_at IS NULL", a.circleId).map(r => r.id as number));
  const questions = archiveFor(a.circleId, a.role, a.user.id).filter(r => asked.has(r.id));
  return c.json({ pending: withAll(pending, a.circleId, a.role, a.user.id), questions: withAll(questions, a.circleId, a.role, a.user.id) });
});
const withDetails = (d: MemoryDetails | undefined) => ({
  people: d?.people ?? [], photos: d?.photos ?? [], sources: d?.sources ?? 0, location: d?.location ?? null, dateSource: d?.dateSource ?? null, edited: d?.edited ?? false,
  confirmation: d?.confirmation ?? 'confirmed', pendingUntil: d?.pendingUntil ?? null, question: d?.question ?? null, restricted: d?.restricted ?? false, access: d?.access ?? [], tellers: d?.tellers ?? [],
});
/** A memory this person can see (the archive's own rules, pending plans included), and whether they may correct it. */
function memoryFor(c: Context<Env>, id = Number(c.req.param('eid'))) {
  const user = c.get('user');
  const e = one("SELECT * FROM archive_entries WHERE id = ? AND deleted_at IS NULL AND declined = 0", id);
  const m = e && membership(e.circle_id, user.id);
  if (!e || !m) return { error: c.json({ error: 'not_found' }, 404) };
  const seen = one(`SELECT 1 FROM archive_entries e WHERE e.id = ? AND ${VISIBLE_SQL}`, e.id, ...visibleArgs(m.role, user.id));
  const hidden = e.kind === 'funny' || e.kind === 'debate' || e.kind === 'conflict';   // a conversation moment is no memory: hidden as in the archive
  if (!seen || hidden) return { error: c.json({ error: 'not_found' }, 404) };
  return { e, m, canEdit: canEditMemory(e, m.role, user.id) };
}
type Found = { e: Row; m: Row; canEdit: boolean };
/** The same, for a change: an event, someone allowed, and a family whose archive is not read-only. */
function editable(c: Context<Env>, r: ReturnType<typeof memoryFor>, needEditor = true): Response | null {
  if ('error' in r && r.error) return r.error;
  const f = r as Found;
  if (f.e.kind !== 'event') return c.json({ error: 'not_an_event' }, 409);
  if (needEditor && !f.canEdit) return c.json({ error: 'forbidden' }, 403);
  if (isReadOnly(f.e.circle_id)) return c.json({ error: 'archive_readonly' }, 402);
  return null;
}
const body = async (c: Context<Env>) => { const b = await c.req.json().catch(() => null); return b && typeof b === 'object' ? b as Record<string, unknown> : null; };

// A family member corrects a memory: title, description, day, place, kind, main person, the others who took part.
app.patch('/api/archive/:eid', async c => {
  const r = memoryFor(c); const no = editable(c, r); if (no) return no;
  const { e } = r as Found;
  const b = await body(c);
  if (!b) return c.json({ error: 'invalid_memory' }, 400);
  const err = tx(() => editMemory(e, c.get('user').id, b as MemoryEdit, today()));
  if (err) return c.json({ error: err }, 400);
  return c.json({ ok: true });
});
// Every correction ever made to a memory, newest first: by the agent, the model or a person (spec §7).
app.get('/api/archive/:eid/history', c => {
  const r = memoryFor(c);
  if ('error' in r && r.error) return r.error;
  return c.json(memoryHistory((r as Found).e.id));
});
// A plan happened: any family member who can see it says so (phase 3). A day they give wins over the planned one.
app.post('/api/archive/:eid/confirm', async c => {
  const r = memoryFor(c); const no = editable(c, r, false); if (no) return no;
  const b = (await body(c)) ?? {};
  const err = tx(() => confirmPending((r as Found).e, c.get('user').id, typeof b.eventDate === 'string' ? b.eventDate : null, today()));
  return err ? c.json({ error: err }, 400) : c.json({ ok: true });
});
// The plan did not happen: it goes (managers and the people who told it).
app.post('/api/archive/:eid/not-happened', c => {
  const r = memoryFor(c); const no = editable(c, r); if (no) return no;
  const { e } = r as Found;
  if (e.confirmation !== 'pending') return c.json({ error: 'not_pending' }, 409);
  dropPending(e, c.get('user').id);
  return c.json({ ok: true });
});
// Anyone in the family answers the agent's question: whose event it was, or which day; or that they don't know.
app.post('/api/archive/:eid/answer', async c => {
  const r = memoryFor(c); const no = editable(c, r, false); if (no) return no;
  const b = await body(c);
  if (!b) return c.json({ error: 'invalid_memory' }, 400);
  const { e } = r as Found;
  const err = tx(() => answerQuestion(e, c.get('user').id, b, today()));
  if (err) return c.json({ error: err }, 400);
  return c.json({ ok: true });
});
// Photos and videos added to a memory by hand, or taken out of it.
app.post('/api/archive/:eid/media', async c => {
  const r = memoryFor(c); const no = editable(c, r); if (no) return no;
  const b = await body(c);
  const ids = Array.isArray(b?.mediaIds) ? (b!.mediaIds as unknown[]).map(Number).filter(Number.isInteger).slice(0, 50) : null;
  if (!ids?.length) return c.json({ error: 'invalid_value' }, 400);
  return c.json({ added: tx(() => addMedia((r as Found).e, c.get('user').id, ids)) });
});
app.delete('/api/archive/:eid/media/:mid', c => {
  const r = memoryFor(c); const no = editable(c, r); if (no) return no;
  return removeMedia((r as Found).e, c.get('user').id, Number(c.req.param('mid'))) ? c.json({ ok: true }) : c.json({ error: 'not_found' }, 404);
});
// Two memories of the same event become one, by hand.
app.post('/api/archive/:eid/merge', async c => {
  const r = memoryFor(c); const no = editable(c, r); if (no) return no;
  const b = await body(c);
  const into = memoryFor(c, Number(b?.into));
  const no2 = editable(c, into); if (no2) return no2;
  const from = (r as Found).e, target = (into as Found).e;
  if (from.id === target.id || from.circle_id !== target.circle_id) return c.json({ error: 'invalid_value' }, 400);
  tx(() => mergeInto(from, target, c.get('user').id));
  return c.json({ ok: true, id: target.id });
});
// Who may see a memory: everyone in the family (an empty list), or only the members named (spec §9).
app.put('/api/archive/:eid/access', async c => {
  const r = memoryFor(c); const no = editable(c, r); if (no) return no;
  const b = await body(c);
  const ids = Array.isArray(b?.userIds) ? (b!.userIds as unknown[]).map(Number) : null;
  if (!ids || ids.some(x => !Number.isInteger(x))) return c.json({ error: 'invalid_value' }, 400);
  const err = tx(() => setAccess((r as Found).e, c.get('user').id, ids));
  return err ? c.json({ error: err }, 400) : c.json({ ok: true });
});
// Each person's own choice: keep my photos in memories after I delete the message (spec §4, "subject to user permission").
app.get('/api/me/memory-prefs', c => c.json({ keepPhotos: keepsPhotos(c.get('user').id), keepPhotosDefault: KEEP_PHOTOS_DEFAULT }));
app.put('/api/me/memory-prefs', async c => {
  const b = await body(c);
  if (typeof b?.keepPhotos !== 'boolean') return c.json({ error: 'invalid_value' }, 400);
  run('UPDATE users SET keep_memory_photos = ? WHERE id = ?', b.keepPhotos ? 1 : 0, c.get('user').id);
  return c.json({ keepPhotos: b.keepPhotos });
});
// The Memory tab: everything the agent documented across all your family circles, newest first, with the same visibility rules
// as each circle's own archive (so a hidden conflict never leaks through here).
app.get('/api/me/memory', c => {
  const u = c.get('user');
  const circles = all(
    `SELECT c.id, c.name, cm.role FROM circles c JOIN circle_members cm ON cm.circle_id = c.id AND cm.user_id = ?
       LEFT JOIN chat_prefs p ON p.circle_id = c.id AND p.user_id = cm.user_id
      WHERE c.kind = 'circle' AND c.deleted_at IS NULL AND COALESCE(p.locked, 0) = 0`, u.id);   // a locked family's moments stay behind its lock
  const entries: Row[] = circles.flatMap(ci => archiveFor(ci.id, ci.role, u.id).map(e => ({ ...e, circleId: ci.id, circleName: ci.name })));
  entries.sort((x, y) => String(y.eventDate).localeCompare(String(x.eventDate)) || y.id - x.id);
  const page = entries.slice(0, 300);
  const details = memoryDetails(page.map(e => e.id as number));
  return c.json(page.map(e => ({ ...e, ...withDetails(details.get(e.id)) })));
});
app.post('/api/circles/:id/import', async c => {
  const a = circleAccess(c);
  if (!a) return c.json({ error: 'not_found' }, 404);
  if (!isManager(a.role)) return c.json({ error: 'forbidden' }, 403);
  if (one('SELECT kind FROM circles WHERE id = ?', a.circleId)!.kind !== 'circle') return c.json({ error: 'not_a_circle' }, 409);
  if (isReadOnly(a.circleId)) return c.json({ error: 'archive_readonly' }, 402);
  const b = await c.req.json().catch(() => ({}));
  const list: unknown[] | null = Array.isArray(b.entries) ? b.entries : null;
  if (!list || list.length === 0 || list.length > 500) return c.json({ error: 'invalid_import' }, 400);

  let added = 0, skipped = 0;
  tx(() => {
    for (const raw of list) {
      const e = (raw ?? {}) as Row;
      const date = cleanDate(e.date);
      const title = String(e.title ?? '').trim().slice(0, 80);
      const summary = String(e.summary ?? '').trim().slice(0, 500);
      const duplicate = date && one('SELECT 1 FROM archive_entries WHERE circle_id = ? AND event_date = ? AND summary = ? AND deleted_at IS NULL', a.circleId, date, summary);
      if (!date || !title || !summary || duplicate) { skipped++; continue; }
      run("INSERT INTO archive_entries (circle_id, title, summary, category, event_date, source) VALUES (?, ?, ?, ?, ?, 'manual')",
        a.circleId, title, summary, CATEGORIES.has(e.category) ? e.category : null, date);
      added++;
    }
  });
  if (added > 0) systemMessage(a.circleId, 'imported', { by: a.user.id, name: a.user.name, n: added });
  return c.json({ added, skipped });
});
// The owner or either party can refuse to have a conflict documented, or mark it as settled.
app.post('/api/archive/:eid/decline', c => conflictAction(c, 'decline'));
app.post('/api/archive/:eid/resolve', c => conflictAction(c, 'resolve'));
// The circle owner or an admin can remove any entry; this always overrides the agent (report §5.1).
app.delete('/api/archive/:eid', c => {
  const e = one('SELECT id, circle_id, protected, message_id FROM archive_entries WHERE id = ? AND deleted_at IS NULL', Number(c.req.param('eid')));
  const m = e && membership(e.circle_id, c.get('user').id);
  if (!e || !m) return c.json({ error: 'not_found' }, 404);
  // A memory restricted to other members does not exist for this person: not_found, as on every other memory route (not forbidden, which would tell them it is there).
  if (!one(`SELECT 1 FROM archive_entries e WHERE e.id = ? AND ${VISIBLE_SQL}`, e.id, ...visibleArgs(m.role, c.get('user').id))) return c.json({ error: 'not_found' }, 404);
  if (e.protected) {
    // an opened sealed message stays in the family archive: only its own author may take it out (and its message with it)
    const authorId = e.message_id ? one('SELECT user_id FROM messages WHERE id = ?', e.message_id)?.user_id : null;
    if (authorId !== c.get('user').id) return c.json({ error: 'sealed_protected' }, 403);
  } else if (!isManager(m.role)) return c.json({ error: 'forbidden' }, 403);
  run("UPDATE archive_entries SET deleted_at = datetime('now') WHERE id = ?", e.id);
  return c.json({ ok: true });
});

// ---- the frozen text excerpt of an event ----------------------------------------------------
// The conversation around the event, kept as text. Everyone in the circle reads it; a line its author or a manager hid is shown only to them (marked hidden).
app.get('/api/archive/:eid/excerpt', c => {
  const r = memoryFor(c);
  if ('error' in r && r.error) return r.error;
  const o = r as Found;
  const uid = c.get('user').id, manager = isManager(o.m.role);
  const lines = all('SELECT message_id AS messageId, user_id AS userId, author, body, sent_at AS sentAt, anchor, hidden FROM archive_excerpt WHERE entry_id = ? ORDER BY message_id', o.e.id);
  return c.json(lines
    .filter(l => !l.hidden || manager || l.userId === uid)
    .map(l => ({ messageId: l.messageId, author: l.author, body: l.body, sentAt: l.sentAt, anchor: !!l.anchor, hidden: !!l.hidden, mine: l.userId === uid })));
});
// Hide a line from the others, or bring it back: the author of the line, or a manager of the circle.
app.patch('/api/archive/:eid/excerpt/:mid', async c => {
  const r = memoryFor(c);
  if ('error' in r && r.error) return r.error;
  const o = r as Found;
  const line = one('SELECT user_id, anchor FROM archive_excerpt WHERE entry_id = ? AND message_id = ?', o.e.id, Number(c.req.param('mid')));
  if (!line) return c.json({ error: 'not_found' }, 404);
  if (isReadOnly(o.e.circle_id)) return c.json({ error: 'archive_readonly' }, 402);
  if (line.anchor) return c.json({ error: 'anchor_locked' }, 409);   // its words are the entry's own title; to take them out, remove the entry
  if (line.user_id !== c.get('user').id && !isManager(o.m.role)) return c.json({ error: 'forbidden' }, 403);
  const b = await c.req.json().catch(() => ({}));
  run('UPDATE archive_excerpt SET hidden = ? WHERE entry_id = ? AND message_id = ?', b.hidden ? 1 : 0, o.e.id, Number(c.req.param('mid')));
  return c.json({ ok: true });
});
