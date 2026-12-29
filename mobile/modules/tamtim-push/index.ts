// Android only (android/…/ChatNotifier.kt): notifications drawn as WhatsApp draws them. The app tells the native side
// where the server is, the reader's language, and which chat is on screen (no notification for the chat being read).
import { requireOptionalNativeModule } from 'expo';

type Native = { configure(api: string, lang: string): void; setActiveChat(id: number): void; clearChat(id: number): void;
  showOngoingCall?(circle: number, name: string, since: number): void; hideOngoingCall?(): void;
  callIncoming?(circle: number, name: string, answered: boolean): boolean; callOutgoing?(circle: number, name: string): void;
  callActive?(circle: number): void; callEnd?(circle: number, reason: string): void; callRoute?(to: string): void;
  addListener?(event: string, f: (e: any) => void): { remove(): void } };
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

// ---- the call as Android's own call (Telecom): Bluetooth and car audio, a phone call puts it on hold, audio routes ----
export type CallRoute = 'earpiece' | 'speaker' | 'bluetooth' | 'wired' | 'streaming';
export type CallAction = { action: 'answer' | 'reject' | 'end' | 'hold' | 'unhold'; circle: number };
export type CallAudio = { route: CallRoute; routes: CallRoute[]; muted: boolean };
/** A call rings in the app (the push may already have told Telecom; then nothing changes). answered: already taken. */
export const telecomIncoming = (circle: number, name: string, answered = false) => safe(() => { native?.callIncoming?.(circle, name, answered); });
export const telecomOutgoing = (circle: number, name: string) => safe(() => native?.callOutgoing?.(circle, name));
export const telecomActive = (circle: number) => safe(() => native?.callActive?.(circle));
/** reason: local | remote | rejected | missed | busy | error */
export const telecomEnd = (circle: number, reason: string) => safe(() => native?.callEnd?.(circle, reason));
export const telecomRoute = (to: CallRoute) => safe(() => native?.callRoute?.(to));
const listen = <T,>(event: string, f: (e: T) => void): (() => void) => {
  try { const sub = native?.addListener?.(event, f); return () => sub?.remove(); } catch { return () => {}; }
};
/** Answer, Decline, Hang up or hold from the system (headset or car buttons, the lock screen, a phone call coming in). */
export const onTelecomAction = (f: (e: CallAction) => void) => listen('callAction', f);
/** Where the sound goes now, where it could go, and the system's mute. */
export const onTelecomAudio = (f: (e: CallAudio) => void) => listen('callAudio', f);
