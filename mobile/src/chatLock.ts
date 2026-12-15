// Chat lock, the phone's half (the web's web/src/lock.ts): the server only knows which chats are flagged as locked; the
// key to them lives on THIS phone. Face ID (or Touch ID) opens them when the phone has it; otherwise, or as a fallback,
// a PIN of 4 to 10 digits chosen here. Only a salted PBKDF2 hash of the PIN is kept, in the phone's secure storage
// (Keychain), never the digits, and nothing of it reaches the server. After 5 wrong tries (and then every 5th) the
// person waits 30 s, doubling, up to 15 minutes. The locked chats close again after a minute in the background.
// The lock hides and gates; it does not encrypt.
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { getRandomValues } from 'expo-crypto';

const KEY = 'tamtim_chat_lock';
// Pure JS on the phone. 60 000 took ~25 s on the emulator's release build (#16) and seconds on a real phone, for little:
// the hash sits in the Keychain / Keystore for this device only, and the wait after 5 wrong tries is what stops guessing.
// Saved with the hash; a code saved with the old count still opens and is re-saved with this one.
const ITER = 10_000;
const OLD_ITER = 60_000;
const RELOCK_MS = 60_000;
const PIN_OK = /^\d{4,10}$/;
interface Saved { salt: string; hash: string; fails: number; until: number; c?: number }

const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map(h => parseInt(h, 16)));
// One real pause first so the sixth dot and the spinner are drawn before the check holds the JS thread. Pausing inside
// the loop as well was tried: every pause lets other queued work run, and the check took many times longer. (A debug
// build on the Intel-Mac emulator takes ~44 s here; a release build on a phone is far faster - measure on a real
// low-end Android before deciding whether ITER should change.)
async function derive(pin: string, salt: Uint8Array, c = ITER): Promise<string> {
  await new Promise(r => setTimeout(r, 16));
  return hex(pbkdf2(sha256, new TextEncoder().encode(pin), salt, { c, dkLen: 32 }));
}

let open = false, hiddenAt: number | null = null, cache: Saved | null | undefined;
const listeners = new Set<() => void>();
const tell = () => { for (const f of [...listeners]) f(); };
async function read(): Promise<Saved | null> {
  if (cache !== undefined) return cache;
  try { const v = await SecureStore.getItemAsync(KEY); cache = v ? (JSON.parse(v) as Saved) : null; } catch { cache = null; }
  return cache;
}
async function write(s: Saved | null) {
  cache = s;
  try { if (s) await SecureStore.setItemAsync(KEY, JSON.stringify(s), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }); else await SecureStore.deleteItemAsync(KEY); }
  catch { /* kept in memory for this run */ }
}

// Back after a minute away: closed again.
AppState.addEventListener('change', st => {
  if (st === 'active') { if (hiddenAt !== null && Date.now() - hiddenAt >= RELOCK_MS && open) { open = false; tell(); } hiddenAt = null; }
  else if (hiddenAt === null) hiddenAt = Date.now();
});

export const chatLock = {
  isUnlocked: () => open,
  hasPin: async () => !!(await read()),
  /** Whether this phone can use Face ID / Touch ID (hardware present and a face or finger enrolled). */
  async biometrics(): Promise<'face' | 'finger' | null> {
    try {
      if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync())) return null;
      const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
      return types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION) ? 'face' : 'finger';
    } catch { return null; }
  },
  /** Face ID / Touch ID. True when it matched (the locked chats are then open for this visit). */
  async withBiometrics(reason: string): Promise<boolean> {
    try {
      const r = await LocalAuthentication.authenticateAsync({ promptMessage: reason, disableDeviceFallback: true, cancelLabel: undefined });
      if (r.success) { open = true; tell(); return true; }
    } catch { /* not available */ }
    return false;
  },
  /**
   * Before a new code is chosen on this phone (#17): the phone's own screen lock (fingerprint, face or passcode) must be
   * given, or anyone holding a signed-in phone could choose a code and read chats locked on another device. A phone with
   * no screen lock at all has nothing to ask; true then.
   */
  async confirmOwner(reason: string): Promise<boolean> {
    try {
      if ((await LocalAuthentication.getEnrolledLevelAsync()) === LocalAuthentication.SecurityLevel.NONE) return true;
      return (await LocalAuthentication.authenticateAsync({ promptMessage: reason, disableDeviceFallback: false })).success;
    } catch { return true; }   // the check itself is unavailable: no worse than before
  },
  /**
   * A new code, behind the phone's own lock: the passcode / Face ID prompt is put up first, and the code's hash is worked
   * out while it is on screen (the prompt is the system's, so the busy JS thread does not slow it). Once the owner is
   * confirmed the code is saved at once, so the sheet closes straight away instead of coming back with a spinner.
   * False when the owner was not confirmed.
   */
  async chooseWithOwner(pin: string, reason: string): Promise<boolean> {
    if (!PIN_OK.test(pin)) return false;
    const salt = new Uint8Array(16); getRandomValues(salt);
    const asked = this.confirmOwner(reason);
    await new Promise(r => setTimeout(r, 350));   // let the prompt come up before the hash holds the thread
    const hash = await derive(pin, salt);
    if (!(await asked)) return false;
    await write({ salt: hex(salt), hash, fails: 0, until: 0, c: ITER });
    open = true; tell(); return true;
  },
  /** Choose (or change) the PIN. False if it is not 4 to 10 digits. Choosing it opens the locked chats for this visit. */
  async setPin(pin: string): Promise<boolean> {
    if (!PIN_OK.test(pin)) return false;
    const salt = new Uint8Array(16); getRandomValues(salt);
    await write({ salt: hex(salt), hash: await derive(pin, salt), fails: 0, until: 0, c: ITER });
    open = true; tell(); return true;
  },
  async unlock(pin: string): Promise<{ ok: boolean; waitS?: number }> {
    const s = await read();
    if (!s) return { ok: false };
    if (s.until > Date.now()) return { ok: false, waitS: Math.ceil((s.until - Date.now()) / 1000) };
    if (PIN_OK.test(pin) && (await derive(pin, unhex(s.salt), s.c ?? OLD_ITER)) === s.hash) {
      const fresh = s.c === ITER ? s : { salt: s.salt, hash: await derive(pin, unhex(s.salt)), c: ITER };
      await write({ ...fresh, fails: 0, until: 0 }); open = true; tell(); return { ok: true };
    }
    const fails = s.fails + 1;
    const until = fails % 5 === 0 ? Date.now() + Math.min(900, 30 * 2 ** (fails / 5 - 1)) * 1000 : 0;
    await write({ ...s, fails, until });
    return until ? { ok: false, waitS: Math.ceil((until - Date.now()) / 1000) } : { ok: false };
  },
  lock() { if (open) { open = false; tell(); } },
  /** Forget the PIN on this phone (signing out does this). */
  async clear() { await write(null); open = false; tell(); },
  onChange(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; },
};
