import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { API_URL } from './config';
import { named, namedDetail } from './contactNames';

// One sign-in per server: tamtim.com keeps the original key (nobody is signed out by an update); any other server, such as a
// QA server on this Mac, keeps its own, so a test phone can visit one without losing its sign-in on the other.
const KEY = (() => { const host = API_URL.replace(/^https?:\/\//, '').replace(/\/.*$/, ''); return !host || /(^|\.)tamtim\.com$/.test(host) ? 'thekra.session' : `thekra.session.${host.replace(/[^A-Za-z0-9._-]/g, '_')}`; })();
let cookie: string | null = null;
const web = Platform.OS === 'web';   // a browser sends its own cookies; it may not set the Cookie header by hand

/** `data` is the server's whole error body (the encryption engine reads details such as a conflicting epoch from it). */
export class ApiError extends Error { constructor(public code: string, public status: number, public data: Record<string, any> = {}) { super(code); } }

export const sessionCookie = () => cookie;
/**
 * The session as request headers. iOS may replace a hand-set Cookie with its own cookie store
 * (sometimes holding an old session), so the token also travels in x-thikra-session, a header
 * iOS leaves alone; the server accepts whichever of the two is valid.
 */
export const sessionHeaders = (): Record<string, string> | undefined =>
  // x-thikra-kept: this app reads old encrypted messages from its own copy (encryption switched off); an older build does not say it.
  (cookie && !web ? { cookie, 'x-thikra-session': cookie.slice(cookie.indexOf('=') + 1), 'x-thikra-kept': '1' } : undefined);
/** The session from memory, or from secure storage if memory lost it. */
async function ensureSession() {
  if (!cookie && !web) { try { cookie = await SecureStore.getItemAsync(KEY); } catch { /* none */ } }
  return cookie;
}
export async function loadSession(): Promise<boolean> {
  if (web) return true;   // the browser may already hold a session: /me decides
  try { cookie = await SecureStore.getItemAsync(KEY); } catch { cookie = null; }
  return !!cookie;
}
export async function clearSession() { cookie = null; try { await SecureStore.deleteItemAsync(KEY); } catch { /* nothing to clear */ } }

/** Calls the same API the web app uses. The session is the server's cookie, kept in the phone's secure storage and sent by hand (no shared cookie jar). */
export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  const sent = await ensureSession();
  try {
    res = await fetch(`${API_URL}/api${path}`, {
      method: opts.method ?? (opts.body ? 'POST' : 'GET'),
      headers: { ...(opts.body ? { 'content-type': 'application/json' } : {}), ...sessionHeaders() },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: web ? 'include' : 'omit',
    });
  } catch { throw new ApiError('offline', 0); }
  const set = web ? null : res.headers.get('set-cookie');
  if (set) { cookie = set.split(';')[0]; try { await SecureStore.setItemAsync(KEY, cookie); } catch { /* keep it in memory */ } }
  const text = await res.text();
  let json: any = {}; try { json = text ? JSON.parse(text) : {}; } catch { /* not json */ }
  if (res.status === 401) {
    // Forget the login only when this request carried it and the server refused it.
    console.warn('[api] 401', opts.method ?? (opts.body ? 'POST' : 'GET'), path, sent ? 'with a session' : 'without a session');
    if (sent && !web) await clearSession();
    throw new ApiError('unauthorized', 401);
  }
  if (!res.ok) throw new ApiError(json.error ?? 'generic', res.status, json);
  // The chat list: a one-to-one chat goes by the name saved in this phone's contacts (contactNames.ts), as in WhatsApp.
  if (path === '/circles' && Array.isArray(json)) return json.map(named) as T;
  if (/^\/circles\/\d+$/.test(path) && json && typeof json === 'object' && 'members' in json) return namedDetail(json) as T;
  return json as T;
}

export interface Chat { id: number; kind: 'circle' | 'group' | 'direct'; name: string; members?: number; agentActive?: number; /** Mine in this chat: owner, admin or member. */ role?: string; unread: number; muted: boolean; pinned: boolean; lastText: string; lastKind: string | null; /** The newest message is an old encrypted one (encryption switched off since). */ lastEncrypted?: boolean; lastAt: string; lastAuthor: string | null; lastFromMe: boolean; /** The newest item is a call note (lastKind 'call') that this member missed: drawn red. */ lastCallMissed?: boolean;
  /** My own last message: how far it got (null when the last message is not mine). */
  lastTick?: 'sent' | 'delivered' | 'read' | null;
  /** My name was written in something I have not read. */
  mentioned?: boolean;
  /** A one-to-one chat: who it is with, and their picture if they let me see it. */
  peerId?: number | null; peerAvatarAt?: string | null;
  favourite?: boolean; archived?: boolean; markedUnread?: boolean; mutedUntil?: string | null;
  /** A group's own photo (a media id), when it has one. */
  photo?: number | null;
  /** Locked on this account: kept out of the list, opened only with Face ID or this phone's PIN. */
  locked?: boolean;
  /** End-to-end encrypted: the server holds only ciphertext, this phone decrypts. */
  encrypted?: boolean;
  /** A message request: someone outside your circles and groups wrote first; it waits for accept / decline / block / report. */
  request?: boolean;
  /** Set by the chat list's "Bring everyone closer" card: open this chat straight on its invite. */
  openInvite?: boolean;
  /** Set by the Memory tab: open this circle straight on its archive. */
  openArchive?: boolean;
  /** Open on the chat's info page (the Family tab's "See all"). */ openInfo?: boolean }
export interface Attachment { id: number; kind: 'image' | 'video' | 'file'; name: string | null; w: number | null; h: number | null; thumb: number | null;
  mime?: string; size?: number;
  /** A video's length in milliseconds, as the sender's phone read it. */ ms?: number;
  /** An encrypted chat: the server holds ciphertext; `k` is the file's key, `hash` what the server must hand back, `thumb` the preview made on the sender's phone. */
  enc?: { k: string; hash: string; thumb?: string };
  /** Still on its way: the picture on this phone, drawn until the server has the real one. */
  localUri?: string; /** A photo this phone has just sent: its own copy, shown while the server's loads. */ localPreview?: string }
export interface Msg {
  id: number; seq?: number; rev?: number; userId: number | null; author: string | null;
  kind: 'text' | 'voice' | 'system'; body: string; transcript?: string | null;
  createdAt: string; deleted: number; deletedBy?: number | null; hasAudio?: number; audioMs?: number | null;
  attachments?: Attachment[];
  /** What the message answers, as the server sends it (a short quote, not the whole message). */
  replyToId?: number | null; replyTo?: { id: number; author: string | null; kind: string; deleted: boolean; text: string; card?: string | null } | null;
  editedAt?: string | null; forwardCount?: number;
  /** Disappearing messages: when it goes, and `expired` once the server has wiped it (the chat drops it, it never shows as deleted). */
  expiresAt?: string | null; expired?: boolean;
  archiveStatus?: 'archived' | 'skipped' | 'rejected' | 'none' | null;
  category?: string | null; score?: number | null; reason?: string | null;
  /** One entry per person who reacted: who (u) and with what (e). */
  reactions?: Array<{ u: number; e: string }>;
  starred?: boolean;
  /** An encrypted chat, decrypted on this phone: `undecryptable` cannot be read here, `waiting` may still arrive. */
  encrypted?: boolean; undecryptable?: boolean; waiting?: boolean;
  /** The people this message @mentions (drawn in their colour). */
  mentions?: Array<{ id: number; name: string }>;
  /** Still in this phone's outbox: `pending` on its way, `failed` refused by the server (tap to try again). `cid` is its one id. */
  pending?: boolean; failed?: string; cid?: string;
  /** A voice note's shape: bars of 0-100 measured by the sender's phone. */
  waveform?: number[] | null;
  /** Who has listened to this voice note. */
  playedBy?: number[];
  /** View once: shown one time to each person; who has opened it. */
  viewOnce?: { openedBy: number[] } | null;
  card?: import('../../core/chat-types').Card | null;
  poll?: { multiple: boolean; closed: boolean; voters: number; options: Array<{ id: number; text: string; voters: number[] }>; names?: Record<number, string> } | null;
}
/** A member of the chat open on screen, with how far they have received and read (for the ticks). */
export interface Member { id: number; name: string; role: string; deliveredSeq: number; readSeq: number | null; /** Set when they have a profile picture; changes with each new one. */ avatarAt?: string | null;
  /** Their profile line (none for someone who blocked you). */ about?: string | null }
/** One line of the frozen text excerpt of an event. `anchor`: the line that announced the event; `hidden`: its author or a manager hid it from the others. */
export interface ExcerptLine { messageId: number; author: string; body: string; sentAt: string; anchor: boolean; hidden: boolean; mine: boolean }
export interface CircleDetail {
  id: number; kind: 'circle' | 'group' | 'direct'; name: string; role: string; agentActive: number;
  /** When the agent documents: as it is written, or once after the circle's own midnight (its time zone). */ agentMode?: 'live' | 'nightly'; timezone?: string | null;
  sensitivity: 'strict' | 'medium' | 'lenient'; inviteCode?: string; invitePolicy: 'admins' | 'members'; inviteEnabled: boolean;
  /** When the invite link stops working (UTC, "YYYY-MM-DD HH:MM:SS"); null = no end. What a newcomer may read (groups only). */
  inviteExpiresAt?: string | null; historyPolicy?: 'all' | 'since_join';
  members: Member[]; storyTitle?: string | null; muted?: boolean; mutedUntil?: string | null; favourite?: boolean;
  /** Disappearing messages (seconds; null = off), this person's notification rule for the chat, and whether it is encrypted. */
  disappearSeconds?: number | null; notify?: 'all' | 'mentions' | 'none'; encrypted?: boolean;
  /** This person's wallpaper for the chat: a pattern name, a colour, or null for the app's own. */
  wallpaper?: string | null;
  /** The group's face and rules (managers change them; editPolicy 'all' lets members change the face). */
  photo?: number | null; description?: string | null; sendPolicy?: 'all' | 'admins'; editPolicy?: 'all' | 'admins'; locked?: boolean;
  joinApproval?: boolean; joinRequests?: number;
  /** A message request, or an invitation into this group, waiting for MY answer, and who sent it. */
  request?: boolean; requestFrom?: string | null;
}
/** Who may see something of yours, or do something to you. */
export type Audience = 'everyone' | 'family' | 'nobody';
export interface Me {
  id: number; name: string; /** null for an admin who signs in with email only (no number). */ phone?: string | null; lang?: string;
  /** Preferences that belong to the account, because they change what others see. */
  read_receipts?: number; push_preview?: number;
  /** 0 when this person turned off reminder suggestions from their chats (TAM-03); on by default. */
  reminder_suggestions?: number;
  /** 1 when this person asked for the morning summary of the day's reminders (one push at 8:00); off by default. */
  daily_summary?: number;
  /** Link previews (plan §15): 0 means the server never fetches the page behind a link this person sends. */
  link_previews?: number;
  /** The wallpaper behind every chat that has not chosen its own (plan §22); null uses the app's own. */
  wallpaper?: string | null;
  is_admin?: number; has_pin?: number; email?: string | null;
  /** Set for someone on the admin team: 'owner' is the super admin, who alone gives and takes roles. */
  admin_role?: 'owner' | 'moderator' | 'support' | null;
  about?: string | null; last_seen_privacy?: Audience; photo_privacy?: Audience; about_privacy?: Audience; group_add_privacy?: Audience; keep_archived?: number;
  /** Set when there is a profile picture; changes with each new one (so a cached old one is not shown). */
  avatar_at?: string | null;
  created_at?: string;
}

/** What a picture or a voice file needs to be fetched: the session cookie (a browser sends its own). */
export const mediaSource = (path: string) => ({ uri: `${API_URL}${path}`, ...(sessionHeaders() ? { headers: sessionHeaders() } : {}) });

/**
 * POST a multipart form. On a phone this goes through XMLHttpRequest — React Native's own
 * networking, which reads `{ uri, name, type }` file parts from disk. The global fetch in this
 * Expo version rejects such parts ("Unsupported FormDataPart implementation"), which made every
 * voice note, photo and sealed letter fail. A browser keeps using fetch with real Blobs.
 * Failures are logged with the path, status and the server's answer.
 */
/** How far an upload is (0 to 1), and a way to stop it (it then rejects with ApiError('cancelled')). */
export interface UploadOpts { onProgress?: (fraction: number) => void; signal?: AbortSignal }

async function upload(path: string, form: FormData, method: 'POST' | 'PUT' = 'POST', uo: UploadOpts = {}): Promise<any> {
  await ensureSession();
  if (uo.signal?.aborted) throw new ApiError('cancelled', 0);
  const url = `${API_URL}/api${path}`;
  if (web) {
    let res: Response;
    try { res = await fetch(url, { method, body: form, credentials: 'include', signal: uo.signal }); } catch { throw new ApiError(uo.signal?.aborted ? 'cancelled' : 'offline', 0); }
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) { console.warn('[upload]', path, res.status, json); throw new ApiError(json.error ?? 'generic', res.status); }
    return json;
  }
  const { status, body } = await new Promise<{ status: number; body: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    // Off, or iOS manages cookies itself: it drops a hand-set Cookie header and sends its own
    // (empty) cookie store instead, and the server answers 401.
    xhr.withCredentials = false;
    const h = sessionHeaders();
    if (h) for (const [k, v] of Object.entries(h)) xhr.setRequestHeader(k, v);
    else console.warn('[upload]', path, 'no session in the app');
    xhr.onload = () => resolve({ status: xhr.status, body: xhr.responseText });
    xhr.onerror = () => { console.warn('[upload]', path, 'network error'); reject(new ApiError('offline', 0)); };
    xhr.ontimeout = () => { console.warn('[upload]', path, 'timed out'); reject(new ApiError('offline', 0)); };
    xhr.onabort = () => reject(new ApiError('cancelled', 0));
    if (uo.onProgress) xhr.upload.onprogress = e => { if (e.lengthComputable && e.total > 0) uo.onProgress!(e.loaded / e.total); };
    uo.signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.timeout = 120_000;
    xhr.send(form);
  });
  let json: any = {};
  try { json = body ? JSON.parse(body) : {}; } catch { /* not JSON */ }
  if (status < 200 || status >= 300) { console.warn('[upload]', path, status, body.slice(0, 300)); throw new ApiError(json.error ?? 'generic', status); }
  return json;
}

