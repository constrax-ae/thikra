// The phone's storage for end-to-end encryption: the same Kv interface the web keeps in IndexedDB
// (core/e2ee-device/kv.ts), here a SQLite file in the app's private folder.
//
// Every value is sealed with AES-GCM by core's sealedKv, under a 256-bit key kept in the iOS Keychain /
// Android Keystore (expo-secure-store), readable only by this app on this device and never backed up to
// another phone. A copy of the database file alone is unreadable.
//
// AFTER_FIRST_UNLOCK (not WHEN_UNLOCKED): a notification that arrives while the phone is locked must still be
// able to open its message, as on the web while the tab is open in the background.
import * as SQLite from 'expo-sqlite';
import * as SecureStore from 'expo-secure-store';
import { sealedKv, type Kv } from '../../../core/e2ee-device/kv';
import { fromB64, toB64 } from '../../../core/e2ee';

const keyOpts: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export function sqliteKv(name: string): Kv {
  let opening: Promise<SQLite.SQLiteDatabase> | null = null;
  const db = () => (opening ??= SQLite.openDatabaseAsync(`${name}.db`).then(async d => {
    await d.execAsync('PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY NOT NULL, v BLOB NOT NULL);');
    return d;
  }));
  return {
    durable: true,
    async get(k) {
      const row = await (await db()).getFirstAsync<{ v: Uint8Array }>('SELECT v FROM kv WHERE k = ?', k);
      return row ? new Uint8Array(row.v) : undefined;
    },
    async set(k, v) { await (await db()).runAsync('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)', k, v.slice()); },
    async del(k) { await (await db()).runAsync('DELETE FROM kv WHERE k = ?', k); },
    async keys(p = '') {
      // A range on the primary key, not LIKE: a prefix may contain % or _.
      const rows = await (await db()).getAllAsync<{ k: string }>('SELECT k FROM kv WHERE k >= ? AND k < ? ORDER BY k', p, p + '￿');
      return rows.map(r => r.k);
    },
    async wipe() {
      if (opening) { try { await (await opening).closeAsync(); } catch { /* already closed */ } }
      opening = null;
      try { await SQLite.deleteDatabaseAsync(`${name}.db`); return; } catch { /* never created, or still open elsewhere */ }
      // Another handle (the running engine's) can keep the file open, and then it cannot be deleted: empty it instead, so nothing
      // sealed with the key about to be thrown away is left behind to fail every later start.
      try { const d = await SQLite.openDatabaseAsync(`${name}.db`); await d.execAsync('DELETE FROM kv'); await d.closeAsync(); } catch { /* nothing there */ }
    },
  };
}

/** The sealing key for one person on this phone: made once, kept in the Keychain / Keystore. */
async function wrapKeyFor(name: string): Promise<{ key: CryptoKey; fresh: boolean }> {
  const slot = `${name}_wrap`;
  let b64 = await SecureStore.getItemAsync(slot, keyOpts);
  const fresh = !b64;
  if (!b64) {
    b64 = toB64(crypto.getRandomValues(new Uint8Array(32)));
    await SecureStore.setItemAsync(slot, b64, keyOpts);
  }
  return { key: await crypto.subtle.importKey('raw', fromB64(b64) as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']), fresh };
}

/** One person's encrypted-chat store on this phone, the counterpart of the web's openDeviceKv. */
export async function openDeviceKv(userId: number): Promise<Kv> {
  const name = `thikra_e2ee_${userId}`;
  const inner = sqliteKv(name);
  const { key, fresh } = await wrapKeyFor(name);
  const sealed = sealedKv(inner, key);
  // Rows sealed with a key that is gone (a wipe that could not delete the open file, then a new key) can never be opened, and
  // used to fail every start with nothing the person could do. Once per key, drop any row this key cannot open; the engine then
  // starts as a new device, which is what forgetting asked for. The check is remembered next to the key, so it runs once.
  const checked = `${name}_checked`;
  if (fresh || !(await SecureStore.getItemAsync(checked, keyOpts))) {
    for (const k of await inner.keys()) { try { await sealed.get(k); } catch { await inner.del(k); } }
    await SecureStore.setItemAsync(checked, '1', keyOpts);
  }
  return {
    ...sealed,
    // Forgetting the device removes the sealing key too, so nothing left behind can ever be opened.
    async wipe() { await inner.wipe(); await SecureStore.deleteItemAsync(`${name}_wrap`, keyOpts); await SecureStore.deleteItemAsync(`${name}_checked`, keyOpts); },
  };
}
