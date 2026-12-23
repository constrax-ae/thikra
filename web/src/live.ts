// One WebSocket per tab to the live gateway (server/ws.ts). It only makes things faster: every screen still works
// through plain HTTP, so while this is down (offline, server asleep, a proxy that refuses upgrades) the app falls
// back to polling and sends over HTTP. When it comes back, screens re-sync by seq and nothing is lost.

import { calls } from './callSignal';

type Frame = Record<string, any> & { t: string };
type Listener = (f: Frame) => void;

const listeners = new Set<Listener>();
let ws: WebSocket | null = null;
let retry = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let wanted = false;
let open = false;
const joined = new Set<number>();   // chats this socket has already asked to hear (the server also puts it in every chat it knew at connect time)

function connect() {
  if (!wanted || ws) return;
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  let sock: WebSocket;
  try { sock = new WebSocket(url); } catch { return schedule(); }
  ws = sock;
  // Each handler acts only for the socket that is current: after a quick stop/start (signing out and in) the old socket's
  // late close would otherwise drop the new one, and its open would mark a still-connecting one as open (send() then throws).
  sock.onopen = () => { if (ws !== sock) return; retry = 0; open = true; joined.clear(); sendVisible(); emit({ t: 'open' }); };
  sock.onmessage = ev => { if (ws !== sock) return; try { emit(JSON.parse(String(ev.data))); } catch { /* ignore a bad frame */ } };
  sock.onclose = () => {
    if (ws !== sock) return;
    const was = open;
    ws = null; open = false; joined.clear();
    if (was) emit({ t: 'close' });
    schedule();
  };
  sock.onerror = () => { try { sock.close(); } catch { /* already closing */ } };
}

function schedule() {
  if (!wanted || timer) return;
  // 0.5 s, 1 s, 2 s … capped at 15 s, with jitter so a restarted server is not hit by everyone at once.
  const delay = Math.min(15_000, 500 * 2 ** retry++) * (0.7 + Math.random() * 0.6);
  timer = setTimeout(() => { timer = undefined; connect(); }, delay);
}

const emit = (f: Frame) => listeners.forEach(l => l(f));

export const live = {
  /** Start the connection (idempotent) and listen for frames; returns the unsubscribe function. */
  on(l: Listener) {
    listeners.add(l);
    wanted = true;
    connect();
    return () => { listeners.delete(l); if (!listeners.size) live.stop(); };
  },
  get connected() { return open; },
  /**
   * Ask to hear these chats live. The server only knows the chats a person was in when the socket opened, so a chat created or joined
   * after the page loaded gets no live messages until someone asks (the server checks membership, so asking is always safe).
   * Idempotent per socket; while the socket is down it does nothing and the server's connect-time join covers it.
   */
  join(ids: number[]) {
    if (!ws || !open || ws.readyState !== WebSocket.OPEN) return;
    for (const id of ids) if (!joined.has(id)) { joined.add(id); ws.send(JSON.stringify({ t: 'join', circle: id })); }
  },
  /** true if the frame went out on the socket; false means the caller must use HTTP. (Typing has no other way: it goes over the call channel.) */
  send(f: Frame) {
    if (!ws || !open || ws.readyState !== WebSocket.OPEN) { if (f.t === 'typing') calls.sendLive(f); return false; }
    ws.send(JSON.stringify(f));
    return true;
  },
  stop() {
    wanted = false; clearTimeout(timer); timer = undefined; retry = 0;
    const s = ws; ws = null; open = false; s?.close();
  },
};

// Tell the server whether the app is on screen: it is "online" for the others, and no notification is sent for what you are looking at.
// Said on the socket when there is one AND on the call channel, which every signed-in page keeps open: tamtim.com refuses
// sockets, so without this nobody there ever showed as online. The server counts each of the two as a connection of its own.
const isShown = () => typeof document !== 'undefined' && !document.hidden && document.hasFocus();
let signedIn = false;
function sendVisible() {
  if (ws && open && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'visible', on: isShown() }));
  if (signedIn) calls.sendLive({ t: 'visible', on: isShown() });
}
if (typeof window !== 'undefined') {
  document.addEventListener('visibilitychange', sendVisible);
  window.addEventListener('focus', sendVisible);
  window.addEventListener('blur', sendVisible);
  setInterval(() => { if (signedIn && isShown()) sendVisible(); }, 60_000);   // again after a server restart, which forgets it
}
// Presence and typing that came over the call channel reach the screens like socket frames.
calls.on(f => { if (f.t === 'presence' || f.t === 'typing') emit(f); });
/** Called when a person signs in or out: only a signed-in page reports itself. */
export function setLiveSignedIn(on: boolean) { signedIn = on; if (on) sendVisible(); }

// A phone that wakes up or regains network should not wait out the backoff.
if (typeof window !== 'undefined') {
  const kick = () => { if (wanted && !ws) { clearTimeout(timer); timer = undefined; retry = 0; connect(); } };
  window.addEventListener('online', kick);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
}
