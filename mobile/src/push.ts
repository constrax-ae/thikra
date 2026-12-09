// Push notifications on the phone: the app's half of server/push.ts's phone tokens.
//  - Turning them on asks iOS for permission (only when the person taps the button), then gets this phone's Expo push
//    token and gives it to the server (POST /api/push/device). If permission is already there, the token is refreshed
//    at every start, so a reinstall or a new token is picked up by itself.
//  - The server decides who is woken, by the same rules as the web (muted chats, "mentions only", blocks, previews);
//    an encrypted chat's notification never carries the words (the server cannot read them).
//  - Tapping a notification opens its chat (app/_layout.tsx). Signing out removes the token, so a phone that is not
//    signed in is never woken.
//  The token comes from Expo's push service, which needs the app's build registered with Expo (EAS: a project id in
//  app.json `extra.eas.projectId`, with the Apple push key / Google credentials uploaded). Until then `pushStatus`
//  says so instead of failing quietly.
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { Storage } from 'expo-sqlite/kv-store';
import { api } from './api';

const KEY = 'tamtim_push_token';
export type PushState = 'on' | 'off' | 'denied' | 'not_set_up' | 'unsupported';

const projectId = (): string | undefined =>
  (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? (Constants as { easConfig?: { projectId?: string } }).easConfig?.projectId;

async function token(): Promise<string | null> {
  const id = projectId();
  if (!id) return null;
  const t = await Notifications.getExpoPushTokenAsync({ projectId: id });
  return t.data;
}

/** What the Notifications settings should say right now. */
export async function pushStatus(): Promise<PushState> {
  if (Platform.OS === 'web') return 'unsupported';
  const perm = await Notifications.getPermissionsAsync();
  if (!perm.granted) return perm.canAskAgain ? 'off' : 'denied';
  if (!projectId()) return 'not_set_up';
  return Storage.getItemSync(KEY) ? 'on' : 'off';
}

/** Turn notifications on for this phone (asks iOS first). Returns the state afterwards. */
export async function enablePush(): Promise<PushState> {
  const perm = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: true, allowSound: true } });
  if (!perm.granted) return perm.canAskAgain ? 'off' : 'denied';
  const t = await token().catch(e => { console.warn('[push] no token', (e as Error)?.message); return null; });
  if (!t) return projectId() ? 'off' : 'not_set_up';
  await api('/push/device', { body: { token: t } });
  try { Storage.setItemSync(KEY, t); } catch { /* sent anyway */ }
  return 'on';
}

/** Turn them off for this phone: the server forgets the token (iOS's own permission stays as the person set it). */
export async function disablePush(): Promise<PushState> {
  const t = (() => { try { return Storage.getItemSync(KEY); } catch { return null; } })();
  if (t) await api('/push/device', { method: 'DELETE', body: { token: t } }).catch(() => {});
  try { Storage.removeItemSync(KEY); } catch { /* gone */ }
  return 'off';
}

/** At start (signed in): if notifications are on, send the current token again (it can change). Never asks. */
export async function refreshPush(): Promise<void> {
  try {
    const was = Storage.getItemSync(KEY);
    if (!was) return;
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) { await disablePush(); return; }
    const t = await token();
    if (t && t !== was) { await api('/push/device', { method: 'DELETE', body: { token: was } }).catch(() => {}); Storage.setItemSync(KEY, t); }
    if (t) await api('/push/device', { body: { token: t } });
  } catch (e) { console.warn('[push] refresh', (e as Error)?.message); }
}
