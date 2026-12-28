// Push notifications on the phone: the app's half of server/push.ts's phone devices.
//  - Turning them on asks the phone for permission (only when the person taps the button), then gets this phone's own push
//    token from Apple (iPhone) or Google (Android) and gives it to the server (POST /api/push/device). The server sends to
//    Apple or Google directly: there is no third party in between. If permission is already there, the token is refreshed at
//    every start, so a reinstall or a new token is picked up by itself.
//  - The server decides who is woken, by the same rules as the web (muted chats, "mentions only", blocks, previews);
//    an encrypted chat's notification never carries the words (the server cannot read them).
//  - Tapping a notification opens its chat (app/_layout.tsx). Signing out removes the token, so a phone that is not
//    signed in is never woken.
//  An iPhone token belongs to one of Apple's two services: a development build's to 'sandbox', TestFlight's and the App
//  Store's to 'production'. The app says which it thinks; if Apple disagrees the server tries the other and remembers it.
//  Android needs the app built with the Firebase project's google-services.json; without it there is no token and the
//  settings say "not set up" instead of failing quietly.
import * as Notifications from 'expo-notifications';
import { clearChatNotifications as clearNative } from '../modules/tamtim-push';
import { AppState, Platform } from 'react-native';
import { Storage } from 'expo-sqlite/kv-store';
import { api } from './api';
import { t } from './i18n';
import { Voip } from '../modules/tamtim-voip';

const KEY = 'tamtim_push_device';
/** Set when the person turned notifications off in Tamtim's settings: then start-up does not turn them back on. */
const OFF = 'tamtim_push_off';
export type PushState = 'on' | 'off' | 'denied' | 'not_set_up' | 'unsupported';
type Device = { token: string; platform: 'ios' | 'android'; env?: 'production' | 'sandbox' };

const saved = (): Device | null => {
  try { const x = Storage.getItemSync(KEY); return x ? JSON.parse(x) as Device : null; } catch { return null; }
};
const same = (a: Device | null, b: Device | null) => !!a && !!b && a.token === b.token && a.platform === b.platform && a.env === b.env;

/** Android shows notifications in a channel; ours is "messages" (the server names it in every notification). */
async function channel() {
  if (Platform.OS !== 'android') return;
  // No `sound`: the library reads 'default' as the name of a sound file in the app, finds none and shows a red error on
  // every start. Left out, the channel rings with the phone's own notification sound, as before.
  await Notifications.setNotificationChannelAsync('messages', { name: 'Messages', importance: Notifications.AndroidImportance.HIGH }).catch(() => {});
}

/** This phone's own token from Apple or Google. Null when the phone cannot have one (the simulator, Android without Firebase). */
async function device(): Promise<Device | null> {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return null;
  await channel();
  const t = await Notifications.getDevicePushTokenAsync();
  if (typeof t.data !== 'string' || !t.data) return null;
  return Platform.OS === 'ios' ? { token: t.data, platform: 'ios', env: __DEV__ ? 'sandbox' : 'production' } : { token: t.data, platform: 'android' };
}

/** What the Notifications settings should say right now. */
export async function pushStatus(): Promise<PushState> {
  if (Platform.OS === 'web') return 'unsupported';
  const perm = await Notifications.getPermissionsAsync();
  if (!perm.granted) return perm.canAskAgain ? 'off' : 'denied';
  return saved() ? 'on' : 'off';
}

/** Turn notifications on for this phone (asks first). Returns the state afterwards. */
export async function enablePush(): Promise<PushState> {
  const perm = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: true, allowSound: true } });
  if (!perm.granted) return perm.canAskAgain ? 'off' : 'denied';
  try { Storage.removeItemSync(OFF); } catch { /* nothing to clear */ }
  const d = await device().catch(e => { console.warn('[push] no token', (e as Error)?.message); return null; });
  if (!d) return 'not_set_up';
  await api('/push/device', { body: d });
  try { Storage.setItemSync(KEY, JSON.stringify(d)); } catch { /* sent anyway */ }
  return 'on';
}

/** Turn them off for this phone: the server forgets the token (the phone's own permission stays as the person set it). */
export async function disablePush(byChoice = false): Promise<PushState> {
  if (byChoice) { try { Storage.setItemSync(OFF, '1'); } catch { /* the token is removed anyway */ } }
  const d = saved();
  if (d) await api('/push/device', { method: 'DELETE', body: d }).catch(() => {});
  try { Storage.removeItemSync(KEY); Storage.removeItemSync('tamtim_push_token'); } catch { /* gone */ }
  return 'off';
}

