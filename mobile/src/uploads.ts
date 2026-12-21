// Photos, videos and files for a chat that is not encrypted, sent through the server's resumable upload (the web's media
// outbox, core/uploads.ts, with the same rules, on the phone's file system):
//  - The files are copied into the app's own folder first and the job is saved, so a closed app or a lost connection
//    continues later from where it stopped. Nothing appears in the chat until the last request, so a stop leaves nothing.
//  - Each file goes up in pieces read from disk (never the whole video in memory). Before continuing, the server is asked
//    how much it already holds; those bytes are never sent again.
//  - No answer (offline): wait and try again, the pauses growing to 30 s, for as long as it takes.
//  - "Too fast" or a server error: tried 5 times, then failed. Any other refusal: failed at once, with the server's reason.
//    A failed job waits for the person: Retry or Discard.
//  - One job at a time, oldest first, so things arrive in the order they were sent. Each job keeps one id (client_msg_id).
// Encrypted chats do not come here: their files are encrypted on the phone and sent by the encryption engine.
import { useEffect, useState } from 'react';
import { Directory, File, Paths } from 'expo-file-system';
import { Storage } from 'expo-sqlite/kv-store';
import { ApiError, sessionHeaders } from './api';
import { API_URL } from './config';
import { videoThumb } from './media';
import { sha256 } from '@noble/hashes/sha2.js';
import { CryptoDigestAlgorithm, digest } from 'expo-crypto';

export interface UpFile { path: string; name: string; type: string; size: number; w: number | null; h: number | null; isVideo: boolean; isFile: boolean; /** A video's length (ms). */ ms?: number | null; uploadId?: string; checksum?: string | null; thumbPath?: string; thumbTried?: boolean }
export interface UpJob { cid: string; circle: number; at: number; caption: string; replyTo: number | null; viewOnce: boolean; files: UpFile[]; failed?: string; sentId?: number }
export interface UpView { job: UpJob; progress: number; waiting: boolean }

const TRANSIENT = new Set(['server', 'generic', 'too_many_requests', 'rate_limited']);
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const PIECE = 1024 * 1024;               // 1 MB a request: small enough to resume cheaply on a phone network

let userId: number | null = null;
const sentLocal = new Map<number, string[]>();
let jobs: UpJob[] = [];
const progress = new Map<string, number>();
const waiting = new Set<string>();
const listeners = new Set<() => void>();
let running: { cid: string; stop: AbortController } | null = null;
let pause: AbortController | null = null;   // cuts a wait short (the connection is back, or Retry)
let looping = false;

const key = () => `tamtim_uploads_${userId}`;
// A sent job is not saved: it only stays in memory until the chat shows the real message (handOver).
const save = () => { if (userId === null) return; try { Storage.setItemSync(key(), JSON.stringify(jobs.filter(j => !j.sentId))); } catch { /* kept in memory */ } };
const changed = () => listeners.forEach(l => l());
const folder = () => new Directory(Paths.document, 'outbox');

/** Signed in: pick up what was left unsent. */
export function startUploads(uid: number) {
  if (userId === uid) return;
  stopUploads();
  userId = uid;
  try { const raw = JSON.parse(Storage.getItemSync(key()) ?? '[]'); jobs = Array.isArray(raw) ? raw : []; } catch { jobs = []; }
  changed();
  void loop();
}
export function stopUploads() { running?.stop.abort(); pause?.abort(); userId = null; jobs = []; progress.clear(); waiting.clear(); changed(); }
/** Signing out or deleting the account: nothing unsent is left on the phone. */
export function clearUploads() {
  const uid = userId;
  stopUploads();
  if (uid !== null) { try { Storage.removeItemSync(`tamtim_uploads_${uid}`); } catch { /* gone */ } }
  try { const d = folder(); if (d.exists) d.delete(); } catch { /* nothing there */ }
}
/** The connection is back: stop waiting. */
export function kickUploads() { pause?.abort(); void loop(); }

