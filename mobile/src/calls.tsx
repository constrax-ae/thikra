// Voice calls on the phone (TAM-08), as WhatsApp's: one person to one person, sound only.
// Signalling goes over plain HTTP (server/routes/calls.ts: POST /api/calls/frame, GET /api/calls/events), because
// tamtim.com refuses WebSocket upgrades; the sound goes phone to phone (WebRTC), through a relay only when the network
// needs one. While the app is in front it keeps one events request waiting, so it can be rung. (Ringing with the app
// closed needs Apple's VoIP push and CallKit: a later step.)
// The native WebRTC module is only in app builds made after it was added; an older build simply has no calls.

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState, Modal, Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { BlurView } from 'expo-blur';
import { Image } from 'expo-image';
import Reanimated, { Easing as REasing, FadeIn, FadeOut, withTiming } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Text } from './Text';
import { api, avatarSource } from './api';
import { live } from './live';
import { locale, t } from './i18n';
import { Icon, type IconName } from './icons';
import { Avatar } from './ui';
import { font, space, usePalette } from './theme';
import { toast } from './feedback';
import { useScreenInsets } from './StatusExtras';
import { CallDoodle } from './Wallpaper';
import { Voip } from '../modules/tamtim-voip';
import { AudioModule } from 'expo-audio';
import { agoraIn, agoraOn, joinAgora, newAgoraKey, withAgora, type AgoraSession } from './agoraCall';
import { fetchIce, keepIceFresh, measure, newMeter, openMic, pcConfig, reportCall, voiceSdp, type IceConfig } from './rtc';
import { groupBusy, groupKitAnswer, groupKitEnd, isGroupKitCall, noteGroupKitCall, onGroupEvent } from './groupCalls';

// ---- the native parts, if this build has them ------------------------------------------------------------------------
type RN = typeof import('react-native-webrtc');
let webrtc: RN | null = null;
try { webrtc = require('react-native-webrtc') as RN; } catch { webrtc = null; }
type ICM = { start(o?: { media?: 'audio' | 'video'; ringback?: string }): void; stop(o?: { busytone?: string }): void; startRingtone(r?: string): void; stopRingtone(): void; startRingback(r?: string): void; stopRingback(): void; setForceSpeakerphoneOn(on: boolean | null): void; setKeepScreenOn(on: boolean): void };
let incall: ICM | null = null;
try { incall = (require('react-native-incall-manager') as { default: ICM }).default; } catch { incall = null; }
/** Whether this app build can make calls at all. */
export const callsAvailable = () => !!webrtc;

// ---- the call's state, for the screen --------------------------------------------------------------------------------
export interface Peer { id: number; name: string; avatarAt: string | null }
type Phase = 'idle' | 'calling' | 'ringing' | 'incoming' | 'connecting' | 'active' | 'ended';
interface CallState {
  phase: Phase; call: string | null; circle: number | null; peer: Peer | null; since: number | null; muted: boolean; speaker: boolean; note: string | null;
  /** I rang them (the screen offers "Call again" when they did not answer). */ outgoing: boolean;
  /** The call goes on behind the app: a green pill at the top brings it back. */ minimized: boolean;
  /** Over without being answered, on my side: Cancel / Call again, as WhatsApp asks. */ redial: boolean;
  /** Ringing on CallKit's screen (the app was woken by a VoIP push): CallKit shows it, not our banner. */ viaCallKit: boolean;
  /** How long the call lasted, once it is over (ms; null if it never connected). */ lasted?: number | null;
  /** The network changed or dropped under the call: a new path is being found ("Reconnecting…"). */ reconnecting: boolean;
}
const IDLE: CallState = { phase: 'idle', call: null, circle: null, peer: null, since: null, muted: false, speaker: false, note: null, outgoing: false, minimized: false, redial: false, viaCallKit: false, reconnecting: false };
let state: CallState = IDLE;
const listeners = new Set<() => void>();
const set = (patch: Partial<CallState>) => { state = { ...state, ...patch }; listeners.forEach(l => l()); };
export const useCall = () => useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => state);
export const minimizeCall = (on: boolean) => set({ minimized: on });
/** A 1:1 call is ringing or going on (group calls wait). */
export const callBusy = () => state.phase !== 'idle' && state.phase !== 'ended';
/** The call as it is now (it changes while a step waits on the network). */
const current = (): CallState => state;

