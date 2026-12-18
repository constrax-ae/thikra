// What makes a chat open at once, as WhatsApp: the chat itself and its last page of messages, kept in memory for this
// tab, and asked for BEFORE the chat is opened (when the chat list appears, and when the pointer comes over a row).
// An encrypted chat's page is kept here already decrypted, in memory only, exactly as the open chat holds it on screen;
// nothing readable is written to storage. Nothing here is shown as a placeholder: a chat not warmed yet opens on its
// plain wall and fills in.
import { api, type CircleDetail, type Message } from './api';
import { getE2ee } from './e2ee';

export const PAGE = 50;
export const circleCache = new Map<number, CircleDetail>();
export const pageCache = new Map<number, Message[]>();
export const firstPage = new Map<number, { at: number; page: Promise<Message[]> }>();

export function prefetchMessages(id: number) {
  const held = firstPage.get(id);
  if (!held || Date.now() - held.at > 10_000) firstPage.set(id, { at: Date.now(), page: api<Message[]>(`/circles/${id}/messages?after=0&limit=${PAGE}`) });
  return firstPage.get(id)!.page;
}

const warming = new Set<number>();
/** Fetch a chat and its first page ahead of opening it (once per chat per tab; an open chat keeps both fresh itself). */
export async function warmChat(id: number, encrypted: boolean): Promise<void> {
  if (warming.has(id) || (circleCache.has(id) && pageCache.has(id))) return;
  warming.add(id);
  try {
    const [c, rows] = await Promise.all([circleCache.get(id) ?? api<CircleDetail>(`/circles/${id}`), prefetchMessages(id)]);
    circleCache.set(id, c);
    if (pageCache.has(id)) return;
    if (!encrypted) { if (!rows.some(r => (r as any).encKind)) pageCache.set(id, rows); return; }   // old encrypted messages are read when the chat opens
    const e2ee = getE2ee();
    if (!e2ee) return;
    pageCache.set(id, await e2ee.decryptRows(id, rows as any) as Message[]);
  } catch { /* opening the chat asks again */ } finally { warming.delete(id); }
}

/** Forget everything (signing out). */
export function clearChatCache() { circleCache.clear(); pageCache.clear(); firstPage.clear(); warming.clear(); }