/** Queue a send. The files are copied first, so the picker's temporary copies may go. */
export async function enqueue(circle: number, files: Array<{ uri: string; name: string; type: string; w?: number; h?: number; isVideo: boolean; isFile?: boolean; ms?: number }>,
  o: { caption: string; replyTo?: number | null; viewOnce?: boolean; /** The sending bubble's key, when one is already on screen (Attach.tsx). */ cid?: string }): Promise<string> {
  const cid = o.cid ?? `u-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const dir = folder();
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const kept: UpFile[] = files.map((f, i) => {
    const src = new File(f.uri);
    const ext = (f.name.match(/\.[A-Za-z0-9]{1,6}$/)?.[0] ?? '').toLowerCase();
    const dest = new File(dir, `${cid}-${i}${ext}`);
    src.copy(dest);
    // Read again: the File made before the copy existed keeps the size it saw then (0).
    return { path: dest.uri, name: f.name, type: f.type, size: new File(dest.uri).size || src.size || 0, w: f.w ?? null, h: f.h ?? null, isVideo: f.isVideo, isFile: !!f.isFile, ms: f.isVideo && f.ms ? Math.round(f.ms) : null };
  });
  jobs.push({ cid, circle, at: Date.now(), caption: o.viewOnce ? '' : o.caption, replyTo: o.replyTo ?? null, viewOnce: !!o.viewOnce, files: kept });
  progress.set(cid, 0);
  save(); changed();
  void loop();
  return cid;
}

/** Stop and forget a send: nothing reaches the chat. */
export async function discard(cid: string) {
  const job = jobs.find(j => j.cid === cid);
  if (!job) return;
  if (job.sentId) { handOver(cid); return; }
  if (running?.cid === cid) running.stop.abort();
  jobs = jobs.filter(j => j.cid !== cid);
  progress.delete(cid); waiting.delete(cid);
  save(); changed();
  for (const f of job.files) {
    if (f.uploadId) void call('DELETE', `/uploads/${f.uploadId}`).catch(() => {});
    for (const p of [f.path, f.thumbPath]) { if (p) { try { new File(p).delete(); } catch { /* already gone */ } } }
  }
}
/**
 * The chat now shows the real message of a sent job: its sending bubble is let go. Until then the job stays on screen,
 * as sent, so the photo never vanishes between the upload finishing and the chat reloading (QA #2).
 */
export function handOver(cid: string) {
  const job = jobs.find(j => j.cid === cid && j.sentId);
  if (!job) return;
  jobs = jobs.filter(j => j !== job);
  progress.delete(cid); waiting.delete(cid);
  const id = job.sentId!;
  changed();
  setTimeout(() => { sentLocal.delete(id); cleanup(job); }, 10 * 60_000);
}
/** The photos of a message this phone has just sent, as they are on the phone (one per attachment, '' for none). */
export function sentPictures(messageId: number): string[] | undefined { return sentLocal.get(messageId); }
const sentListeners = new Set<(circle: number) => void>();
/** A job reached the server: the chat that shows it reloads to fetch the real message. */
export function onUploaded(l: (circle: number) => void) { sentListeners.add(l); return () => { sentListeners.delete(l); }; }

export function retry(cid: string) {
  const job = jobs.find(j => j.cid === cid);
  if (!job) return;
  delete job.failed;
  save(); changed();
  kickUploads();
}

/** Unsent jobs of one chat (not those already sent), for the chat list's last line. */
export const uploadsIn = (circle: number): UpJob[] => jobs.filter(j => j.circle === circle && !j.sentId);
/** Told whenever a job is added, moves or goes. */
export function onUploadsChange(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

/** The sends of one chat, oldest first, as the chat shows them. */
export function useUploads(circle: number): UpView[] {
  const [, tick] = useState(0);
  useEffect(() => { const l = () => tick(n => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  return jobs.filter(j => j.circle === circle).map(job => ({ job, progress: progress.get(job.cid) ?? 0, waiting: waiting.has(job.cid) }));
}

// ---- the work ----------------------------------------------------------------------------------------------------------------

async function call<T = any>(method: string, path: string, body?: BodyInit, json = true, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api${path}`, {
      method, signal, credentials: 'omit',
      // A form carries its own content type (with the boundary): never set one by hand for it.
      headers: { ...(body === undefined || body instanceof FormData ? {} : { 'content-type': json ? 'application/json' : 'application/octet-stream' }), ...sessionHeaders() },
      body,
    });
  } catch { throw new ApiError(signal?.aborted ? 'cancelled' : 'offline', 0); }
  const text = await res.text().catch(() => '');
  let data: any = {}; try { data = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
  if (!res.ok) throw new ApiError(data.error ?? (res.status >= 500 ? 'server' : 'generic'), res.status, data);
  return data as T;
}

const sleep = (ms: number) => new Promise<void>(res => { pause = new AbortController(); const t = setTimeout(res, ms); pause.signal.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true }); });

