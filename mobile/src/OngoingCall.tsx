import { useEffect } from 'react';
import { Platform } from 'react-native';
import { hangUp, useCall } from './calls';
import { hideOngoingCall, onOngoingHangUp, showOngoingCall } from '../modules/tamtim-push';

/**
 * Android: while a voice call is on (calling, ringing, connecting or talking), WhatsApp's pinned "Ongoing voice call"
 * notification with Hang up, from a foreground service that keeps the microphone when the app leaves the screen. Without
 * it the other side stopped hearing you as soon as you pressed Home. The iPhone has CallKit, so it draws nothing there.
 */
export function OngoingCall() {
  const c = useCall();
  const live = c.phase === 'calling' || c.phase === 'ringing' || c.phase === 'connecting' || c.phase === 'active';
  const since = c.phase === 'active' ? c.since ?? 0 : 0;
  const name = c.peer?.name ?? '';
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    if (live && c.circle) showOngoingCall(c.circle, name || 'Tamtim', since);
    else hideOngoingCall();
  }, [live, c.circle, name, since]);
  useEffect(() => (Platform.OS === 'android' ? onOngoingHangUp(() => hangUp()) : undefined), []);
  return null;
}