// ---- signalling over HTTP --------------------------------------------------------------------------------------------
const client = `ph${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
const sendFrame = (frame: Record<string, unknown>) => api('/calls/frame', { body: { client, frame } }).catch(() => { /* the next try, or the ring timeout, settles it */ });
// No socket (tamtim.com's host serves none): "typing…" and "on screen" go over HTTP under this poll's id (server/routes/calls.ts).
live.setFallback(frame => { void api('/live/frame', { body: { client, frame } }).catch(() => {}); });
let listening = false;
let stopFlag = false;
/** Keep one events request waiting while signed in and the app is in front (so this phone can be rung). */
export function startCallListener(): () => void {
  stopFlag = false;
  void agoraOn();   // asked once now, not as the first call starts
  const loop = async () => {
    if (listening) return;
    listening = true;
    let backoff = 1000;
    while (!stopFlag && (AppState.currentState === 'active' || state.phase !== 'idle' || groupBusy() || callKitWaiting())) {
      try {
        const r = await api<{ events: Array<Record<string, any>> }>(`/calls/events?client=${client}`);
        backoff = 1000;
        for (const e of r.events ?? []) void onEvent(e);
      } catch { await new Promise(res => setTimeout(res, backoff)); backoff = Math.min(15_000, backoff * 2); }
    }
    listening = false;
  };
  void loop();
  const sub = AppState.addEventListener('change', s => {
    if (s === 'active') void loop();
    // Gone to the background with no call: the server stops counting this phone as there, so a call rings it by VoIP push.
    else if (s === 'background' && state.phase === 'idle' && !groupBusy() && !callKitWaiting()) void api('/calls/leave', { body: { client } }).catch(() => {});
  });
  const offVoip = listenToCallKit(() => { void loop(); });
  return () => { stopFlag = true; sub.remove(); offVoip(); };
}

// ---- CallKit: ringing with the app closed (modules/tamtim-voip) ------------------------------------------------------
/** Calls answered or declined on CallKit's screen before the server's call_incoming reached this app. */
const kitAnswered = new Set<string>();
/** A call CallKit is showing and this app has not settled yet: keep listening, even in the background. */
const callKitWaiting = () => { try { return !!Voip && Voip.getCalls().length > 0; } catch { return false; } };
const onCallKit = (call: string) => { try { return !!Voip?.getCalls().some(c => c.call === call); } catch { return false; } };
let lastVoipToken = '';
/** Hand the VoIP token to the server (it rings this iPhone with it when the app is closed). */
const sendVoipToken = (token: string | null | undefined) => {
  if (!token || token === lastVoipToken) return;
  lastVoipToken = token;
  void api('/push/voip', { body: { token, env: __DEV__ ? 'sandbox' : 'production' } }).catch(() => { lastVoipToken = ''; });
};
/** CallKit's buttons, passed to the call code; `wake` starts listening so the woken app fetches the call. */
function listenToCallKit(wake: () => void): () => void {
  if (!Voip) return () => {};
  try { sendVoipToken(Voip.getToken()); } catch { /* not ready yet: the token event follows */ }
  const subs = [
    Voip.addListener('token', e => sendVoipToken(e.token)),
    Voip.addListener('incoming', e => { noteGroupKitCall(e); wake(); }),
    Voip.addListener('answer', e => {
      if (isGroupKitCall(e.call)) { groupKitAnswer(e.call); wake(); return; }   // a group call rung by push (groupCalls.tsx)
      if (state.call === e.call && state.phase === 'incoming') void acceptCall();
      else kitAnswered.add(e.call);   // the call itself is still on its way from the server
      wake();
    }),
    Voip.addListener('end', e => {
      if (isGroupKitCall(e.call)) { groupKitEnd(e.call); return; }
      kitAnswered.delete(e.call);
      if (state.call === e.call) { if (state.phase === 'incoming') declineCall(); else if (state.phase !== 'idle' && state.phase !== 'ended') hangUp(); }
      else void sendFrame({ t: 'call_end', call: e.call, reason: 'decline' });   // declined before the call reached the app
    }),
    Voip.addListener('mute', e => { if (state.call === e.call && state.muted !== e.muted) toggleMute(); }),
  ];
  // Woken by a push before this started: catch up with what CallKit already shows.
  try { Voip.getCalls().forEach(c => { noteGroupKitCall(c); if (c.group && c.answered) groupKitAnswer(c.call); }); } catch { /* none */ }
  if (callKitWaiting()) wake();
  return () => subs.forEach(x => x.remove());
}

// ---- one call --------------------------------------------------------------------------------------------------------
let pc: InstanceType<RN['RTCPeerConnection']> | null = null;
let local: InstanceType<RN['MediaStream']> | null = null;
let remoteSet = false;
let pendingIce: unknown[] = [];
let offerSdp = '';
let endTimer: ReturnType<typeof setTimeout> | undefined;
// Agora (when both sides support it, agoraCall.ts): this call's key, whether the voice goes there, and the joined channel.
let agoraKey = '';
let viaAgora = false;
let agora: AgoraSession | null = null;
/** The channel joined quietly while the call rings (nothing sent), so the voice starts the moment it is answered. */
let early: { call: string; sess: Promise<AgoraSession | null> } | null = null;
/** The other side's voice reached us on the early channel before the answer did. */
let heard = false;
const agoraHandlers = (call: string) => ({
  onRemote: () => { if (__DEV__) console.log('[call] their voice arrived', call, state.phase); if (state.call !== call) return; heard = true; if (state.phase === 'connecting') connected(); },
  onFailed: () => { if (state.call === call && viaAgora) hangUp('failed'); },
});
/** Join the call's channel now, silently. A failure here is not the call's: the join is made again at the answer. */
function preJoin(call: string, key: string, listen: boolean) {
  if (early?.call === call) return;
  heard = false;
  early = { call, sess: joinAgora(call, key, agoraHandlers(call), {}, { listen }).catch(e => { if (__DEV__) console.log('[call] early Agora join failed', e); return null; }) };
}
/** The servers for the direct connection, asked for as the call starts or rings, not after the answer. */
type Ice = IceConfig | null;
let icePre: Promise<Ice> | null = null;
const ice = () => (icePre ??= fetchIce());
/** The server still sends calls through Agora (it says which with the servers). Once it does not, no Agora channel is joined at all. */
const agoraWanted = async () => (await agoraOn()) && (await ice())?.provider !== 'webrtc';
/** This call's numbers for the report sent at its end (rtc.ts), and what keeps them and the relay's credentials current. */
let meter = newMeter();
let iceTtl: number | undefined;
let sampleTimer: ReturnType<typeof setInterval> | undefined;
let stopFresh: (() => void) | undefined;
/** The call was up and its path could not be found again. */
let lost = false;
/** The caller offered Agora without opening WebRTC's microphone: the audio sender waits for a track if the answer says no. */
let audioSender: { replaceTrack(t: unknown): Promise<void> } | null = null;
let guardTimer: ReturnType<typeof setTimeout> | undefined;
// A ring that the server's own end never reached this phone for (the app was suspended, the network went): it stops by itself.
let ringTimer: ReturnType<typeof setTimeout> | undefined;
/** The call is up (voice is flowing): the timer starts. */
function connected() {
  if (state.phase === 'connecting' || state.phase === 'ringing') {
    incall?.stopRingtone(); clearTimeout(guardTimer); set({ phase: 'active', since: Date.now() });
    if (!meter.connectedAt) meter.connectedAt = Date.now();
    if (!viaAgora) {
      void measure(meter, pc);
      clearInterval(sampleTimer); sampleTimer = setInterval(() => { void measure(meter, pc); }, 5000);
      stopFresh?.(); stopFresh = keepIceFresh(() => (pc ? [pc] : []), iceTtl);
    }
  }
}

// ---- the network changed under the call: find a new path (ICE restart) -------------------------------------------------
// The caller makes the new offer (call_reoffer) and the other side answers it (call_reanswer); the side that was called
// asks for one (call_restart). Up to 3 tries in 20 s, with "Reconnecting…" on the screen; then the call is given up.
let rc: { tries: number; retry?: ReturnType<typeof setTimeout>; giveUp?: ReturnType<typeof setTimeout> } | null = null;
let softTimer: ReturnType<typeof setTimeout> | undefined;
const pathUp = (p: { iceConnectionState: string }) => p.iceConnectionState === 'connected' || p.iceConnectionState === 'completed';
function reconnected() {
  if (!rc) return;
  clearTimeout(rc.retry); clearTimeout(rc.giveUp); rc = null;
  meter.reconnectsOk++;
  if (__DEV__) console.log('[call] reconnected');
  set({ reconnecting: false });
}
function stopReconnect() { clearTimeout(softTimer); if (rc) { clearTimeout(rc.retry); clearTimeout(rc.giveUp); rc = null; } }
function beginReconnect(call: string) {
  if (rc || viaAgora || state.call !== call || state.phase !== 'active') return;
  meter.reconnects++;
  rc = { tries: 0 };
  if (__DEV__) console.log('[call] reconnecting');
  set({ reconnecting: true });
  rc.giveUp = setTimeout(() => { if (rc && state.call === call) { lost = true; hangUp('failed'); } }, 20_000);
  void tryRestart(call);
}
async function tryRestart(call: string) {
  const p = pc;
  if (!rc || !p || state.call !== call || rc.tries >= 3) return;   // after the third try the 20 s limit ends it
  rc.tries++;
  clearTimeout(rc.retry);
  rc.retry = setTimeout(() => { void tryRestart(call); }, 6000);
  if (!state.outgoing) { void sendFrame({ t: 'call_restart', call }); return; }
  try {
    (p as any).restartIce?.();
    const offer = await p.createOffer({ iceRestart: true });
    const sdp = voiceSdp(offer.sdp);
    await p.setLocalDescription({ type: 'offer', sdp } as never);
    if (pc === p && rc) await sendFrame({ t: 'call_reoffer', call, sdp });
  } catch { /* closed meanwhile, or the next try */ }
}
function watchPath(p: InstanceType<RN['RTCPeerConnection']>, call: string) {
  if (viaAgora || pc !== p || state.call !== call) return;
  if (pathUp(p)) { clearTimeout(softTimer); reconnected(); return; }
  if (state.phase !== 'active') return;
  if (p.iceConnectionState === 'failed') beginReconnect(call);
  else if (p.iceConnectionState === 'disconnected') {
    // A short gap often heals by itself: 2 s are waited before a new path is looked for.
    clearTimeout(softTimer);
    softTimer = setTimeout(() => { if (pc === p && p.iceConnectionState === 'disconnected') beginReconnect(call); }, 2000);
  }
}
/** A call answered but not up after 25 s is given up on. */
function guardConnect(call: string) {
  clearTimeout(guardTimer);
  guardTimer = setTimeout(() => { if (state.call === call && state.phase === 'connecting') hangUp('failed'); }, 25_000);
}
/** The microphone may be used (asked once, as for voice notes); Agora opens it itself. */
async function micAllowed() {
  try {
    const had = await AudioModule.getRecordingPermissionsAsync();
    if ((had.granted ? had : await AudioModule.requestRecordingPermissionsAsync()).granted) return true;
  } catch { /* fall through */ }
  toast(t.clMicDenied);
  return false;
}
/** Switch this call's voice to Agora: WebRTC's own audio goes quiet, and the channel is joined. */
async function enterAgora(call: string, key: string) {
  viaAgora = true;
  try { Voip?.setAgora(true); } catch { /* not on this build */ }
  try {
    // Already in the channel since it rang: only the microphone and their voice are switched on. Otherwise join now.
    const pre = early?.call === call ? await early.sess : null;
    const sess = pre ?? await joinAgora(call, key, agoraHandlers(call));
    if (state.call !== call || state.phase === 'ended' || state.phase === 'idle') { sess.leave(); return; }
    agora = sess;
    sess.goLive();
    if (heard && state.phase === 'connecting') connected();
    if (__DEV__) console.log('[call] voice over Agora', call);
    sess.setMuted(state.muted);
    if (state.speaker) sess.setSpeaker(true);
  } catch (e) {
    console.warn('[call] Agora could not start', e);
    if (state.call === call) hangUp('failed');
  }
}

async function connection(call: string) {
  if (!webrtc) return null;
  const cfg = await ice();
  icePre = null;   // the relay's credentials are for one call
  if (!cfg) return null;
  iceTtl = cfg.ttl;
  const p = new webrtc.RTCPeerConnection(pcConfig(cfg) as never);
  (p as any).addEventListener('icecandidate', (e: any) => { void sendFrame({ t: 'call_ice', call, candidate: e.candidate ? e.candidate.toJSON?.() ?? e.candidate : null }); });
  (p as any).addEventListener('connectionstatechange', () => {
    if (viaAgora || pc !== p) return;   // over Agora the voice does not depend on this connection
    if (p.connectionState === 'connected') connected();
    else if (p.connectionState === 'failed' && state.phase !== 'active') hangUp('failed');   // never came up; a call that was up reconnects (watchPath)
  });
  (p as any).addEventListener('iceconnectionstatechange', () => watchPath(p, call));
  return p;
}
async function microphone() {
  if (!webrtc) return null;
  const mic = await openMic();
  if (!mic) toast(t.clMicDenied);
  return mic;
}
async function flushIce() {
  for (const c of pendingIce.splice(0)) if (c && pc) await pc.addIceCandidate(c as never).catch(() => {});
}
function cleanup() {
  if (state.call) { try { Voip?.endCall(state.call); } catch { /* not a CallKit call */ } kitAnswered.delete(state.call); }
  try { local?.getTracks().forEach(tr => tr.stop()); } catch { /* gone */ }
  try { pc?.close(); } catch { /* gone */ }
  pc = null; local = null; remoteSet = false; pendingIce = []; offerSdp = '';
  try { agora?.leave(); } catch { /* gone */ }
  const e = early; early = null; heard = false; icePre = null;
  void e?.sess.then(s => { try { s?.leave(); } catch { /* gone */ } });
  if (viaAgora) { try { Voip?.setAgora(false); } catch { /* not on this build */ } }
  agora = null; agoraKey = ''; viaAgora = false; audioSender = null; clearTimeout(guardTimer); clearTimeout(ringTimer);
  stopReconnect(); clearInterval(sampleTimer); sampleTimer = undefined; stopFresh?.(); stopFresh = undefined;
  meter = newMeter(); lost = false; iceTtl = undefined;
  incall?.stopRingtone(); incall?.setKeepScreenOn(false); incall?.stop();
}
/** The call is over: the screen says why for a moment, then goes. */
function finish(reason?: string) {
  // An answered call is reported once: how it connected and how it went (the last reading is taken before the connection closes).
  if (state.call && meter.answeredAt) {
    const m = meter, call = state.call, over = viaAgora, secs = state.since ? (Date.now() - state.since) / 1000 : 0;
    const outcome = !m.connectedAt ? 'failed' as const : lost || reason === 'failed' ? 'dropped' as const : 'ok' as const;
    const last = over ? Promise.resolve(null) : Promise.race([measure(m, pc), new Promise(res => setTimeout(res, 700))]).catch(() => null);
    void last.then(() => reportCall({ call, group: false, meter: m, agora: over, secs, outcome }));
  }
  cleanup();
  const note = reason === 'busy' || reason === 'in_call' ? t.clBusy : reason === 'timeout' ? t.clNoAnswer : reason === 'offline' ? t.clOffline
    : reason === 'declined' || reason === 'decline' ? t.clDeclined : reason === 'failed' ? t.clFailed : reason === 'blocked' || reason === 'not_allowed' ? t.clFailed : t.clEnded;
  // They did not answer (or could not): as WhatsApp, the screen stays with Cancel and Call again for a while.
  const redial = state.outgoing && state.since === null && ['busy', 'in_call', 'timeout', 'offline', 'declined', 'decline'].includes(String(reason));
  set({ phase: 'ended', note, redial, minimized: false, lasted: state.since ? Date.now() - state.since : null });
  clearTimeout(endTimer);
  endTimer = setTimeout(() => set(IDLE), redial ? 30_000 : 1800);
}
/** Close the ended call's screen now. */
export function closeCall() { clearTimeout(endTimer); if (state.phase === 'ended') set(IDLE); }
export function hangUp(reason?: string) {
  if (state.call && state.phase !== 'idle' && state.phase !== 'ended') void sendFrame({ t: 'call_end', call: state.call, ...(reason ? { reason } : {}) });
  finish(reason === 'failed' ? 'failed' : undefined);
}

/** Call someone from their one-to-one chat. */
export async function startVoiceCall(circle: number, peer: Peer) {
  if (!webrtc) { toast(t.clUnavailable); return; }
  if (state.phase !== 'idle' && state.phase !== 'ended') return;
  if (groupBusy()) { toast(t.clInCall); return; }
  clearTimeout(endTimer);
  const call = `c${Math.random().toString(36).slice(2, 14)}${Date.now().toString(36)}`;
  set({ ...IDLE, phase: 'calling', call, circle, peer, outgoing: true });
  // Over Agora, Agora opens the microphone; WebRTC's is opened only if the answer turns Agora down.
  void ice();   // asked for alongside the steps below
  const key = (await agoraWanted()) ? newAgoraKey() : '';
  const mic = key ? null : await microphone();
  if (key ? !(await micAllowed()) : !mic) { finish(); return; }
  const p = await connection(call);
  if (!p) { mic?.getTracks().forEach(tr => tr.stop()); toast(t.clFailed); finish('failed'); return; }
  if (current().call !== call || current().phase !== 'calling') { mic?.getTracks().forEach(tr => tr.stop()); p.close(); return; }   // cancelled while starting
  local = mic; pc = p; agoraKey = key;
  // Mute tapped while the microphone was still opening is kept: the track starts silent.
  if (mic) mic.getTracks().forEach(tr => { tr.enabled = !current().muted; p.addTrack(tr, mic); });
  else audioSender = (p as any).addTransceiver('audio', { direction: 'sendrecv' }).sender;
  // No ringback yet: "Calling…" is silent, as in WhatsApp, until the server says a phone of theirs is ringing (call_ringing).
  incall?.start({ media: 'audio' }); incall?.setKeepScreenOn(true); incall?.setForceSpeakerphoneOn(current().speaker);
  const offer = await p.createOffer({});
  const sdp = voiceSdp(offer.sdp);   // Opus for speech: one channel, repair of lost packets, silence not sent
  await p.setLocalDescription({ type: 'offer', sdp } as never);
  offerSdp = key ? withAgora(sdp, key) : sdp;
  if (current().call !== call) return;
  // The offer must reach the server, or nobody is ever rung: one try with ten seconds to answer, then the call says it
  // failed (it used to sit on "Calling…"). Not sent twice: the server takes a call id once, and a repeat would end the
  // caller's side while the other phone still rang.
  const sent = await Promise.race([
    api('/calls/frame', { body: { client, frame: { t: 'call_offer', call, circle, sdp: offerSdp } } }).then(() => true, () => false),
    new Promise<boolean>(r => setTimeout(() => r(false), 10_000)),
  ]);
  // Ended here meanwhile, or never confirmed: the server is told again, in case the offer did land after the first "end".
  if (current().call !== call) { void sendFrame({ t: 'call_end', call }); return; }
  if (!sent) { void sendFrame({ t: 'call_end', call }); toast(t.clFailed); finish('failed'); return; }
  // The server ends an unanswered ring itself; this is only for the end that never arrives.
  clearTimeout(ringTimer);
  ringTimer = setTimeout(() => { if (state.call === call && (state.phase === 'calling' || state.phase === 'ringing')) hangUp(); }, 6 * 60_000);
  // In the channel while it rings (nothing is sent yet): when they answer, the voice is there at once.
  if (key && current().call === call) preJoin(call, key, true);
  // It stays "Calling…" until the server says one of their phones has it (call_ringing): someone offline is waited for, as
  // WhatsApp does, and rings the moment they come online.
}

/** "Answer" was pressed on the call's notification of a closed phone (Android: tamtim://chat/<id>?open=call). */
let answerFor: { circle: number; until: number } | null = null;
/** Answer this chat's call: now if it is already ringing here, else the moment it reaches the app (it was just opened). */
export function answerWhenRings(circle: number) {
  if (state.phase === 'incoming' && state.circle === circle) { void acceptCall(); return; }
  answerFor = { circle, until: Date.now() + 30_000 };
}

/** Answer the call that is ringing on this phone. */
export async function acceptCall() {
  if (state.phase !== 'incoming' || !state.call) return;
  const call = state.call;
  incall?.stopRingtone();
  set({ phase: 'connecting' });
  // The caller supports Agora and so does this phone and the server: the voice goes through Agora (the answer says so).
  const offered = agoraIn(offerSdp);
  const key = offered && offered !== '1' && await agoraWanted() ? offered : '';
  const mic = key ? null : await microphone();
  if (key ? !(await micAllowed()) : !mic) { void sendFrame({ t: 'call_end', call, reason: 'decline' }); finish(); return; }
  const p = await connection(call);
  if (!p) { mic?.getTracks().forEach(tr => tr.stop()); void sendFrame({ t: 'call_end', call, reason: 'decline' }); finish('failed'); return; }
  if (current().call !== call || current().phase !== 'connecting') { mic?.getTracks().forEach(tr => tr.stop()); p.close(); return; }   // they hung up meanwhile
  local = mic; pc = p;
  // Over Agora the voice is switched on now, alongside the direct connection's steps below, not after them.
  if (key) { agoraKey = key; void enterAgora(call, key); }
  else mic!.getTracks().forEach(tr => { tr.enabled = !current().muted; p.addTrack(tr, mic!); });
  incall?.start({ media: 'audio' }); incall?.setKeepScreenOn(true); incall?.setForceSpeakerphoneOn(current().speaker);
  // The caller can hang up (or the ring can run out) at any of these steps: the connection is then closed under them and
  // each would throw "called when PeerConnection is closed". That is the call ending, not an error to show.
  let ansSdp = '';
  try {
    await p.setRemoteDescription({ type: 'offer', sdp: offerSdp } as never);
    remoteSet = true;
    await flushIce();
    ansSdp = voiceSdp((await p.createAnswer()).sdp);
    await p.setLocalDescription({ type: 'answer', sdp: ansSdp } as never);
  } catch {
    if (current().call === call && current().phase === 'connecting') { void sendFrame({ t: 'call_end', call }); finish('failed'); }
    return;
  }
  if (current().call !== call) return;
  meter.answeredAt = Date.now();
  await sendFrame({ t: 'call_answer', call, sdp: key ? withAgora(ansSdp, '1') : ansSdp });
  guardConnect(call);
}
export function declineCall() {
  if (state.phase !== 'incoming' || !state.call) return;
  void sendFrame({ t: 'call_end', call: state.call, reason: 'decline' });
  finish('declined');
}
export function toggleMute() {
  const on = !state.muted;
  local?.getAudioTracks().forEach(tr => { tr.enabled = !on; });
  agora?.setMuted(on);
  set({ muted: on });
}
export function toggleSpeaker() {
  const on = !state.speaker;
  incall?.setForceSpeakerphoneOn(on);
  agora?.setSpeaker(on);
  set({ speaker: on });
}

async function onEvent(e: Record<string, any>) {
  // Who is online and who is typing, for when there is no socket (live.ts drops them while one is open).
  if (e.t === 'presence' || e.t === 'typing') { live.inject(e as never); return; }
  if (typeof e.t === 'string' && e.t.startsWith('gcall_')) { onGroupEvent(e); return; }   // group calls (groupCalls.tsx)
  if (e.t === 'call_incoming') {
    if ((state.phase !== 'idle' && state.phase !== 'ended') || groupBusy()) { void sendFrame({ t: 'call_end', call: e.call, reason: 'busy' }); return; }
    if (!webrtc) return;   // this build cannot answer: the caller hears it ring out
    clearTimeout(endTimer);
    offerSdp = String(e.sdp ?? ''); pendingIce = []; remoteSet = false;
    // Using the app: the iPhone's banner at the top, as WhatsApp's; otherwise the full incoming-call screen.
    const kit = onCallKit(e.call);
    set({ ...IDLE, phase: 'incoming', call: e.call, circle: e.circle, peer: { id: e.from?.id, name: e.from?.name ?? '', avatarAt: e.from?.avatarAt ?? null },
      minimized: AppState.currentState === 'active', viaCallKit: kit });
    // Answered already on the notification that opened the app: no second tap, as WhatsApp.
    if (answerFor && answerFor.circle === e.circle && Date.now() < answerFor.until) { answerFor = null; void acceptCall(); return; }
    answerFor = null;
    if (!kit) incall?.startRingtone('_DEFAULT_');   // CallKit rings by itself
    // The ring's own length (the server says it), and a little more: a call_end that never reaches this phone does not leave it ringing.
    { const id = e.call, ms = Number(e.ring_ms) > 0 ? Number(e.ring_ms) : 45_000;
      clearTimeout(ringTimer);
      ringTimer = setTimeout(() => { if (state.call === id && state.phase === 'incoming') finish('timeout'); }, ms + 8000); }
    // Ready before the answer: the direct connection's servers, and (over Agora) the channel, joined without sound.
    void ice();
    const offered = agoraIn(offerSdp);
    // (iPhone only: there Agora can be told to leave the ringing sound alone; on Android joining could quieten the ringtone.)
    if (Platform.OS === 'ios' && offered && offered !== '1') { const call = String(e.call); void agoraWanted().then(on => { if (on && state.call === call && state.phase === 'incoming') preJoin(call, offered, false); }); }
    else if (kitAnswered.has(e.call) || Voip?.getCalls().some(c => c.call === e.call && c.answered)) { kitAnswered.delete(e.call); void acceptCall(); }
    return;
  }
  if (e.call !== state.call) { if (e.t === 'call_end' && e.call) { try { Voip?.endCall(e.call); } catch { /* none */ } } return; }
  // Calling → Ringing when a phone of theirs has the call, and back to Calling if their last phone goes away while it rings.
  if (e.t === 'call_ringing') { if (state.phase === 'calling' && pc) { set({ phase: 'ringing' }); incall?.startRingback('_DEFAULT_'); } return; }
  if (e.t === 'call_waiting') { if (state.phase === 'ringing') { incall?.stopRingback(); set({ phase: 'calling' }); } return; }
  // An answer can come before call_ringing reaches us (they picked up at once), so "Calling…" takes it too.
  if (e.t === 'call_answer' && (state.phase === 'ringing' || state.phase === 'calling') && pc) {
    const p = pc, call = state.call!;
    set({ phase: 'connecting' });
    meter.answeredAt = Date.now();
    incall?.stopRingback();
    guardConnect(call);
    const useAgora = !!agoraKey && agoraIn(e.sdp) === '1';
    if (useAgora) void enterAgora(call, agoraKey);   // Agora it is: the WebRTC connection carries no voice
    else { const x = early; early = null; void x?.sess.then(s => s?.leave()); }   // they have no Agora: leave the channel joined while it rang
    await p.setRemoteDescription({ type: 'answer', sdp: e.sdp } as never).catch(() => { if (!viaAgora) hangUp('failed'); });
    remoteSet = true;
    await flushIce();
    if (!useAgora && !local && audioSender) {
      // Agora was offered but the other side does not have it: the voice goes peer to peer, from WebRTC's microphone.
      const mic = await microphone();
      if (!mic) { hangUp(); return; }
      if (state.call !== call || pc !== p) { mic.getTracks().forEach(tr => tr.stop()); return; }
      local = mic;
      const tr = mic.getAudioTracks()[0];
      if (tr) { tr.enabled = !state.muted; await audioSender.replaceTrack(tr).catch(() => {}); }
    }
    return;
  }
  if (e.t === 'call_ice') {
    if (pc && remoteSet) { if (e.candidate) await pc.addIceCandidate(e.candidate).catch(() => {}); } else pendingIce.push(e.candidate);
    return;
  }
  // Reconnecting an answered call: the caller's new offer, the answer to it, and the other side asking for one.
  if (e.t === 'call_reoffer' && pc && !state.outgoing && typeof e.sdp === 'string') {
    const p = pc, call = state.call!;
    try {
      await p.setRemoteDescription({ type: 'offer', sdp: e.sdp } as never);
      const sdp = voiceSdp((await p.createAnswer()).sdp);
      await p.setLocalDescription({ type: 'answer', sdp } as never);
      if (pc === p) await sendFrame({ t: 'call_reanswer', call, sdp });
    } catch { /* closed meanwhile, or the caller's next try */ }
    return;
  }
  if (e.t === 'call_reanswer' && pc && state.outgoing && typeof e.sdp === 'string') {
    const p = pc;
    if ((p as any).signalingState === 'have-local-offer') await p.setRemoteDescription({ type: 'answer', sdp: e.sdp } as never).catch(() => {});
    // This side's own path may never have gone down (the other side asked): it is up again once the new answer is in.
    setTimeout(() => { if (pc === p && rc && pathUp(p)) reconnected(); }, 2500);
    return;
  }
  if (e.t === 'call_restart') { if (state.outgoing && state.phase === 'active' && pc && !viaAgora) { if (rc) void tryRestart(state.call!); else beginReconnect(state.call!); } return; }
  if (e.t === 'call_taken') { if (state.phase === 'incoming') { incall?.stopRingtone(); cleanup(); set(IDLE); } return; }
  if (e.t === 'call_end') { if (state.phase !== 'idle') finish(e.reason); }
}

// ---- the call screen -------------------------------------------------------------------------------------------------

/** "00:09", "12:40", "1:02:05": WhatsApp's call timer. */
export const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:` : ''}${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
/** "47 sec", "3 min", "1:05": how long a call in the chat lasted (WhatsApp's words). */
export const lasted = (secs: number) => (secs < 60 ? t.clSecs.replace('{n}', String(secs)) : secs % 60 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : t.clMins.replace('{n}', String(secs / 60)));
export const RED = '#c2252d', GREEN = '#25b04f', IOS_RED = '#c61d23', IOS_BLUE = '#1546d8';
const APP_ICON = require('../assets/icon.png');

/** Ticks once a second while the call is up, for the timer. */
export function useTick(on: boolean) {
  const [, tick] = useState(0);
  useEffect(() => { if (!on) return; const id = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(id); }, [on]);
}

/** A button of WhatsApp's call panel: a dark circle with its word under it; white when switched on, a colour for End. */
export function RoundBtn({ icon, label, onPress, on, color, off, dim, size: sizeIn, iconSize: iconIn }: {
  icon: IconName; label: string; onPress: () => void; on?: boolean; color?: string; off?: boolean; dim?: boolean; size?: number; iconSize?: number;
}) {
  const { width } = useWindowDimensions();
  const size = sizeIn ?? Math.round(Math.min(78, Math.max(60, width * 0.17)));
  const iconSize = iconIn ? Math.round(iconIn * size / 71) : Math.round(size * 0.38);
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 8 }}>
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={4}
        accessibilityState={{ ...(on !== undefined ? { selected: on } : {}), ...(off ? { disabled: true } : {}) }}
        style={({ pressed }) => ({ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center',
          backgroundColor: color ?? (on ? '#ffffff' : '#151515'), borderWidth: color ? 1.5 : 1, borderColor: color ? '#f08b94' : on ? '#ffffff' : '#2c2c2c',
          opacity: pressed ? 0.75 : 1, transform: [{ scale: pressed ? 0.94 : 1 }] })}>
        <Icon name={icon} size={iconSize} color={dim ? '#5c5c5c' : !color && on ? '#000' : '#fff'} strokeWidth={1.9} />
      </Pressable>
      <Text numberOfLines={1} style={{ ...font.regular, fontSize: size < 66 ? 12 : 14, color: dim ? '#8a8a8a' : '#fff' }}>{label}</Text>
    </View>
  );
}
/** A round dark button at the top of the call screen (minimise, add someone). */
export function TopBtn({ icon, label, onPress, dim }: { icon: IconName; label: string; onPress: () => void; dim?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8}
      style={({ pressed }) => ({ width: 47, height: 47, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? '#2a2a2a' : '#141414',
        borderWidth: 1, borderColor: '#2c2c2c' })}>
      <Icon name={icon} size={20} color={dim ? '#8a8a8a' : '#fff'} strokeWidth={2} cut="#141414" />
    </Pressable>
  );
}
/** A button of the iPhone's own incoming-call screen: a round (frosted, or red/blue) and its word under it. */
function IosBtn({ icon, label, onPress, color, size }: { icon: IconName; label: string; onPress: () => void; color?: string; size: number }) {
  return (
    <View style={{ alignItems: 'center', gap: 8, width: 120 }}>
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={6}
        style={({ pressed }) => ({ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
          backgroundColor: color ?? '#ffffff38', borderWidth: 1, borderColor: color ? '#ffffff59' : '#ffffff66', transform: [{ scale: pressed ? 0.93 : 1 }] })}>
        <Icon name={icon} size={size * 0.46} color="#fff" cut={color ?? '#8a8a8a'} />
      </Pressable>
      <Text style={{ ...font.regular, fontSize: 15, color: '#fff' }}>{label}</Text>
    </View>
  );
}

