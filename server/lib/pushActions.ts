// What a phone's notification can do without the app open (WhatsApp's Reply and Mark as read), and the sender's photo it shows.
// The notification carries a small signed token instead of the session: it allows exactly one person to answer or mark read one
// chat, for a few days, and nothing else. The photo link is signed the same way and lives one day, so the iPhone's notification
// extension (which has no session) can fetch it. The key is made once and kept in the database, like the web push keys.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { one, run } from '../db.ts';

const ACT_DAYS = 3;
function key(): Buffer {
  let k = one("SELECT value FROM settings WHERE key = 'push_act_key'")?.value as string | undefined;
  if (!k) { k = randomBytes(32).toString('base64url'); run("INSERT OR IGNORE INTO settings (key, value) VALUES ('push_act_key', ?)", k); k = one("SELECT value FROM settings WHERE key = 'push_act_key'")!.value as string; }
  return Buffer.from(k, 'base64url');
}
const mac = (s: string) => createHmac('sha256', key()).update(s).digest('base64url');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export interface Act { user: number; circle: number; seq: number; exp: number }
/** The token a message notification carries: whose it is, which chat, up to which message "read" means. */
export function actToken(user: number, circle: number, seq: number, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ u: user, c: circle, s: seq, e: Math.floor(now / 1000) + ACT_DAYS * 86400 })).toString('base64url');
  return `${body}.${mac(`act.${body}`)}`;
}
export function readAct(token: unknown, now = Date.now()): Act | null {
  if (typeof token !== 'string' || token.length > 400) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig || !same(sig, mac(`act.${body}`))) return null;
  try {
    const j = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!Number.isInteger(j.u) || !Number.isInteger(j.c) || !Number.isInteger(j.s) || !(j.e > now / 1000)) return null;
    return { user: j.u, circle: j.c, seq: j.s, exp: j.e };
  } catch { return null; }
}
/** A one-day link to a person's photo for one reader's notification (the same rule as the app's: they share a chat and may see it). */
export function avatarPath(reader: number, owner: number, now = Date.now()): string {
  const e = Math.floor(now / 1000) + 86400;
  return `/api/push/act/avatar/${owner}?r=${reader}&e=${e}&s=${mac(`av.${reader}.${owner}.${e}`)}`;
}
export function avatarOk(reader: number, owner: number, e: number, s: unknown, now = Date.now()): boolean {
  return typeof s === 'string' && e > now / 1000 && same(s, mac(`av.${reader}.${owner}.${e}`));
}
