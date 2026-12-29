// Status, the rest of WhatsApp's (TAM-10), kept apart from Status.tsx so that screen stays readable:
//  - Status privacy: "My contacts", "My contacts except…", "Only share with…", with the people picker;
//  - muting a person's updates (they move to "Muted updates"; they are not told);
//  - a voice status: recorded on the text-status screen, played on its colour in the viewer;
//  - forwarding or sharing one of my statuses.
// Server: server/routes/status.ts (privacy, mute, voice, forward).

import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Modal, Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus, useAudioRecorder, useAudioRecorderState } from 'expo-audio';
import { initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * The phone's own safe area, for a full-screen window opened from a tab (status composer, viewer, their panels). Inside a
 * tab the safe area counts the floating tab bar too (49 points more at the foot), which these windows cover: the caption
 * box and the reply bar sat that far above the bottom. The window's own, measured at start, is what they need.
 */
export function useScreenInsets() {
  const inTab = useSafeAreaInsets();
  const w = initialWindowMetrics?.insets;
  return w ? { ...inTab, top: w.top, bottom: w.bottom } : inTab;
}
import { Text, TextInput } from './Text';
import { api, apiForm, avatarSource, sessionHeaders, type Chat } from './api';
import { API_URL } from './config';
import { toast } from './feedback';
import { alignStart, iso, t } from './i18n';
import { FORWARD, Icon, type IconName } from './icons';
import { Avatar, Muted, Sheet, Txt } from './ui';
import { NATIVE_DRIVER, font, space, usePalette } from './theme';

// ---- status privacy -------------------------------------------------------------------------------------------------

type Mode = 'audience' | 'except' | 'only';
export interface PrivPerson { id: number; name: string; avatarAt: string | null }
interface Privacy { mode: Mode; except: PrivPerson[]; only: PrivPerson[] }

/** WhatsApp's "Status privacy": who sees my next status updates. Full screen, as the app's other settings pages. */
export function StatusPrivacy({ onClose }: { onClose: () => void }) {
  const p = usePalette();
  const inset = useScreenInsets();
  const [priv, setPriv] = useState<Privacy | null>(null);
  const [picking, setPicking] = useState<null | 'except' | 'only'>(null);
  useEffect(() => { api<Privacy>('/status/privacy').then(setPriv).catch(() => setPriv({ mode: 'audience', except: [], only: [] })); }, []);
  async function save(next: Privacy, sent: { mode: Mode; except?: number[]; only?: number[] }) {
    const was = priv;
    setPriv(next);
    try { await api('/status/privacy', { method: 'PUT', body: sent }); }
    catch { setPriv(was); toast(t.failed); }
  }
  const rows: Array<[Mode, string, string | null]> = [
    ['audience', t.stPrivAll, null],
    ['except', t.stPrivExcept, priv?.except.length ? t.stExcluded.replace('{n}', String(priv.except.length)) : null],
    ['only', t.stPrivOnly, priv?.only.length ? t.stIncluded.replace('{n}', String(priv.only.length)) : null],
  ];
  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={() => (picking ? setPicking(null) : onClose())}>
      <View style={{ flex: 1, backgroundColor: p.inset, paddingTop: inset.top }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 50, paddingHorizontal: space.sm }}>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t.back} hitSlop={8} style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="arrow-back" size={22} color={p.ink} />
          </Pressable>
          <Txt weight="bold" accessibilityRole="header" style={{ flex: 1, fontSize: 18 }}>{t.stPrivacy}</Txt>
        </View>
        <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.sm }}>
          <Muted style={{ fontSize: 14, paddingHorizontal: space.sm }}>{t.stPrivWho}</Muted>
          {priv === null ? <ActivityIndicator color={p.green} style={{ marginTop: space.lg }} /> : (
            <View style={{ backgroundColor: p.card, borderRadius: 14, overflow: 'hidden' }}>
              {rows.map(([mode, label, sub], i) => (
                <Pressable key={mode} accessibilityRole="radio" accessibilityState={{ checked: priv.mode === mode }}
                  onPress={() => {
                    if (mode === 'audience') { void save({ ...priv, mode }, { mode }); return; }
                    setPicking(mode);
                  }}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, paddingHorizontal: space.lg,
                    backgroundColor: pressed ? p.pressed : 'transparent', borderTopWidth: i ? StyleSheet.hairlineWidth : 0, borderTopColor: p.line })}>
                  <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: priv.mode === mode ? p.green : p.muted, alignItems: 'center', justifyContent: 'center' }}>
                    {priv.mode === mode && <View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: p.green }} />}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Txt style={{ fontSize: 17 }}>{label}</Txt>
                    {!!sub && <Muted style={{ fontSize: 13.5 }}>{sub}</Muted>}
                  </View>
                  {mode !== 'audience' && <Icon name="chevron" size={16} color={p.muted} rotate={FORWARD} />}
                </Pressable>
              ))}
            </View>
          )}
          <Muted style={{ fontSize: 13, lineHeight: 18, paddingHorizontal: space.sm, paddingTop: space.xs }}>{t.stPrivNote}</Muted>
        </ScrollView>
      </View>
      {picking && priv && (
        <PeoplePicker title={picking === 'except' ? t.stHideFrom : t.stShareOnlyWith} chosen={priv[picking]} onCancel={() => setPicking(null)}
          onDone={people => {
            const list = picking;
            setPicking(null);
            void save({ ...priv, mode: list, [list]: people }, { mode: list, [list]: people.map(x => x.id) });
          }} />
      )}
    </Modal>
  );
}