/** The iPhone's incoming-call screen (what WhatsApp shows through CallKit): a soft colour wash, the app and the name,
 *  Message and Remind Me, then Decline and Accept. */
export function IncomingScreen({ title, sub, onAccept, onDecline, onMessage, onRemind }: {
  title: string; sub?: string; onAccept: () => void; onDecline: () => void; onMessage: () => void; onRemind?: () => void;
}) {
  const inset = useScreenInsets();
  return (
    <View style={{ flex: 1 }}>
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 100 200">
        <Defs>
          <LinearGradient id="wash" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#a65a55" /><Stop offset="0.45" stopColor="#5d5a68" /><Stop offset="1" stopColor="#063f5f" />
          </LinearGradient>
          <RadialGradient id="glow" cx="95" cy="5" r="70" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor="#9b6a2a" stopOpacity="0.95" /><Stop offset="1" stopColor="#9b6a2a" stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100" height="200" fill="url(#wash)" />
        <Rect x="0" y="0" width="100" height="200" fill="url(#glow)" />
      </Svg>
      <View style={{ flex: 1, paddingTop: inset.top + 56, paddingBottom: Math.max(inset.bottom, 20) + 34 }}>
        <View style={{ alignItems: 'center', paddingHorizontal: 24 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Image source={APP_ICON} style={{ width: 18, height: 18, borderRadius: 4 }} />
            <Text numberOfLines={1} style={{ ...font.medium, fontSize: 16, color: '#ffffffb3' }}>{t.clAppAudio}</Text>
          </View>
          <Text numberOfLines={1} style={{ ...font.bold, fontSize: 30, color: '#fff', marginTop: 4 }}>{title}</Text>
          {!!sub && <Text numberOfLines={1} style={{ ...font.regular, fontSize: 17, color: '#ffffffcc', marginTop: 2 }}>{sub}</Text>}
        </View>
        <View style={{ flex: 1 }} />
        <View style={{ gap: 26 }}>
          {/* As on the iPhone's own screen: Remind Me above Decline, Message above Accept (alone, it stays above Accept). */}
          <View style={{ flexDirection: 'row', justifyContent: onRemind ? 'space-between' : 'flex-end', paddingHorizontal: 10 }}>
            {!!onRemind && <IosBtn icon="alarm" label={t.clRemindMe} onPress={onRemind} size={56} />}
            <IosBtn icon="message-fill" label={t.clMessage} onPress={onMessage} size={56} />
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 10 }}>
            <IosBtn icon="x-bold" label={t.clDecline} onPress={onDecline} color={IOS_RED} size={78} />
            <IosBtn icon="check-bold" label={t.clAccept} onPress={onAccept} color={IOS_BLUE} size={78} />
          </View>
        </View>
      </View>
    </View>
  );
}

/** The full-screen call. */
export function CallScreen() {
  const c = useCall();
  const inset = useScreenInsets();
  const { width } = useWindowDimensions();
  const face = Math.round(Math.min(230, width * 0.46));
  useTick(c.phase === 'active' || (c.phase === 'incoming' && c.minimized));
  if (c.phase === 'idle' || !c.peer) return null;
  const peer = c.peer;
  const photo = avatarSource(peer.id, peer.avatarAt);
  const message = () => { if (c.phase === 'incoming') declineCall(); else minimizeCall(true); if (c.circle) router.push({ pathname: '/chat/[id]', params: { id: String(c.circle) } }); };
  const remindLater = () => {
    const circle = c.circle;
    declineCall();
    void api('/reminders', { body: { title: t.clCallBack.replace('{name}', peer.name), dueAt: new Date(Date.now() + 3600_000).toISOString(), circleId: circle ?? undefined } })
      .then(() => toast(t.clRemindSet)).catch(() => toast(t.rmd.failed));
  };
  // Ringing on CallKit's screen (woken by a push): ours stays hidden until it is answered there.
  if (c.phase === 'incoming' && c.viaCallKit) return null;
  if (c.minimized && c.phase === 'incoming') return <IncomingBanner title={peer.name} onOpen={() => minimizeCall(false)} onDecline={declineCall} onAccept={() => { minimizeCall(false); void acceptCall(); }} />;
  if (c.minimized && c.phase !== 'ended') return <CallPill />;
  const soon = (what: string) => () => toast(what);
  const connected = c.phase === 'active';
  const status = c.phase === 'calling' ? t.clCalling : c.phase === 'ringing' ? t.clRinging : c.phase === 'connecting' ? t.clConnecting
    : connected && c.reconnecting ? t.clReconnecting
    : connected && c.since ? clock(Date.now() - c.since)
    : c.phase === 'ended' && c.lasted ? `${c.note ?? t.clEnded} · ${clock(c.lasted)}` : c.note ?? t.clEnded;
  const over = c.phase === 'ended';
  const row = (cells: ReactNode) => <View style={{ flexDirection: 'row' }}>{cells}</View>;
  return (
    <Modal visible animationType="fade" presentationStyle="fullScreen" statusBarTranslucent onRequestClose={() => (c.phase === 'incoming' ? declineCall() : minimizeCall(true))}>
      <StatusBar style="light" />
      {c.phase === 'incoming' ? <IncomingScreen title={peer.name} onAccept={() => { void acceptCall(); }} onDecline={declineCall} onMessage={message} onRemind={remindLater} /> : (
        <View style={{ flex: 1, backgroundColor: '#0b0b0b' }}>
          <CallDoodle />
          {c.phase === 'ended' && c.redial ? (
            // Over without an answer (WhatsApp): their picture small at the top, why, and Cancel / Record voice message / Call again.
            <View style={{ flex: 1, paddingTop: inset.top + 66, paddingBottom: Math.max(inset.bottom, 20) + 40 }}>
              <View style={{ alignItems: 'center', gap: 6, paddingHorizontal: 24 }}>
                <View style={{ width: 100, height: 100, borderRadius: 50, overflow: 'hidden', marginBottom: 12 }}><Avatar name={peer.name} size={100} photo={photo} /></View>
                <Text numberOfLines={1} style={{ ...font.bold, fontSize: 28, color: '#fff' }}>{peer.name}</Text>
                <Text style={{ ...font.regular, fontSize: 19, color: '#ffffff99' }}>{c.note ?? t.clEnded}</Text>
              </View>
              <View style={{ flex: 1 }} />
              {(
                <View style={{ flexDirection: 'row', justifyContent: 'space-around', paddingHorizontal: 10 }}>
                  {[
                    { icon: 'x' as IconName, label: t.clCancel, bg: '#ffffff', ink: '#000', go: closeCall },
                    { icon: 'mic' as IconName, label: t.clRecordVoice, bg: '#3a3a3a', ink: '#fff', go: () => { const ci = c.circle; closeCall(); if (ci) router.push({ pathname: '/chat/[id]', params: { id: String(ci) } }); } },
                    { icon: 'call-fill' as IconName, label: t.clCallAgain, bg: '#4aa96c', ink: '#fff', go: () => { const ci = c.circle; clearTimeout(endTimer); set(IDLE); if (ci) void startVoiceCall(ci, peer); } },
                  ].map(b => (
                    <View key={b.label} style={{ alignItems: 'center', gap: 10, width: 120 }}>
                      <Pressable onPress={b.go} accessibilityRole="button" accessibilityLabel={b.label}
                        style={({ pressed }) => ({ width: 58, height: 58, borderRadius: 29, alignItems: 'center', justifyContent: 'center', backgroundColor: b.bg, transform: [{ scale: pressed ? 0.93 : 1 }] })}>
                        <Icon name={b.icon} size={26} color={b.ink} strokeWidth={2} />
                      </Pressable>
                      <Text style={{ ...font.regular, fontSize: 14, color: '#ffffffb3', textAlign: 'center' }}>{b.label}</Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          ) : (
            <View style={{ flex: 1, paddingTop: inset.top + 18, paddingBottom: Math.max(inset.bottom - 16, 18) }}>
              {/* Top: minimise on one side, add someone on the other, the name and how it is going between them. */}
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 16 }}>
                <View style={{ opacity: over ? 0 : 1 }} pointerEvents={over ? 'none' : 'auto'}><TopBtn icon="minimize" label={t.clMinimize} onPress={() => minimizeCall(true)} /></View>
                <View style={{ flex: 1, alignItems: 'center', paddingHorizontal: 8 }}>
                  <Text numberOfLines={1} style={{ ...font.bold, fontSize: 24, color: '#fff', letterSpacing: -0.2 }}>{peer.name}</Text>
                  <Text accessibilityLiveRegion="polite" numberOfLines={1} style={{ ...font.regular, fontSize: 16, color: '#ffffff8f', marginTop: 1, fontVariant: ['tabular-nums'] }}>{status}</Text>
                </View>
                <View style={{ opacity: over ? 0 : 1 }} pointerEvents={over ? 'none' : 'auto'}><TopBtn icon="person-add" label={t.clAddPerson} onPress={soon(t.clGroupSoon)} dim={!connected} /></View>
              </View>
              <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                <View style={{ width: face, height: face, borderRadius: face / 2, overflow: 'hidden' }}><Avatar name={peer.name} size={face} photo={photo} /></View>
              </View>
              {/* A voice call only (Tamtim has no video): Message, Speaker, Mute and End in one bar; dimmed once it is over. */}
              <View pointerEvents={over ? 'none' : 'auto'} style={{ marginHorizontal: 19, borderRadius: 36, backgroundColor: '#1f1f1f', paddingVertical: 22, paddingHorizontal: 6, opacity: over ? 0.45 : 1 }}>
                {row(<>
                  <RoundBtn icon="message" label={t.clMessage} onPress={message} />
                  <RoundBtn icon="speaker" label={t.clSpeaker} onPress={toggleSpeaker} on={c.speaker} />
                  <RoundBtn icon="mic-slash" label={c.muted ? t.clUnmute : t.clMute} onPress={toggleMute} on={c.muted} />
                  <RoundBtn icon="call-end" label={t.clEnd} onPress={() => hangUp()} color={RED} iconSize={32} />
                </>)}
              </View>
            </View>
          )}
        </View>
      )}
    </Modal>
  );
}

/** Rung while using the app: the iPhone's call banner at the top (WhatsApp through CallKit). A tap on it opens the call. */
// The banner drops in from just above the screen's top edge and settles, as the iPhone's own call banner: a short, even
// glide with no bounce. (The stock slide starts a whole screen away and sprang past its place, so it flew in and wobbled.)
const BANNER_DROP = 170;
const bannerIn = () => {
  'worklet';
  return {
    initialValues: { opacity: 0, transform: [{ translateY: -BANNER_DROP }] },
    animations: { opacity: withTiming(1, { duration: 160 }), transform: [{ translateY: withTiming(0, { duration: 340, easing: REasing.out(REasing.cubic) }) }] },
  };
};
const bannerOut = () => {
  'worklet';
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }] },
    animations: { opacity: withTiming(0, { duration: 200 }), transform: [{ translateY: withTiming(-BANNER_DROP, { duration: 220, easing: REasing.in(REasing.cubic) }) }] },
  };
};

