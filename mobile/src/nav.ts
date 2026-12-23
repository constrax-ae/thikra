// Moving between screens, in one place so every screen opens a chat the same way.
import { router } from 'expo-router';
import type { Chat } from './api';
import { rememberChat } from './chatCache';

/** Open a chat over the tabs. The row is handed over so the screen draws at once. */
// A second tap on the same chat while it is still sliding in opened it twice (back then showed the same chat again);
// WhatsApp takes it once.
let lastOpen = { id: 0, at: 0 };
export function openChat(c: Chat): void {
  const now = Date.now();
  if (lastOpen.id === c.id && now - lastOpen.at < 1000) return;
  lastOpen = { id: c.id, at: now };
  rememberChat(c);
  router.push({ pathname: '/chat/[id]', params: { id: String(c.id) } });
}

/**
 * Open a chat with photos already chosen for it (the camera on the chat list: shoot first, choose the chat after). The
 * chat screen takes them once, on arriving, and opens its usual send screen on them.
 */
let handoff: { circleId: number; items: unknown[] } | null = null;
export function openChatWith(c: Chat, items: unknown[]): void {
  handoff = { circleId: c.id, items };
  openChat(c);
}
export function takeHandoff<T>(circleId: number): T[] | null {
  if (!handoff || handoff.circleId !== circleId) return null;
  const items = handoff.items as T[];
  handoff = null;
  return items;
}

/** New chat: the people you know who are on Tamtim, and every way to start something. `start` opens straight on one of them. */
export function openNewChat(start?: import('./Contacts').StartAt): void {
  router.push(start ? { pathname: '/contacts', params: { start } } : '/contacts');
}

/** A family's own page (the Family tab): its chat, its sealed letters, its archive and its people. */
export function openFamily(c: Chat): void {
  rememberChat(c);
  router.push({ pathname: '/family/[id]', params: { id: String(c.id) } });
}

/** Sealed letters, optionally starting on one circle. */
export function openSealed(circleId?: number): void {
  router.push(circleId ? { pathname: '/sealed', params: { circleId: String(circleId) } } : '/sealed');
}

/** Back one screen; opened cold from a link or a notification there is nothing behind, so go to the chat list. */
export function goBack(): void {
  if (router.canGoBack()) router.back(); else router.replace('/');
}

/** Open a chat on one message (a search result, a star): the chat screen scrolls to it. */
export function openChatAt(c: Chat | null, circleId: number, messageId: number): void {
  if (c) rememberChat(c);
  router.push({ pathname: '/chat/[id]', params: { id: String(circleId), m: String(messageId) } });
}

/** Settings, from Android's ⋮ on the chat list (on the iPhone it is a tab). */
export function openSettings(): void {
  router.navigate('/you');
}