/** The people I could share a status with (the people Tamtim knows I know), a search box, and a tick each. */
export function PeoplePicker({ title, chosen, onCancel, onDone }: { title: string; chosen: PrivPerson[]; onCancel: () => void; onDone: (people: PrivPerson[]) => void }) {
  const p = usePalette();
  const inset = useScreenInsets();
  const [people, setPeople] = useState<PrivPerson[] | null>(null);
  const [picked, setPicked] = useState<Map<number, PrivPerson>>(() => new Map(chosen.map(x => [x.id, x])));
  const [q, setQ] = useState('');
  useEffect(() => {
    api<Array<{ id: number; name: string; avatarAt?: string | null }>>('/people')
      .then(rows => {
        const seen = new Set<number>();
        const list = [...chosen, ...rows.map(r => ({ id: r.id, name: r.name, avatarAt: r.avatarAt ?? null }))].filter(x => !seen.has(x.id) && !!seen.add(x.id));
        setPeople(list.sort((a, b) => a.name.localeCompare(b.name)));
      })
      .catch(() => setPeople(chosen));
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => (people ?? []).filter(x => !q.trim() || x.name.toLowerCase().includes(q.trim().toLowerCase())), [people, q]);
  const toggle = (x: PrivPerson) => setPicked(m => { const n = new Map(m); if (n.has(x.id)) n.delete(x.id); else n.set(x.id, x); return n; });
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: p.inset, paddingTop: inset.top }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 50, paddingHorizontal: space.md }}>
        <Pressable onPress={onCancel} accessibilityRole="button" hitSlop={8}><Txt style={{ fontSize: 17, color: p.green }}>{t.cancel}</Txt></Pressable>
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Txt weight="bold" style={{ fontSize: 17 }}>{title}</Txt>
          <Muted style={{ fontSize: 13 }}>{t.stSelected.replace('{n}', String(picked.size))}</Muted>
        </View>
        <Pressable onPress={() => onDone([...picked.values()])} accessibilityRole="button" hitSlop={8}><Txt weight="bold" style={{ fontSize: 17, color: p.green }}>{t.done}</Txt></Pressable>
      </View>
      <View style={{ marginHorizontal: space.lg, marginVertical: space.sm, height: 38, borderRadius: 10, backgroundColor: p.fill, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10 }}>
        <Icon name="search" size={16} color={p.muted} />
        <TextInput value={q} onChangeText={setQ} placeholder={t.stSearch} placeholderTextColor={p.muted} accessibilityLabel={t.stSearch}
          style={[{ flex: 1, height: 38, paddingVertical: 0, color: p.ink, fontSize: 16 }, alignStart()]} />
      </View>
      {people === null ? <ActivityIndicator color={p.green} style={{ marginTop: space.xl }} /> : (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: inset.bottom + space.xl }}>
          {shown.map(x => (
            <Pressable key={x.id} onPress={() => toggle(x)} accessibilityRole="checkbox" accessibilityState={{ checked: picked.has(x.id) }} accessibilityLabel={x.name}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 62, paddingHorizontal: space.lg, backgroundColor: pressed ? p.pressed : 'transparent' })}>
              <Avatar name={x.name} size={42} photo={avatarSource(x.id, x.avatarAt)} />
              <Txt numberOfLines={1} style={{ flex: 1, fontSize: 17 }}>{iso(x.name)}</Txt>
              <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: picked.has(x.id) ? p.green : p.muted, backgroundColor: picked.has(x.id) ? p.green : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                {picked.has(x.id) && <Icon name="check" size={14} color="#fff" strokeWidth={3} />}
              </View>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

