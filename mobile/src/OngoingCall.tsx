import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { acceptCall, callBusy, declineCall, hangUp, toggleMute, toggleSpeaker, useCall } from './calls';
import { leaveGroupCall, useGroupCall } from './groupCalls';

type Push = typeof import('../modules/tamtim-push');
// Android only, and loaded only there: the iPhone never touches the push module from here.
const push: Push | null = Platform.OS === 'android' ? (() => { try { return require('../modules/tamtim-push') as Push; } catch { return null; } })() : null;

/**
 * Android: while a voice call is on (calling, ringing, connecting or talking), WhatsApp's pinned "Ongoing voice call"
 * notification with Hang up, from a foreground service that keeps the microphone when the app leaves the screen. Without
 * it the other side stopped hearing you as soon as you pressed Home. The iPhone has CallKit, so this does nothing there.
 * The notice goes on every way out of a call: ended, failed, declined, and signing out (this is unmounted then).
 * A group call the same way (once joined, not while it only rings): the group's name, the clock, Hang up leaves it.
 */
export function OngoingCall() {
  const c = useCall();
  const gc = useGroupCall();
  const one = c.phase === 'calling' || c.phase === 'ringing' || c.phase === 'connecting' || c.phase === 'active';
  const group = !one && (gc.phase === 'joining' || gc.phase === 'in');
  const live = (one && !!c.circle) || (group && !!gc.circle);
  const circle = (one ? c.circle : gc.circle) ?? 0;
  const since = one ? (c.phase === 'active' ? c.since ?? 0 : 0) : (gc.phase === 'in' ? gc.since ?? 0 : 0);
  const name = (one ? c.peer?.name : gc.title) ?? '';
  useEffect(() => {
    if (!push) return;
    if (live) push.showOngoingCall(circle, name || 'Tamtim', since);
    else push.hideOngoingCall();
  }, [live, circle, name, since]);
  useEffect(() => {
    if (!push) return;
    // Hang up on the notice ends whichever call it shows: the one-to-one call first, else leave the group call.
    const off = push.onOngoingHangUp(() => (callBusy() ? hangUp() : leaveGroupCall()));
    return () => { off(); push.hideOngoingCall(); };
  }, []);
  return push ? <SystemCall /> : null;
}

/**
 * Android: the one-to-one call told to Android's Telecom as the system's own call (modules/tamtim-push TamtimCallService),
 * following the call's phases, so Bluetooth headsets and car audio carry it, their buttons answer and hang up, a phone call
 * coming in puts it on hold, and speaker / earpiece / Bluetooth go through Telecom (which owns the routing in a call).
 */
function SystemCall() {
  const c = useCall();
  const p = push!;
  const was = useRef<{ phase: string; circle: number; connected: boolean; incoming: boolean }>({ phase: 'idle', circle: 0, connected: false, incoming: false });
  const routes = useRef<string[]>([]);
  const sysMuted = useRef(false);
  const heldMuted = useRef(false);

  // The phases, as Telecom wants them: ringing / dialing, active, disconnected.
  useEffect(() => {
    const w = was.current;
    const circle = c.circle ?? 0;
    const name = c.peer?.name || 'Tamtim';
    if (c.phase === 'incoming' && circle) { p.telecomIncoming(circle, name); was.current = { phase: c.phase, circle, connected: false, incoming: true }; return; }
    if (c.phase === 'calling' && circle) { p.telecomOutgoing(circle, name); was.current = { phase: c.phase, circle, connected: false, incoming: false }; return; }
    if ((c.phase === 'connecting' || c.phase === 'active') && circle) {
      // Answered here (or theirs answered): a ring Telecom never saw (an older push) is added as already taken.
      if (!c.outgoing) p.telecomIncoming(circle, name, true);
      p.telecomActive(circle);
      was.current = { phase: c.phase, circle, connected: w.connected || c.phase === 'active', incoming: !c.outgoing };
      return;
    }
    if ((c.phase === 'ended' || c.phase === 'idle') && w.circle) {
      p.telecomEnd(w.circle, w.connected ? 'local' : w.incoming ? (w.phase === 'incoming' ? 'missed' : 'local') : 'local');
      was.current = { phase: c.phase, circle: 0, connected: false, incoming: false };
      heldMuted.current = false;
      return;
    }
    was.current = { ...w, phase: c.phase };
  }, [c.phase, c.circle, c.outgoing, c.peer?.name]);

  // The speaker button: Telecom switches it. Off goes back to Bluetooth or a headset when one is there, else the earpiece.
  useEffect(() => {
    if (!c.circle || !(c.phase === 'connecting' || c.phase === 'active' || c.phase === 'calling' || c.phase === 'ringing')) return;
    const r = routes.current;
    p.telecomRoute(c.speaker ? 'speaker' : r.includes('bluetooth') ? 'bluetooth' : r.includes('wired') ? 'wired' : 'earpiece');
  }, [c.speaker]);

  useEffect(() => {
    const offAudio = p.onTelecomAudio(e => {
      routes.current = e.routes;
      // The system moved the sound (a headset or the car came on, or its own switch): the speaker button follows.
      const now = latestCall();
      if (now.phase !== 'idle' && now.phase !== 'ended' && (e.route === 'speaker') !== now.speaker) toggleSpeaker();
      // A mute from the car or headset (a change, not the starting state: the app mutes its own microphone, not Telecom's).
      if (e.muted !== sysMuted.current) { sysMuted.current = e.muted; if (e.muted !== now.muted) toggleMute(); }
    });
    const offAction = p.onTelecomAction(e => {
      const now = latestCall();
      if (e.action === 'answer' && now.phase === 'incoming') void acceptCall();
      else if (e.action === 'reject' && now.phase === 'incoming') declineCall();
      else if (e.action === 'end' && callBusy()) hangUp();
      // A phone call came in and was answered: ours waits on hold, silent both ways on our side, and comes back after.
      else if (e.action === 'hold' && !now.muted) { heldMuted.current = true; toggleMute(); }
      else if (e.action === 'unhold' && heldMuted.current) { heldMuted.current = false; if (now.muted) toggleMute(); }
    });
    return () => { offAudio(); offAction(); };
  }, []);

  // The latest state for the listeners above (they are set up once).
  const latest = useRef(c);
  latest.current = c;
  function latestCall() { return latest.current; }
  return null;
}