async function loop() {
  if (looping) return;
  looping = true;
  try {
    for (;;) {
      const job = jobs.find(j => !j.failed && !j.sentId);
      if (!job || userId === null) return;
      let delay = 2000, tries = 0;
      for (;;) {
        const stop = new AbortController();
        running = { cid: job.cid, stop };
        try {
          job.sentId = await send(job, stop.signal);
          // The photos stay on the phone a while: the real message shows them while the server's copy downloads (no grey flash).
          sentLocal.set(job.sentId, job.files.map(f => (f.isFile || f.isVideo ? '' : f.path)));
          waiting.delete(job.cid); progress.set(job.cid, 1);
          // Kept (in memory) until the chat has the real message; let go after a minute anyway if no chat claims it.
          const cid = job.cid;
          setTimeout(() => handOver(cid), 60_000);
          sentListeners.forEach(l => l(job.circle));
          break;
        }
        catch (e) {
          const code = e instanceof ApiError ? e.code : 'generic';
          if (code !== 'cancelled') console.warn('[uploads]', job.cid, code, e instanceof ApiError ? e.status : (e as Error)?.message, job.files.map(f => `${f.name} ${f.size}`).join(', '));
          if (code === 'cancelled' || !jobs.includes(job)) break;                       // discarded meanwhile
          if (code === 'offline') { waiting.add(job.cid); changed(); await sleep(delay); delay = Math.min(30_000, delay * 2); continue; }
          waiting.delete(job.cid);
          if (TRANSIENT.has(code) && ++tries < 5) { await sleep(delay); delay = Math.min(30_000, delay * 2); continue; }
          job.failed = code; break;
        } finally { running = null; save(); changed(); }
      }
    }
  } finally { looping = false; }
}

function cleanup(job: UpJob) {
  for (const f of job.files) for (const p of [f.path, f.thumbPath]) { if (p) { try { new File(p).delete(); } catch { /* gone */ } } }
}

/**
 * Pieces of a kept file, read through one handle. A handle opened right after the file was made has, now and then,
 * answered its first read with nothing (T16: the first send of an edited photo failed "Not sent" and Retry, with a new
 * handle, sent it): an empty answer before the end gets one more try through a fresh handle before it counts.
 */
function pieces(path: string) {
  let handle = new File(path).open();
  return {
    async read(at: number, len: number): Promise<Uint8Array | null> {
      handle.offset = at;
      let piece = await handle.readBytes(len);
      if (!piece?.length) {
        try { handle.close(); } catch { /* already closed */ }
        handle = new File(path).open();
        handle.offset = at;
        piece = await handle.readBytes(len);
      }
      return piece ?? null;
    },
    close() { try { handle.close(); } catch { /* already closed */ } },
  };
}

async function checksumOf(f: UpFile): Promise<string | null> {
  // A send saved by the old code may hold the hash of nothing (see below): worked out again from the file.
  if (f.checksum && f.checksum !== EMPTY_SHA256) return f.checksum;
  // Read in pieces through the same file handle the upload uses, and hashed as it goes: the checksum always describes the
  // bytes that are sent. (File.bytes() once came back empty for a freshly made photo, so the phone sent the hash of
  // nothing and the server refused a good photo, for ever.)
  // Up to 48 MB the pieces are gathered and hashed by the phone's own SHA-256: hashing in JavaScript took 11 seconds for a
  // 1.6 MB video on a modest Android phone, before a byte was sent. Above that, hashed as it goes so nothing big is held.
  const whole = f.size <= 48 * 1024 * 1024;
  const hash = whole ? null : sha256.create();
  const buf = whole ? new Uint8Array(f.size) : null;
  let read = 0;
  const reader = pieces(f.path);
  try {
    while (read < f.size) {
      const piece = await reader.read(read, Math.min(PIECE, f.size - read));
      if (!piece?.length) break;
      if (buf) buf.set(piece.subarray(0, Math.min(piece.length, f.size - read)), read); else hash!.update(piece);
      read += piece.length;
    }
  } finally { reader.close(); }
  if (read !== f.size) { console.warn('[uploads] checksum short', f.name, read, f.size); throw new ApiError('file_missing', 0); }   // never send a checksum that cannot match
  const bytes = buf ? new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, buf)) : hash!.digest();
  return (f.checksum = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''));
}

/**
 * A video's preview frame, kept beside it and sent with it (as the web does), so the chat and the media grid show a
 * picture instead of an empty tile. Made here, once the send already shows in the chat (made before queuing, it kept
 * the person waiting with nothing on screen for up to half a minute on a slow phone). Not for view-once: no preview.
 */
