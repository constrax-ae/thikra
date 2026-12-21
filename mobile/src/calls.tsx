// Voice calls on the phone (TAM-08), as WhatsApp's: one person to one person, sound only.
// Signalling goes over plain HTTP (server/routes/calls.ts: POST /api/calls/frame, GET /api/calls/events), because
// tamtim.com refuses WebSocket upgrades; the sound goes phone to phone (WebRTC), through a relay only when the network
// needs one. While the app is in front it keeps one events request waiting, so it can be rung. (Ringing with the app
// closed needs Apple's VoIP push and CallKit: a later step.)
// The native WebRTC module is only in app builds made after it was added; an older build simply has no calls.

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState, Modal, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { BlurView } from 'expo-blur';
import { Image } from 'expo-image';
import Reanimated, { FadeIn, FadeOut, SlideInUp, SlideOutUp } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Text } from './Text';
import { api, avatarSource } from './api';
import { locale, t } from './i18n';
import { Icon, type IconName } from './icons';
import { Avatar } from './ui';
import { font, space, usePalette } from './theme';
import { toast } from './feedback';
import { useScreenInsets } from './StatusExtras';
import { CallDoodle } from './Wallpaper';

// ---- the native parts, if this build has them ------------------------------------------------------------------------
type RN = typeof import('react-native-webrtc');
let webrtc: RN | null = null;
try { webrtc = require('react-native-webrtc') as RN; } catch { webrtc = null; }
type ICM = { start(o?: { media?: 'audio' | 'video'; ringback?: string }): void; stop(o?: { busytone?: string }): void; startRingtone(r?: string): void; stopRingtone(): void; setForceSpeakerphoneOn(on: boolean | null): void; setKeepScreenOn(on: boolean): void };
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
}
const IDLE: CallState = { phase: 'idle', call: null, circle: null, peer: null, since: null, muted: false, speaker: false, note: null, outgoing: false, minimized: false, redial: false };
let state: CallState = IDLE;
const listeners = new Set<() => void>();
const set = (patch: Partial<CallState>) => { state = { ...state, ...patch }; listeners.forEach(l => l()); };
export const useCall = () => useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => state);
export const minimizeCall = (on: boolean) => set({ minimized: on });
/** The call as it is now (it changes while a step waits on the network). */
const current = (): CallState => state;

