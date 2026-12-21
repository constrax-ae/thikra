import { app } from '../app.ts';
import { all, one, run, type Row } from '../db.ts';
import { blobs } from '../storage.ts';
import { sniff } from '../sniff.ts';
import { live } from '../live.ts';
import { isFile } from '../lib/moments.ts';
import { limited } from '../lib/helpers.ts';
import { directChat } from '../lib/circles.ts';
import { sendText } from '../lib/moments.ts';
import { pushToUser } from '../push.ts';
import { textLang } from '../lib/lang.ts';
import { photoSql } from '../lib/audience.ts';
import { serveMedia, MAX_IMAGE, MAX_THUMB } from '../lib/attachments.ts';
import { removeStatuses, sweepStatuses } from '../lib/status.ts';
import { AUDIO_ALIAS, AUDIO_MIME, MAX_AUDIO, blockedInDirect } from '../lib/moments.ts';
import { isAdts } from '../../core/aac-join.ts';
import { announce, insertMessage, isFrozen, mayPost, membership } from '../lib/helpers.ts';
import { isEncrypted } from '../lib/e2ee.ts';

// Status (WhatsApp's "Updates"): a photo, a short video or a few words on a colour, shown for 24 hours.
// Who sees one is chosen when it is posted:
//   family  — people in one of the poster's family circles (both really in it: an unanswered invitation shares nothing),
//   friends — people the poster chats with one to one, in a chat the poster started or answered (a stranger who only
//             wrote to them is not a friend: messages from someone new arrive without a request now, as WhatsApp),
//   all     — both.
// Someone who blocked the viewer, or whom the viewer blocked, never sees it, either way round. Who saw a status is
// kept for its poster alone. Statuses are not end-to-end encrypted (as with family circles, the server holds them).
// On top of the audience, WhatsApp's "Status privacy" (the poster's setting, copied onto each status as it is posted):
//   audience — everyone the audience allows; except — all of them but the people listed; only — just the people listed
//   (who must still be allowed by the audience). A viewer can also mute a person: their updates move to "Muted updates".

const DAY_MS = 24 * 3600_000;
const MAX_TEXT = 700;
const MAX_CAPTION = 700;
const MAX_VIDEO = 64 * 1024 * 1024;
const MAX_VIDEO_MS = 90_000;
const PER_DAY = 30;
export const STATUS_BACKGROUNDS = ['green', 'teal', 'blue', 'purple', 'rose', 'amber', 'slate'] as const;
const AUDIENCES = ['family', 'friends', 'all'] as const;
type Aud = (typeof AUDIENCES)[number];

const uid = (v: unknown) => {
  const n = Math.trunc(Number(v));
  if (!Number.isSafeInteger(n)) throw new Error('viewer must be a user id');
  return n;
};
/** SQL: in a one-to-one chat, the poster (member row `m`) started it or wrote in it; any other kind of chat passes. */
const answeredSql = (m: string, c: string) => `(${c}.kind <> 'direct' OR ${m}.role = 'owner'
  OR EXISTS (SELECT 1 FROM messages am WHERE am.circle_id = ${c}.id AND am.user_id = ${m}.user_id))`;
/** SQL: `viewer` shares a family circle with the poster of status `s` (or, with kind 'direct', a one-to-one chat). */
const sharesSql = (viewer: number, kind: 'circle' | 'direct', who = 's.user_id') => `EXISTS (
  SELECT 1 FROM circle_members ra JOIN circle_members rb ON rb.circle_id = ra.circle_id JOIN circles rc ON rc.id = ra.circle_id
   WHERE ra.user_id = ${uid(viewer)} AND rb.user_id = ${who} AND ra.request = 0 AND rb.request = 0 AND rc.kind = '${kind}' AND rc.deleted_at IS NULL AND ${answeredSql('rb', 'rc')})`;
const unblockedSql = (viewer: number, who = 's.user_id') => `NOT EXISTS (SELECT 1 FROM blocks bl WHERE
  (bl.user_id = ${who} AND bl.blocked_id = ${uid(viewer)}) OR (bl.user_id = ${uid(viewer)} AND bl.blocked_id = ${who}))`;
