// Photos, videos and files in ENCRYPTED chats, the phone's side of what the web does in CircleView.tsx / E2eeUi.tsx:
//  - sending: the picked file's bytes and a small preview picture made on the phone (a JPEG under 24 KB, the web's
//    limit, so it can travel inside the encrypted message); the engine encrypts and uploads them;
//  - receiving: the preview inside the message shows at once; the full file is downloaded, checked, decrypted and kept
//    in this phone's cache (never readable by the server), so each one is fetched once.
import { useEffect, useState } from 'react';
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Storage } from 'expo-sqlite/kv-store';
import type { PlainFile } from '../../core/e2ee-device/engine';
import type { Attachment } from './api';
import type { Picked } from './Attach';
import { getE2ee, keptReader } from './e2ee';

const THUMB_MAX = 24_000;

/** A preview the size of a bubble, small enough to travel inside the message; none if even a tiny one is too big. */
export async function makeThumb(uri: string | import('expo-video').VideoThumbnail): Promise<string | undefined> {
  for (const [width, compress] of [[320, 0.55], [220, 0.45], [160, 0.4]] as const) {
    try {
      const img = await ImageManipulator.manipulate(uri).resize({ width }).renderAsync();
      const out = await img.saveAsync({ compress, format: SaveFormat.JPEG, base64: true });
      if (out.base64 && out.base64.length * 0.75 <= THUMB_MAX) return `data:image/jpeg;base64,${out.base64}`;
    } catch { return undefined; }
  }
  return undefined;
}

/** A video's preview: a frame from half a second in, made by the system's player, then shrunk like a photo's. */
export async function videoThumb(uri: string): Promise<string | undefined> {
  const { createVideoPlayer } = await import('expo-video');
  const player = createVideoPlayer(uri);
  try {
    // The player must have opened the file before it can take a frame from it.
    for (let i = 0; i < 40 && player.status !== 'readyToPlay'; i++) {
      if (player.status === 'error') return undefined;
      await new Promise(r => setTimeout(r, 100));
    }
    const [frame] = await player.generateThumbnailsAsync([0.5], { maxWidth: 480 });
    return frame ? await makeThumb(frame) : undefined;
  } catch (e) { console.warn('[media] video preview', (e as Error)?.message); return undefined; }
  finally { player.release(); }
}

/** What the engine encrypts: the bytes, and for a photo its size and preview. */
export async function toPlainFile(p: Picked): Promise<PlainFile> {
  const bytes = await new File(p.uri).bytes();
  const thumb = p.isFile ? undefined : p.isVideo ? await videoThumb(p.uri) : await makeThumb(p.uri);
  return { bytes, name: p.name, mime: p.type || 'application/octet-stream', w: p.w ?? null, h: p.h ?? null, ...(thumb ? { thumb } : {}) };
}

/**
 * A GIF for an encrypted chat (WhatsApp sends them there too): the server fetches it from the provider, this phone keeps
 * it, makes its preview, and the engine encrypts it like a photo.
 */
