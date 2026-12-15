// A chat opens by its id (tamtim://chat/12, from a notification, a reminder or a link). The list already has the chat's
// row, so opening from the list hands it over here and the screen draws at once; opened cold, the row is fetched.
import { api, type Chat } from './api';

const rows = new Map<number, Chat>();

/** Keep this row for the chat screen, with any one-off flags (openInvite, openArchive) it should act on. */
export function rememberChat(c: Chat): void { rows.set(c.id, c); }

export function cachedChat(id: number): Chat | undefined { return rows.get(id); }

/** The row for this chat: the remembered one, or the server's. null if it is not one of mine (left, deleted, wrong id). */
export async function loadChat(id: number): Promise<Chat | null> {
  const list = await api<Chat[]>('/circles');
  for (const c of list) if (!rows.has(c.id)) rows.set(c.id, c);
  const hit = list.find(c => c.id === id);
  if (!hit) return null;
  // Keep the one-off flags of a remembered row, but take the server's fresh numbers.
  const prev = rows.get(id);
  const next = prev ? { ...hit, openInvite: prev.openInvite, openArchive: prev.openArchive, openInfo: prev.openInfo } : hit;
  rows.set(id, next);
  return next;
}

/** One-off flags are acted on once; clear them so coming back to the chat does not reopen the sheet. */
export function consumeFlags(id: number): void {
  const c = rows.get(id);
  if (c && (c.openInvite || c.openArchive || c.openInfo)) rows.set(id, { ...c, openInvite: undefined, openArchive: undefined, openInfo: undefined });
}

/**
 * The chat list this phone saw last for this person (the chat list keeps it under 'thekra.chats'), read at once so a
 * screen opens showing it instead of a loader. Null when nothing was saved for them.
 */
export function savedChats(user: number | undefined): Chat[] | null {
  if (!user) return null;
  try {
    const { Storage } = require('expo-sqlite/kv-store') as typeof import('expo-sqlite/kv-store');
    const s = JSON.parse(Storage.getItemSync('thekra.chats') ?? 'null') as { user?: number; rows?: Chat[] } | null;
    return s && s.user === user && Array.isArray(s.rows) ? s.rows : null;
  } catch { return null; }
}