/** SQL: `viewer` may see status `s` (not their own: the poster always sees theirs). */
/** SQL: status `s`'s own privacy list lets `viewer` see it. */
const privacySql = (viewer: number) => `(s.privacy = 'audience'
  OR (s.privacy = 'except' AND NOT EXISTS (SELECT 1 FROM status_people sp WHERE sp.status_id = s.id AND sp.user_id = ${uid(viewer)}))
  OR (s.privacy = 'only' AND EXISTS (SELECT 1 FROM status_people sp WHERE sp.status_id = s.id AND sp.user_id = ${uid(viewer)})))`;
const visibleSql = (viewer: number) => `(${unblockedSql(viewer)} AND ${privacySql(viewer)} AND (
  (s.audience = 'family' AND ${sharesSql(viewer, 'circle')}) OR (s.audience = 'friends' AND ${sharesSql(viewer, 'direct')})
  OR (s.audience = 'all' AND (${sharesSql(viewer, 'circle')} OR ${sharesSql(viewer, 'direct')}))))`;
const LIVE = "s.expires_at > datetime('now')";
const expiry = () => new Date(Date.now() + DAY_MS).toISOString().slice(0, 19).replace('T', ' ');
const audienceOf = (v: unknown): Aud => (AUDIENCES as readonly string[]).includes(String(v)) ? v as Aud : 'all';

const PRIVACY = ['audience', 'except', 'only'] as const;
type Privacy = (typeof PRIVACY)[number];
/** The poster's privacy setting, copied onto a status as it is posted (a later change does not reach back, as in WhatsApp). */
function stampPrivacy(statusId: number, poster: number): { mode: Privacy; people: Set<number> } {
  const mode = (one('SELECT mode FROM status_privacy WHERE user_id = ?', poster)?.mode as Privacy | undefined) ?? 'audience';
  if (mode === 'audience') return { mode, people: new Set() };
  const people = all('SELECT person_id FROM status_privacy_people WHERE user_id = ? AND list = ?', poster, mode).map(r => r.person_id as number);
  run('UPDATE statuses SET privacy = ? WHERE id = ?', mode, statusId);
  for (const id of people) run('INSERT OR IGNORE INTO status_people (status_id, user_id) VALUES (?, ?)', statusId, id);
  return { mode, people: new Set(people) };
}
/** A new status is in: its privacy is stamped on it, and the people who may see it are told, so their Updates list refreshes. */
function posted(statusId: number, poster: number, aud: Aud) {
  const { mode, people } = stampPrivacy(statusId, poster);
  const ids = audienceIds(poster, aud).filter(id => mode === 'audience' || (mode === 'except' ? !people.has(id) : people.has(id)));
  live.publishTo(ids, { t: 'status' });
}

/**
 * The people mentioned in a status (TAM-10): ids sent as a list (JSON body) or "1,2,3" (a form). Kept only for people
 * who exist and are not the poster; each is told by push, as WhatsApp tells someone mentioned in a status.
 */
function saveMentions(statusId: number, poster: { id?: unknown; name?: unknown }, raw: unknown) {
  const posterId = Number(poster.id);
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? (raw.trim().startsWith('[') ? (() => { try { return JSON.parse(raw); } catch { return []; } })() : raw.split(',')) : [];
  const ids = [...new Set((list as unknown[]).map(Number).filter(n => Number.isSafeInteger(n) && n > 0 && n !== posterId))].slice(0, 20);
  const told: number[] = [];
  for (const id of ids) if (run('INSERT OR IGNORE INTO status_mentions (status_id, user_id) SELECT ?, id FROM users WHERE id = ?', statusId, id).changes) told.push(id);
  for (const id of told) {
    const lang = one('SELECT lang FROM users WHERE id = ?', id)?.lang;
    const body = textLang(lang) === 'en' ? `${String(poster.name ?? '')} mentioned you in their status` : `أشار إليك ${String(poster.name ?? '')} في حالته`;
    void pushToUser(id, { title: 'Tamtim', body, circle: 0, tag: `status-mention-${statusId}`, url: '/#/updates' }).catch(() => 0);
  }
}
const mentionsOf = (statusId: number) => all('SELECT user_id FROM status_mentions WHERE status_id = ?', statusId).map(r => r.user_id as number);