async function previews(job: UpJob) {
  if (job.viewOnce) return;
  for (let i = 0; i < job.files.length; i++) {
    const f = job.files[i];
    if (!f.isVideo || f.thumbPath || f.thumbTried) continue;
    f.thumbTried = true;
    const b64 = (await videoThumb(f.path).catch(() => undefined))?.split(',')[1];
    if (b64) {
      try {
        const t = new File(folder(), `${job.cid}-${i}-thumb.jpg`);
        if (t.exists) t.delete();
        t.create(); t.write(Uint8Array.from(atob(b64), ch => ch.charCodeAt(0)));
        f.thumbPath = t.uri;
      } catch { /* sent without a preview */ }
    }
    save();
  }
}

async function send(job: UpJob, signal: AbortSignal): Promise<number> {
  await previews(job);
  for (const f of job.files) if (!f.size) { try { f.size = new File(f.path).size || 0; } catch { /* missing: refused below */ } }
  const total = job.files.reduce((n, f) => n + f.size, 0) || 1;
  let before = 0;
  for (const f of job.files) {
    if (signal.aborted) throw new ApiError('cancelled', 0);
    let offset: number | null = null;
    if (f.uploadId) {
      // Started before (another try, or before the app closed): continue from what the server holds.
      offset = await call<{ offset: number }>('GET', `/uploads/${f.uploadId}`, undefined, true, signal).then(r => r.offset)
        .catch(e => { if (e instanceof ApiError && e.code === 'upload_not_found') return null; throw e; });
    }
    if (offset === null) {
      const checksum = await checksumOf(f);
      const r = await call<{ id: string }>('POST', `/circles/${job.circle}/uploads`, JSON.stringify({ name: f.name, size: f.size, ...(checksum ? { checksum } : {}) }), true, signal);
      f.uploadId = r.id; offset = 0; save();
    }
    let at: number = offset;
    // The kept copy must still be whole. Gone or cut short (storage cleared, a crash mid-copy), it can never be sent:
    // failed, so the person sees "Not sent" and the sends behind it go on (it used to send empty pieces for ever).
    const onDisk = (() => { try { const d = new File(f.path); return d.exists ? d.size : -1; } catch { return -1; } })();
    if (onDisk < f.size) throw new ApiError('file_missing', 0);
    const reader = pieces(f.path);
    try {
      while (at < f.size) {
        if (signal.aborted) throw new ApiError('cancelled', 0);
        const piece = await reader.read(at, Math.min(PIECE, f.size - at));
        if (!piece?.length) { console.warn('[uploads] empty piece', f.name, at, f.size); throw new ApiError('file_missing', 0); }   // never loop on empty pieces
        try { at = (await call<{ offset: number }>('PUT', `/uploads/${f.uploadId}?offset=${at}`, piece as unknown as BodyInit, false, signal)).offset; }
        catch (e) { if (e instanceof ApiError && e.code === 'offset_mismatch' && Number.isInteger(e.data.offset)) at = e.data.offset; else throw e; }
        waiting.delete(job.cid);
        progress.set(job.cid, Math.min(1, (before + at) / total)); changed();
      }
    } finally { reader.close(); }
    before += f.size;
  }
  // The last request makes the message. A retry with the same id returns the first one: nothing is posted twice.
  const fd = new FormData();
  fd.append('client_msg_id', job.cid);
  if (job.replyTo) fd.append('reply_to', String(job.replyTo));
  if (job.viewOnce) fd.append('view_once', '1');
  else if (job.caption.trim()) fd.append('caption', job.caption.trim());
  for (const f of job.files) {
    fd.append('upload', f.uploadId ?? ''); fd.append('w', String(f.w ?? '')); fd.append('h', String(f.h ?? '')); fd.append('duration', String(f.ms ?? ''));
    // One per file, in the same order: a file without a preview gets an empty entry so the next one still lines up.
    const thumbOk = !!f.thumbPath && (() => { try { return new File(f.thumbPath!).exists; } catch { return false; } })();
    // Expo's File is a Blob, which this fetch accepts as a form part (React Native's { uri, name, type } it refuses:
    // "Unsupported FormDataPart implementation").
    if (thumbOk) fd.append('thumb', new File(f.thumbPath!) as unknown as Blob, 'thumb.jpg');
    else fd.append('thumb', '');
  }
  const made = await call<{ id: number }>('POST', `/circles/${job.circle}/attachments`, fd as unknown as BodyInit, false, signal);
  progress.set(job.cid, 1);
  return made.id;
}
