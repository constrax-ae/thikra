// Group voice calls on the phone (TAM-09), as WhatsApp's: from a group or family chat, everyone in the chat who has Tamtim
// open is rung; whoever answers is in; anyone can still join from the chat while it goes on; it ends when the last one leaves.
// The server keeps the call (server/lib/groupCalls.ts): start / join / leave / decline / ring more / "still here" every 10 s.
// Ringing and who is in the call come on the same events channel as 1:1 calls (calls.tsx passes gcall_* events here).
// The voice goes only over Agora: channel = call id, uid = user id, AES-128-GCM2 with the key the server hands out.

import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Modal, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import Reanimated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AudioModule } from 'expo-audio';
import { Text } from './Text';
import { api, ApiError, avatarSource, type CircleDetail } from './api';
import { t } from './i18n';
import { Icon } from './icons';
import { Avatar } from './ui';
import { font } from './theme';
import { toast } from './feedback';
import { useScreenInsets } from './StatusExtras';
import { CallDoodle } from './Wallpaper';
import { agoraOn, joinAgora, type AgoraSession, type Pass } from './agoraCall';
import { Voip, type VoipCall } from '../modules/tamtim-voip';
import { GREEN, RED, IncomingBanner, IncomingScreen, RoundBtn, TopBtn, callBusy, clock, useTick } from './calls';

type ICM = { start(o?: { media?: 'audio' | 'video' }): void; stop(): void; startRingtone(r?: string): void; stopRingtone(): void; setForceSpeakerphoneOn(on: boolean | null): void; setKeepScreenOn(on: boolean): void };
let incall: ICM | null = null;
try { incall = (require('react-native-incall-manager') as { default: ICM }).default; } catch { incall = null; }

// ---- what the server says about a call ---------------------------------------------------------------------------------
interface ServerPerson { id: number; name: string; avatarAt: string | null; muted: boolean; joinedAt: string }
interface ServerCall { id: string; circle: number; title: string; kind?: string; photo?: number | null; starter: number; startedAt: string; participants: ServerPerson[]; ringing: number[]; max: number }
interface Joined { call: ServerCall; key: string; agora: Pass }

// ---- the call's state, for the screen ------------------------------------------------------------------------------------
export interface GPerson { id: number; name: string; avatarAt: string | null; muted: boolean }
type GPhase = 'idle' | 'ringing' | 'joining' | 'in' | 'ended';
interface GState {
  phase: GPhase; call: string | null; circle: number | null; title: string;
  /** Who rang me (while it rings). */ from: { id: number; name: string; avatarAt: string | null } | null;
  /** Who is in the call, and who is still being rung (ids). */ people: GPerson[]; ringing: number[];
  since: number | null; muted: boolean; speaker: boolean; minimized: boolean; note: string | null;
  /** Talking now (user ids), for the green rings. */ talking: number[];
  /** The chat's members, for the "Ringing…" tiles and Add to call. */ names: Record<number, { name: string; avatarAt: string | null }>;
}
const IDLE: GState = { phase: 'idle', call: null, circle: null, title: '', from: null, people: [], ringing: [], since: null, muted: false, speaker: false, minimized: false, note: null, talking: [], names: {} };
let g: GState = IDLE;
/** The call as it is now (it changes while a step waits on the network). */
const now = (): GState => g;
const listeners = new Set<() => void>();
const set = (patch: Partial<GState>) => { g = { ...g, ...patch }; listeners.forEach(l => l()); };
export const useGroupCall = () => useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => g);
/** In a group call (or joining one): the phone is busy for 1:1 calls and keeps listening in the background. */
export const groupBusy = () => g.phase === 'joining' || g.phase === 'in';

let agora: AgoraSession | null = null;
let beatTimer: ReturnType<typeof setTimeout> | undefined;
let endTimer: ReturnType<typeof setTimeout> | undefined;
let meId = 0;

