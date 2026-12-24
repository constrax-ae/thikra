// Android only (android/…/ChatNotifier.kt): notifications drawn as WhatsApp draws them. The app tells the native side
// where the server is, the reader's language, and which chat is on screen (no notification for the chat being read).
import { requireOptionalNativeModule } from 'expo';

type Native = { configure(api: string, lang: string): void; setActiveChat(id: number): void; clearChat(id: number): void };
const native = requireOptionalNativeModule<Native>('TamtimPush');

const safe = (f: () => void) => { try { f(); } catch { /* an older build without the module: the plain notifications stay */ } };
export const configurePush = (api: string, lang: string) => safe(() => native?.configure(api, lang));
/** The chat on screen, or 0 when none is (another screen, or the app in the background). */
export const setActiveChat = (id: number) => safe(() => native?.setActiveChat(id));
/** Opening a chat takes its notifications away, as WhatsApp does. */
export const clearChatNotifications = (id: number) => safe(() => native?.clearChat(id));
