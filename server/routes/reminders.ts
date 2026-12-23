import { app } from '../app.ts';
import { all, one, run } from '../db.ts';
import { live } from '../live.ts';
import { limited, membership } from '../lib/helpers.ts';
import { REPEATS, deliverDue, sendSummaries, involved, mineSql, shape, tzOf, validTz, wall } from '../lib/reminders.ts';

// Reminders kept by the server (TAM-03..05): lib/reminders.ts. Everyone a reminder is shared with sees it; only its owner
// changes or deletes it, and anyone it concerns can mark it done or snooze it.

const iso = (v: unknown): string | null => {
  if (typeof v !== 'string' || v.length > 40) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};
const title = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 200) : '');
const people = (v: unknown, me: number): number[] => [...new Set((Array.isArray(v) ? v : []).map(Number).filter(n => Number.isSafeInteger(n) && n > 0 && n !== me))].slice(0, 50);
const reachable = (id: number, me: number) => (Number.isInteger(id) ? one(`SELECT r.* FROM reminders r WHERE r.id = ? AND ${mineSql(me)}`, id) : undefined);
const changed = (id: number) => live.publishTo(involved(id), { t: 'reminders' });

/** My time zone (IANA), so "tomorrow at 5" in a chat means 5 where I am. Apps send it at start. */
app.post('/api/me/timezone', async c => {
  const b = await c.req.json().catch(() => ({}));
  if (!validTz(b.tz)) return c.json({ error: 'invalid_request' }, 400);
  run('UPDATE users SET tz = ? WHERE id = ?', b.tz, c.get('user').id);
  return c.json({ ok: true });
});
/** Whether reminders are suggested from my chats (on unless turned off). */
app.post('/api/reminders/suggestions', async c => {
  const b = await c.req.json().catch(() => ({}));
  run('UPDATE users SET reminder_suggestions = ? WHERE id = ?', b.on === false ? 0 : 1, c.get('user').id);
  return c.json({ ok: true, on: b.on !== false });
});

/** The morning summary of the day's reminders (off unless turned on). */
app.post('/api/reminders/summary', async c => {
  const b = await c.req.json().catch(() => ({}));
  const on = b.on === true;
  run('UPDATE users SET daily_summary = ?, daily_summary_day = NULL WHERE id = ?', on ? 1 : 0, c.get('user').id);
  return c.json({ ok: true, on });
});

/** The reminders I can see: today, upcoming, overdue, recurring, done, suggested or all. */
app.get('/api/reminders', c => {
  const me = c.get('user').id as number;
  const view = c.req.query('view') ?? 'all';
  const now = new Date().toISOString();
  const w = wall(tzOf(me), new Date());
  const dayEnd = new Date(Date.UTC(w.y, w.m - 1, w.d + 1) - 0).toISOString();   // a cheap upper bound; "today" is checked below in the person's zone
  const where: Record<string, string> = {
    all: "r.state != 'dismissed'",
    suggested: "r.state = 'suggested'",
    done: "r.state = 'done'",
    overdue: `r.state = 'scheduled' AND r.due_at <= '${now}'`,
    upcoming: `r.state = 'scheduled' AND r.due_at > '${now}'`,
    today: `r.state = 'scheduled' AND r.due_at <= '${dayEnd}'`,
    recurring: "r.state = 'scheduled' AND r.repeat IS NOT NULL",
  };
  if (!where[view]) return c.json({ error: 'invalid_request' }, 400);
  let rows = all(`SELECT r.* FROM reminders r WHERE ${mineSql(me)} AND ${where[view]} ORDER BY r.due_at ${view === 'done' ? 'DESC' : 'ASC'} LIMIT 500`);
  if (view === 'today') { const tz = tzOf(me); rows = rows.filter(r => { const x = wall(tz, new Date(String(r.due_at))); return x.y === w.y && x.m === w.m && x.d === w.d; }); }
  return c.json(rows.map(r => shape(r, me)));
});

/** How many are due today, overdue, and waiting to be confirmed: for the badges. */
app.get('/api/reminders/counts', c => {
  const me = c.get('user').id as number;
  const now = new Date().toISOString();
  const tz = tzOf(me), w = wall(tz, new Date());
  const scheduled = all(`SELECT r.due_at FROM reminders r WHERE ${mineSql(me)} AND r.state = 'scheduled'`);
  const today = scheduled.filter(r => { const x = wall(tz, new Date(String(r.due_at))); return x.y === w.y && x.m === w.m && x.d === w.d; }).length;
  const overdue = scheduled.filter(r => String(r.due_at) <= now).length;
  const suggested = one(`SELECT COUNT(*) AS n FROM reminders r WHERE ${mineSql(me)} AND r.state = 'suggested'`)!.n as number;
  return c.json({ today, overdue, suggested });
});

