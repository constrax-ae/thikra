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
import { ApiError, api } from './api';

/** One person in the address book, with every number of theirs that could be a phone number. */
export interface DeviceContact { id: string; name: string; numbers: Array<{ raw: string; e164: string }> }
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
export function setOwnNumber(e164: string | null | undefined) { home = (e164 && parsePhoneNumberFromString(e164)?.country) || undefined; }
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
      if (e164 && !seen.has(e164)) { seen.add(e164); numbers.push({ raw, e164 }); }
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
 * account (the first one that does), otherwise under `away` with their first number, ready for an invite link.
 */
export async function findOnTamtim(contacts: DeviceContact[]): Promise<{ here: Known[]; away: Unknown[] }> {
  const numbers = [...new Set(contacts.flatMap(c => c.numbers.map(n => n.e164)))];
  const found = new Map<string, Answer>();
  for (let i = 0; i < numbers.length; i += PAGE) {
    try {
      const { contacts: answers } = await api<{ contacts: Answer[] }>('/contacts/lookup', { body: { phones: numbers.slice(i, i + PAGE) } });
      for (const a of answers) if (a.onTamtim) found.set(a.e164, a);
    } catch (e) {
      // An address book bigger than the daily allowance stops here rather than losing the whole screen: what was
      // already answered is shown, and the rest are offered an invite link until the allowance comes back.
      if (e instanceof ApiError && e.status === 429 && i > 0) break;
      throw e;
    }
  }
  const here: Known[] = [], away: Unknown[] = [];
  const already = new Set<number>();
  for (const c of contacts) {
    const hit = c.numbers.map(n => found.get(n.e164)).find(Boolean);
    if (hit?.id) {
      // Two address-book entries can point at the same person; they are one row here.
      if (!already.has(hit.id)) { already.add(hit.id); here.push({ id: hit.id, name: hit.name ?? c.name, avatarAt: hit.avatarAt ?? null, e164: hit.e164, contactName: c.name }); }
    } else for (const n of c.numbers) away.push({ name: c.name, raw: n.raw, e164: n.e164 });   // every number of theirs, each one invitable
  }
  // A number saved under two contacts is offered once.
  const seen = new Set<string>();
  return { here, away: away.filter(x => !seen.has(x.e164) && !!seen.add(x.e164)) };
}