/** The people who may see a new status of `poster` for this audience: told at once, so their Updates list refreshes. */
function audienceIds(poster: number, aud: Aud): number[] {
  const p = uid(poster);
  const kinds = aud === 'family' ? "'circle'" : aud === 'friends' ? "'direct'" : "'circle','direct'";
  return all(`SELECT DISTINCT rb.user_id AS id FROM circle_members ra JOIN circle_members rb ON rb.circle_id = ra.circle_id JOIN circles rc ON rc.id = ra.circle_id
     WHERE ra.user_id = ${p} AND rb.user_id != ${p} AND ra.request = 0 AND rb.request = 0 AND rc.kind IN (${kinds}) AND rc.deleted_at IS NULL AND ${answeredSql('ra', 'rc')}
       AND ${unblockedSql(p, 'rb.user_id')}`).map(r => r.id as number);
}

function item(r: Record<string, unknown>) {
  return {
    id: r.id as number, kind: r.kind as string, body: (r.body as string | null) ?? null, bg: (r.bg as string | null) ?? null,
    width: (r.width as number | null) ?? null, height: (r.height as number | null) ?? null, durationMs: (r.duration_ms as number | null) ?? null,
    hasThumb: !!r.hasThumb, createdAt: r.created_at as string, expiresAt: r.expires_at as string, audience: r.audience as Aud,
    mentions: mentionsOf(r.id as number),
  };
}
const COLS = 's.id, s.user_id, s.kind, s.body, s.bg, s.width, s.height, s.duration_ms, s.created_at, s.expires_at, s.audience, s.thumb_hash IS NOT NULL AS hasThumb';

/**
 * My statuses (with how many saw each), and everyone else's I may see, one entry per person: their name and picture,
 * whether they are family, a friend or both (the screen filters by it), their statuses oldest first, and how many of
 * them I have not opened yet.
 */
app.get('/api/status', c => {
  const me = c.get('user').id as number;
  const mine = all(`SELECT ${COLS}, (SELECT COUNT(*) FROM status_views v WHERE v.status_id = s.id) AS views, (SELECT COUNT(*) FROM status_views v WHERE v.status_id = s.id AND v.liked_at IS NOT NULL) AS likes
      FROM statuses s WHERE s.user_id = ? AND ${LIVE} ORDER BY s.created_at, s.id`, me)
    .map(r => ({ ...item(r), views: r.views as number, likes: r.likes as number }));
  const rows = all(`SELECT ${COLS},
        EXISTS (SELECT 1 FROM status_views v WHERE v.status_id = s.id AND v.viewer_id = ${uid(me)}) AS viewed,
        EXISTS (SELECT 1 FROM status_views v WHERE v.status_id = s.id AND v.viewer_id = ${uid(me)} AND v.liked_at IS NOT NULL) AS liked,
        ${sharesSql(me, 'circle')} AS family, ${sharesSql(me, 'direct')} AS friend,
        EXISTS (SELECT 1 FROM status_mutes mu WHERE mu.user_id = ${uid(me)} AND mu.muted_id = s.user_id) AS muted,
        u.name AS name, ${photoSql(me, 'u')} AS avatarAt
      FROM statuses s JOIN users u ON u.id = s.user_id
     WHERE s.user_id != ? AND ${LIVE} AND ${visibleSql(me)}
     ORDER BY s.created_at, s.id`, me);
  const people = new Map<number, { user: { id: number; name: string; avatarAt: string | null }; family: boolean; friend: boolean; muted: boolean; items: Array<ReturnType<typeof item> & { viewed: boolean; liked: boolean }>; unseen: number; lastAt: string }>();
  for (const r of rows) {
    const id = r.user_id as number;
    const p = people.get(id) ?? { user: { id, name: String(r.name ?? ''), avatarAt: (r.avatarAt as string | null) ?? null }, family: !!r.family, friend: !!r.friend, muted: !!r.muted, items: [], unseen: 0, lastAt: '' };
    p.items.push({ ...item(r), viewed: !!r.viewed, liked: !!r.liked });
    if (!r.viewed) p.unseen++;
    p.lastAt = r.created_at as string;
    people.set(id, p);
  }
  // Unseen first (newest first), then the ones seen (newest first), as WhatsApp lists "Recent" and "Viewed"; muted people last ("Muted updates").
  const feed = [...people.values()].sort((a, b) => Number(a.muted) - Number(b.muted) || (a.unseen ? 0 : 1) - (b.unseen ? 0 : 1) || b.lastAt.localeCompare(a.lastAt));
  return c.json({ mine, feed });
});