export function IncomingBanner({ title, sub, onOpen, onAccept, onDecline }: { title: string; sub?: string; onOpen: () => void; onAccept: () => void; onDecline: () => void }) {
  const inset = useScreenInsets();
  return (
    <Reanimated.View entering={bannerIn} exiting={bannerOut} pointerEvents="box-none"
      style={{ position: 'absolute', top: inset.top + 4, left: 10, right: 10, zIndex: 1000 }}>
      <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`${sub ?? t.clAppAudio}, ${title}`}
        style={{ flexDirection: 'row', alignItems: 'center', minHeight: 92, paddingStart: 20, paddingEnd: 14, borderRadius: 26, overflow: 'hidden', backgroundColor: '#3c3c3ef2',
          shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 10 }}>
        <BlurView intensity={30} tint="dark" style={StyleSheet.absoluteFill} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <Image source={APP_ICON} style={{ width: 15, height: 15, borderRadius: 3.5 }} />
            <Text numberOfLines={1} style={{ ...font.regular, fontSize: 15, color: '#ffffffa6', flexShrink: 1 }}>{sub ?? t.clAppAudio}</Text>
          </View>
          <Text numberOfLines={1} style={{ ...font.bold, fontSize: 19, color: '#fff' }}>{title}</Text>
        </View>
        <Pressable onPress={onDecline} accessibilityRole="button" accessibilityLabel={t.clDecline} hitSlop={6}
          style={({ pressed }) => ({ width: 48, height: 48, borderRadius: 24, backgroundColor: IOS_RED, alignItems: 'center', justifyContent: 'center', marginEnd: 14, transform: [{ scale: pressed ? 0.92 : 1 }] })}>
          <Icon name="x-bold" size={22} color="#fff" />
        </Pressable>
        <Pressable onPress={onAccept} accessibilityRole="button" accessibilityLabel={t.clAccept} hitSlop={6}
          style={({ pressed }) => ({ width: 48, height: 48, borderRadius: 24, backgroundColor: IOS_BLUE, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.92 : 1 }] })}>
          <Icon name="check-bold" size={22} color="#fff" />
        </Pressable>
      </Pressable>
    </Reanimated.View>
  );
}

