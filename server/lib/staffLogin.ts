import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { one, run } from '../db.ts';
import { state } from '../state.ts';

// ---- staff sign-in by email and password (migration 0056) -------------------------------------------------------------------
// Only for staff: our server cannot send email, so nothing here sends anything. A new admin's first password is made here and
// shown once to the super admin, who passes it on privately; it must be changed at the first sign-in.

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, keylen: number, opts: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>;
const KEYLEN = 32;
const PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const PW_MIN = 10, PW_MAX = 200;
export const LOGIN_MAX_FAILS = 5, LOGIN_LOCK_MS = 15 * 60_000;

/** `scrypt$<salt hex>$<hash hex>`, a fresh random salt for every password. */
export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${(await scryptAsync(pw, salt, KEYLEN, PARAMS)).toString('hex')}`;
}
/** Constant-time compare. A malformed or disabled hash ('!') is never a match, but still costs one scrypt so the answer takes as long. */
export async function checkPassword(pw: string, stored: string): Promise<boolean> {
  const [kind, saltHex, hashHex] = stored.split('$');
  const ok = kind === 'scrypt' && !!saltHex && !!hashHex && hashHex.length === KEYLEN * 2;
  const got = await scryptAsync(pw, Buffer.from(ok ? saltHex : '00'.repeat(16), 'hex'), KEYLEN, PARAMS);
  return ok && timingSafeEqual(got, Buffer.from(hashHex, 'hex'));
}
/** A stand-in hash: an unknown address is checked against it, so it takes as long as a known one. */
let dummy: Promise<string> | null = null;
export const dummyHash = () => (dummy ??= hashPassword(randomBytes(12).toString('hex')));

/** 16 characters a person can read out and type: no 0/O, 1/l/I. At least one capital, one small letter and one digit. */
const UP = 'ABCDEFGHJKMNPQRSTUVWXYZ', LOW = 'abcdefghjkmnpqrstuvwxyz', DIG = '23456789', ALL = UP + LOW + DIG;
export function tempPassword(len = 16): string {
  for (;;) {
    const s = Array.from({ length: len }, () => ALL[randomInt(ALL.length)]).join('');
    if ([UP, LOW, DIG].every(set => [...s].some(ch => set.includes(ch)))) return s;
  }
}
export const passwordOk = (pw: unknown): pw is string => typeof pw === 'string' && pw.length >= PW_MIN && pw.length <= PW_MAX;

/** The placeholder phone of an email-only staff account. No input ever normalises to it (normalizePhone keeps digits and '+'). */
export const placeholderPhone = () => `staff:${Array.from({ length: 20 }, () => LOW[randomInt(LOW.length)]).join('')}`;
export const isPlaceholderPhone = (p: unknown) => typeof p === 'string' && p.startsWith('staff:');
/** "info@tamtim.com" -> "i**@tamtim.com". */
export const maskEmail = (e: string) => { const at = e.indexOf('@'); return at < 1 ? '***' : `${e[0]}**${e.slice(at)}`; };

export const loginOf = (userId: number) => one('SELECT user_id, email, pw_hash, must_change, fails, locked_until, disabled_at FROM staff_logins WHERE user_id = ?', userId);
export const mustChange = (userId: number) => !!one('SELECT 1 FROM staff_logins WHERE user_id = ? AND must_change = 1 AND disabled_at IS NULL', userId);

/** A wrong password: one more strike, and the account locks for 15 minutes at the fifth. */
export function strike(userId: number, fails: number): 'locked' | 'counted' {
  if (fails + 1 >= LOGIN_MAX_FAILS) { run('UPDATE staff_logins SET fails = 0, locked_until = ? WHERE user_id = ?', Date.now() + LOGIN_LOCK_MS, userId); return 'locked'; }
  run('UPDATE staff_logins SET fails = ? WHERE user_id = ?', fails + 1, userId);
  return 'counted';
}
/** The same five-strikes lock for an address that has no login, kept in the shared state, so the answers do not tell the two apart. */
export async function strikeUnknown(email: string): Promise<'locked' | 'counted'> {
  const key = `admin-login-miss:${email}`;
  const n = Number((await state.kv.get(key)) ?? 0) + 1;
  if (n >= LOGIN_MAX_FAILS) { await state.kv.set(key, 0, LOGIN_LOCK_MS); await state.kv.set(`admin-login-lock:${email}`, 1, LOGIN_LOCK_MS); return 'locked'; }
  await state.kv.set(key, n, LOGIN_LOCK_MS);
  return 'counted';
}
export const unknownLocked = async (email: string) => !!(await state.kv.get(`admin-login-lock:${email}`));