/** A status of words on a colour. */
app.post('/api/status', async c => {
  const u = c.get('user');
  const b = await c.req.json().catch(() => ({}));
  if (b.kind !== 'text') return c.json({ error: 'invalid_request' }, 400);
  const body = String(b.body ?? '').trim();
  if (!body) return c.json({ error: 'empty' }, 400);
  if (body.length > MAX_TEXT) return c.json({ error: 'too_long', max: MAX_TEXT }, 413);
  const bg = (STATUS_BACKGROUNDS as readonly string[]).includes(String(b.bg)) ? String(b.bg) : 'green';
  if (await limited(`status:${u.id}`, PER_DAY, DAY_MS)) return c.json({ error: 'too_many_requests' }, 429);
  const aud = audienceOf(b.audience);
  const r = run('INSERT INTO statuses (user_id, kind, body, bg, audience, expires_at) VALUES (?, ?, ?, ?, ?, ?)', u.id, 'text', body, bg, aud, expiry());
  posted(Number(r.lastInsertRowid), u.id, aud);
  saveMentions(Number(r.lastInsertRowid), u, b.mentions);
  return c.json({ id: Number(r.lastInsertRowid) }, 201);
});

/** A photo or a short video, with a caption, and (for a video) the small picture the phone made of its first frame. */
app.post('/api/status/media', async c => {
  const u = c.get('user');
  const form = await c.req.parseBody().catch(() => null);
  const file = form?.file;
  if (!isFile(file) || file.size === 0) return c.json({ error: 'invalid_attachment' }, 400);
  if (file.size > MAX_VIDEO) return c.json({ error: 'attachment_too_large', max: MAX_VIDEO }, 413);
  const buf = Buffer.from(await file.arrayBuffer());
  const sn = sniff(buf);   // by its bytes, never by its name or the type it claims
  if (!sn || !sn.inline || (sn.family !== 'image' && sn.family !== 'video')) return c.json({ error: 'invalid_attachment' }, 400);
  if (sn.family === 'image' && buf.length > MAX_IMAGE) return c.json({ error: 'attachment_too_large', max: MAX_IMAGE }, 413);
  const ms = Number(form?.duration_ms);
  if (sn.family === 'video' && Number.isFinite(ms) && ms > MAX_VIDEO_MS) return c.json({ error: 'video_too_long', max: MAX_VIDEO_MS }, 413);
  const caption = String(form?.caption ?? '').trim();
  if (caption.length > MAX_CAPTION) return c.json({ error: 'too_long', max: MAX_CAPTION }, 413);
  if (await limited(`status:${u.id}`, PER_DAY, DAY_MS)) return c.json({ error: 'too_many_requests' }, 429);
  let thumb: string | null = null;
  const t = form?.thumb;
  if (sn.family === 'video' && isFile(t) && t.size > 0 && t.size <= MAX_THUMB) {
    const tb = Buffer.from(await t.arrayBuffer());
    if (sniff(tb)?.family === 'image') {
      const put = await blobs.put(tb);
      run('INSERT OR IGNORE INTO blobs (hash, size) VALUES (?, ?)', put.hash, put.size);
      thumb = put.hash;
    }
  }
  const { hash, size } = await blobs.put(buf);
  run('INSERT OR IGNORE INTO blobs (hash, size) VALUES (?, ?)', hash, size);
  const dim = (v: unknown) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) && n > 0 && n < 20000 ? n : null; };
  const aud = audienceOf(form?.audience);
  const r = run(`INSERT INTO statuses (user_id, kind, body, blob_hash, mime, size, width, height, duration_ms, thumb_hash, audience, expires_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    u.id, sn.family, caption || null, hash, sn.mime, size, dim(form?.width), dim(form?.height),
    sn.family === 'video' && Number.isFinite(ms) && ms > 0 ? Math.round(ms) : null, thumb, aud, expiry());
  posted(Number(r.lastInsertRowid), u.id, aud);
  saveMentions(Number(r.lastInsertRowid), u, form?.mentions);
  return c.json({ id: Number(r.lastInsertRowid) }, 201);
});

/** A voice status (WhatsApp's): a recording of up to a minute, shown on one of the status colours. Accepted as chat voice notes are. */
const MAX_VOICE_STATUS_MS = 60_000;
app.post('/api/status/voice', async c => {
  const u = c.get('user');
  const form = await c.req.parseBody().catch(() => null);
  const file = form?.audio;
  if (!isFile(file) || file.size === 0 || file.size > MAX_AUDIO) return c.json({ error: 'invalid_audio' }, 400);
  const raw = file.type.split(';')[0].trim().toLowerCase();
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = isAdts(bytes) ? 'audio/aac' : AUDIO_ALIAS[raw] ?? raw;
  if (!AUDIO_MIME.has(mime)) return c.json({ error: 'invalid_audio' }, 400);
  const ms = Math.round(Number(form?.duration_ms));
  if (!Number.isFinite(ms) || ms <= 0) return c.json({ error: 'invalid_audio' }, 400);
  if (ms > MAX_VOICE_STATUS_MS + 1500) return c.json({ error: 'voice_too_long', max: MAX_VOICE_STATUS_MS }, 413);   // a little room for how the recorder rounds
  if (await limited(`status:${u.id}`, PER_DAY, DAY_MS)) return c.json({ error: 'too_many_requests' }, 429);
  const bg = (STATUS_BACKGROUNDS as readonly string[]).includes(String(form?.bg)) ? String(form?.bg) : 'green';
  const { hash, size } = await blobs.put(bytes);
  run('INSERT OR IGNORE INTO blobs (hash, size) VALUES (?, ?)', hash, size);
  const aud = audienceOf(form?.audience);
  const r = run(`INSERT INTO statuses (user_id, kind, bg, blob_hash, mime, size, duration_ms, audience, expires_at) VALUES (?, 'voice', ?, ?, ?, ?, ?, ?, ?)`,
    u.id, bg, hash, mime, size, Math.min(ms, MAX_VOICE_STATUS_MS), aud, expiry());
  posted(Number(r.lastInsertRowid), u.id, aud);
  saveMentions(Number(r.lastInsertRowid), u, form?.mentions);
  return c.json({ id: Number(r.lastInsertRowid) }, 201);
});

/** My status privacy (WhatsApp's): the mode, and the people on each list, with their names and pictures for the screen. */
app.get('/api/status/privacy', c => {
  const me = c.get('user').id as number;
  const mode = (one('SELECT mode FROM status_privacy WHERE user_id = ?', me)?.mode as Privacy | undefined) ?? 'audience';
  const list = (which: 'except' | 'only') => all(`SELECT u.id, u.name, ${photoSql(me, 'u')} AS avatarAt FROM status_privacy_people p JOIN users u ON u.id = p.person_id
      WHERE p.user_id = ? AND p.list = ? ORDER BY u.name`, me, which);
  return c.json({ mode, except: list('except'), only: list('only') });
});
app.put('/api/status/privacy', async c => {
  const me = c.get('user').id as number;
  const b = await c.req.json().catch(() => ({}));
  if (!(PRIVACY as readonly string[]).includes(String(b.mode))) return c.json({ error: 'invalid_request' }, 400);
  const ids = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map(Number).filter(n => Number.isSafeInteger(n) && n > 0 && n !== me))];
  const lists = { except: ids(b.except), only: ids(b.only) };
  if (lists.except.length > 2000 || lists.only.length > 2000) return c.json({ error: 'too_many' }, 413);
  for (const which of ['except', 'only'] as const) {
    if (!Array.isArray((b as Record<string, unknown>)[which])) continue;   // a list not sent stays as it was
    run('DELETE FROM status_privacy_people WHERE user_id = ? AND list = ?', me, which);
    for (const id of lists[which]) run('INSERT OR IGNORE INTO status_privacy_people (user_id, list, person_id) SELECT ?, ?, id FROM users WHERE id = ?', me, which, id);
  }
  run('INSERT INTO status_privacy (user_id, mode) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET mode = excluded.mode', me, b.mode);
  return c.json({ ok: true });
});

/** Mute or unmute a person's updates (theirs move to "Muted updates" on my Updates screen; they are not told). */
app.post('/api/status/mute', async c => {
  const me = c.get('user').id as number;
  const b = await c.req.json().catch(() => ({}));
  const who = Math.trunc(Number(b.userId));
  if (!Number.isSafeInteger(who) || who <= 0 || who === me) return c.json({ error: 'invalid_request' }, 400);
  if (b.muted === false) run('DELETE FROM status_mutes WHERE user_id = ? AND muted_id = ?', me, who);
  else run('INSERT OR IGNORE INTO status_mutes (user_id, muted_id) SELECT ?, id FROM users WHERE id = ?', me, who);
  return c.json({ ok: true, muted: b.muted !== false });
});

/** A status the caller may open: their own, or one shared with them. Null otherwise (the same "not found" either way). */
function reachable(id: number, me: number) {
  if (!Number.isInteger(id)) return null;
  return one(`SELECT s.*, s.user_id AS owner FROM statuses s WHERE s.id = ? AND ${LIVE} AND (s.user_id = ? OR ${visibleSql(me)})`, id, me) ?? null;
}

app.get('/api/status/:id/media', async c => {
  const s = reachable(Number(c.req.param('id')), c.get('user').id);
  if (!s?.blob_hash) return c.json({ error: 'not_found' }, 404);
  return serveMedia(c, { blob_hash: s.blob_hash, kind: s.kind === 'voice' ? 'audio' : s.kind, mime: s.mime, name: null });
});
app.get('/api/status/:id/thumb', async c => {
  const s = reachable(Number(c.req.param('id')), c.get('user').id);
  if (!s?.thumb_hash) return c.json({ error: 'not_found' }, 404);
  return serveMedia(c, { blob_hash: s.thumb_hash, kind: 'thumb', mime: 'image/jpeg', name: null });
});

/** Opened: counted once per person. The poster's own views are not counted. */
app.post('/api/status/:id/view', c => {
  const me = c.get('user').id as number;
  const s = reachable(Number(c.req.param('id')), me);
  if (!s) return c.json({ error: 'not_found' }, 404);
  if (s.owner !== me && run('INSERT OR IGNORE INTO status_views (status_id, viewer_id) VALUES (?, ?)', s.id, me).changes) {
    live.publishTo([s.owner as number], { t: 'status_view', id: s.id });
  }
  return c.json({ ok: true });
});

/** Who saw one of my statuses, latest first. Mine only. */
app.get('/api/status/:id/viewers', c => {
  const me = c.get('user').id as number;
  const s = one(`SELECT id FROM statuses s WHERE id = ? AND user_id = ? AND ${LIVE}`, Number(c.req.param('id')), me);
  if (!s) return c.json({ error: 'not_found' }, 404);
  return c.json(all(`SELECT u.id, u.name, ${photoSql(me, 'u')} AS avatarAt, v.viewed_at AS viewedAt, v.liked_at IS NOT NULL AS liked
      FROM status_views v JOIN users u ON u.id = v.viewer_id WHERE v.status_id = ? ORDER BY v.viewed_at DESC`, s.id).map(r => ({ ...r, liked: !!r.liked })));
});

/**
 * The heart (WhatsApp's status like): private, no counter for anyone but the poster, who sees it in the viewers list
 * and is told "<name> liked your status". Liking counts as having seen it. A like taken back tells no one.
 */
app.post('/api/status/:id/like', async c => {
  const u = c.get('user');
  const s = reachable(Number(c.req.param('id')), u.id);
  if (!s || s.owner === u.id) return c.json({ error: 'not_found' }, 404);
  const b = await c.req.json().catch(() => ({}));
  const on = b.on !== false;
  const was = one('SELECT liked_at FROM status_views WHERE status_id = ? AND viewer_id = ?', s.id, u.id)?.liked_at ?? null;
  run('INSERT OR IGNORE INTO status_views (status_id, viewer_id) VALUES (?, ?)', s.id, u.id);
  run(`UPDATE status_views SET liked_at = ${on ? "COALESCE(liked_at, datetime('now'))" : 'NULL'} WHERE status_id = ? AND viewer_id = ?`, s.id, u.id);
  live.publishTo([s.owner as number], { t: 'status_view', id: s.id });
  if (on && !was && !(await limited(`status-like-push:${u.id}:${s.owner}`, 10, 3600_000))) {
    const owner = one('SELECT lang FROM users WHERE id = ?', s.owner);
    const name = String(u.name ?? '');
    const body = textLang(owner?.lang) === 'en' ? `${name} liked your status` : `أعجب ${name} بحالتك`;
    void pushToUser(s.owner as number, { title: 'Tamtim', body, circle: 0, tag: `status-like-${s.id}`, url: '/#/updates' }).catch(() => 0);
  }
  return c.json({ ok: true, liked: on });
});

/**
 * A reply to a status (words, or one of the quick reactions), sent to its poster as a message in the one-to-one chat,
 * as WhatsApp does: the message starts with a short quote of the status so the poster knows which one. Only someone
 * who may see the status can answer it. When the two only have an end-to-end encrypted chat, the server cannot write
 * into it: it says so with that chat's id, and the phone opens it for the reply to be sent there.
 */
/** A status as a reply card carries it: who posted it, its kind, its words (shortened), its colour. */
function statusCard(s: Row, thumb: string | null) {
  const name = String(one('SELECT name FROM users WHERE id = ?', s.owner)?.name ?? '');
  const words = String(s.body ?? '').replace(/\s+/g, ' ').trim();
  return { owner: s.owner as number, name, kind: s.kind as string, text: words.length > 300 ? `${words.slice(0, 299)}…` : words, bg: s.kind === 'text' || s.kind === 'voice' ? (s.bg as string | null) ?? null : null, thumb };
}

app.post('/api/status/:id/reply', async c => {
  const u = c.get('user');
  const s = reachable(Number(c.req.param('id')), u.id);
  if (!s || s.owner === u.id) return c.json({ error: 'not_found' }, 404);
  const b = await c.req.json().catch(() => ({}));
  const words = String(b.body ?? '').trim();
  if (!words) return c.json({ error: 'empty' }, 400);
  if (words.length > 2000) return c.json({ error: 'too_long', max: 2000 }, 413);
  if (await limited(`status-reply:${u.id}`, 60, 3600_000)) return c.json({ error: 'too_many_requests' }, 429);
  const owner = s.owner as number;
  const plain = one(`SELECT c.id FROM circles c JOIN circle_members a ON a.circle_id = c.id AND a.user_id = ? JOIN circle_members o ON o.circle_id = c.id AND o.user_id = ?
      WHERE c.kind = 'direct' AND c.deleted_at IS NULL AND c.encrypted = 0 LIMIT 1`, u.id, owner);
  if (!plain) {
    const sealed = one(`SELECT c.id FROM circles c JOIN circle_members a ON a.circle_id = c.id AND a.user_id = ? JOIN circle_members o ON o.circle_id = c.id AND o.user_id = ?
        WHERE c.kind = 'direct' AND c.deleted_at IS NULL AND c.encrypted = 1 LIMIT 1`, u.id, owner);
    if (sealed) return c.json({ error: 'encrypted_chat', circleId: sealed.id }, 409);
  }
  const chat = plain ? { id: plain.id as number } : directChat(u.id, owner, false);
  // WhatsApp's status reply: the words, with the status quoted above them in a card (who, "Status", the caption, a small
  // picture). The card is made here from the status itself; only its picture comes from the phone, which has the photo
  // open, and it is checked to be a small JPEG. It stays with the message after the status is gone.
  const thumb = typeof b.thumb === 'string' && b.thumb.length <= 40_000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b.thumb) && s.kind !== 'text' ? b.thumb : null;
  const card = statusCard(s, thumb);
  try {
    const sent = sendText(chat.id, u.id, words, null, null, 0, undefined, undefined, { type: 'status', data: card });
    return c.json({ id: sent.id, circleId: chat.id }, 201);
  } catch (e: any) {
    if (e?.code === 'blocked') return c.json({ error: 'blocked' }, 403);
    throw e;
  }
});

/**
 * Forward one of MY statuses into chats (WhatsApp's "Forward" on your own status): words go as a message, a photo, video
 * or voice status as that file. Up to five chats at a time, as a message forward.
 */
app.post('/api/status/:id/forward', async c => {
  const u = c.get('user');
  const s = one(`SELECT * FROM statuses s WHERE id = ? AND user_id = ? AND ${LIVE}`, Number(c.req.param('id')), u.id);
  if (!s) return c.json({ error: 'not_found' }, 404);
  const b = await c.req.json().catch(() => ({}));
  const targets = [...new Set((Array.isArray(b.circles) ? b.circles : []).map(Number).filter(Number.isInteger))] as number[];
  if (!targets.length || targets.length > 5) return c.json({ error: 'invalid_targets' }, 400);
  if (targets.some(t => !membership(t, u.id))) return c.json({ error: 'not_found' }, 404);
  if (targets.some(t => isEncrypted(t))) return c.json({ error: 'encrypted_chat' }, 409);
  if (targets.some(t => isFrozen(t))) return c.json({ error: 'circle_frozen' }, 423);
  if (targets.some(t => blockedInDirect(t, u.id))) return c.json({ error: 'blocked' }, 403);
  if (targets.some(t => !mayPost(t, u.id))) return c.json({ error: 'admins_only' }, 403);
  if (await limited(`fwd:${u.id}`, 30, 60_000)) return c.json({ error: 'too_many_requests' }, 429);
  const sent = targets.map(t => {
    if (s.kind === 'text') return sendText(t, u.id, String(s.body ?? ''), null, null, 1).id;
    const msg = s.kind === 'voice'
      ? insertMessage({ circleId: t, userId: u.id, kind: 'voice', body: '', audioPath: s.blob_hash, forwardCount: 1 })
      : insertMessage({ circleId: t, userId: u.id, kind: 'text', body: String(s.body ?? ''), forwardCount: 1 });
    const fileKind = s.kind === 'voice' ? 'audio' : s.kind;
    const copy = Number(run('INSERT INTO media (circle_id, message_id, uploader_id, blob_hash, kind, mime, size, width, height, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      t, msg.id, u.id, s.blob_hash, fileKind, s.mime, s.size, s.width, s.height, s.duration_ms).lastInsertRowid);
    if (s.thumb_hash) run("INSERT INTO media (circle_id, message_id, uploader_id, blob_hash, kind, mime, size, thumb_of) VALUES (?, ?, ?, ?, 'thumb', 'image/jpeg', 0, ?)", t, msg.id, u.id, s.thumb_hash, copy);
    run('UPDATE circle_members SET read_seq = MAX(read_seq, ?), delivered_seq = MAX(delivered_seq, ?) WHERE circle_id = ? AND user_id = ?', msg.seq, msg.seq, t, u.id);
    announce(t, msg.id);
    return msg.id;
  });
  return c.json({ ids: sent }, 201);
});

/** Take one of my statuses down before its 24 hours are up. */
app.delete('/api/status/:id', async c => {
  const me = c.get('user').id as number;
  const s = one('SELECT id, blob_hash, thumb_hash FROM statuses WHERE id = ? AND user_id = ?', Number(c.req.param('id')), me);
  if (!s) return c.json({ error: 'not_found' }, 404);
  await removeStatuses([s]);
  return c.json({ ok: true });
});

export { sweepStatuses };
setInterval(() => { void sweepStatuses().catch(e => console.error('[status] sweep failed', e)); }, 30 * 60_000).unref();
