// The phone's address book, and the one question we ask the server about it: which of these people are on Tamtim?
//
// The book itself never leaves the device. Reading it needs the contacts permission; what we send is the numbers
// alone, in canonical form, in pages, and the server stores nothing (see server/routes/contacts.ts). A number
// written the local way ("055 789 8998") is read against the country this phone seems to be in, exactly as the
// sign-in screen reads the number typed into it.

import { Platform } from 'react-native';
import { Contact, ContactField, getPermissionsAsync, requestPermissionsAsync } from 'expo-contacts';
import { parsePhoneNumberFromString } from 'libphonenumber-js/min';
import { normalizePhone, type CountryCode } from '../../core/phone.ts';
import { deviceCountry } from './country';
import { Storage } from 'expo-sqlite/kv-store';
import { api } from './api';

/** One person in the address book, with every number of theirs that could be a phone number. */
export interface DeviceContact { id: string; name: string; numbers: Array<{ raw: string; e164: string;
  /** Written in a way that cannot be read as a full number (another country's local form): shown and invitable as written, never sent to the server. */ local?: boolean }> }
/** A contact who turned out to have an account: their own name and picture on Tamtim, next to the name you keep for them. */
export interface Known { id: number; name: string; avatarAt: string | null; e164: string; contactName: string }
/** A contact with no account: an invite link is all we can offer. */
export interface Unknown { name: string; raw: string; e164: string }

/**
 * The country a number written the local way ("0300 1234567") belongs to: the person's own number's country first, as
 * WhatsApp reads an address book, and the phone's guess (its time zone, its region) only before they are known. The
 * guess alone read a Pakistani book as American on a phone set to English (United States).
 */
let home: CountryCode | undefined;
export function setOwnNumber(e164: string | null | undefined) {
  home = (e164 && parsePhoneNumberFromString(e164)?.country) || undefined;
  if ((e164 ?? '') !== owner) { owner = e164 ?? ''; kept = null; }   // what was learnt belongs to one account
}

// ---- what the server already told this phone -------------------------------------------------------------------------
// As WhatsApp, the address book is not sent again every time a list opens: each number's answer ("on Tamtim" with the
// person's id, or not) is kept on this phone for half a day, and only numbers not asked about lately are asked. That
// is what keeps a big address book inside the server's allowance (it used to run out after one or two openings, and
// the list came up empty), and what lets the list open at once and work with no connection.
interface Kept { /** when it was asked (ms) */ t: number; id?: number; name?: string; av?: string | null }
const CACHE = 'tamtim_contact_lookup', FRESH = 12 * 3600_000;
let owner = '';
let kept: Record<string, Kept> | null = null;
function learnt(): Record<string, Kept> {
  if (kept) return kept;
  try { const v = JSON.parse(Storage.getItemSync(CACHE) ?? 'null'); kept = v && v.owner === owner && v.rows && typeof v.rows === 'object' ? v.rows : {}; }
  catch { kept = {}; }
  return kept!;
}
function keep(rows: Record<string, Kept>) { kept = rows; try { Storage.setItemSync(CACHE, JSON.stringify({ owner, rows })); } catch { /* this session only */ } }
const bookCountry = (): CountryCode => home ?? deviceCountry();

/**
 * How much of the address book the phone lets us read. 'limited' is iOS 18's "Select Contacts": only the people the
 * person picked are visible, so the screens offer to add more (and say why the list is short).
 */
export type Access = 'all' | 'limited' | 'none';
export async function contactsAccess(): Promise<Access> {
  const p = await getPermissionsAsync().catch(() => null);
  if (!p?.granted) return 'none';
  return p.accessPrivileges === 'limited' ? 'limited' : 'all';
}
/** iOS 18+: the system's picker to add people to what the app may see. Resolves once it is closed. */
export async function addMoreContacts(): Promise<void> {
  if (Platform.OS !== 'ios') return;
  try { await Contact.presentAccessPicker(); } catch { /* older iOS: Settings is the way */ }
}

/** Is the address book readable? `ask` opens the system question; without it we only look. */
export async function contactsAllowed(ask: boolean): Promise<boolean> {
  const now = await getPermissionsAsync();
  if (now.granted) return true;
  if (!ask || !now.canAskAgain) return false;
  return (await requestPermissionsAsync()).granted;
}

