// Moving between screens, in one place so every screen opens a chat the same way.
import { router } from 'expo-router';
import type { Chat } from './api';
import { rememberChat } from './chatCache';

/** Open a chat over the tabs. The row is handed over so the screen draws at once. */
export function openChat(c: Chat): void {
  rememberChat(c);
  router.push({ pathname: '/chat/[id]', params: { id: String(c.id) } });
}

/** The address book: the people you know who are on Tamtim. */
export function openContacts(): void {
  router.push('/contacts');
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