/** A call going on behind the app: the iPhone's green pill at the top, with the time; a tap brings the call back. */
function CallPill() {
  const c = useCall();
  const inset = useScreenInsets();
  useTick(c.phase === 'active');
  const label = c.phase === 'active' && c.reconnecting ? t.clReconnecting : c.phase === 'active' && c.since ? clock(Date.now() - c.since) : c.phase === 'ringing' ? t.clRinging : t.clCalling;
  return (
    <Reanimated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(150)} pointerEvents="box-none" style={{ position: 'absolute', top: inset.top + 2, left: 0, right: 0, alignItems: 'center', zIndex: 1000 }}>
      <Pressable onPress={() => minimizeCall(false)} accessibilityRole="button" accessibilityLabel={`${t.clReturn}, ${label}`}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, height: 36, paddingHorizontal: 16, borderRadius: 18, backgroundColor: GREEN,
          opacity: pressed ? 0.85 : 1, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 6 })}>
        <Icon name="call-fill" size={16} color="#fff" />
        <Text style={{ ...font.bold, fontSize: 15, color: '#fff', fontVariant: ['tabular-nums'] }}>{label}</Text>
        <Text numberOfLines={1} style={{ ...font.regular, fontSize: 14, color: '#ffffffd9', maxWidth: 160 }}>{c.peer?.name}</Text>
      </Pressable>
    </Reanimated.View>
  );
}

