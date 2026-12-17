// The name a one-to-one chat goes by, as WhatsApp chooses it: the name YOU saved for that person in your phone's
// contacts; a number you typed to start the chat, while it is not saved; and only then the name they gave themselves.
// (In testing someone named their account "123", and every chat with them said "123".)
//
// Both lists stay on this phone. The contact names come from the lookup the New chat screen already makes (which of
// my contacts are on Tamtim); they are refreshed at most once a day, and only if the contacts permission was given.
import { Storage } from 'expo-sqlite/kv-store';
import { parsePhoneNumberFromString } from 'libphonenumber-js/min';
import type { Chat } from './api';
import type { Known } from './addressBook';

const BOOK = 'tamtim_book_names', TYPED = 'tamtim_typed_numbers', WHEN = 'tamtim_book_names_at';
const read = (k: string): Record<string, string> => { try { const v = JSON.parse(Storage.getItemSync(k) ?? '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
let book = read(BOOK), typed = read(TYPED);

/** The people from my contacts who are on Tamtim: their account id and the name I keep for them. */
export function rememberBook(here: Known[]) {
  const next: Record<string, string> = {};
  for (const k of here) if (k.contactName?.trim()) next[k.id] = k.contactName.trim();
  book = next;
  try { Storage.setItemSync(BOOK, JSON.stringify(next)); Storage.setItemSync(WHEN, String(Date.now())); } catch { /* this session only */ }
}

/** A chat I started by typing a number: it goes by that number until the number is saved in my contacts. */
export function rememberTyped(chatId: number, e164: string) {
  typed = { ...typed, [chatId]: e164 };
  try { Storage.setItemSync(TYPED, JSON.stringify(typed)); } catch { /* this session only */ }
}

const pretty = (e164: string) => { try { return parsePhoneNumberFromString(e164)?.formatInternational() ?? e164; } catch { return e164; } };

/** A chat as this person sees it: a direct chat renamed after their own contacts. Groups and families keep their names. */
export function named(c: Chat): Chat {
  if (c.kind !== 'direct') return c;
  const mine = c.peerId ? book[c.peerId] : undefined;
  if (mine) return mine === c.name ? c : { ...c, name: mine };
  const num = typed[c.id];
  return num ? { ...c, name: `⁨${pretty(num)}⁩` } : c;
}

/** A direct chat's detail (the chat screen's header): the same rule. The other person is the member the server named it after. */
export function namedDetail<T extends { id: number; kind: string; name: string; members?: Array<{ id: number; name: string }> }>(d: T): T {
  if (d.kind !== 'direct') return d;
  const other = d.members?.find(m => m.name === d.name);
  const mine = other ? book[other.id] : undefined;
  if (mine) return mine === d.name ? d : { ...d, name: mine };
  const num = typed[d.id];
  return num ? { ...d, name: `\u2068${pretty(num)}\u2069` } : d;
}

/** Once a day, if the contacts may already be read (never asks): which of them are on Tamtim, for the names above. */
export async function refreshBook(): Promise<boolean> {
  try {
    if (Date.now() - Number(Storage.getItemSync(WHEN) ?? 0) < 24 * 3600_000) return false;
    const { contactsAllowed, readDeviceContacts, findOnTamtim } = await import('./addressBook');
    if (!(await contactsAllowed(false))) return false;
    rememberBook((await findOnTamtim(await readDeviceContacts())).here);
    return true;
  } catch { return false; }
}
