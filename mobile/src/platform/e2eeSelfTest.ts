// A development check that the encryption runs on this phone's JavaScript engine: two devices make keys, form a group,
// exchange messages both ways, rotate keys, and compute a safety number. It runs only in development builds, once at
// start-up, and only reports to the Metro log. It touches no server; the storage check writes to a throw-away store
// (user -1) and wipes it, Keychain key included.
import * as E from '../../../core/e2ee';
import { gzip, gunzip } from '../../../core/e2ee-device/backup';
import { openDeviceKv } from './kv';

export async function e2eeSelfTest(): Promise<{ ok: boolean; ms: number; detail: string }> {
  const t0 = Date.now();
  try {
    const dev = async (u: number) => { const identity = await E.newDeviceIdentity(); return { identity, kps: await E.newKeyPackages(u, 1, 2, identity) }; };
    const a = await dev(1), b = await dev(2);
    const ownB = b.kps.shift()!;
    let ga = await E.createGroup('selftest', a.kps.shift()!);
    const h = await E.addDevices(ga, [ownB.publicBytes]); ga = h.group;
    let gb = await E.join(h.welcome!, ownB);
    const m1 = await E.encryptText(ga, 'مرحبا from A'); ga = m1.group;
    const r1 = await E.decryptText(gb, m1.ciphertext); gb = r1.group;
    if (r1.text !== 'مرحبا from A') throw new Error('B read the wrong words');
    const m2 = await E.encryptText(gb, 'reply from B'); gb = m2.group;
    const r2 = await E.decryptText(ga, m2.ciphertext); ga = r2.group;
    if (r2.text !== 'reply from B') throw new Error('A read the wrong words');
    const rot = await E.rotateKeys(ga); ga = rot.group; gb = await E.processCommit(gb, rot.commit!);
    const m3 = await E.encryptText(gb, 'after rotation'); if ((await E.decryptText(ga, m3.ciphertext)).text !== 'after rotation') throw new Error('rotation broke the chat');
    const sn = await E.safetyNumber({ userId: 1, keys: [a.identity.publicKey] }, { userId: 2, keys: [b.identity.publicKey] });
    // Sealed storage: SQLite + a Keychain key, through the same Kv interface the engine uses.
    const kv = await openDeviceKv(-1);
    await kv.set('st:a', new Uint8Array([1, 2, 3])); await kv.set('st:b', new Uint8Array(5000).fill(7)); await kv.set('other', new Uint8Array([9]));
    const back = await kv.get('st:b'); const keys = await kv.keys('st:');
    if (back?.length !== 5000 || back[4999] !== 7 || keys.join() !== 'st:a,st:b') throw new Error(`storage read back wrong (${keys.join()})`);
    await kv.wipe();
    if ((await (await openDeviceKv(-1)).keys()).length) throw new Error('wipe left data behind');
    await (await openDeviceKv(-1)).wipe();
    const z = new TextEncoder().encode('ذكرى '.repeat(2000));
    if ((await gunzip(await gzip(z))).length !== z.length) throw new Error('gzip round trip failed');
    return { ok: true, ms: Date.now() - t0, detail: `encryption, sealed storage and backup compression; safety number ${sn.slice(0, 11)}…` };
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, detail: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
  }
}