/** A reminder made by hand. `clientId` makes it once however often it is sent (a device moving its own reminders here). */
app.post('/api/reminders', async c => {
  const me = c.get('user').id as number;
  const b = await c.req.json().catch(() => ({}));
  const t = title(b.title), due = iso(b.dueAt);
  if (!t || !due) return c.json({ error: 'invalid_request' }, 400);
  const repeat = b.repeat == null ? null : (REPEATS as readonly string[]).includes(String(b.repeat)) ? String(b.repeat) : undefined;
  if (repeat === undefined) return c.json({ error: 'invalid_request' }, 400);
  const clientId = typeof b.clientId === 'string' && /^[A-Za-z0-9_.:-]{4,80}$/.test(b.clientId) ? b.clientId : null;
  if (clientId) { const had = one('SELECT id FROM reminders WHERE owner_id = ? AND client_id = ?', me, clientId); if (had) return c.json({ id: had.id }, 200); }
  if (await limited(`reminder:${me}`, 200, 3600_000)) return c.json({ error: 'too_many_requests' }, 429);
  const circle = Number.isInteger(b.circleId) && membership(b.circleId, me) ? b.circleId : null;
  const message = circle && Number.isInteger(b.messageId) && one('SELECT 1 FROM messages WHERE id = ? AND circle_id = ?', b.messageId, circle) ? b.messageId : null;
  const tz = validTz(b.tz) ? b.tz : tzOf(me);
  const r = run(`INSERT INTO reminders (owner_id, title, notes, due_at, tz, repeat, circle_id, message_id, shared, client_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    me, t, typeof b.notes === 'string' ? b.notes.slice(0, 2000) : null, due, tz, repeat, circle, message, b.shared ? 1 : 0, clientId);
  const id = Number(r.lastInsertRowid);
  // Shared only with people in that chat (a family or group reminder): never with a stranger.
  for (const uid of people(b.recipients, me)) if (!circle || membership(circle, uid)) run('INSERT OR IGNORE INTO reminder_people (reminder_id, user_id) VALUES (?, ?)', id, uid);
  changed(id);
  return c.json({ id }, 201);
});

app.patch('/api/reminders/:id', async c => {
  const me = c.get('user').id as number;
  const r = reachable(Number(c.req.param('id')), me);
  if (!r || r.owner_id !== me) return c.json({ error: 'not_found' }, 404);
  const b = await c.req.json().catch(() => ({}));
  const sets: string[] = [], vals: unknown[] = [];
  if (b.title !== undefined) { const t = title(b.title); if (!t) return c.json({ error: 'invalid_request' }, 400); sets.push('title = ?'); vals.push(t); }
  if (b.dueAt !== undefined) { const d = iso(b.dueAt); if (!d) return c.json({ error: 'invalid_request' }, 400); sets.push('due_at = ?', 'fired_at = NULL', 'snoozed_until = NULL'); vals.push(d); }
  if (b.tz !== undefined) { if (!validTz(b.tz)) return c.json({ error: 'invalid_request' }, 400); sets.push('tz = ?'); vals.push(b.tz); }
  if (b.repeat !== undefined) { if (b.repeat !== null && !(REPEATS as readonly string[]).includes(String(b.repeat))) return c.json({ error: 'invalid_request' }, 400); sets.push('repeat = ?'); vals.push(b.repeat); }
  if (b.notes !== undefined) { sets.push('notes = ?'); vals.push(typeof b.notes === 'string' ? b.notes.slice(0, 2000) : null); }
  if (sets.length) run(`UPDATE reminders SET ${sets.join(', ')}, updated_at = datetime('now') WHERE id = ?`, ...vals, r.id);
  if (b.recipients !== undefined) {
    run('DELETE FROM reminder_people WHERE reminder_id = ?', r.id);
    for (const uid of people(b.recipients, me)) if (!r.circle_id || membership(r.circle_id as number, uid)) run('INSERT OR IGNORE INTO reminder_people (reminder_id, user_id) VALUES (?, ?)', r.id, uid);
  }
  changed(r.id as number);
  return c.json(shape(one('SELECT * FROM reminders WHERE id = ?', r.id)!, me));
});

app.post('/api/reminders/:id/snooze', async c => {
  const me = c.get('user').id as number;
  const r = reachable(Number(c.req.param('id')), me);
  if (!r || r.state !== 'scheduled') return c.json({ error: 'not_found' }, 404);
  const b = await c.req.json().catch(() => ({}));
  const until = iso(b.until) ?? (Number.isInteger(b.minutes) && b.minutes > 0 && b.minutes <= 60 * 24 * 30 ? new Date(Date.now() + b.minutes * 60_000).toISOString() : null);
  if (!until || until <= new Date().toISOString()) return c.json({ error: 'invalid_request' }, 400);
  run("UPDATE reminders SET due_at = ?, snoozed_until = ?, fired_at = NULL, updated_at = datetime('now') WHERE id = ?", until, until, r.id);
  changed(r.id as number);
  return c.json({ ok: true, dueAt: until });
});

/** Done (or not done again). A repeating one is not finished: it moves on to its next time. */
app.post('/api/reminders/:id/complete', async c => {
  const me = c.get('user').id as number;
  const r = reachable(Number(c.req.param('id')), me);
  if (!r || (r.state !== 'scheduled' && r.state !== 'done')) return c.json({ error: 'not_found' }, 404);
  const b = await c.req.json().catch(() => ({}));
  if (b.done === false) run("UPDATE reminders SET state = 'scheduled', updated_at = datetime('now') WHERE id = ?", r.id);
  else if (r.repeat) {
    const { nextTime } = await import('../lib/reminders.ts');
    run("UPDATE reminders SET due_at = ?, fired_at = NULL, snoozed_until = NULL, updated_at = datetime('now') WHERE id = ?", nextTime(r.due_at as string, r.repeat as never, r.tz as string), r.id);
  } else run("UPDATE reminders SET state = 'done', updated_at = datetime('now') WHERE id = ?", r.id);
  changed(r.id as number);
  return c.json(shape(one('SELECT * FROM reminders WHERE id = ?', r.id)!, me));
});

/** A suggestion confirmed (perhaps with its title, time or repeat changed): from now on a reminder like any other. */
app.post('/api/reminders/:id/confirm', async c => {
  const me = c.get('user').id as number;
  const r = reachable(Number(c.req.param('id')), me);
  if (!r || r.owner_id !== me || r.state !== 'suggested') return c.json({ error: 'not_found' }, 404);
  const b = await c.req.json().catch(() => ({}));
  const t = b.title !== undefined ? title(b.title) : (r.title as string);
  const due = b.dueAt !== undefined ? iso(b.dueAt) : (r.due_at as string);
  const repeat = b.repeat == null ? (b.repeat === null ? null : r.repeat) : (REPEATS as readonly string[]).includes(String(b.repeat)) ? b.repeat : undefined;
  if (!t || !due || repeat === undefined) return c.json({ error: 'invalid_request' }, 400);
  run("UPDATE reminders SET state = 'scheduled', title = ?, due_at = ?, repeat = ?, fired_at = NULL, updated_at = datetime('now') WHERE id = ?", t, due, repeat, r.id);
  changed(r.id as number);
  return c.json(shape(one('SELECT * FROM reminders WHERE id = ?', r.id)!, me));
});
app.post('/api/reminders/:id/dismiss', c => {
  const me = c.get('user').id as number;
  const r = reachable(Number(c.req.param('id')), me);
  if (!r || r.owner_id !== me || r.state !== 'suggested') return c.json({ error: 'not_found' }, 404);
  run("UPDATE reminders SET state = 'dismissed', updated_at = datetime('now') WHERE id = ?", r.id);
  changed(r.id as number);
  return c.json({ ok: true });
});
app.delete('/api/reminders/:id', c => {
  const me = c.get('user').id as number;
  const r = reachable(Number(c.req.param('id')), me);
  if (!r || r.owner_id !== me) return c.json({ error: 'not_found' }, 404);
  const who = involved(r.id as number);
  run('DELETE FROM reminders WHERE id = ?', r.id);
  live.publishTo(who, { t: 'reminders' });
  return c.json({ ok: true });
});

// Due reminders are delivered every 20 seconds (and once at start, for any that came due while the server was down).
setTimeout(() => { void deliverDue().catch(e => console.error('[reminders]', e)); }, 2000).unref();
setInterval(() => { void deliverDue().catch(e => console.error('[reminders]', e)); }, 20_000).unref();
setInterval(() => { void sendSummaries().catch(e => console.error('[reminders summary]', e)); }, 60_000).unref();
