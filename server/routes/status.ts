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

// Status (WhatsApp's "Updates"): a photo, a short video or a few words on a colour, shown for 24 hours.
// Who sees one is chosen when it is posted:
//   family  — people in one of the poster's family circles (both really in it: an unanswered invitation shares nothing),
//   friends — people the poster chats with one to one, in a chat the poster started or answered (a stranger who only
//             wrote to them is not a friend: messages from someone new arrive without a request now, as WhatsApp),
//   all     — both.
// Someone who blocked the viewer, or whom the viewer blocked, never sees it, either way round. Who saw a status is
// kept for its poster alone. Statuses are not end-to-end encrypted (as with family circles, the server holds them).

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
const visibleSql = (viewer: number) => `(${unblockedSql(viewer)} AND (
  (s.audience = 'family' AND ${sharesSql(viewer, 'circle')}) OR (s.audience = 'friends' AND ${sharesSql(viewer, 'direct')})
  OR (s.audience = 'all' AND (${sharesSql(viewer, 'circle')} OR ${sharesSql(viewer, 'direct')}))))`;
const LIVE = "s.expires_at > datetime('now')";
const expiry = () => new Date(Date.now() + DAY_MS).toISOString().slice(0, 19).replace('T', ' ');
const audienceOf = (v: unknown): Aud => (AUDIENCES as readonly string[]).includes(String(v)) ? v as Aud : 'all';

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
        u.name AS name, ${photoSql(me, 'u')} AS avatarAt
      FROM statuses s JOIN users u ON u.id = s.user_id
     WHERE s.user_id != ? AND ${LIVE} AND ${visibleSql(me)}
     ORDER BY s.created_at, s.id`, me);
  const people = new Map<number, { user: { id: number; name: string; avatarAt: string | null }; family: boolean; friend: boolean; items: Array<ReturnType<typeof item> & { viewed: boolean; liked: boolean }>; unseen: number; lastAt: string }>();
  for (const r of rows) {
    const id = r.user_id as number;
    const p = people.get(id) ?? { user: { id, name: String(r.name ?? ''), avatarAt: (r.avatarAt as string | null) ?? null }, family: !!r.family, friend: !!r.friend, items: [], unseen: 0, lastAt: '' };
    p.items.push({ ...item(r), viewed: !!r.viewed, liked: !!r.liked });
    if (!r.viewed) p.unseen++;
    p.lastAt = r.created_at as string;
    people.set(id, p);
  }
  // Unseen first (newest first), then the ones seen (newest first), as WhatsApp lists "Recent" and "Viewed".
  const feed = [...people.values()].sort((a, b) => (a.unseen ? 0 : 1) - (b.unseen ? 0 : 1) || b.lastAt.localeCompare(a.lastAt));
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
  live.publishTo(audienceIds(u.id, aud), { t: 'status' });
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
  live.publishTo(audienceIds(u.id, aud), { t: 'status' });
  return c.json({ id: Number(r.lastInsertRowid) }, 201);
});

/** A status the caller may open: their own, or one shared with them. Null otherwise (the same "not found" either way). */
function reachable(id: number, me: number) {
  if (!Number.isInteger(id)) return null;
  return one(`SELECT s.*, s.user_id AS owner FROM statuses s WHERE s.id = ? AND ${LIVE} AND (s.user_id = ? OR ${visibleSql(me)})`, id, me) ?? null;
}

app.get('/api/status/:id/media', async c => {
  const s = reachable(Number(c.req.param('id')), c.get('user').id);
  if (!s?.blob_hash) return c.json({ error: 'not_found' }, 404);
  return serveMedia(c, { blob_hash: s.blob_hash, kind: s.kind, mime: s.mime, name: null });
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
  return { owner: s.owner as number, name, kind: s.kind as string, text: words.length > 300 ? `${words.slice(0, 299)}…` : words, bg: s.kind === 'text' ? (s.bg as string | null) ?? null : null, thumb };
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