// ---- muting a person's updates --------------------------------------------------------------------------------------

/** Long press on someone in Updates: mute (or unmute) their status updates, as WhatsApp asks. */
export function MuteSheet({ person, onClose, onChanged }: { person: { id: number; name: string; muted: boolean } | null; onClose: () => void; onChanged: () => void }) {
  const p = usePalette();
  const [busy, setBusy] = useState(false);
  if (!person) return null;
  const name = iso(person.name);
  async function go() {
    if (!person || busy) return;
    setBusy(true);
    try { await api('/status/mute', { body: { userId: person.id, muted: !person.muted } }); onChanged(); onClose(); }
    catch { toast(t.failed); } finally { setBusy(false); }
  }
  return (
    <Sheet open onClose={onClose} title={person.muted ? t.stUnmuteTitle.replace('{name}', name) : t.stMuteTitle.replace('{name}', name)}>
      {!person.muted && <Muted style={{ fontSize: 14.5, lineHeight: 20, paddingHorizontal: space.sm, paddingBottom: space.md }}>{t.stMuteBody.replace('{name}', name)}</Muted>}
      <Pressable onPress={() => { void go(); }} disabled={busy} accessibilityRole="button"
        style={({ pressed }) => ({ height: 50, borderRadius: 25, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.85 : 1 })}>
        {busy ? <ActivityIndicator color={p.onBrand} /> : <Text style={{ ...font.bold, fontSize: 16.5, color: p.onBrand }}>{person.muted ? t.stUnmute : t.stMute}</Text>}
      </Pressable>
    </Sheet>
  );
}

// ---- voice status ---------------------------------------------------------------------------------------------------

const VOICE_MAX_MS = 60_000;
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

/**
 * On the text-status screen, with nothing typed: the mic records a voice status (up to a minute, as WhatsApp's), then
 * it can be played back, recorded again or sent. It is posted on the screen's colour, to the chosen audience.
 */
