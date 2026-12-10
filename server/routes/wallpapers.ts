import { all, one, run } from '../db.ts';
import { app } from '../app.ts';
import { blobs } from '../storage.ts';
import { dropBlobIfUnused } from '../lib/deletes.ts';
import { isFile } from '../lib/moments.ts';
import { limited } from '../lib/helpers.ts';
import { photoWallpaperId } from '../lib/wallpapers.ts';
import { sniff } from '../sniff.ts';

// ---- your own wallpapers (plan §22) ------------------------------------------------------------
// A picture a person put behind a conversation. It belongs to them alone: nobody else can list it, fetch it or
// point a chat at it, and the chat it sits behind is still only their own view of that chat.

const MAX_WALLPAPER = 8 * 1024 * 1024;
const IMAGE = /^image\/(jpeg|png|webp)$/;
/** Enough for a handful of favourites; it keeps one account from using the server as a photo store. */
const MAX_KEPT = 10;

app.get('/api/me/wallpapers', c =>
  c.json(all('SELECT id, created_at AS createdAt FROM wallpapers WHERE user_id = ? ORDER BY id DESC', c.get('user').id)
    .map(r => ({ ...r, value: `photo:${r.id}` }))));

app.post('/api/me/wallpapers', async c => {
  const u = c.get('user');
  if (await limited(`wallpaper:${u.id}`, 20, 3600_000)) return c.json({ error: 'too_many_requests' }, 429);
  if (Number(one('SELECT COUNT(*) AS n FROM wallpapers WHERE user_id = ?', u.id)!.n) >= MAX_KEPT) return c.json({ error: 'too_many_wallpapers' }, 409);
  const form = await c.req.parseBody().catch(() => null);
  const file = form?.file;
  if (!isFile(file) || file.size === 0) return c.json({ error: 'invalid_attachment' }, 400);
  if (file.size > MAX_WALLPAPER) return c.json({ error: 'attachment_too_large' }, 413);
  const buf = Buffer.from(await file.arrayBuffer());
  const kind = sniff(buf);   // what it is comes from its bytes, never from its name or the claimed type
  if (!kind || !IMAGE.test(kind.mime)) return c.json({ error: 'invalid_attachment' }, 400);
  const { hash, size } = await blobs.put(buf);
  run('INSERT OR IGNORE INTO blobs (hash, size) VALUES (?, ?)', hash, size);
  const id = Number(run('INSERT INTO wallpapers (user_id, blob_hash, mime) VALUES (?, ?, ?)', u.id, hash, kind.mime).lastInsertRowid);
  return c.json({ id, value: `photo:${id}` }, 201);
});

app.delete('/api/me/wallpapers/:id', async c => {
  const u = c.get('user');
  const id = Number(c.req.param('id'));
  const row = Number.isInteger(id) ? one('SELECT blob_hash FROM wallpapers WHERE id = ? AND user_id = ?', id, u.id) : undefined;
  if (!row) return c.json({ error: 'not_found' }, 404);
  run('DELETE FROM wallpapers WHERE id = ? AND user_id = ?', id, u.id);
  // Any chat still pointing at it, and the person's own default, fall back to the app's own wallpaper.
  run("UPDATE chat_prefs SET wallpaper = NULL WHERE user_id = ? AND wallpaper = ?", u.id, `photo:${id}`);
  run("UPDATE users SET wallpaper = NULL WHERE id = ? AND wallpaper = ?", u.id, `photo:${id}`);
  await dropBlobIfUnused(row.blob_hash as string);
  return c.json({ ok: true });
});

app.get('/api/wallpapers/:id', async c => {
  const u = c.get('user');
  const id = photoWallpaperId(`photo:${c.req.param('id')}`);
  const row = id === null ? undefined : one('SELECT blob_hash, mime FROM wallpapers WHERE id = ? AND user_id = ?', id, u.id);
  if (!row) return c.json({ error: 'not_found' }, 404);
  const data = await blobs.get(row.blob_hash as string);
  if (!data) return c.json({ error: 'not_found' }, 404);
  return new Response(new Uint8Array(data), {
    headers: { 'content-type': String(row.mime), 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=3600' },
  });
});