/** At start (signed in): if notifications are on, send the current token again (it can change). Never asks. */
export async function refreshPush(): Promise<void> {
  try {
    try { Storage.removeItemSync('tamtim_push_token'); } catch { /* an Expo token from an older build: no longer used */ }
    const was = saved();
    const perm = await Notifications.getPermissionsAsync();
    if (!was) {
      // The phone already allows Tamtim's notifications (said yes before push was set up on the server, or for a
      // reminder) but the server has no token for it: give it one, as WhatsApp does, unless the person turned them off here.
      let off = false; try { off = !!Storage.getItemSync(OFF); } catch { /* not off */ }
      if (perm.granted && !off) await enablePush();
      return;
    }
    if (!perm.granted) { await disablePush(); return; }
    const d = await device();
    if (!d) return;
    if (!same(was, d)) { await api('/push/device', { method: 'DELETE', body: was }).catch(() => {}); Storage.setItemSync(KEY, JSON.stringify(d)); }
    await api('/push/device', { body: d });
  } catch (e) { console.warn('[push] refresh', (e as Error)?.message); }
}

// ---- the number on the app icon (plan §24) -----------------------------------------------------
// The server sends the whole unread count with every notification, so a phone that missed one still lands on the
// right number. iOS sets it from the notification itself; Android has no badge of its own, so the app puts it on
// (the launcher shows it where it supports one). Coming back to the app clears it: what is on screen is read.

/** The unread count carried by a notification, if it carried one. */
const badgeOf = (data: unknown): number | null => {
  const n = Number((data as { badge?: unknown } | null)?.badge);
  return Number.isInteger(n) && n >= 0 ? n : null;
};

/** Put a number on the app icon (0 removes it). Quietly does nothing where the phone has no badge. */
export async function setBadge(n: number): Promise<void> {
  try { await Notifications.setBadgeCountAsync(Math.max(0, n)); } catch { /* no badge on this launcher */ }
}

/**
 * Keeps the icon honest for as long as the app runs: every notification that arrives sets the number it carries,
 * and the app coming to the front clears it. Returns the undo, for when the person signs out.
 */
export function watchBadge(): () => void {
  const sub = Notifications.addNotificationReceivedListener(n => {
    const b = badgeOf(n.request.content.data);
    if (b !== null) void setBadge(b);
  });
  // As WhatsApp: the icon keeps the number of messages still unread (not 0 just because the app opened); the server counts.
  const sync = () => api<{ unread?: number }>('/push/status').then(r => { if (typeof r.unread === 'number') void setBadge(r.unread); }).catch(() => {});
  const app = AppState.addEventListener('change', s => { if (s === 'active') void sync(); });
  if (AppState.currentState === 'active') void sync();
  // The Reply / Mark as read buttons in the app's language (ios: modules/tamtim-voip/ios/MessageActions.swift).
  try { Voip?.setNotificationWords?.({ reply: t.notif.reply, read: t.notif.read, send: t.notif.send, placeholder: t.notif.placeholder, hidden: t.notif.hidden, notSent: t.notif.notSent, callBack: t.notif.callBack, message: t.notif.message, missedHidden: t.notif.missedHidden }); } catch { /* an older build */ }
  return () => { sub.remove(); app.remove(); };
}

/**
 * A chat was read here: its notifications leave the lock screen and the icon shows what is still unread, as WhatsApp does.
 * `unread` is the server's count after reading (POST /circles/:id/read answers it); left out, the icon is not touched.
 */
export async function clearChatNotifications(circleId: number, unread?: number): Promise<void> {
  if (Voip?.clearChat) { try { Voip.clearChat(circleId, unread ?? -1); return; } catch { /* fall through */ } }
  clearNative(circleId);   // Android: the chat's WhatsApp-style notification (modules/tamtim-push)
  try {
    const shown = await Notifications.getPresentedNotificationsAsync();
    for (const n of shown) {
      const d = n.request.content.data as { circle?: unknown } | null;
      if (Number(d?.circle) === circleId) await Notifications.dismissNotificationAsync(n.request.identifier);
    }
  } catch { /* nothing shown */ }
  if (typeof unread === 'number') void setBadge(unread);
}
