// Voice calls without the live socket (TAM-08): tamtim.com's host refuses WebSocket upgrades, so the call signalling
// (lib/calls.ts) also runs over plain HTTP. A device that wants to call or be rung keeps one "events" request waiting
// (a long poll): it returns the moment a call event arrives, or empty after a while, and the device asks again at once.
// What the device sends (offer, answer, ICE candidates, hang up) goes in an ordinary POST. To lib/calls.ts such a device
// is a socket like any other: it is attached once and detached when it stops asking, so ringing, busy, "offline" and
// the end of a call it was in behave exactly as with a socket.
import { attachCalls, callFrame, deviceBack, setLiveCheck, type Sink } from './calls.ts';
import { live } from '../live.ts';
import { deliverAll, setPollingCheck } from './helpers.ts';

// The same request also carries what the live socket would, for a page that has no socket (tamtim.com): who is online
// (`presence` frames) and who is typing. The page says whether it is on screen with POST /api/live/frame {visible}, which
// counts for "online" exactly as the socket's `visible` frame does; a page that goes away stops counting.

const WAIT_MS = () => Math.max(50, Number(process.env.THIKRA_CALL_POLL_MS) || 25_000);   // how long one events request waits
const GONE_MS = () => Math.max(100, Number(process.env.THIKRA_CALL_GONE_MS) || 45_000);  // no request for this long: the device has gone
const MAX_QUEUE = 300;
export const CLIENT = /^[A-Za-z0-9_-]{8,64}$/;

interface Client { userId: number; sink: Sink; queue: unknown[]; wake?: () => void; detach: () => void; lastSeen: number; waiting: number; visible: boolean }
const clients = new Map<string, Client>();
const bySink = new Map<Sink, Client>();
// A device is really there while it has a request waiting, or asked a moment ago. One whose app went to the background
// may still look attached for a while: a call to it rings by VoIP push instead (lib/calls.ts).
const isThere = (c: Client) => c.waiting > 0 || Date.now() - c.lastSeen < 4_000;
setLiveCheck(s => { const c = bySink.get(s); return !c || isThere(c); });
// An open app or page on any tab keeps this poll going: a new message reaches it, so it is "delivered" (two grey ticks) at once.
setPollingCheck(userId => { for (const c of clients.values()) if (c.userId === userId && isThere(c)) return true; return false; });
const key = (userId: number, client: string) => `${userId}:${client}`;

/** The device's place in the call relay, attached on its first request. */
function clientOf(userId: number, client: string): Client {
  const k = key(userId, client);
  let c = clients.get(k);
  if (!c) {
    const queue: unknown[] = [];
    const me: Client = {
      userId, queue, lastSeen: Date.now(), waiting: 0, detach: () => {}, visible: false,
      sink: e => { if (queue.length < MAX_QUEUE) queue.push(e); me.wake?.(); },
    };
    clients.set(k, (c = me));
    bySink.set(me.sink, me);
    const offCalls = attachCalls(userId, me.sink);
    const offLive = live.attach(userId, e => { if ((e as { t?: string })?.t === 'presence') me.sink(e); });   // presence goes to people
    me.detach = () => {
      offCalls(); offLive();
      if (me.visible) { me.visible = false; live.setVisible(userId, true, false); }   // a page that went away is not on screen
    };
  }
  const back = !isThere(c);
  c.lastSeen = Date.now();
  // Back from the background (or woken by a call's push): a call waiting for this person rings now.
  if (back) deviceBack(userId);
  return c;
}

/** A frame from the device (call_offer, call_answer, call_ice, call_end), handled as if it came over its socket. */
export async function pollFrame(userId: number, client: string, frame: unknown): Promise<void> {
  await callFrame(userId, clientOf(userId, client).sink, frame);
}

/** The call events waiting for this device: at once if there are some, else when the next arrives, else [] after a while. */
export async function pollEvents(userId: number, client: string, signal?: AbortSignal): Promise<unknown[]> {
  const c = clientOf(userId, client);
  // Back on screen after a while (or the first ask): what arrived meanwhile has now reached this device.
  try { deliverAll(userId); } catch (e) { console.error('[poll] deliver', e); }
  if (!c.queue.length) {
    c.waiting++;
    try {
      await new Promise<void>(resolve => {
        const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); if (c.wake === done) c.wake = undefined; resolve(); };
        const timer = setTimeout(done, WAIT_MS());
        c.wake?.();   // only the newest request waits: an older one (a retry after a dropped connection) answers now
        c.wake = done;
        signal?.addEventListener('abort', done);
      });
    } finally { c.waiting--; c.lastSeen = Date.now(); }
  }
  return c.queue.splice(0);
}

/** Devices that stopped asking are detached, as a closed socket is: a call they were in ends, nobody rings them. */
export function sweepPollClients(now = Date.now()): number {
  let n = 0;
  for (const [k, c] of clients) {
    if (c.waiting || now - c.lastSeen < GONE_MS()) continue;
    clients.delete(k); bySink.delete(c.sink); c.detach(); n++;
  }
  return n;
}
setInterval(() => sweepPollClients(), 5_000).unref();

/** The page says whether it is on screen (as the socket's `visible` frame): this is what "online" counts. */
export function pollVisible(userId: number, client: string, on: boolean) {
  const c = clientOf(userId, client);
  if (c.visible === on) return;
  live.setVisible(userId, c.visible, on);
  c.visible = on;
}
/** Typing reaches pages without a socket this way (people, not chat rooms: a page without a socket is in no room). */
export function toPollClients(userIds: number[], event: unknown) {
  const want = new Set(userIds);
  for (const c of clients.values()) if (want.has(c.userId)) c.sink(event);
}

/** For tests: forget every device. */
export function resetPollClients() { for (const c of clients.values()) c.detach(); clients.clear(); bySink.clear(); }

/** The app went to the background: it is not there to be rung any more (a call to it now rings by VoIP push). */
export function leavePoll(userId: number, client: string) {
  const k = key(userId, client), c = clients.get(k);
  if (!c) return;
  clients.delete(k); bySink.delete(c.sink); c.wake?.(); c.detach();
}