export async function gifFile(id: string): Promise<PlainFile> {
  const { API_URL } = await import('./config');
  const { sessionHeaders } = await import('./api');
  const res = await fetch(`${API_URL}/api/gifs/${encodeURIComponent(id)}/file`, { headers: sessionHeaders() });
  if (!res.ok) throw new Error(`gif_${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const mime = res.headers.get('content-type')?.split(';')[0] || 'image/gif';
  const f = new File(Paths.cache, `gif-${id.replace(/[^a-z0-9]/gi, '')}.${ext(mime)}`);
  if (f.exists) f.delete();
  f.create();
  f.write(bytes);
  const thumb = await makeThumb(f.uri);
  const w = Number(res.headers.get('x-gif-width')) || null, h = Number(res.headers.get('x-gif-height')) || null;
  return { bytes, name: `gif.${ext(mime)}`, mime, w, h, ...(thumb ? { thumb } : {}) };
}

const ext = (mime = '') => ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'application/pdf': 'pdf', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/wav': 'wav' } as Record<string, string>)[mime] ?? 'bin';

const pending = new Map<number, Promise<string>>();
/** The decrypted file on this phone (downloaded and decrypted once, then reused). */
export function decryptedUri(att: Attachment): Promise<string> {
  const have = pending.get(att.id);
  if (have) return have;
  const job = (async () => {
    const f = new File(Paths.cache, `enc-${att.id}.${ext(att.mime)}`);
    if (f.exists && f.size > 0) return f.uri;
    const e2ee = getE2ee() ?? keptReader();   // keptReader: encryption switched off, an old file opened with the key this phone kept
    if (!e2ee) throw new Error('not_ready');
    const bytes = await e2ee.openAttachment(att as never);
    if (f.exists) f.delete();
    f.create();
    f.write(bytes);
    return f.uri;
  })();
  pending.set(att.id, job);
  job.catch(() => pending.delete(att.id));
  return job;
}

const views = new Map<number, Promise<string>>();
/** A picture sized for the screen (1080 px wide), made once from the decrypted original: a 12-megapixel photo drawn in
 *  a bubble is heavy enough to fail. The original stays for the full-screen viewer and for saving. */
export function viewUri(att: Attachment): Promise<string> {
  const have = views.get(att.id);
  if (have) return have;
  const job = (async () => {
    const out = new File(Paths.cache, `enc-${att.id}-view.jpg`);
    if (out.exists && out.size > 0) return out.uri;
    const original = await decryptedUri(att);
    // A GIF stays as it is: made into a JPEG it would stop moving.
    if (att.mime === 'image/gif' || ((att.w ?? 0) && (att.w ?? 0) <= 1080)) return original;
    const img = await ImageManipulator.manipulate(original).resize({ width: 1080 }).renderAsync();
    const saved = await img.saveAsync({ compress: 0.82, format: SaveFormat.JPEG });
    new File(saved.uri).move(out);
    return out.uri;
  })();
  views.set(att.id, job);
  job.catch(() => views.delete(att.id));
  return job;
}

/** For a bubble: the preview at once, then the decrypted picture (screen-sized) when it is ready. */
export function useEncryptedImage(att: Attachment | null): { uri: string | null; full: boolean } {
  const thumb = (att?.enc as { thumb?: string } | undefined)?.thumb ?? null;
  const [full, setFull] = useState<string | null>(null);
  useEffect(() => {
    if (!att?.enc || att.kind === 'video') return;
    let on = true;
    viewUri(att).then(u => { if (on) setFull(u); }).catch(() => {});
    return () => { on = false; };
  }, [att?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  return { uri: full ?? thumb, full: !!full };
}

/** Open an encrypted document: decrypt it on the phone under its own name, then the system's share sheet (Quick Look, Files…). */
export async function openEncryptedFile(att: Attachment, name: string): Promise<void> {
  const { Directory } = await import('expo-file-system');
  const Sharing = await import('expo-sharing');
  const src = new File(await decryptedUri(att));
  const dir = new Directory(Paths.cache, `enc-open-${att.id}`);
  if (!dir.exists) dir.create({ intermediates: true });
  const target = new File(dir, (name || 'file').replace(/[\\/:*?"<>|]+/g, '_'));
  if (!target.exists) src.copy(target);
  await Sharing.shareAsync(target.uri, { dialogTitle: name });
}

/** A view-once file is decrypted only while it is on screen. Anything left behind (the app was closed mid-view, a crash)
 *  is removed when the app starts. */
export function sweepViewOnce(): void {
  try {
    for (const item of Paths.cache.list()) if (item instanceof File && item.name.startsWith('once-')) item.delete();
  } catch { /* nothing to sweep */ }
}

// ---- preparing a photo before it is sent (the web's media.ts prepare()) -------------------------------------------------
export type Quality = 'standard' | 'original';
const QUALITY_KEY = 'tamtim_quality';
export const readQuality = (): Quality => { try { return Storage.getItemSync(QUALITY_KEY) === 'original' ? 'original' : 'standard'; } catch { return 'standard'; } };
export const saveQuality = (q: Quality) => { try { if (q === 'original') Storage.setItemSync(QUALITY_KEY, q); else Storage.removeItemSync(QUALITY_KEY); } catch { /* not remembered */ } };

/**
 * A photo is always re-drawn before it leaves the phone, as on the web: Standard about 1600 px (a 4 MB phone photo becomes
 * a few hundred KB), HD up to 4096 px. Re-drawing also leaves behind everything the camera wrote into the file (EXIF, the
 * GPS position where it was taken), so where it was taken never leaves the phone. `rotate` turns it first (the editor).
 */
export async function preparePhoto(p: Picked, quality: Quality, rotate = 0, crop?: { x: number; y: number; w: number; h: number }): Promise<Picked> {
  if (p.isVideo || p.isFile || p.type === 'image/gif') return p;
  try {
    const hd = quality === 'original';
    const edge = hd ? 4096 : 1600;
    let ctx = ImageManipulator.manipulate(p.uri);
    if (rotate) ctx = ctx.rotate(rotate);
    const turned = rotate % 180 !== 0;
    let w0 = (turned ? p.h : p.w) ?? 0, h0 = (turned ? p.w : p.h) ?? 0;
    // The crop is in the turned photo's own pixels (the crop editor works on the photo as it will be sent).
    if (crop && crop.w > 0 && crop.h > 0) { ctx = ctx.crop({ originX: crop.x, originY: crop.y, width: crop.w, height: crop.h }); w0 = crop.w; h0 = crop.h; }
    if (w0 && h0 && Math.max(w0, h0) > edge) ctx = w0 >= h0 ? ctx.resize({ width: edge }) : ctx.resize({ height: edge });
    const img = await ctx.renderAsync();
    const out = await img.saveAsync({ compress: hd ? 0.9 : 0.82, format: SaveFormat.JPEG });
    return { ...p, uri: out.uri, type: 'image/jpeg', name: p.name.replace(/\.[^.]+$/, '') + '.jpg', w: out.width, h: out.height };
  } catch { return p; }   // undecodable: sent as it is (the server still refuses what it cannot take)
}
