import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { acceptCall, callBusy, declineCall, hangUp, toggleMute, toggleSpeaker, useCall } from './calls';
import { leaveGroupCall, useGroupCall } from './groupCalls';
import { t } from './i18n';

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
  /** The route Telecom last reported for this call (null: none yet). Only a change is the system moving the sound. */
  const lastRoute = useRef<string | null>(null);
  const sysMuted = useRef(false);
  const heldMuted = useRef(false);
  /** When this app last asked Telecom for a route. Its reports come 1-3 s late: one still naming the old route, landing
   *  after the person tapped again, is not the system moving the sound and must not flip the button back. */
  const askedAt = useRef(0);
  const recheck = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function route(to: import('../modules/tamtim-push').CallRoute) {
    askedAt.current = Date.now(); p.telecomRoute(to);
    // Once the late reports are in, where Telecom really has the sound wins: a headset or car that came on inside the
    // window (whose report was not acted on) still moves the button.
    clearTimeout(recheck.current);
    recheck.current = setTimeout(() => {
      const now = latestCall(), r = lastRoute.current;
      if (r === null || !(now.phase === 'connecting' || now.phase === 'active')) return;
      if ((r === 'speaker') !== !!now.speaker) toggleSpeaker();
    }, 4500);
  }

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
      // A Speaker tap before Telecom had the call went nowhere: it is applied now. Only the speaker: anything else is
      // Telecom's own choice (a headset it already knows of, which this side may not have heard about yet).
      if ((w.circle !== circle || !w.connected) && c.speaker) route('speaker');
      was.current = { phase: c.phase, circle, connected: w.connected || c.phase === 'active', incoming: !c.outgoing };
      return;
    }
    if ((c.phase === 'ended' || c.phase === 'idle') && w.circle) {
      // A ring this person turned down in the app is a declined call in the phone's own call list, not a missed one.
      p.telecomEnd(w.circle, w.connected ? 'local' : w.incoming ? (w.phase === 'incoming' ? (c.note === t.clDeclined ? 'rejected' : 'missed') : 'local') : 'local');
      was.current = { phase: c.phase, circle: 0, connected: false, incoming: false };
      heldMuted.current = false; sysMuted.current = false; lastRoute.current = null; clearTimeout(recheck.current);
      return;
    }
    was.current = { ...w, phase: c.phase };
  }, [c.phase, c.circle, c.outgoing, c.peer?.name]);

  // The speaker button: Telecom switches it. Off goes back to Bluetooth or a headset when one is there, else the earpiece.
  useEffect(() => {
    if (!c.circle || !(c.phase === 'connecting' || c.phase === 'active' || c.phase === 'calling' || c.phase === 'ringing')) return;
    route(wanted(c));
  }, [c.speaker]);

  /** Where the app wants the sound: the speaker if on, else a Bluetooth or wired headset when there, else the earpiece. */
  function wanted(x: { speaker?: boolean }) {
    const r = routes.current;
    return x.speaker ? 'speaker' : r.includes('bluetooth') ? 'bluetooth' : r.includes('wired') ? 'wired' : 'earpiece';
  }

  useEffect(() => {
    const offAudio = p.onTelecomAudio(e => {
      routes.current = e.routes;
      const now = latestCall();
      const before = lastRoute.current;
      if (now.phase === 'idle' || now.phase === 'ended') return;   // a late report of a finished call must not seed the next one
      lastRoute.current = e.route;
      // The first report is where Telecom started the call, not a move: the app's own choice wins (a Speaker tap made
      // before Telecom had the call). After that, only a change of route is the system moving the sound (a headset or
      // the car came on, or its own switch), and the speaker button follows. A repeat of the same route (a mute or
      // device-list report) changes nothing, so it can never undo the user's tap; nor can a late report in the 4 s after
      // this app asked for a route (seen on the Oppo: speaker off, then an old "speaker" report turned it back on).
      if (before === null) { if ((e.route === 'speaker') !== !!now.speaker) route(wanted(now)); }
      else if (e.route !== before && (e.route === 'speaker') !== !!now.speaker && Date.now() - askedAt.current > 4000) toggleSpeaker();
      // A mute from the car or headset (a change, not the starting state: the app mutes its own microphone, not Telecom's).
      if (e.muted !== sysMuted.current) { sysMuted.current = e.muted; if (e.muted !== now.muted) toggleMute(); }
    });
    const offAction = p.onTelecomAction(e => {
      const now = latestCall();
      if (e.circle !== now.circle) return;   // a stale or duplicate system call, not this one
      if (e.action === 'answer' && now.phase === 'incoming') void acceptCall();
      else if (e.action === 'reject' && now.phase === 'incoming') declineCall();
      else if (e.action === 'end' && callBusy()) hangUp();
      // A phone call came in and was answered: ours waits on hold, silent both ways on our side, and comes back after.
      else if (e.action === 'hold' && !now.muted) { heldMuted.current = true; toggleMute(); }
      else if (e.action === 'unhold' && heldMuted.current) { heldMuted.current = false; if (now.muted) toggleMute(); }
    });
    return () => { offAudio(); offAction(); clearTimeout(recheck.current); };
  }, []);

  // The latest state for the listeners above (they are set up once).
  const latest = useRef(c);
  latest.current = c;
  function latestCall() { return latest.current; }
  return null;
}
