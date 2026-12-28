// Android only (android/…/ChatNotifier.kt): notifications drawn as WhatsApp draws them. The app tells the native side
// where the server is, the reader's language, and which chat is on screen (no notification for the chat being read).
import { requireOptionalNativeModule } from 'expo';

type Native = { configure(api: string, lang: string): void; setActiveChat(id: number): void; clearChat(id: number): void;
  showOngoingCall?(circle: number, name: string, since: number): void; hideOngoingCall?(): void;
  addListener?(event: 'hangUp', f: () => void): { remove(): void } };
const native = requireOptionalNativeModule<Native>('TamtimPush');

const safe = (f: () => void) => { try { f(); } catch { /* an older build without the module: the plain notifications stay */ } };
export const configurePush = (api: string, lang: string) => safe(() => native?.configure(api, lang));
/** The chat on screen, or 0 when none is (another screen, or the app in the background). */
export const setActiveChat = (id: number) => safe(() => native?.setActiveChat(id));
/** Opening a chat takes its notifications away, as WhatsApp does. */
export const clearChatNotifications = (id: number) => safe(() => native?.clearChat(id));
/** A voice call in progress (Android): WhatsApp's pinned "Ongoing voice call" with Hang up, and the microphone kept while the
 *  app is off screen. `since` is when it connected (0 while it still rings). An older build without it: nothing happens. */
export const showOngoingCall = (circle: number, name: string, since: number) => safe(() => native?.showOngoingCall?.(circle, name, since));
export const hideOngoingCall = () => safe(() => native?.hideOngoingCall?.());
/** Hang up tapped on that notification. */
export const onOngoingHangUp = (f: () => void): (() => void) => {
  try { const sub = native?.addListener?.('hangUp', f); return () => sub?.remove(); } catch { return () => {}; }
};