const newId = () => `g${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
const fromServer = (c: ServerCall): Partial<GState> => ({
  title: c.title || g.title, circle: c.circle, ringing: c.ringing ?? [], since: Date.parse(c.startedAt) || g.since,
  people: c.participants.map(p => ({ id: p.id, name: p.name, avatarAt: p.avatarAt, muted: !!p.muted })),
});
/** The server no longer counts me in the call (it dropped this phone): end it here too, never show a call that is gone. */
const dropped = (c: ServerCall) => meId > 0 && Array.isArray(c.participants) && !c.participants.some(p => p.id === meId);
async function micAllowed() {
  try {
    const had = await AudioModule.getRecordingPermissionsAsync();
    if ((had.granted ? had : await AudioModule.requestRecordingPermissionsAsync()).granted) return true;
  } catch { /* fall through */ }
  toast(t.clMicDenied);
  return false;
}
async function loadNames(circle: number) {
  try {
    const d = await api<CircleDetail>(`/circles/${circle}`);
    if (g.circle === circle) set({ names: Object.fromEntries(d.members.map(m => [m.id, { name: m.name, avatarAt: m.avatarAt ?? null }])) });
  } catch { /* the tiles show what the call itself says */ }
}
const why = (e: unknown) => {
  const code = e instanceof ApiError ? e.code : '';
  return code === 'in_call' ? t.clInCall : code === 'call_full' ? t.clFull : code === 'agora_off' ? t.clUnavailable : t.clFailed;
};

/** Start a call in this group or family chat (or join the one already going on there). */
export async function startGroupCall(circle: number, title: string) {
  if (groupBusy() || callBusy()) { toast(t.clInCall); return; }
  if (!(await agoraOn())) { toast(t.clUnavailable); return; }
  clearTimeout(endTimer);
  set({ ...IDLE, phase: 'joining', circle, title });
  if (!(await micAllowed())) { set(IDLE); return; }
  void loadNames(circle);
  try { await enter(await api<Joined>('/groupcalls', { body: { circle, id: newId() } })); }
  catch (e) { if (g.phase === 'joining') { toast(why(e)); set(IDLE); } }
}
/** Join a call going on in a chat (from the chat's green bar, or by answering its ring). */
export async function joinGroupCall(id: string, circle: number, title: string) {
  if (groupBusy() || callBusy()) { toast(t.clInCall); return; }
  incall?.stopRingtone();
  clearTimeout(endTimer);
  set({ ...IDLE, phase: 'joining', call: id, circle, title, minimized: false });
  if (!(await micAllowed())) { void api(`/groupcalls/${id}/decline`, { body: {} }).catch(() => {}); set(IDLE); return; }
  void loadNames(circle);
  try { await enter(await api<Joined>(`/groupcalls/${id}/join`, { body: {} })); }
  catch (e) { if (g.phase === 'joining') { toast(why(e)); set(IDLE); } }
}
async function enter(r: Joined) {
  const id = r.call.id;
  if (g.phase !== 'joining') { void api(`/groupcalls/${id}/leave`, { body: {} }).catch(() => {}); return; }   // cancelled meanwhile
  meId = r.agora.uid;
  set({ phase: 'in', call: id, ...fromServer(r.call) });
  try { Voip?.setAgora(true); } catch { /* older build */ }
  incall?.start({ media: 'audio' }); incall?.setKeepScreenOn(true); incall?.setForceSpeakerphoneOn(g.speaker);
  clearTimeout(beatTimer);
  beatTimer = setTimeout(() => { void beatLoop(id); }, BEAT_MS);
  try {
    const sess = await joinAgora(id, r.key, {
      onRemote: () => {},
      onFailed: () => { if (g.call === id && g.phase === 'in') { toast(t.clFailed); leaveGroupCall(); } },
      onTalking: ids => { if (g.call === id && ids.join() !== g.talking.join()) set({ talking: ids }); },
    }, { first: r.agora, renew: () => api<Pass>(`/groupcalls/${id}/agora`) });
    if (now().call !== id || now().phase !== 'in') { sess.leave(); return; }
    agora = sess;
    sess.setMuted(g.muted);
    if (g.speaker) sess.setSpeaker(true);
  } catch (e) {
    console.warn('[gcall] Agora could not start', e);
    if (g.call === id) { toast(t.clFailed); leaveGroupCall(); }
  }
}
/** "Still here" (a phone silent for 35 s is dropped by the server); the answer is the call as it is now. */
// Every 8 s, each beat waiting for the one before (at most 8 s), so a slow answer can never stop them: the server drops a phone silent for 35 s.
const BEAT_MS = 8_000;
async function beatLoop(id: string) {
  await beat(id);
  if (now().call === id && now().phase === 'in') { clearTimeout(beatTimer); beatTimer = setTimeout(() => { void beatLoop(id); }, BEAT_MS); }
}
async function beat(id: string) {
  try {
    const r = await Promise.race([
      api<{ call: ServerCall }>(`/groupcalls/${id}/beat`, { body: { muted: g.muted } }),
      new Promise<never>((_, no) => setTimeout(() => no(new ApiError('offline', 0)), BEAT_MS)),
    ]);
    if (g.call === id && g.phase === 'in') { if (dropped(r.call)) finish(t.clEnded); else set(fromServer(r.call)); }
  } catch (e) { if (e instanceof ApiError && e.status === 404 && g.call === id && g.phase === 'in') finish(t.clEnded); }
}
function cleanup() {
  kitEnd(g.call);
  try { Voip?.setAgora(false); } catch { /* older build */ }
  try { agora?.leave(); } catch { /* gone */ }
  agora = null;
  clearTimeout(beatTimer); beatTimer = undefined;
  incall?.stopRingtone(); incall?.setKeepScreenOn(false); incall?.stop();
}
/** Over for me: the screen says so for a moment, then goes. */
function finish(note: string) {
  cleanup();
  set({ phase: 'ended', note, minimized: false, talking: [] });
  clearTimeout(endTimer);
  endTimer = setTimeout(() => set(IDLE), 1500);
}
export function leaveGroupCall() {
  const id = g.call;
  if (id && (g.phase === 'in' || g.phase === 'joining')) void api(`/groupcalls/${id}/leave`, { body: {} }).catch(() => {});
  if (g.phase === 'joining' && !id) { set(IDLE); return; }
  finish(t.clEnded);
}
export function declineGroupRing() {
  if (g.phase !== 'ringing' || !g.call) return;
  void api(`/groupcalls/${g.call}/decline`, { body: {} }).catch(() => {});
  incall?.stopRingtone();
  set(IDLE);
}
export function toggleGroupMute() {
  const on = !g.muted;
  agora?.setMuted(on);
  set({ muted: on });
  if (g.call) void beat(g.call);   // the others see the crossed-out microphone at once
}
export function toggleGroupSpeaker() {
  const on = !g.speaker;
  incall?.setForceSpeakerphoneOn(on);
  agora?.setSpeaker(on);
  set({ speaker: on });
}
export const minimizeGroupCall = (on: boolean) => set({ minimized: on });
async function ringMore(ids: number[]) {
  if (!g.call || !ids.length) return;
  try { await api(`/groupcalls/${g.call}/ring`, { body: { users: ids } }); if (g.call) void beat(g.call); }
  catch (e) { toast(why(e)); }
}

// ---- ringing with the app closed: CallKit (VoIP push from groupCalls.ts ring()) --------------------------------------------
/** Group calls CallKit is showing (by call id): its "end" event comes after the native side forgot the entry. */
const kitCalls = new Map<string, { circle: number; name: string }>();
const kitAnswered = new Set<string>();
export function noteGroupKitCall(c: VoipCall) { if (c.group && c.circle) kitCalls.set(c.call, { circle: c.circle, name: c.name }); }
export const isGroupKitCall = (call: string) => kitCalls.has(call);
const kitEnd = (call: string | null) => { if (!call) return; kitCalls.delete(call); kitAnswered.delete(call); try { Voip?.endCall(call); } catch { /* not on CallKit */ } };
/** Answered on CallKit (lock screen): join straight away; the ring itself may still be on its way. */
export function groupKitAnswer(call: string) {
  const k = kitCalls.get(call);
  if (!k || kitAnswered.has(call)) return;
  kitAnswered.add(call);
  if (g.call === call && (g.phase === 'joining' || g.phase === 'in')) return;
  void joinGroupCall(call, k.circle, g.call === call && g.title ? g.title : k.name);
}
/** Declined on CallKit, or ended there (the red button on the lock screen): decline, or leave if already in. */
export function groupKitEnd(call: string) {
  const answered = kitAnswered.has(call);
  kitCalls.delete(call); kitAnswered.delete(call);
  if (g.call === call && (g.phase === 'in' || g.phase === 'joining')) { leaveGroupCall(); return; }
  if (!answered) void api(`/groupcalls/${call}/decline`, { body: {} }).catch(() => {});
  if (g.call === call && g.phase === 'ringing') set(IDLE);
}

/** gcall_* frames from the events channel (calls.tsx). */
export function onGroupEvent(e: Record<string, any>) {
  if (e.t === 'gcall_ring') {
    if ((g.phase !== 'idle' && g.phase !== 'ended') || callBusy()) return;   // busy: the server stops ringing me after a while
    clearTimeout(endTimer);
    set({ ...IDLE, phase: 'ringing', call: String(e.call), circle: Number(e.circle), title: String(e.title ?? ''),
      from: e.from ? { id: Number(e.from.id), name: String(e.from.name ?? ''), avatarAt: e.from.avatarAt ?? null } : null,
      minimized: AppState.currentState === 'active' });
    if (!kitCalls.has(String(e.call))) incall?.startRingtone('_DEFAULT_');   // CallKit rings by itself (answering it joins: groupKitAnswer)
    return;
  }
  if (e.call !== g.call) return;
  if ((e.t === 'gcall_stop' || e.t === 'gcall_end') && kitCalls.has(e.call) && !(g.call === e.call && (g.phase === 'in' || g.phase === 'joining'))) kitEnd(e.call);   // CallKit stops ringing too
  if (e.t === 'gcall_stop') { if (g.phase === 'ringing') { incall?.stopRingtone(); set(IDLE); } return; }   // answered elsewhere, timed out, or over
  if (e.t === 'gcall_state') { if (g.phase === 'in' && e.call) { if (dropped(e.call as ServerCall)) finish(t.clEnded); else set(fromServer(e.call as ServerCall)); } return; }
  if (e.t === 'gcall_end') {
    if (g.phase === 'ringing') { incall?.stopRingtone(); set(IDLE); }
    else if (g.phase === 'in' || g.phase === 'joining') finish(e.reason === 'no_answer' ? t.clNoAnswer : t.clEnded);
  }
}

/** The call going on in a group chat (null when none, or when I am in it): for the chat's green "Join" bar. */
const useMyCallPlace = () => useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => `${g.phase}|${g.circle ?? 0}`);
export function useGroupCallIn(circle: number): { id: string; count: number; title: string } | null {
  const [phase, inCircle] = useMyCallPlace().split('|');
  const me = { phase, circle: Number(inCircle) };
  const [active, setActive] = useState<{ id: string; count: number; title: string } | null>(null);
  useEffect(() => {
    if (!circle) return;
    let alive = true;
    const load = () => api<{ call: ServerCall | null }>(`/groupcalls/active?circle=${circle}`)
      .then(r => { if (alive) setActive(r.call ? { id: r.call.id, count: r.call.participants.length, title: r.call.title } : null); })
      .catch(() => { /* keep what we had */ });
    load();
    const id = setInterval(load, 15_000);
    return () => { alive = false; clearInterval(id); };
  }, [circle, me.phase]);
  if (!circle || (me.circle === circle && (me.phase === 'in' || me.phase === 'joining'))) return null;
  return active;
}

// ---- the screen --------------------------------------------------------------------------------------------------------

/** One person in the call: their picture in a dark rounded tile, name and a crossed-out microphone; a green ring while talking. */
function Tile({ name, photo, muted, talking, ringing, w, h }: { name: string; photo: ReturnType<typeof avatarSource>; muted: boolean; talking: boolean; ringing?: boolean; w: number; h: number }) {
  const face = Math.round(Math.min(96, Math.min(w, h) * 0.36));
  return (
    <View style={{ width: w, height: h, borderRadius: 22, backgroundColor: '#1c1c1e', alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
      borderWidth: 2.5, borderColor: talking ? GREEN : 'transparent' }}>
      <View style={{ width: face, height: face, borderRadius: face / 2, overflow: 'hidden', opacity: ringing ? 0.55 : 1 }}>
        <Avatar name={name} size={face} photo={photo} />
      </View>
      {ringing && <Text style={{ ...font.regular, fontSize: 13, color: '#ffffff99', marginTop: 8 }}>{t.clRingingWho}</Text>}
      <View style={{ position: 'absolute', left: 12, right: 12, bottom: 10, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {muted && <Icon name="mic-off" size={15} color="#fff" />}
        <Text numberOfLines={1} style={{ ...font.medium, fontSize: 13, color: '#fff', flexShrink: 1 }}>{name}</Text>
      </View>
    </View>
  );
}

/** The people in the chat who are not in the call and not being rung: tap one to ring them. */
function AddSheet({ onClose }: { onClose: () => void }) {
  const c = useGroupCall();
  const inset = useScreenInsets();
  const busy = new Set([...c.people.map(p => p.id), ...c.ringing]);
  const rest = Object.entries(c.names).map(([id, v]) => ({ id: Number(id), ...v })).filter(m => !busy.has(m.id) && m.id !== meId);
  return (
    <Pressable onPress={onClose} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: '#000000a0', justifyContent: 'flex-end' }}>
      <Pressable onPress={() => {}} style={{ backgroundColor: '#1c1c1e', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 14, paddingBottom: Math.max(inset.bottom, 16), maxHeight: '70%' }}>
        <Text style={{ ...font.bold, fontSize: 17, color: '#fff', textAlign: 'center', marginBottom: 8 }}>{t.clAddToCall}</Text>
        {rest.length === 0 ? <Text style={{ ...font.regular, fontSize: 15, color: '#ffffff99', textAlign: 'center', padding: 20 }}>{t.clEveryoneIn}</Text> : (
          <ScrollView>
            {rest.map(m => (
              <Pressable key={m.id} onPress={() => { void ringMore([m.id]); onClose(); }} accessibilityRole="button"
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, height: 62, backgroundColor: pressed ? '#2a2a2c' : 'transparent' })}>
                <Avatar name={m.name} size={42} photo={avatarSource(m.id, m.avatarAt)} />
                <Text numberOfLines={1} style={{ ...font.regular, fontSize: 17, color: '#fff', flex: 1 }}>{m.name}</Text>
                <Icon name="call" size={20} color={GREEN} />
              </Pressable>
            ))}
          </ScrollView>
        )}
      </Pressable>
    </Pressable>
  );
}

/** A group call going on behind the app: the green pill at the top; a tap brings the call back. */
function GroupPill() {
  const c = useGroupCall();
  const inset = useScreenInsets();
  useTick(c.phase === 'in');
  const label = c.phase === 'in' && c.since ? clock(Date.now() - c.since) : t.clConnecting;
  return (
    <Reanimated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(150)} pointerEvents="box-none" style={{ position: 'absolute', top: inset.top + 2, left: 0, right: 0, alignItems: 'center', zIndex: 1000 }}>
      <Pressable onPress={() => minimizeGroupCall(false)} accessibilityRole="button" accessibilityLabel={`${t.clReturn}, ${label}`}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, height: 36, paddingHorizontal: 16, borderRadius: 18, backgroundColor: GREEN,
          opacity: pressed ? 0.85 : 1, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 6 })}>
        <Icon name="call-fill" size={16} color="#fff" />
        <Text style={{ ...font.bold, fontSize: 15, color: '#fff', fontVariant: ['tabular-nums'] }}>{label}</Text>
        <Text numberOfLines={1} style={{ ...font.regular, fontSize: 14, color: '#ffffffd9', maxWidth: 160 }}>{c.title}</Text>
      </Pressable>
    </Reanimated.View>
  );
}

/** The full-screen group call: the chat's name and the time, everyone as tiles, and More / Speaker / Mute / Leave. */
export function GroupCallScreen() {
  const c = useGroupCall();
  const inset = useScreenInsets();
  const { width } = useWindowDimensions();
  const [area, setArea] = useState({ w: width - 32, h: 400 });
  const [more, setMore] = useState(false);
  const [adding, setAdding] = useState(false);
  useTick(c.phase === 'in');
  useEffect(() => { if (c.phase !== 'in') { setMore(false); setAdding(false); } }, [c.phase]);
  if (c.phase === 'idle') return null;
  const toChat = () => { const ci = c.circle; if (ci) router.push({ pathname: '/chat/[id]', params: { id: String(ci) } }); };
  const sub = c.from ? t.clIsCalling.replace('{name}', c.from.name) : t.clGroupAudio;
  if (c.phase === 'ringing') {
    const accept = () => { if (c.call && c.circle) void joinGroupCall(c.call, c.circle, c.title); };
    if (c.minimized) return <IncomingBanner title={c.title} sub={sub} onOpen={() => minimizeGroupCall(false)} onAccept={accept} onDecline={declineGroupRing} />;
    return (
      <Modal visible animationType="fade" presentationStyle="fullScreen" statusBarTranslucent onRequestClose={declineGroupRing}>
        <StatusBar style="light" />
        <IncomingScreen title={c.title} sub={sub} onAccept={accept} onDecline={declineGroupRing} onMessage={() => { declineGroupRing(); toChat(); }} />
      </Modal>
    );
  }
  if (c.minimized && c.phase !== 'ended') return <GroupPill />;
  const over = c.phase === 'ended';
  // Me first, then the others in the order they joined, then the ones still being rung.
  const inCall = [...c.people].sort((a, b) => (a.id === meId ? -1 : b.id === meId ? 1 : 0));
  const tiles = [
    ...inCall.map(p => ({ id: p.id, name: p.id === meId ? t.clYou : p.name, avatarAt: p.avatarAt, muted: p.id === meId ? c.muted : p.muted, ringing: false })),
    ...c.ringing.filter(id => !c.people.some(p => p.id === id)).map(id => ({ id, name: c.names[id]?.name ?? '', avatarAt: c.names[id]?.avatarAt ?? null, muted: false, ringing: true })),
  ];
  const n = Math.max(1, tiles.length);
  const cols = n <= 2 ? 1 : 2;
  const rows = Math.ceil(n / cols);
  const gap = 10;
  const tileW = (area.w - gap * (cols - 1)) / cols;
  const tileH = Math.max(150, Math.min(n <= 2 ? area.h : tileW * 1.25, (area.h - gap * (rows - 1)) / rows));
  const alone = c.phase === 'in' && c.people.length <= 1;
  const status = c.phase === 'joining' ? t.clConnecting : over ? c.note ?? t.clEnded
    : alone && !c.ringing.length ? t.clWaiting : c.since ? `${clock(Date.now() - c.since)} · ${t.clPeopleIn.replace('{n}', String(c.people.length))}` : t.clConnecting;
  return (
    <Modal visible animationType="fade" presentationStyle="fullScreen" statusBarTranslucent onRequestClose={() => minimizeGroupCall(true)}>
      <StatusBar style="light" />
      <View style={{ flex: 1, backgroundColor: '#0b0b0b' }}>
        <CallDoodle />
        <View style={{ flex: 1, paddingTop: inset.top + 18, paddingBottom: Math.max(inset.bottom - 16, 18) }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 16 }}>
            <View style={{ opacity: over ? 0 : 1 }} pointerEvents={over ? 'none' : 'auto'}><TopBtn icon="minimize" label={t.clMinimize} onPress={() => minimizeGroupCall(true)} /></View>
            <View style={{ flex: 1, alignItems: 'center', paddingHorizontal: 8 }}>
              <Text numberOfLines={1} style={{ ...font.bold, fontSize: 18, color: '#fff' }}>{c.title}</Text>
              <Text accessibilityLiveRegion="polite" numberOfLines={1} style={{ ...font.regular, fontSize: 13, color: '#ffffff8f', marginTop: 1, fontVariant: ['tabular-nums'] }}>{status}</Text>
            </View>
            <View style={{ opacity: over ? 0 : 1 }} pointerEvents={over ? 'none' : 'auto'}><TopBtn icon="person-add" label={t.clAddToCall} onPress={() => setAdding(true)} dim={c.phase !== 'in'} /></View>
          </View>
          <View style={{ flex: 1, marginHorizontal: 16, marginVertical: 18 }} onLayout={e => { const { width: w, height: h } = e.nativeEvent.layout; if (Math.abs(w - area.w) > 1 || Math.abs(h - area.h) > 1) setArea({ w, h }); }}>
            <ScrollView contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', gap, justifyContent: 'center', alignContent: 'center', minHeight: area.h }} showsVerticalScrollIndicator={false}>
              {tiles.map(x => (
                <Tile key={x.id} name={x.name} photo={avatarSource(x.id, x.avatarAt)} muted={x.muted} ringing={x.ringing}
                  talking={!over && !x.ringing && c.talking.includes(x.id) && !(x.id === meId && c.muted)} w={tileW} h={tileH} />
              ))}
            </ScrollView>
          </View>
          {more && (
            <View style={{ marginHorizontal: 19, marginBottom: 10, borderRadius: 20, backgroundColor: '#1f1f1f', overflow: 'hidden' }}>
              <Pressable onPress={() => { setMore(false); minimizeGroupCall(true); toChat(); }} accessibilityRole="button"
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, height: 54, backgroundColor: pressed ? '#2a2a2a' : 'transparent' })}>
                <Icon name="message" size={22} color="#fff" strokeWidth={1.9} />
                <Text style={{ ...font.regular, fontSize: 17, color: '#fff' }}>{t.clMessage}</Text>
              </Pressable>
            </View>
          )}
          <View pointerEvents={over ? 'none' : 'auto'} style={{ marginHorizontal: 19, borderRadius: 36, backgroundColor: '#1f1f1f', paddingVertical: 16, paddingHorizontal: 6, opacity: over ? 0.45 : 1, flexDirection: 'row' }}>
            <RoundBtn icon="more" label={t.clMore} size={58} onPress={() => setMore(m => !m)} on={more} />
            <RoundBtn icon="speaker" label={t.clSpeaker} size={58} onPress={toggleGroupSpeaker} on={c.speaker} />
            <RoundBtn icon="mic-slash" size={58} label={c.muted ? t.clUnmute : t.clMute} onPress={toggleGroupMute} on={c.muted} />
            <RoundBtn icon="call-end" label={t.clLeave} size={58} onPress={leaveGroupCall} color={RED} iconSize={32} />
          </View>
        </View>
        {adding && <AddSheet onClose={() => setAdding(false)} />}
      </View>
    </Modal>
  );
}
