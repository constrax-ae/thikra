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
  /** true if the frame went out on the socket; false means it did not (no socket: typing simply is not shown). */
  send(f: Frame) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(f));
    return true;
  },
  stop() { wanted = false; clearTimeout(timer); timer = undefined; retry = 0; const s = ws; ws = null; s?.close(); },
};

// Tell the server whether the app is on screen, so it does not send a notification for what you are already looking at.
function sendVisible() { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'visible', on: AppState.currentState === 'active' })); }
if (Platform.OS !== 'web') AppState.addEventListener('change', sendVisible);