export function VoiceStatusRecorder({ bg, audience, mentions, onPosted, onCancel }: { /** The people it @mentions. */ mentions?: number[]; /** The colour's name (the server keeps the name). */ bg: string; audience: string; onPosted: () => void; onCancel: () => void }) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const state = useAudioRecorderState(recorder, 200);
  const [take, setTake] = useState<null | { uri: string; ms: number }>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  async function start() {
    try {
      const had = await AudioModule.getRecordingPermissionsAsync();
      if (!had.granted && !(await AudioModule.requestRecordingPermissionsAsync()).granted) { toast(t.micDenied); onCancel(); return; }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      started.current = true;
    } catch { toast(t.micDenied); onCancel(); }
  }
  useEffect(() => { void start(); return () => { if (started.current) void recorder.stop().catch(() => {}); }; }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  async function stop() {
    if (!state.isRecording) return;
    const ms = Math.min(VOICE_MAX_MS, Math.round(state.durationMillis));
    await recorder.stop();
    started.current = false;
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    if (recorder.uri && ms >= 700) setTake({ uri: recorder.uri, ms }); else { toast(t.stVoiceShort); onCancel(); }
  }
  // A minute is the most a voice status holds: recording stops there by itself.
  useEffect(() => { if (state.isRecording && state.durationMillis >= VOICE_MAX_MS) void stop(); }, [state.durationMillis]);   // eslint-disable-line react-hooks/exhaustive-deps
  async function send() {
    if (!take || busy) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('audio', { uri: take.uri, name: 'status.m4a', type: 'audio/m4a' } as unknown as Blob);
      form.append('duration_ms', String(take.ms));
      form.append('bg', bg);
      form.append('audience', audience);
      if (mentions?.length) form.append('mentions', JSON.stringify(mentions));
      await apiForm('/status/voice', form);
      onPosted();
    } catch { toast(t.failed); } finally { setBusy(false); }
  }
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.lg }}>
      <Pulse on={!take && state.isRecording}><Icon name="mic-fill" size={46} color="#fff" /></Pulse>
      <Text accessibilityLiveRegion="polite" style={{ ...font.bold, fontSize: 30, color: '#fff', fontVariant: ['tabular-nums'] }}>
        {clock(take ? take.ms : state.durationMillis)}
      </Text>
      <Text style={{ ...font.regular, fontSize: 14.5, color: '#ffffffcc' }}>{take ? t.stVoice : `${t.recording} · ${t.stVoiceMax}`}</Text>
      {take ? <TakePlayer uri={take.uri} /> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xl, marginTop: space.md }}>
        <RoundBtn icon="trash" label={t.deleteWord} onPress={onCancel} />
        {take
          ? <RoundBtn icon="send" label={t.send} onPress={() => { void send(); }} big busy={busy} />
          : <RoundBtn icon="stop" label={t.stop} onPress={() => { void stop(); }} big />}
      </View>
    </View>
  );
}
function TakePlayer({ uri }: { uri: string }) {
  const player = useAudioPlayer(uri);
  const st = useAudioPlayerStatus(player);
  return <RoundBtn icon={st.playing ? 'pause' : 'play'} label={st.playing ? t.pause : t.play} onPress={() => { if (st.playing) player.pause(); else { if (st.didJustFinish || st.currentTime >= st.duration) player.seekTo(0); player.play(); } }} />;
}
function RoundBtn({ icon, label, onPress, big, busy }: { icon: IconName; label: string; onPress: () => void; big?: boolean; busy?: boolean }) {
  const size = big ? 66 : 52;
  return (
    <Pressable onPress={onPress} disabled={busy} accessibilityRole="button" accessibilityLabel={label} hitSlop={6}
      style={({ pressed }) => ({ width: size, height: size, borderRadius: size / 2, backgroundColor: big ? '#ffffff' : '#ffffff2e', alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
      {busy ? <ActivityIndicator color="#000" /> : <Icon name={icon} size={big ? 28 : 22} color={big ? '#111' : '#fff'} />}
    </Pressable>
  );
}

/** A soft ring breathing out from the mic while it records (or while a voice status plays). */
function Pulse({ on, children }: { on: boolean; children: React.ReactNode }) {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!on) { a.stopAnimation(); a.setValue(0); return; }
    const loop = Animated.loop(Animated.timing(a, { toValue: 1, duration: 1400, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE_DRIVER }));
    loop.start();
    return () => loop.stop();
  }, [on, a]);
  return (
    <View style={{ width: 150, height: 150, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ position: 'absolute', width: 120, height: 120, borderRadius: 60, backgroundColor: '#ffffff',
        opacity: a.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0] }), transform: [{ scale: a.interpolate({ inputRange: [0, 1], outputRange: [0.75, 1.25] }) }] }} />
      <View style={{ width: 104, height: 104, borderRadius: 52, backgroundColor: '#ffffff33', alignItems: 'center', justifyContent: 'center' }}>{children}</View>
    </View>
  );
}

