// Sharing where I am, while it lasts: the phone's counterpart of web/src/livelocation.ts, with the same rules.
// Only the LATEST point is ever sent, and only while Tamtim is open on this phone (no background tracking); a point
// goes at most every 15 s, and only if it moved 25 m or 2 minutes passed. It ends by itself at `until`, or when the
// person stops it. Nothing about where they have been is kept: each point overwrites the one before it on the server.
import * as Location from 'expo-location';
import { Storage } from 'expo-sqlite/kv-store';
import { api } from './api';

export interface Share { mid: number; circleId: number; until: number }
const KEY = 'tamtim_live';
const MIN_GAP_MS = 15_000, MOVED_M = 25, MAX_GAP_MS = 120_000;

function metres(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6_371_000, rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad, dLng = (bLng - aLng) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}
type Last = { at: number; lat: number; lng: number };
const shouldSend = (last: Last | null, now: number, lat: number, lng: number) => {
  if (!last) return true;
  const since = now - last.at;
  if (since < MIN_GAP_MS) return false;
  return since >= MAX_GAP_MS || metres(last.lat, last.lng, lat, lng) >= MOVED_M;
};

export function shares(now = Date.now()): Share[] {
  try {
    const v = JSON.parse(Storage.getItemSync(KEY) ?? '[]');
    return Array.isArray(v) ? (v as Share[]).filter(s => s.until > now) : [];
  } catch { return []; }
}
const save = (list: Share[]) => { try { if (list.length) Storage.setItemSync(KEY, JSON.stringify(list)); else Storage.removeItemSync(KEY); } catch { /* not kept */ } };
export const isSharing = (mid: number) => shares().some(s => s.mid === mid);

const listeners = new Set<() => void>();
export function onShareChange(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }
const changed = () => { for (const fn of [...listeners]) fn(); };

let watch: Location.LocationSubscription | null = null;
let starting = false;
let last: Last | null = null;

function send(now: number, lat: number, lng: number, accuracy: number | null) {
  const running = shares(now);
  if (!running.length) { stopWatching(); return; }
  if (!shouldSend(last, now, lat, lng)) return;
  last = { at: now, lat, lng };
  for (const s of running) {
    api(`/messages/${s.mid}/live`, { method: 'PUT', body: { lat, lng, accuracy } })
      .catch(() => { save(shares().filter(x => x.mid !== s.mid)); changed(); });   // refused (ended, or gone): stop trying
  }
}

export async function startWatching() {
  if (watch || starting || !shares().length) return;
  starting = true;
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (!perm.granted) return;   // asked only from the location sheet, never in the background
    // Never Google's settings offer from here: this also starts when the app opens, not only from the location sheet.
    watch = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 10_000, distanceInterval: 10, mayShowUserSettingsDialog: false },
      p => send(Date.now(), p.coords.latitude, p.coords.longitude, p.coords.accuracy ?? null));
  } catch { /* no fix today: the card shows when the last point came */ }
  finally { starting = false; }
}
export function stopWatching() { watch?.remove(); watch = null; last = null; }

/** Start sharing from a message that has just been sent. */
export function beginShare(mid: number, circleId: number, until: number) {
  save([...shares().filter(s => s.mid !== mid), { mid, circleId, until }]);
  last = null;
  void startWatching();
  changed();
}

/** Stop sharing: the server is told first, so everyone's card says "ended" even if this phone goes away next. */
export async function stopSharing(mid: number) {
  try { await api(`/messages/${mid}/live/stop`, { body: {} }); } finally {
    save(shares().filter(s => s.mid !== mid));
    if (!shares().length) stopWatching();
    changed();
  }
}

/** When the app opens (and comes back to the front): anything still running carries on. */
export function resumeShares() { if (shares().length) void startWatching(); }
