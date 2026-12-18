// The phone's one encryption engine for the signed-in person, the counterpart of web/src/e2ee/index.ts: the same engine
// (core/e2ee-device/engine.ts), the same protocol and the same server, so a phone and a browser are simply two devices
// of one person. Storage is sealed SQLite (platform/kv.ts); the network is the app's API with the session sent by hand.
// Nothing starts unless the server has encryption switched on (THIKRA_E2EE): ready() then resolves false.
import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { api, ApiError, sessionHeaders } from './api';
import { API_URL } from './config';
import { live } from './live';
import { memoryKv } from '../../core/e2ee-device/kv';
import { createE2ee, NetError, type E2ee, type Net } from '../../core/e2ee-device/engine';
import { openDeviceKv } from './platform/kv';

export type { E2ee };
export { E2eeError, NetError } from '../../core/e2ee-device/engine';

const net: Net = {
  async json(method, path, body) {
    try { return await api(path, { method, body }); }
    catch (e) { if (e instanceof ApiError) throw new NetError(e.status, e.code, e.data); throw e; }
  },
  async bytes(path) {
    let res: Response;
    try { res = await fetch(`${API_URL}/api${path}`, { headers: sessionHeaders(), credentials: 'omit' }); } catch { throw new NetError(0, 'network'); }
    if (!res.ok) throw new NetError(res.status, 'generic');
    return new Uint8Array(await res.arrayBuffer());
  },
  async put(path, body) {
    let res: Response;
    try {
      res = await fetch(`${API_URL}/api${path}`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream', ...sessionHeaders() }, body: body as unknown as BodyInit, credentials: 'omit' });
    } catch { throw new NetError(0, 'network'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new NetError(res.status, data.error ?? 'generic', data);
    return data;
  },
};

/** One JavaScript context on the phone, so a promise chain per name is enough to keep a chat's key changes in order. */
const chains = new Map<string, Promise<unknown>>();
function lock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(name) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  const tail = run.catch(() => undefined);
  chains.set(name, tail);
  tail.then(() => { if (chains.get(name) === tail) chains.delete(name); });
  return run;
}

/** What the device list shows for this phone ("Tamtim app · iPhone · iOS 26"). */
// Android's Platform.Version is the API level (36); people know the release (16) (#25).
const androidRelease = String((Platform.constants as { Release?: string }).Release ?? Platform.Version).split('.')[0];
const label = `Tamtim app · ${Platform.OS === 'ios' ? `iPhone · iOS ${String(Platform.Version).split('.')[0]}` : `Android ${androidRelease}`}`;

interface Running { userId: number; e2ee: E2ee; ready: Promise<boolean>; stop(): void }
let current: Running | null = null;
let enabled = false;
/** Why the engine could not start on this phone (e.g. 'device_revoked'), so screens can say so instead of "setting up…". */
let problem: string | null = null;
/** How often encrypted chats catch up when there is no live connection (the web's figure). */
export const E2EE_POLL_MS = 20_000;
const listeners = new Set<() => void>();
const bump = () => listeners.forEach(l => { try { l(); } catch { /* a screen's mistake */ } });
const chatListeners = new Set<(circle: number | null) => void>();

/** Start for this person (once per sign-in). */
export function startE2ee(userId: number): E2ee {
  if (current?.userId === userId) return current.e2ee;
  current?.stop();
  const e2ee = createE2ee(userId, {
    net, label, lock, autoBackup: true,
    kv: memoryKv(),   // replaced by the sealed store as soon as it is open
    onChange: (c: number | null) => { bump(); chatListeners.forEach(l => l(c)); },
  });
  // Started offline (the app opens on its saved chats with no connection), the first try fails on the network: it is
  // tried again when the connection is back, instead of staying "preparing encryption…" until the app is restarted (T18).
  // Any other failure (a removed device, a refused key) is final and shown as it is.
  let starting: Promise<boolean> | null = null;
  let stopped = false;
  const attempt = (): Promise<boolean> => {
    if (starting) return starting;
    starting = (async () => {
      if (!kvOpen) { e2ee.useKv(await openDeviceKv(userId)); kvOpen = true; keptOpen = true; bump(); }
      problem = null;
      let offline = false;
      const ok = await e2ee.ready().catch((e: unknown) => {
        const code = (e as { code?: string; message?: string })?.code ?? (e as Error)?.message ?? String(e);
        offline = e instanceof NetError && (e.status === 0 || e.code === 'network');
        console.warn('[e2ee] could not start:', code, offline ? '(offline: will try again)' : '');
        problem = offline ? null : code; return false;
      });
      if (stopped) return false;
      enabled = ok; bump();
      if (ok) e2ee.syncAll().catch(() => undefined);
      starting = null;
      waitingForNet = !ok && offline;
      return ok;
    })();
    return starting;
  };
  let kvOpen = false;
  let waitingForNet = false;
  const ready = attempt();
  const retry = () => { if (waitingForNet && !enabled && !stopped) { waitingForNet = false; void attempt(); } };
  const off = live.on(f => {
    if (f.t === 'open') retry();
    if (!enabled) return;
    if (f.t === 'open') e2ee.syncAll().catch(() => undefined);
    else if (f.t === 'e2ee' && Number.isInteger(f.circle)) e2ee.sync(f.circle).catch(() => undefined);
  });
  // Without the live socket (tamtim.com's host refuses WebSocket upgrades) no 'e2ee' frame arrives: catch up on a timer
  // while the app is in front, and the moment it comes back to the front.
  let catching = false;
  const catchUp = () => {
    retry();
    if (!enabled || live.connected || catching || AppState.currentState !== 'active') return;
    catching = true;
    e2ee.syncAll().catch(() => undefined).finally(() => { catching = false; });
  };
  const poll = setInterval(catchUp, E2EE_POLL_MS);
  const app = AppState.addEventListener('change', s => { if (s === 'active') catchUp(); });
  current = {
    userId, e2ee,
    get ready() { return enabled ? Promise.resolve(true) : starting ?? ready; },
    stop() { stopped = true; keptOpen = false; off(); clearInterval(poll); app.remove(); if (current?.userId === userId) { current = null; enabled = false; bump(); } },
  };
  return e2ee;
}

/** Sign out: stop. The keys stay on this phone (signing in again keeps the chats); "forget this device" removes them. */
export function stopE2ee() { current?.stop(); }
/** Delete this phone's encryption data, Keychain key included. */
export async function forgetDevice(userId: number) { current?.stop(); await (await openDeviceKv(userId)).wipe(); }

export const getE2ee = (): E2ee | null => (enabled ? current?.e2ee ?? null : null);
/**
 * Encryption switched off on the server: the engine does not start, but what this phone kept from the time a chat was
 * encrypted (its decrypted copies and keys) is still here. This reads it, with no call to the server
 * (`decryptRows(…, { offline: true })`), so old messages stay readable on the phone that could read them.
 */
let keptOpen = false;
export const keptReader = (): E2ee | null => (keptOpen ? current?.e2ee ?? null : null);
export const e2eeEnabled = () => enabled;
export const e2eeProblem = (): string | null => (enabled ? null : problem);
/**
 * This phone was removed from the account (on another device), so the engine would not start: retire it for good, make a
 * new device in its place and switch on. The person then approves or links it from another device.
 */
export async function startFreshDevice(): Promise<void> {
  const c = current;
  if (!c) throw new Error('not_started');
  await c.e2ee.startFresh();
  problem = null; enabled = true; bump();
  c.e2ee.syncAll().catch(() => undefined);
}
/** Wait for the engine (false when encryption is off on this server). */
export const e2eeReady = (): Promise<boolean> => current?.ready ?? Promise.resolve(false);

/** Re-render when the engine becomes ready or something it keeps changed. */
export function useE2ee(): { on: boolean; e2ee: E2ee | null } {
  const [, tick] = useState(0);
  useEffect(() => { const l = () => tick(n => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  return { on: enabled, e2ee: enabled ? current?.e2ee ?? null : null };
}
/** Call `fn` when the engine learns something about a chat (joined, keys changed, a notice). */
export function onChatChange(fn: (circle: number | null) => void) { chatListeners.add(fn); return () => { chatListeners.delete(fn); }; }

/** Open (or create) a one-to-one chat: encrypted when this server has encryption on, then make sure its keys exist. */
export async function openDirect(body: { userId?: number; phone?: string }): Promise<{ id: number }> {
  const r = await api<{ id: number }>('/direct', { body: { ...body, ...(enabled ? { encrypted: true } : {}) } });
  if (enabled) getE2ee()?.startChat(r.id).catch(() => undefined);
  return r;
}

/** A new phone with a recovery code: drop the blank device made at start-up, load the saved one, start again. Throws E2eeError. */
export async function restoreDevice(userId: number, code: string): Promise<void> {
  const blank = current?.e2ee;
  await blank?.ready();
  await blank?.checkRecovery(code);   // a wrong code or no backup must not cost this phone its keys
  const blankId = blank?.deviceId;
  stopE2ee();
  await forgetDevice(userId);
  const kv = await openDeviceKv(userId);
  try { await createE2ee(userId, { net, kv }).restore(code); }
  catch (e) { await kv.wipe(); startE2ee(userId); throw e; }
  if (blankId) await net.json('DELETE', `/keys/devices/${blankId}`).catch(() => undefined);
  startE2ee(userId);
}