/** For the chat list: the call ringing or going on in this chat, as WhatsApp's green "Voice call · Ringing" line. */
export function useCallIn(circleId: number): string | null {
  const c = useCall();
  useTick(c.phase === 'active' && c.circle === circleId);
  if (c.circle !== circleId || c.phase === 'idle' || c.phase === 'ended') return null;
  return c.phase === 'active' && c.since ? clock(Date.now() - c.since) : c.phase === 'incoming' || c.phase === 'ringing' ? t.clRingingWord : t.clCalling;
}

// ---- a call in the chat ------------------------------------------------------------------------------------------------

/** A call notice ("sys:{k:'callMissed', a:{caller, secs}}") that knows who rang; null for anything else (older ones stay notes). */
export function callNotice(body: string | null | undefined): { k: 'callMissed' | 'callDeclined' | 'callEnded'; caller: number; secs: number; group?: boolean; n?: number } | null {
  if (!body || !(body.startsWith('sys:{"k":"call') || body.startsWith('sys:{"k":"groupCall'))) return null;
  try {
    const { k, a } = JSON.parse(body.slice(4)) as { k: string; a: { caller?: unknown; secs?: unknown; n?: unknown } };
    if (typeof a?.caller !== 'number') return null;
    // A group call: one line for the whole chat ("groupCallEnded" when someone joined, "groupCallMissed" when nobody did).
    if (k === 'groupCallEnded' || k === 'groupCallMissed') return { k: k === 'groupCallEnded' ? 'callEnded' : 'callMissed', caller: a.caller, secs: Number(a.secs) || 0, group: true, n: Number(a.n) || 0 };
    if (k !== 'callMissed' && k !== 'callDeclined' && k !== 'callEnded') return null;
    return { k, caller: a.caller, secs: Number(a.secs) || 0 };
  } catch { return null; }
}

