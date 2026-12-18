// Messages written in an encrypted chat this phone has not joined yet. A new phone (a reinstall, a second device) joins
// a chat when a device already in it adds it, which happens as soon as the other person's app is open. Until then a send
// is refused with "not_ready". As in WhatsApp, the message is not handed back with an error: it waits in the chat with a
// clock and goes by itself the moment this phone is in.
//
// Kept in memory only: an encrypted chat's words are never written to the phone's ordinary storage. If the app is closed
// before the message goes, it is lost, as a message never sent.
import type { PlainFile } from '../../core/e2ee-device/engine';
import { getE2ee, onChatChange } from './e2ee';

export interface Waiting {
  cid: string; circle: number; body: string; replyTo: number | null; mentions: number[]; at: number; failed?: boolean;
  /** Sent: the message's id on the server. The bubble stays (as sent) until the chat has loaded that message, so it never blinks out. */
  sentId?: number; sentAt?: number;
  /** Refusals that were not "still joining": a few are normal at the moment this phone is added, so it says failed only after several. */
  tries?: number;
  /** A contact, a place, a sticker: sent inside the message. */
  card?: Record<string, unknown>;
  /** Photos, videos, files: already read and given their previews, encrypted when they go. `shown` is what the bubble draws meanwhile. */
  files?: PlainFile[]; viewOnce?: boolean; shown?: Array<{ kind: 'image' | 'video' | 'file'; uri?: string; name: string; w?: number | null; h?: number | null }>;
}

/** Refusals that mean "this phone is not in the chat yet": worth waiting for, not worth an error. */
export const JOINING = new Set(['not_ready', 'no_key_packages', 'device_unconfirmed']);

const items: Waiting[] = [];
const listeners = new Set<(circle: number) => void>();
const tell = (circle: number) => listeners.forEach(l => { try { l(circle); } catch { /* a screen's mistake */ } });

export function waitingIn(circle: number): Waiting[] { return items.filter(w => w.circle === circle); }
export function onWaiting(fn: (circle: number) => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

export function queueEncrypted(w: Omit<Waiting, 'at'>) {
  if (items.some(x => x.cid === w.cid)) return;
  items.push({ ...w, at: Date.now() });
  tell(w.circle);
  start();
}

/** Tap on a failed one: try it again. */
export function retryWaiting(cid: string) { const w = items.find(x => x.cid === cid); if (w) { w.failed = false; w.tries = 0; tell(w.circle); start(); void tryAll(); } }
export function dropWaiting(cid: string) { const i = items.findIndex(x => x.cid === cid); if (i >= 0) { const [w] = items.splice(i, 1); tell(w.circle); } }

let timer: ReturnType<typeof setInterval> | null = null;
let busy = false;
let unsub: (() => void) | null = null;
function start() {
  if (!timer) timer = setInterval(() => { void tryAll(); }, 4000);
  // A chat that changes (a key change, the other side's device adding this one) is the moment to try at once.
  if (!unsub) unsub = onChatChange(c => { if (c === null || items.some(w => w.circle === c)) void tryAll(); });
}
function stop() { if (timer) clearInterval(timer); timer = null; unsub?.(); unsub = null; }

/** Oldest first, one chat at a time, so the messages keep their order. */
async function tryAll() {
  if (busy) return;
  const e2ee = getE2ee();
  if (!e2ee) return;
  busy = true;
  try {
    for (const w of [...items]) {
      if (w.sentId) { if (Date.now() - (w.sentAt ?? 0) > 20_000) dropWaiting(w.cid); continue; }   // sent: the chat swaps it for the real one
      if (w.failed) continue;
      if (items.some(x => x.circle === w.circle && x.at < w.at && !x.failed && !x.sentId)) continue;   // an older one in the same chat goes first
      try {
        const r = w.files?.length
          ? await e2ee.sendMedia(w.circle, w.files, w.body, { cid: w.cid, replyTo: w.replyTo, viewOnce: !!w.viewOnce })
          : await e2ee.sendText(w.circle, w.body, { cid: w.cid, replyTo: w.replyTo, mentions: w.mentions, ...(w.card ? { card: w.card as never } : {}) });
        w.sentId = r.id; w.sentAt = Date.now(); w.files = undefined;   // the bytes are not needed any more
        tell(w.circle);
      } catch (e) {
        const code = (e as { code?: string })?.code ?? '';
        // The same id is sent each time, so a try that reached the server is never stored twice.
        if (!JOINING.has(code) && (w.tries = (w.tries ?? 0) + 1) >= 4) { w.failed = true; tell(w.circle); }
      }
    }
  } finally {
    busy = false;
    if (!items.some(w => !w.failed && !w.sentId)) stop();
  }
}