/** The address book, names and numbers only, each number in canonical form. Contacts with no usable number are left out. */
export async function readDeviceContacts(): Promise<DeviceContact[]> {
  const country = bookCountry();
  const out: DeviceContact[] = [];
  for (const r of await rawBook()) {
    const seen = new Set<string>();
    const numbers: DeviceContact['numbers'] = [];
    for (const n of r.numbers) {
      const raw = String(n ?? '').trim();
      const e164 = raw && normalizePhone(raw, country);
      if (e164) { if (!seen.has(e164)) { seen.add(e164); numbers.push({ raw, e164 }); } continue; }
      // A number that cannot be read as a full one (say a Jordanian local number in a book read as Emirati): the person is
      // still in the list and can be invited by text as written. It is never sent to the server.
      const digits = raw.replace(/[^\d+]/g, '');
      if (digits.replace(/\D/g, '').length >= 7 && !seen.has(digits)) { seen.add(digits); numbers.push({ raw, e164: digits, local: true }); }
    }
    if (numbers.length) out.push({ id: r.id, name: r.name.trim() || numbers[0].raw, numbers });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

type RawContact = { id: string; name: string; numbers: string[] };
/**
 * Every contact's name and numbers. The fast bulk read first; if the phone's contacts provider trips it (reported on
 * some Android phones: the call rejects with a NullPointerException as soon as phone numbers are asked for), the older
 * reader, a page at a time, so one odd contact never leaves the whole list empty.
 */
async function rawBook(): Promise<RawContact[]> {
  try {
    const rows = await Contact.getAllDetails([ContactField.FULL_NAME, ContactField.PHONES] as const);
    return rows.map(r => ({ id: String(r.id), name: String(r.fullName ?? ''), numbers: (r.phones ?? []).map(ph => String(ph?.number ?? '')) }));
  } catch (e) {
    console.warn('[contacts] bulk read failed, reading page by page', (e as Error)?.message);
    const legacy = await import('expo-contacts/legacy');
    const out: RawContact[] = [];
    for (let page = 0; page < 200; page++) {
      const r = await legacy.getContactsAsync({ fields: [legacy.Fields.Name, legacy.Fields.PhoneNumbers], pageSize: 500, pageOffset: page * 500 });
      for (const c of r.data) out.push({ id: String(c.id), name: String(c.name ?? ''), numbers: (c.phoneNumbers ?? []).map(n => String(n.number ?? '')) });
      if (!r.hasNextPage) break;
    }
    return out;
  }
}

/** The server answers 500 numbers at a time; a big address book is asked about in pages. */
const PAGE = 500;
interface Answer { phone: string; e164: string; onTamtim: boolean; id?: number; name?: string; avatarAt?: string | null }

/**
 * Which of these contacts are on Tamtim. Each contact appears once: under `here` if any of their numbers has an
 * account (the first one that does), otherwise under `away` with every number of theirs, ready for an invite.
 *
 * Never fails: the address book is the person's own and is always shown. If the server cannot be asked (no
 * connection, or the allowance used up by a very big book), what it said before is used and the rest are asked about
 * the next time; `complete` says whether every number has a recent answer.
 */
export async function findOnTamtim(contacts: DeviceContact[]): Promise<{ here: Known[]; away: Unknown[]; complete: boolean }> {
  const before = learnt(), now = Date.now();
  const numbers = [...new Set(contacts.flatMap(c => c.numbers.filter(n => !n.local).map(n => n.e164)))];
  const rows: Record<string, Kept> = {};
  for (const n of numbers) if (before[n]) rows[n] = before[n];   // numbers no longer in the book are forgotten
  // Numbers never asked about go first, so a new contact is found even when the allowance runs short; then the ones due again.
  const ask = [...numbers.filter(n => !rows[n]), ...numbers.filter(n => rows[n] && now - rows[n].t >= FRESH)];
  let complete = true;
  for (let i = 0; i < ask.length; i += PAGE) {
    const page = ask.slice(i, i + PAGE);
    try {
      const { contacts: answers } = await api<{ contacts: Answer[] }>('/contacts/lookup', { body: { phones: page } });
      for (const n of page) rows[n] = { t: now };   // asked: also the ones the server leaves out of its answer (my own number)
      for (const a of answers) if (a.onTamtim && a.id) rows[a.e164] = { t: now, id: a.id, name: a.name, av: a.avatarAt ?? null };
    } catch { complete = false; break; }
  }
  keep(rows);
  const here: Known[] = [], away: Unknown[] = [];
  const already = new Set<number>();
  for (const c of contacts) {
    const n = c.numbers.find(x => !x.local && rows[x.e164]?.id);
    const hit = n && rows[n.e164];
    if (n && hit?.id) {
      // Two address-book entries can point at the same person; they are one row here.
      if (!already.has(hit.id)) { already.add(hit.id); here.push({ id: hit.id, name: hit.name ?? c.name, avatarAt: hit.av ?? null, e164: n.e164, contactName: c.name }); }
    } else for (const x of c.numbers) away.push({ name: c.name, raw: x.raw, e164: x.e164 });   // every number of theirs, each one invitable
  }
  // A number saved under two contacts is offered once.
  const seen = new Set<string>();
  return { here, away: away.filter(x => !seen.has(x.e164) && !!seen.add(x.e164)), complete };
}