// ---- signalling over HTTP --------------------------------------------------------------------------------------------
const client = `ph${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
const sendFrame = (frame: Record<string, unknown>) => api('/calls/frame', { body: { client, frame } }).catch(() => { /* the next try, or the ring timeout, settles it */ });
let listening = false;
let stopFlag = false;
/** Keep one events request waiting while signed in and the app is in front (so this phone can be rung). */
export function startCallListener(): () => void {
  stopFlag = false;
  const loop = async () => {
    if (listening) return;
    listening = true;
    let backoff = 1000;
    while (!stopFlag && (AppState.currentState === 'active' || state.phase !== 'idle')) {
      try {
        const r = await api<{ events: Array<Record<string, any>> }>(`/calls/events?client=${client}`);
        backoff = 1000;
        for (const e of r.events ?? []) void onEvent(e);
      } catch { await new Promise(res => setTimeout(res, backoff)); backoff = Math.min(15_000, backoff * 2); }
    }
    listening = false;
  };
  void loop();
  const sub = AppState.addEventListener('change', s => { if (s === 'active') void loop(); });
  return () => { stopFlag = true; sub.remove(); };
}

// ---- one call --------------------------------------------------------------------------------------------------------
let pc: InstanceType<RN['RTCPeerConnection']> | null = null;
let local: InstanceType<RN['MediaStream']> | null = null;
let remoteSet = false;
let pendingIce: unknown[] = [];
let offerSdp = '';
let endTimer: ReturnType<typeof setTimeout> | undefined;

async function connection(call: string) {
  if (!webrtc) return null;
  const cfg = await api<{ iceServers: Array<{ urls: string[]; username?: string; credential?: string }> }>('/calls/ice').catch(() => null);
  if (!cfg) return null;
  const p = new webrtc.RTCPeerConnection({ iceServers: cfg.iceServers });
  (p as any).addEventListener('icecandidate', (e: any) => { void sendFrame({ t: 'call_ice', call, candidate: e.candidate ? e.candidate.toJSON?.() ?? e.candidate : null }); });
  (p as any).addEventListener('connectionstatechange', () => {
    if (p.connectionState === 'connected' && state.phase !== 'active') { incall?.stopRingtone(); set({ phase: 'active', since: Date.now() }); }
    else if (p.connectionState === 'failed') hangUp('failed');
  });
  return p;
}
async function microphone() {
  if (!webrtc) return null;
  try { return await webrtc.mediaDevices.getUserMedia({ audio: true, video: false }); }
  catch { toast(t.clMicDenied); return null; }
}
async function flushIce() {
  for (const c of pendingIce.splice(0)) if (c && pc) await pc.addIceCandidate(c as never).catch(() => {});
}
function cleanup() {
  try { local?.getTracks().forEach(tr => tr.stop()); } catch { /* gone */ }
  try { pc?.close(); } catch { /* gone */ }
  pc = null; local = null; remoteSet = false; pendingIce = []; offerSdp = '';
  incall?.stopRingtone(); incall?.setKeepScreenOn(false); incall?.stop();
}
/** The call is over: the screen says why for a moment, then goes. */
function finish(reason?: string) {
  cleanup();
  const note = reason === 'busy' || reason === 'in_call' ? t.clBusy : reason === 'timeout' ? t.clNoAnswer : reason === 'offline' ? t.clOffline
    : reason === 'declined' || reason === 'decline' ? t.clDeclined : reason === 'failed' ? t.clFailed : reason === 'blocked' || reason === 'not_allowed' ? t.clFailed : t.clEnded;
  // They did not answer (or could not): as WhatsApp, the screen stays with Cancel and Call again for a while.
  const redial = state.outgoing && state.since === null && ['busy', 'in_call', 'timeout', 'offline', 'declined', 'decline'].includes(String(reason));
  set({ phase: 'ended', note, redial, minimized: false });
  clearTimeout(endTimer);
  endTimer = setTimeout(() => set(IDLE), redial ? 30_000 : 1400);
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
  clearTimeout(endTimer);
  const call = `c${Math.random().toString(36).slice(2, 14)}${Date.now().toString(36)}`;
  set({ ...IDLE, phase: 'calling', call, circle, peer, outgoing: true });
  const mic = await microphone();
  if (!mic) { finish(); return; }
  const p = await connection(call);
  if (!p) { mic.getTracks().forEach(tr => tr.stop()); toast(t.clFailed); finish('failed'); return; }
  if (current().call !== call || current().phase !== 'calling') { mic.getTracks().forEach(tr => tr.stop()); p.close(); return; }   // cancelled while starting
  local = mic; pc = p;
  mic.getTracks().forEach(tr => p.addTrack(tr, mic));
  incall?.start({ media: 'audio', ringback: '_DEFAULT_' }); incall?.setKeepScreenOn(true); incall?.setForceSpeakerphoneOn(false);
  const offer = await p.createOffer({});
  await p.setLocalDescription(offer);
  offerSdp = offer.sdp ?? '';
  await sendFrame({ t: 'call_offer', call, circle, sdp: offerSdp });
  // The server may have answered already (they are offline, busy): only a call still being placed starts ringing.
  if (current().call === call && current().phase === 'calling') set({ phase: 'ringing' });
}

/** Answer the call that is ringing on this phone. */
export async function acceptCall() {
  if (state.phase !== 'incoming' || !state.call) return;
  const call = state.call;
  incall?.stopRingtone();
  set({ phase: 'connecting' });
  const mic = await microphone();
  if (!mic) { void sendFrame({ t: 'call_end', call, reason: 'decline' }); finish(); return; }
  const p = await connection(call);
  if (!p) { mic.getTracks().forEach(tr => tr.stop()); void sendFrame({ t: 'call_end', call, reason: 'decline' }); finish('failed'); return; }
  if (current().call !== call || current().phase !== 'connecting') { mic.getTracks().forEach(tr => tr.stop()); p.close(); return; }   // they hung up meanwhile
  local = mic; pc = p;
  mic.getTracks().forEach(tr => p.addTrack(tr, mic));
  incall?.start({ media: 'audio' }); incall?.setKeepScreenOn(true); incall?.setForceSpeakerphoneOn(false);
  await p.setRemoteDescription({ type: 'offer', sdp: offerSdp } as never);
  remoteSet = true;
  await flushIce();
  const ans = await p.createAnswer();
  await p.setLocalDescription(ans);
  await sendFrame({ t: 'call_answer', call, sdp: ans.sdp ?? '' });
}
export function declineCall() {
  if (state.phase !== 'incoming' || !state.call) return;
  void sendFrame({ t: 'call_end', call: state.call, reason: 'decline' });
  finish('declined');
}
export function toggleMute() {
  const on = !state.muted;
  local?.getAudioTracks().forEach(tr => { tr.enabled = !on; });
  set({ muted: on });
}
export function toggleSpeaker() {
  const on = !state.speaker;
  incall?.setForceSpeakerphoneOn(on);
  set({ speaker: on });
}

async function onEvent(e: Record<string, any>) {
  if (e.t === 'call_incoming') {
    if (state.phase !== 'idle' && state.phase !== 'ended') { void sendFrame({ t: 'call_end', call: e.call, reason: 'busy' }); return; }
    if (!webrtc) return;   // this build cannot answer: the caller hears it ring out
    clearTimeout(endTimer);
    offerSdp = String(e.sdp ?? ''); pendingIce = []; remoteSet = false;
    // Using the app: the iPhone's banner at the top, as WhatsApp's; otherwise the full incoming-call screen.
    set({ ...IDLE, phase: 'incoming', call: e.call, circle: e.circle, peer: { id: e.from?.id, name: e.from?.name ?? '', avatarAt: e.from?.avatarAt ?? null }, minimized: AppState.currentState === 'active' });
    incall?.startRingtone('_DEFAULT_');
    return;
  }
  if (e.call !== state.call) return;
  if (e.t === 'call_answer' && state.phase === 'ringing' && pc) {
    await pc.setRemoteDescription({ type: 'answer', sdp: e.sdp } as never).catch(() => hangUp('failed'));
    remoteSet = true;
    set({ phase: 'connecting' });
    await flushIce();
    return;
  }
  if (e.t === 'call_ice') {
    if (pc && remoteSet) { if (e.candidate) await pc.addIceCandidate(e.candidate).catch(() => {}); } else pendingIce.push(e.candidate);
    return;
  }
  if (e.t === 'call_taken') { if (state.phase === 'incoming') { incall?.stopRingtone(); cleanup(); set(IDLE); } return; }
  if (e.t === 'call_end') { if (state.phase !== 'idle') finish(e.reason); }
}

// ---- the call screen -------------------------------------------------------------------------------------------------

/** "00:09", "12:40", "1:02:05": WhatsApp's call timer. */
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:` : ''}${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
/** "47 sec", "3 min", "1:05": how long a call in the chat lasted (WhatsApp's words). */
const lasted = (secs: number) => (secs < 60 ? t.clSecs.replace('{n}', String(secs)) : secs % 60 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : t.clMins.replace('{n}', String(secs / 60)));
const RED = '#c2252d', GREEN = '#25b04f', IOS_RED = '#c61d23', IOS_BLUE = '#1546d8';
const APP_ICON = require('../assets/icon.png');

/** Ticks once a second while the call is up, for the timer. */
function useTick(on: boolean) {
  const [, tick] = useState(0);
  useEffect(() => { if (!on) return; const id = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(id); }, [on]);
}

/** A button of WhatsApp's call panel: a dark circle with its word under it; white when switched on, a colour for End. */
function RoundBtn({ icon, label, onPress, on, color, off, dim, size: sizeIn, iconSize: iconIn }: {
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
      <Text numberOfLines={1} style={{ ...font.regular, fontSize: 14, color: dim ? '#8a8a8a' : '#fff' }}>{label}</Text>
    </View>
  );
}
/** A round dark button at the top of the call screen (minimise, add someone). */
function TopBtn({ icon, label, onPress, dim }: { icon: IconName; label: string; onPress: () => void; dim?: boolean }) {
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
function IncomingScreen({ c, onMessage, onRemind }: { c: CallState; onMessage: () => void; onRemind: () => void }) {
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
          <Text numberOfLines={1} style={{ ...font.bold, fontSize: 30, color: '#fff', marginTop: 4 }}>{c.peer?.name}</Text>
        </View>
        <View style={{ flex: 1 }} />
        <View style={{ gap: 26 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 10 }}>
            <IosBtn icon="message-fill" label={t.clMessage} onPress={onMessage} size={56} />
            <IosBtn icon="alarm" label={t.clRemindMe} onPress={onRemind} size={56} />
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 10 }}>
            <IosBtn icon="x-bold" label={t.clDecline} onPress={declineCall} color={IOS_RED} size={78} />
            <IosBtn icon="check-bold" label={t.clAccept} onPress={() => { void acceptCall(); }} color={IOS_BLUE} size={78} />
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
  const [more, setMore] = useState(false);
  useTick(c.phase === 'active' || (c.phase === 'incoming' && c.minimized));
  useEffect(() => { if (c.phase === 'idle' || c.phase === 'ended') setMore(false); }, [c.phase]);
  if (c.phase === 'idle' || !c.peer) return null;
  const peer = c.peer;
  const photo = avatarSource(peer.id, peer.avatarAt);
  const message = () => { setMore(false); if (c.phase === 'incoming') declineCall(); else minimizeCall(true); if (c.circle) router.push({ pathname: '/chat/[id]', params: { id: String(c.circle) } }); };
  const remindLater = () => {
    const circle = c.circle;
    declineCall();
    void api('/reminders', { body: { title: t.clCallBack.replace('{name}', peer.name), dueAt: new Date(Date.now() + 3600_000).toISOString(), circleId: circle ?? undefined } })
      .then(() => toast(t.clRemindSet)).catch(() => toast(t.rmd.failed));
  };
  if (c.minimized && c.phase === 'incoming') return <IncomingBanner c={c} />;
  if (c.minimized && c.phase !== 'ended') return <CallPill />;
  const soon = (what: string) => () => toast(what);
  const connected = c.phase === 'active';
  const status = c.phase === 'calling' ? t.clCalling : c.phase === 'ringing' ? t.clRinging : c.phase === 'connecting' ? t.clConnecting
    : connected && c.since ? clock(Date.now() - c.since) : c.note ?? t.clEnded;
  const row = (cells: ReactNode) => <View style={{ flexDirection: 'row' }}>{cells}</View>;
  return (
    <Modal visible animationType="fade" presentationStyle="fullScreen" statusBarTranslucent onRequestClose={() => (c.phase === 'incoming' ? declineCall() : minimizeCall(true))}>
      <StatusBar style="light" />
      {c.phase === 'incoming' ? <IncomingScreen c={c} onMessage={message} onRemind={remindLater} /> : (
        <View style={{ flex: 1, backgroundColor: '#0b0b0b' }}>
          <CallDoodle />
          {c.phase === 'ended' ? (
            // Over without an answer (WhatsApp): their picture small at the top, why, and Cancel / Record voice message / Call again.
            <View style={{ flex: 1, paddingTop: inset.top + 66, paddingBottom: Math.max(inset.bottom, 20) + 40 }}>
              <View style={{ alignItems: 'center', gap: 6, paddingHorizontal: 24 }}>
                <View style={{ width: 100, height: 100, borderRadius: 50, overflow: 'hidden', marginBottom: 12 }}><Avatar name={peer.name} size={100} photo={photo} /></View>
                <Text numberOfLines={1} style={{ ...font.bold, fontSize: 28, color: '#fff' }}>{peer.name}</Text>
                <Text style={{ ...font.regular, fontSize: 19, color: '#ffffff99' }}>{c.note ?? t.clEnded}</Text>
              </View>
              <View style={{ flex: 1 }} />
              {c.redial && (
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
                <TopBtn icon="minimize" label={t.clMinimize} onPress={() => minimizeCall(true)} />
                <View style={{ flex: 1, alignItems: 'center', paddingHorizontal: 8 }}>
                  <Text numberOfLines={1} style={{ ...font.bold, fontSize: 24, color: '#fff', letterSpacing: -0.2 }}>{peer.name}</Text>
                  <Text accessibilityLiveRegion="polite" numberOfLines={1} style={{ ...font.regular, fontSize: 16, color: '#ffffff8f', marginTop: 1, fontVariant: ['tabular-nums'] }}>{status}</Text>
                </View>
                <TopBtn icon="person-add" label={t.clAddPerson} onPress={soon(t.clGroupSoon)} dim={!connected} />
              </View>
              <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                <View style={{ width: face, height: face, borderRadius: face / 2, overflow: 'hidden' }}><Avatar name={peer.name} size={face} photo={photo} /></View>
              </View>
              {more && (
                <View style={{ marginHorizontal: 19, marginBottom: 10, borderRadius: 20, backgroundColor: '#1f1f1f', overflow: 'hidden' }}>
                  <Pressable onPress={message} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, height: 54, backgroundColor: pressed ? '#2a2a2a' : 'transparent' })}>
                    <Icon name="message" size={22} color="#fff" strokeWidth={1.9} />
                    <Text style={{ ...font.regular, fontSize: 17, color: '#fff' }}>{t.clMessage}</Text>
                  </Pressable>
                </View>
              )}
              <View style={{ marginHorizontal: 19, borderRadius: 36, backgroundColor: '#1f1f1f', paddingVertical: 22, paddingHorizontal: 6, gap: 22 }}>
                {row(<>
                  <RoundBtn icon="speaker" label={t.clSpeaker} onPress={toggleSpeaker} on={c.speaker} />
                  <RoundBtn icon="video-fill" label={t.clVideo} onPress={soon(t.clVideoSoon)} dim={!connected} />
                  <RoundBtn icon="mic-slash" label={c.muted ? t.clUnmute : t.clMute} onPress={toggleMute} on={c.muted} />
                </>)}
                {row(<>
                  <RoundBtn icon="more" label={t.clMore} onPress={() => setMore(m => !m)} on={more} />
                  <RoundBtn icon="call-end" label={t.clEnd} onPress={() => hangUp()} color={RED} iconSize={32} />
                  <RoundBtn icon="screen-share" label={t.clShare} onPress={soon(t.clVideoSoon)} dim={!connected} />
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
function IncomingBanner({ c }: { c: CallState }) {
  const inset = useScreenInsets();
  return (
    <Reanimated.View entering={SlideInUp.springify().damping(18)} exiting={SlideOutUp.duration(220)} pointerEvents="box-none"
      style={{ position: 'absolute', top: inset.top + 4, left: 10, right: 10, zIndex: 1000 }}>
      <Pressable onPress={() => minimizeCall(false)} accessibilityRole="button" accessibilityLabel={`${t.clAppAudio}, ${c.peer?.name}`}
        style={{ flexDirection: 'row', alignItems: 'center', minHeight: 92, paddingStart: 20, paddingEnd: 14, borderRadius: 26, overflow: 'hidden', backgroundColor: '#3c3c3ef2',
          shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 10 }}>
        <BlurView intensity={30} tint="dark" style={StyleSheet.absoluteFill} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <Image source={APP_ICON} style={{ width: 15, height: 15, borderRadius: 3.5 }} />
            <Text numberOfLines={1} style={{ ...font.regular, fontSize: 15, color: '#ffffffa6' }}>{t.clAppAudio}</Text>
          </View>
          <Text numberOfLines={1} style={{ ...font.bold, fontSize: 19, color: '#fff' }}>{c.peer?.name}</Text>
        </View>
        <Pressable onPress={declineCall} accessibilityRole="button" accessibilityLabel={t.clDecline} hitSlop={6}
          style={({ pressed }) => ({ width: 48, height: 48, borderRadius: 24, backgroundColor: IOS_RED, alignItems: 'center', justifyContent: 'center', marginEnd: 14, transform: [{ scale: pressed ? 0.92 : 1 }] })}>
          <Icon name="x-bold" size={22} color="#fff" />
        </Pressable>
        <Pressable onPress={() => { minimizeCall(false); void acceptCall(); }} accessibilityRole="button" accessibilityLabel={t.clAccept} hitSlop={6}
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
  const label = c.phase === 'active' && c.since ? clock(Date.now() - c.since) : c.phase === 'ringing' ? t.clRinging : t.clCalling;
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
export function callNotice(body: string | null | undefined): { k: 'callMissed' | 'callDeclined' | 'callEnded'; caller: number; secs: number } | null {
  if (!body || !body.startsWith('sys:{"k":"call')) return null;
  try {
    const { k, a } = JSON.parse(body.slice(4)) as { k: string; a: { caller?: unknown; secs?: unknown } };
    if ((k !== 'callMissed' && k !== 'callDeclined' && k !== 'callEnded') || typeof a?.caller !== 'number') return null;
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
  const how = notice.k === 'callEnded' ? lasted(notice.secs) : mine ? (notice.k === 'callDeclined' ? t.clNoteDeclined : t.clNoteNoAnswer) : (notice.k === 'callDeclined' ? t.clNoteDeclinedIn : t.clNoteMissed);
  const time = new Date(at.includes('T') ? at : `${at.replace(' ', 'T')}Z`).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
  const ink = mine ? p.mineInk : p.ink, soft = mine ? p.mineMuted : p.muted;
  return (
    <View style={{ flexDirection: 'row', justifyContent: mine ? 'flex-end' : 'flex-start', paddingHorizontal: 10, marginVertical: 4 }}>
      <Pressable onPress={onCall} disabled={!onCall} accessibilityRole="button" accessibilityLabel={`${missed ? t.clNoteMissedTitle : t.clNoteTitle}, ${how}, ${time}`}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minWidth: 236, maxWidth: '86%', paddingVertical: 10, paddingStart: 10, paddingEnd: 12,
          borderRadius: 18, backgroundColor: mine ? p.mine : p.other, opacity: pressed ? 0.85 : 1 })}>
        <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: mine ? '#ffffff26' : '#8a8a8a26' }}>
          <Icon name={mine ? 'call-out' : missed ? 'call-missed' : 'call-in'} size={22} color={missed ? p.danger : ink} strokeWidth={2} />
        </View>
        <View style={{ flexShrink: 1, flexGrow: 1 }}>
          <Text numberOfLines={1} style={{ ...font.medium, fontSize: 16, color: ink }}>{missed ? t.clNoteMissedTitle : t.clNoteTitle}</Text>
          <Text numberOfLines={1} style={{ ...font.regular, fontSize: 14, color: soft, fontVariant: ['tabular-nums'] }}>{how}</Text>
        </View>
        <Text style={{ ...font.regular, fontSize: 12, color: soft, alignSelf: 'flex-end', marginStart: 8 }}>{time}</Text>
      </Pressable>
    </View>
  );
}