/** A voice status in the viewer: its colour, the mic breathing, and the recording playing (paused with the status). */
export function VoiceStatusView({ id, bg, paused }: { id: number; bg: string; paused: boolean }) {
  const player = useAudioPlayer({ uri: `${API_URL}/api/status/${id}/media`, headers: sessionHeaders() ?? {} });
  useEffect(() => { void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {}); }, []);
  useEffect(() => { if (paused) player.pause(); else player.play(); }, [paused, player]);
  return (
    <View style={{ flex: 1, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Pulse on={!paused}><Icon name="mic-fill" size={46} color="#fff" /></Pulse>
    </View>
  );
}

// ---- forwarding and sharing my own status ---------------------------------------------------------------------------

/**
 * One of my statuses, from the viewer's ⋯: forward it into chats (up to five, as a message forward), or share it out of
 * the app (the photo, video or recording; words as text). A panel inside the viewer: a sheet cannot open over it.
 */
export function OwnStatusPanel({ status, onClose, onDelete }: { status: { id: number; kind: string; body: string | null }; onClose: () => void; onDelete: () => void }) {
  const p = usePalette();
  const inset = useScreenInsets();
  const [step, setStep] = useState<'menu' | 'forward'>('menu');
  const [chats, setChats] = useState<Chat[] | null>(null);
  const [pick, setPick] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (step !== 'forward' || chats) return;
    api<Chat[]>('/circles').then(rows => setChats(rows.filter(c => !c.archived && !c.encrypted && !c.request))).catch(() => setChats([]));
  }, [step, chats]);
  async function forward() {
    if (!pick.length || busy) return;
    setBusy(true);
    try { await api(`/status/${status.id}/forward`, { body: { circles: pick } }); toast(t.forwardSent); onClose(); }
    catch { toast(t.failed); } finally { setBusy(false); }
  }
  async function share() {
    try {
      if (status.kind === 'text') { await Share.share({ message: status.body ?? '' }); onClose(); return; }
      const { File, Paths } = await import('expo-file-system');
      const Sharing = await import('expo-sharing');
      const ext = status.kind === 'image' ? 'jpg' : status.kind === 'video' ? 'mp4' : 'm4a';
      const file = new File(Paths.cache, `status-share-${status.id}.${ext}`);
      if (!file.exists) await File.downloadFileAsync(`${API_URL}/api/status/${status.id}/media`, file, { headers: sessionHeaders() ?? {} });
      await Sharing.shareAsync(file.uri);
      onClose();
    } catch { toast(t.failed); }
  }
  const item = (icon: IconName, label: string, go: () => void, danger?: boolean) => (
    <Pressable key={label} onPress={go} accessibilityRole="button"
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 54, paddingHorizontal: space.lg, backgroundColor: pressed ? p.pressed : 'transparent' })}>
      <Icon name={icon} size={21} color={danger ? p.danger : p.ink} />
      <Txt style={{ fontSize: 17, color: danger ? p.danger : p.ink }}>{label}</Txt>
    </Pressable>
  );
  return (
    <View style={{ maxHeight: '70%', backgroundColor: p.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingBottom: Math.max(inset.bottom - space.md, space.lg) }}>
      <View style={{ alignSelf: 'center', width: 38, height: 5, borderRadius: 3, backgroundColor: p.muted + '40', marginTop: 9, marginBottom: space.sm }} />
      {step === 'menu' ? (
        <>
          {item('forward', t.stForward, () => setStep('forward'))}
          {item('arrow-out', t.stShare, () => { void share(); })}
          {item('trash', t.stDelete, onDelete, true)}
        </>
      ) : (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingBottom: space.sm }}>
            <Txt weight="bold" style={{ flex: 1, fontSize: 18 }}>{t.stForwardTo}</Txt>
            <Pressable onPress={() => { void forward(); }} disabled={!pick.length || busy} accessibilityRole="button" hitSlop={8}>
              {busy ? <ActivityIndicator color={p.green} /> : <Txt weight="bold" style={{ fontSize: 17, color: pick.length ? p.green : p.muted }}>{t.send}</Txt>}
            </Pressable>
          </View>
          {chats === null ? <ActivityIndicator color={p.green} style={{ margin: space.lg }} /> : (
            <ScrollView>
              {chats.map(c => {
                const on = pick.includes(c.id);
                return (
                  <Pressable key={c.id} onPress={() => setPick(cur => (on ? cur.filter(x => x !== c.id) : cur.length >= 5 ? cur : [...cur, c.id]))} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 58, paddingHorizontal: space.lg, backgroundColor: pressed ? p.pressed : 'transparent' })}>
                    <Avatar name={c.name} size={40} kind={c.kind} photo={c.kind === 'direct' && c.peerId ? avatarSource(c.peerId, c.peerAvatarAt ?? null) : undefined} />
                    <Txt numberOfLines={1} style={{ flex: 1, fontSize: 16.5 }}>{iso(c.name)}</Txt>
                    <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: on ? p.green : p.muted, backgroundColor: on ? p.green : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                      {on && <Icon name="check" size={14} color="#fff" strokeWidth={3} />}
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </>
      )}
    </View>
  );
}