/**
 * A call in the conversation, as WhatsApp draws it: a bubble on the caller's side with the handset and its arrow in a
 * pale round, "Voice call" (or, for the one who missed it, "Missed voice call" in red), how it went and the time.
 * A tap calls back.
 */
export function CallNote({ notice, meId, at, onCall }: { notice: NonNullable<ReturnType<typeof callNotice>>; meId: number; at: string; onCall?: () => void }) {
  const p = usePalette();
  const mine = notice.caller === meId;
  const missed = !mine && notice.k !== 'callEnded';
  const how = notice.k === 'callEnded' ? lasted(notice.secs) + (notice.group && (notice.n ?? 0) > 1 ? ` · ${t.clJoinedN.replace('{n}', String(notice.n))}` : '') : mine ? (notice.k === 'callDeclined' ? t.clNoteDeclined : t.clNoteNoAnswer) : (notice.k === 'callDeclined' ? t.clNoteDeclinedIn : notice.group ? t.clNoteJoinLater : t.clNoteMissed);
  const title = notice.group ? (missed ? t.clGroupMissedTitle : t.clGroupTitle) : missed ? t.clNoteMissedTitle : t.clNoteTitle;
  const time = new Date(at.includes('T') ? at : `${at.replace(' ', 'T')}Z`).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
  const ink = mine ? p.mineInk : p.ink, soft = mine ? p.mineMuted : p.muted;
  return (
    <View style={{ flexDirection: 'row', justifyContent: mine ? 'flex-end' : 'flex-start', paddingHorizontal: 10, marginVertical: 4 }}>
      <Pressable onPress={onCall} disabled={!onCall} accessibilityRole="button" accessibilityLabel={`${title}, ${how}, ${time}`}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minWidth: 236, maxWidth: '86%', paddingVertical: 10, paddingStart: 10, paddingEnd: 12,
          borderRadius: 18, backgroundColor: mine ? p.mine : p.other, opacity: pressed ? 0.85 : 1 })}>
        <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: mine ? '#ffffff26' : '#8a8a8a26' }}>
          <Icon name={mine ? 'call-out' : missed ? 'call-missed' : 'call-in'} size={22} color={missed ? p.danger : ink} strokeWidth={2} />
        </View>
        <View style={{ flexShrink: 1, flexGrow: 1 }}>
          <Text numberOfLines={1} style={{ ...font.medium, fontSize: 16, color: ink }}>{title}</Text>
          <Text numberOfLines={1} style={{ ...font.regular, fontSize: 14, color: soft, fontVariant: ['tabular-nums'] }}>{how}</Text>
        </View>
        <Text style={{ ...font.regular, fontSize: 12, color: soft, alignSelf: 'flex-end', marginStart: 8 }}>{time}</Text>
      </Pressable>
    </View>
  );
}
