import { useEffect } from 'react';
import { Platform } from 'react-native';
import { hangUp, useCall } from './calls';

type Push = typeof import('../modules/tamtim-push');
// Android only, and loaded only there: the iPhone never touches the push module from here.
const push: Push | null = Platform.OS === 'android' ? (() => { try { return require('../modules/tamtim-push') as Push; } catch { return null; } })() : null;

/**
 * Android: while a voice call is on (calling, ringing, connecting or talking), WhatsApp's pinned "Ongoing voice call"
 * notification with Hang up, from a foreground service that keeps the microphone when the app leaves the screen. Without
 * it the other side stopped hearing you as soon as you pressed Home. The iPhone has CallKit, so this does nothing there.
 * The notice goes on every way out of a call: ended, failed, declined, and signing out (this is unmounted then).
 */
export function OngoingCall() {
  const c = useCall();
  const live = c.phase === 'calling' || c.phase === 'ringing' || c.phase === 'connecting' || c.phase === 'active';
  const since = c.phase === 'active' ? c.since ?? 0 : 0;
  const name = c.peer?.name ?? '';
  useEffect(() => {
    if (!push) return;
    if (live && c.circle) push.showOngoingCall(c.circle, name || 'Tamtim', since);
    else push.hideOngoingCall();
  }, [live, c.circle, name, since]);
  useEffect(() => {
    if (!push) return;
    const off = push.onOngoingHangUp(() => hangUp());
    return () => { off(); push.hideOngoingCall(); };
  }, []);
  return null;
}
