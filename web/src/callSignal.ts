// Call signalling over plain HTTP (TAM-08). tamtim.com's host refuses WebSocket upgrades, so calls cannot ride the
// live socket there. The page keeps ONE long-poll request waiting on GET /api/calls/events (the server answers the
// moment a call event arrives, or with [] after ~25 s) and sends its own frames with POST /api/calls/frame.
// Server: server/lib/call-poll.ts. The frames are the socket's (docs/LIVE-FRAMES.md), so CallUi.tsx is unchanged in kind.
//
// Calls use only this path, never the socket too. The server counts the socket and this page as two devices, so
// listening on both would ring twice and could answer "busy" to ourselves.

export type CallFrame = Record<string, any> & { t: string };
type Fetch = typeof fetch;

/** A fresh id for this page: the server knows the page by it (8–64 of A–Z a–z 0–9 _ -). */
export function newClientId(rand: (n: number) => Uint8Array = n => crypto.getRandomValues(new Uint8Array(n))): string {
  return [...rand(16)].map(b => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-'[b & 63]).join('');
}

export interface CallSignal {
  /** False only after an events request failed (offline, signed out) and before the next one succeeds. A waiting request counts as connected: it may not answer for 25 s. */
  readonly connected: boolean;
  /** Sends a frame. Frames go out one after another, in order (an ICE candidate never overtakes its offer). */
  send(f: CallFrame, opts?: { keepalive?: boolean }): boolean;
  on(fn: (f: CallFrame) => void): () => void;
  start(): void;
  stop(): void;
  /** What the live socket would carry ("on screen", "typing"), for a page that has none: answers come back on the same events request. */
  sendLive(f: CallFrame): void;
  /** This page is closing: tell the server now, so a call to this person shows "Calling…" at once (else it waits up to 45 s for the page to stop asking). */
  leave(): void;
}

export function callSignal(doFetch: Fetch = (...a) => fetch(...a), wait = (ms: number) => new Promise(r => setTimeout(r, ms))): CallSignal {
  const client = newClientId();
  const listeners = new Set<(f: CallFrame) => void>();
  let left: (() => void) | null = null;
  let running = false, gen = 0, connected = true, abort: AbortController | null = null, queue: Promise<unknown> = Promise.resolve();
  const emit = (f: CallFrame) => { for (const fn of [...listeners]) { try { fn(f); } catch { /* one listener's bug does not stop the others */ } } };

  async function loop(mine: number) {
    let failures = 0;
    while (running && gen === mine) {   // a stop then start (React's double mount) leaves only the newest loop asking
      abort = new AbortController();
      try {
        const res = await doFetch(`/api/calls/events?client=${client}`, { credentials: 'same-origin', signal: abort.signal, cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        const { events } = await res.json() as { events?: CallFrame[] };
        connected = true; failures = 0;
        if (gen !== mine) break;
        for (const e of events ?? []) if (e && typeof e.t === 'string') emit(e);
      } catch {
        if (!running || gen !== mine) break;
        connected = false;
        // Offline, signed out or the server restarting: try again, slower each time, up to every 15 s.
        await wait(Math.min(15_000, 1000 * 2 ** Math.min(failures++, 4)));
      }
    }
  }

  return {
    get connected() { return connected; },
    send(f, opts) {
      const body = JSON.stringify({ client, frame: f });
      queue = queue.then(() => doFetch('/api/calls/frame', { method: 'POST', credentials: 'same-origin', keepalive: opts?.keepalive, headers: { 'content-type': 'application/json' }, body })).catch(() => {});
      return true;
    },
    on(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    start() {
      if (running) return; running = true; void loop(++gen);
      if (!left && typeof window !== 'undefined') { left = () => this.leave(); window.addEventListener('pagehide', left); }
    },
    stop() { running = false; abort?.abort(); },
    // keepalive lets the request finish after the page has gone. A page that comes back (back/forward cache) is counted
    // again by its next events request.
    sendLive(f) { void doFetch('/api/live/frame', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client, frame: f }) }).catch(() => {}); },
    leave() { void doFetch('/api/calls/leave', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client }) }).catch(() => {}); },
  };
}

/** The page's one call channel. */
export const calls = callSignal();
