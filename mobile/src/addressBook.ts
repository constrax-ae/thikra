// The phone's address book, and the one question we ask the server about it: which of these people are on Tamtim?
//
// The book itself never leaves the device. Reading it needs the contacts permission; what we send is the numbers
// alone, in canonical form, in pages, and the server stores nothing (see server/routes/contacts.ts). A number
// written the local way ("055 789 8998") is read against the country this phone seems to be in, exactly as the
// sign-in screen reads the number typed into it.

import { Contact, ContactField, getPermissionsAsync, requestPermissionsAsync } from 'expo-contacts';
import { normalizePhone } from '../../core/phone.ts';
import { deviceCountry } from './country';
import { ApiError, api } from './api';

/** One person in the address book, with every number of theirs that could be a phone number. */
export interface DeviceContact { id: string; name: string; numbers: Array<{ raw: string; e164: string }> }
/** A contact who turned out to have an account: their own name and picture on Tamtim, next to the name you keep for them. */
export interface Known { id: number; name: string; avatarAt: string | null; e164: string; contactName: string }
/** A contact with no account: an invite link is all we can offer. */
export interface Unknown { name: string; raw: string; e164: string }

/** Is the address book readable? `ask` opens the system question; without it we only look. */
export async function contactsAllowed(ask: boolean): Promise<boolean> {
  const now = await getPermissionsAsync();
  if (now.granted) return true;
  if (!ask || !now.canAskAgain) return false;
  return (await requestPermissionsAsync()).granted;
}

/** The address book, names and numbers only, each number in canonical form. Contacts with no usable number are left out. */
export async function readDeviceContacts(): Promise<DeviceContact[]> {
  const rows = await Contact.getAllDetails([ContactField.FULL_NAME, ContactField.PHONES] as const);
  const out: DeviceContact[] = [];
  for (const r of rows) {
    const seen = new Set<string>();
    const numbers: DeviceContact['numbers'] = [];
    for (const ph of r.phones ?? []) {
      const raw = String(ph?.number ?? '').trim();
      const e164 = raw && normalizePhone(raw, deviceCountry());
      if (e164 && !seen.has(e164)) { seen.add(e164); numbers.push({ raw, e164 }); }
    }
    if (numbers.length) out.push({ id: r.id, name: String(r.fullName ?? '').trim() || numbers[0].raw, numbers });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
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
    } else away.push({ name: c.name, raw: c.numbers[0].raw, e164: c.numbers[0].e164 });
  }
  return { here, away };
}