/** Send one picture to a chat. `file` is what the picker gave us: on a phone a local file reference, in a browser a Blob. */
export async function sendPhoto(circleId: number, file: { uri: string; name: string; type: string }, blob?: Blob) {
  const form = new FormData();
  form.append('file', (blob ?? ({ uri: file.uri, name: file.name, type: file.type } as unknown)) as Blob, file.name);
  form.append('client_msg_id', `p-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await upload(`/circles/${circleId}/attachments`, form);
}

/** Send a recorded voice note. `durationMs` is what the recorder measured: the file itself
 *  usually has no usable length, and the server stores what we pass. */
export async function sendVoice(circleId: number, uri: string, durationMs: number, blob?: Blob, waveform?: number[], mime: 'audio/mp4' | 'audio/aac' = 'audio/mp4') {
  const form = new FormData();
  // Both phones record .m4a (audio/mp4); a note carried on after listening is joined into plain AAC (audio/aac).
  const name = `voice-${Date.now()}.${mime === 'audio/aac' ? 'aac' : 'm4a'}`;
  form.append('audio', (blob ?? ({ uri, name, type: mime } as unknown)) as Blob, name);
  form.append('duration', String(Math.round(durationMs)));
  if (waveform?.length) form.append('waveform', JSON.stringify(waveform));
  await upload(`/circles/${circleId}/voice`, form);
}

/** Send one or more files with an optional caption, optionally answering a message. */
export async function sendFiles(
  circleId: number,
  files: Array<{ uri: string; name: string; type: string; blob?: Blob }>,
  opts: { caption?: string; replyTo?: number; viewOnce?: boolean } & UploadOpts = {},
) {
  const form = new FormData();
  for (const f of files) form.append('file', (f.blob ?? ({ uri: f.uri, name: f.name, type: f.type } as unknown)) as Blob, f.name);
  // View once carries no caption (the server drops it), as on the web.
  if (opts.viewOnce) form.append('view_once', '1');
  else if (opts.caption?.trim()) form.append('caption', opts.caption.trim());
  if (opts.replyTo) form.append('reply_to', String(opts.replyTo));
  form.append('client_msg_id', `a-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await upload(`/circles/${circleId}/attachments`, form, 'POST', { onProgress: opts.onProgress, signal: opts.signal });
}

/** Send a multipart form (a sealed letter with its recording, for example). */
export async function apiForm<T = any>(path: string, form: FormData): Promise<T> {
  return (await upload(path, form)) as T;
}

/**
 * Open a circle's family story in the system browser (where it can be printed or saved as PDF).
 * The browser does not share this app's session, so the server hands out a one-time link that
 * signs the browser in and lands on the book (server/routes/handoff.ts).
 */
export async function openBook(circleId: number, year: number, lang: string) {
  const { url } = await api<{ url: string }>(`/circles/${circleId}/book-link`, { body: { year, lang } });
  const { openWeb } = await import('./browser');
  await openWeb(`${API_URL}${url}`);
}

/**
 * Open a file someone sent (a PDF, a document): download it once into the app's cache with the
 * session, then hand it to iOS's share sheet, which offers Quick Look, Files, Books, Mail…
 */
export async function openFile(mediaId: number, name: string) { return openRemote(`/api/media/${mediaId}`, name, `files-${mediaId}`); }
/** The same for any protected file path (an album's video, for example). */
export async function openRemote(path: string, name: string, cacheKey: string) {
  const { File, Directory, Paths } = await import('expo-file-system');
  const Sharing = await import('expo-sharing');
  const safe = (name || cacheKey).replace(/[\\/:*?"<>|]+/g, '_');
  const dir = new Directory(Paths.cache, cacheKey);
  if (!dir.exists) dir.create({ intermediates: true });
  const target = new File(dir, safe);
  if (!target.exists) await File.downloadFileAsync(`${API_URL}${path}`, target, { headers: sessionHeaders() ?? {} });
  await Sharing.shareAsync(target.uri, { dialogTitle: name });
}

/**
 * A voice note as text (the web's "Show as text"): the recording is downloaded with the session and sent, alone, to the
 * server's speech-to-text (/api/transcribe). The caller keeps the text on this phone only.
 */
export async function transcribeVoice(messageId: number): Promise<string> {
  const { File, Directory, Paths } = await import('expo-file-system');
  const dir = new Directory(Paths.cache, 'transcribe');
  if (!dir.exists) dir.create({ intermediates: true });
  const target = new File(dir, `voice-${messageId}.m4a`);
  if (!target.exists) await File.downloadFileAsync(`${API_URL}/api/messages/${messageId}/audio`, target, { headers: sessionHeaders() ?? {} });
  const form = new FormData();
  form.append('audio', { uri: target.uri, name: 'voice.m4a', type: 'audio/mp4' } as unknown as Blob);
  const r = await upload('/transcribe', form) as { text?: string };
  return String(r.text ?? '');
}

/** A person's profile picture, for an <Image>: only when they have one (`at` is their avatar_at / avatarAt, which also busts caches). */
export const avatarSource = (userId: number, at: string | null | undefined) =>
  (at ? mediaSource(`/api/users/${userId}/avatar?v=${encodeURIComponent(at)}`) : undefined);

/** A group's photo: the picked picture (already shrunk on the phone) replaces the old one. */
export async function setGroupPhoto(circleId: number, file: { uri: string; name: string; type: string }) {
  const form = new FormData();
  form.append('file', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
  await upload(`/circles/${circleId}/photo`, form, 'PUT');
}
