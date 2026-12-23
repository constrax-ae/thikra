import { AppState, Platform } from 'react-native';
import { API_URL } from './config';
import { sessionHeaders } from './api';

// The live gateway (server/ws.ts), the same one the web app uses. It only makes things FASTER: every screen still works over plain HTTP,
// so while the socket is down (no signal, server asleep) the app keeps polling, and when it is back screens catch up. Nothing depends on it.
type Frame = Record<string, any> & { t: string };
type Listener = (f: Frame) => void;

const listeners = new Set<Listener>();
let ws: WebSocket | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let retry = 0;
let wanted = false;
const joined = new Set<number>();   // chats asked for on this socket (a fresh socket starts empty)

function url() {
  const base = Platform.OS === 'web' ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}` : API_URL.replace(/^http/, 'ws');
  return `${base}/ws`;
}
function connect() {
  if (!wanted || ws) return;
  let sock: WebSocket;
  try {
    // A phone's WebSocket may carry headers: the session authenticates it like any request, as the cookie and in x-thikra-session
    // (iOS may replace a hand-set cookie; the server takes whichever is valid). A browser sends its own cookies.
    const headers = sessionHeaders();
    sock = Platform.OS !== 'web' && headers ? new (WebSocket as any)(url(), undefined, { headers }) : new WebSocket(url());
  } catch { return schedule(); }
  ws = sock;
  sock.onopen = () => { retry = 0; joined.clear(); sendVisible(); emit({ t: 'open' }); };
  sock.onmessage = ev => { try { emit(JSON.parse(String(ev.data))); } catch { /* a bad frame is ignored */ } };
  sock.onclose = () => { ws = null; emit({ t: 'close' }); schedule(); };
  sock.onerror = () => { try { sock.close(); } catch { /* already closing */ } };
}
function schedule() {
  if (!wanted || timer) return;
  const delay = Math.min(15_000, 500 * 2 ** retry++) * (0.7 + Math.random() * 0.6);   // 0.5 s, 1 s, 2 s … capped, with jitter
  timer = setTimeout(() => { timer = undefined; connect(); }, delay);
}
const emit = (f: Frame) => listeners.forEach(l => l(f));
// Where sockets are not served (tamtim.com's host), "typing…" and "on screen" go over plain HTTP instead (POST /api/live/frame,
// set by calls.tsx with its poll id), and presence and typing come back on the call poll, which hands them in with `inject`.
let fallback: ((f: Frame) => void) | null = null;

export const live = {
  /** True while the socket is open; when false, screens and the encryption catch up on a timer instead. */
  get connected() { return !!ws && ws.readyState === WebSocket.OPEN; },
  on(l: Listener) {
    listeners.add(l); wanted = true; connect();
    return () => { listeners.delete(l); if (!listeners.size) live.stop(); };
  },
  /** Ask to hear these chats live: the server only knows the chats a person was in when the socket opened. Safe to repeat. */
  join(ids: number[]) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    for (const id of ids) if (!joined.has(id)) { joined.add(id); ws.send(JSON.stringify({ t: 'join', circle: id })); }
  },
  /** true if the frame went out (on the socket, or for typing over HTTP when there is no socket). */
  send(f: Frame) {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      if (fallback && (f.t === 'typing' || f.t === 'visible')) { fallback(f); return true; }
      return false;
    }
    ws.send(JSON.stringify(f));
    return true;
  },
  /** The HTTP way out for typing / visible frames while there is no socket. */
  setFallback(f: ((frame: Frame) => void) | null) { fallback = f; },
  /** A presence or typing frame that came on the call poll: handed to screens as if the socket had sent it (only while it is down). */
  inject(f: Frame) { if (!live.connected) emit(f); },
  stop() { wanted = false; clearTimeout(timer); timer = undefined; retry = 0; const s = ws; ws = null; s?.close(); },
};

// Tell the server whether the app is on screen, so it does not send a notification for what you are already looking at.
function sendVisible() {
  const f = { t: 'visible', on: AppState.currentState === 'active' };
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(f));
  else fallback?.(f);
}
if (Platform.OS !== 'web') AppState.addEventListener('change', sendVisible);
