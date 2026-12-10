import { useEffect, useRef, useState } from 'react';
import { Alert, Animated, I18nManager, Linking, Platform, Pressable, Text, View } from 'react-native';
import { Icon, type IconName } from './icons';
import {
  AudioModule, RecordingPresets, setAudioModeAsync, useAudioPlayer, useAudioRecorder, useAudioRecorderState,
} from 'expo-audio';
import { useQuietStatus } from './audioStatus';
import { Storage } from 'expo-sqlite/kv-store';
import { sendVoice } from './api';
import { File, Paths } from 'expo-file-system';
import { bars } from '../../core/voice';
import { isAdts, joinAacMp4 } from '../../core/aac-join';
import { getE2ee } from './e2ee';
import { t } from './i18n';
import { toast } from './feedback';
import { useMotion } from './prefs';
import { elevation, font, space, text as type, usePalette, NATIVE_DRIVER } from './theme';

const mmss = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** The server refuses anything over five megabytes, which is about this long. */
const MAX_MS = 4 * 60_000;

/**
 * Carrying on after listening: listening needs the recording finished, so carrying on starts a new piece. Each finished
 * piece is copied out of the recorder's file (the next one may reuse it) into the cache; the pieces become one note by
 * joining their AAC frames (core/aac-join.ts: no re-encoding, works in encrypted chats since it happens here).
 */
function keepPiece(uri: string): string {
  const own = new File(Paths.cache, `voice-piece-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${uri.endsWith('.aac') ? 'aac' : 'm4a'}`);
  new File(uri).copy(own);
  return own.uri;
}
async function joinPieces(pieces: string[]): Promise<string> {
  if (pieces.length === 1) return pieces[0];
  const joined = joinAacMp4(await Promise.all(pieces.map(u => new File(u).bytes())));
  const out = new File(Paths.cache, `voice-joined-${Date.now()}.aac`);
  out.create(); out.write(joined);
  return out.uri;
}
const voiceMime = (uri: string): 'audio/mp4' | 'audio/aac' => (uri.endsWith('.aac') ? 'audio/aac' : 'audio/mp4');
const dropFiles = (uris: string[]) => { for (const u of uris) { try { const f = new File(u); if (f.exists) f.delete(); } catch { /* gone */ } } };

/**
 * Playback, the app's normal audio mode: plays with the ringer switch on silent, and KEEPS PLAYING with the screen locked
 * or the app in the background (the build allows background audio). Set at start-up and again after every recording.
 */
export function playbackMode() {
  return setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' }).catch(() => {});
}

// ---- a recording kept for later -------------------------------------------------------------------------------------
// Leaving the chat while recording (or with a recording not yet sent) keeps it: the file is moved out of the cache and
// offered again the next time this chat is opened, to listen to and send or delete (the web's voice drafts).
export interface VoiceDraft { uri: string; ms: number; wave: number[] }
const draftKey = (circleId: number) => `tamtim_voice_draft_${circleId}`;
export function readVoiceDraft(circleId: number): VoiceDraft | null {
  try {
    const d = JSON.parse(Storage.getItemSync(draftKey(circleId)) ?? 'null') as VoiceDraft | null;
    return d && d.uri && new File(d.uri).exists ? d : null;
  } catch { return null; }
}
function keepDraft(circleId: number, uri: string, ms: number, wave: number[]) {
  try {
    const kept = new File(Paths.document, `voice-draft-${circleId}.${uri.endsWith('.aac') ? 'aac' : 'm4a'}`);
    for (const x of ['m4a', 'aac']) { const old = new File(Paths.document, `voice-draft-${circleId}.${x}`); if (old.exists && old.uri !== uri) old.delete(); }
    new File(uri).copy(kept);
    Storage.setItemSync(draftKey(circleId), JSON.stringify({ uri: kept.uri, ms, wave }));
  } catch (e) { console.warn('[voice] draft not kept', (e as Error)?.message); }
}
function dropDraft(circleId: number) {
  try {
    const d = JSON.parse(Storage.getItemSync(draftKey(circleId)) ?? 'null') as VoiceDraft | null;
    if (d?.uri) { const f = new File(d.uri); if (f.exists) f.delete(); }
    Storage.removeItemSync(draftKey(circleId));
  } catch { /* nothing kept */ }
}

type Phase = 'recording' | 'paused' | 'review';

/**
 * Recording a voice note: tap the mic to start (not hold-to-talk: holding is fine for ten seconds and miserable for a
 * grandmother telling a story). While recording: delete, a breathing red dot with the timer and the live waveform, Pause,
 * and Send. Paused: carry on recording, or Listen first (which ends the recording and plays it back with its waveform),
 * then Send, Delete, or carry on recording after it (the pieces are joined into one note). A recording not sent when the chat is left is kept and offered again here (`draft`).
 */
// holding: the mic is still being held (hold to record): the bar shows only the timer, the wave and the hints, and the
// held finger decides through `end` (let go = send, slide = cancel). Not holding: the bar's own buttons, as after a tap.
export function Recorder({ circleId, onSent, onCancel, enc = false, draft, holding = false, end }:
  { circleId: number; onSent: () => void; onCancel: () => void; enc?: boolean; draft?: VoiceDraft | null; holding?: boolean; end?: { kind: 'send' | 'cancel'; n: number } | null }) {
  const p = usePalette();
  // Leaving the chat mid-recording. Declared before the recorder: clean-ups run in order, and the recorder's own one
  // releases it, after which it can no longer be stopped (Android: "cannot be cast to AudioRecorder") and nothing is kept.
  const onLeave = useRef<() => void>(() => {});
  useEffect(() => () => onLeave.current(), []);
  // Metering on: the loudness, ten times a second, becomes the note's waveform (live here, and sent with it as on the web).
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true }, undefined);
  const state = useAudioRecorderState(recorder, 100);
  const [phase, setPhaseState] = useState<Phase>(draft ? 'review' : 'recording');
  const phaseRef = useRef<Phase>(phase);
  const setPhase = (x: Phase) => { phaseRef.current = x; setPhaseState(x); };
  const samples = useRef<number[]>(draft?.wave ?? []);
  const [live, setLive] = useState<number[]>(draft?.wave.slice(-40) ?? []);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ uri: string; ms: number } | null>(draft ? { uri: draft.uri, ms: draft.ms } : null);
  const msRef = useRef(draft?.ms ?? 0);
  // Pieces already finished (listened to, then carried on), and how long they are together: the recorder's own clock
  // starts again from nought with each piece.
  const pieces = useRef<string[]>([]);
  const base = useRef(0);
  const doneRef = useRef(done); doneRef.current = done;
  // Time actually recorded, by the clock: from each start or resume to each pause.
  const clock = useRef<{ acc: number; since: number | null }>({ acc: 0, since: null });
  const sent = useRef(false);
  // Starting takes a moment (the permission, the audio mode, preparing the file: two or three seconds on a slow Android).
  // A finger lifted before then must wait for it, or the stop comes first, an empty file is sent, and the recording that
  // starts afterwards runs on with nothing showing it.
  const started = useRef<Promise<void>>(Promise.resolve());
  const isStarted = useRef(true);

  useEffect(() => {
    if (!state.isRecording || state.metering === undefined) return;
    const v = Math.max(0, Math.min(100, ((state.metering + 60) / 60) * 100));   // dBFS (-60 quiet … 0 loud) to 0-100
    samples.current.push(v);
    setLive(cur => [...cur.slice(-39), v]);
  }, [state.durationMillis]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (phase !== 'review' && state.durationMillis) msRef.current = base.current + state.durationMillis;
  const elapsed = done ? done.ms : msRef.current;

  // The red dot breathes while recording, so it is obvious the microphone is live (and stops when paused).
  const blink = useRef(new Animated.Value(1)).current;
  const moving = useMotion();
  useEffect(() => {
    if (phase !== 'recording' || !moving) { blink.setValue(1); return; }   // paused, or animations off: a steady red dot
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(blink, { toValue: 0.25, duration: 600, useNativeDriver: NATIVE_DRIVER }),
      Animated.timing(blink, { toValue: 1, duration: 600, useNativeDriver: NATIVE_DRIVER }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [blink, phase, moving]);

  useEffect(() => {
    let alive = true;
    // A kept draft opens ready to listen to: nothing is recorded unless it is carried on.
    if (!draft) {
    isStarted.current = false;
    started.current = (async () => {
      // Checked before asked: on Android the request alone takes about four seconds even when the answer is already yes.
      const had = await AudioModule.getRecordingPermissionsAsync();
      const granted = had.granted ? had : await AudioModule.requestRecordingPermissionsAsync();
      if (!granted.granted) {
        // iOS asks only once; after a "Don't allow" the only way back is the app's page in Settings.
        Alert.alert(t.micOffTitle, t.micOffBody, [
          { text: t.cancel, style: 'cancel' },
          { text: t.openSettings, onPress: () => { void Linking.openSettings(); } },
        ]);
        onCancel(); return;
      }
      if (!alive) return;
      await startPiece();
    })().catch(() => onCancel()).finally(() => { isStarted.current = true; });
    }
    // Leaving the chat with a recording that was not sent or deleted: keep it for next time. Stopped at once, while the
    // recorder still exists; only one still starting is waited for.
    onLeave.current = () => {
      alive = false;
      if (sent.current) return;
      const fin = doneRef.current, wave0 = bars(samples.current, 48);
      // Listened to: already stopped. A draft opened and left as it was is already kept (copying it onto itself would delete it).
      if (fin) { if (fin.ms >= 1000 && fin.uri !== draft?.uri) keepDraft(circleId, fin.uri, fin.ms, wave0); void playbackMode(); return; }
      const now = isStarted.current;
      const uri = now ? recorder.uri : null, ms = now ? lengthNow() : msRef.current, wave = bars(samples.current, 48);
      const before = pieces.current;
      (now ? recorder.stop() : started.current.then(() => recorder.stop()))
        .then(async () => {
          const u = uri ?? recorder.uri;
          if (!u || ms < 1000) return;
          // Carried on after listening: the earlier pieces and this one are kept as one.
          keepDraft(circleId, before.length ? await joinPieces([...before, keepPiece(u)]) : u, ms, wave);
        })
        .catch(e => console.warn('[voice] draft not kept', (e as Error)?.message)).finally(() => { void playbackMode(); });
    };
    return () => { alive = false; };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  // A clip that runs past the server's size limit is sent rather than lost.
  useEffect(() => { if (phase === 'recording' && elapsed >= MAX_MS && !busy) void finish(); }, [elapsed]);   // eslint-disable-line react-hooks/exhaustive-deps

  // The length to send, read just before it stops: by the clock, never less than the recorder's own. Both the polled
  // timer and the recorder's count run behind (a 6.6 s note was labelled 0:05 on Android, a 2.9 s one 0:01 on iPhone).
  const lengthNow = () => {
    msRef.current = Math.max(msRef.current, base.current + Math.round((recorder.currentTime || 0) * 1000), Math.round(held()));
    clock.current = { acc: msRef.current, since: null };
    return msRef.current;
  };
  const held = () => { const c = clock.current; return c.acc + (c.since === null ? 0 : Date.now() - c.since); };
  // A draft's own waveform, until more is recorded after it; then the shape of everything (draft bars and the new loudness).
  const waveNow = () => (draft?.wave?.length && base.current === 0 ? draft.wave : bars(samples.current, 48));
  /** Starts recording a piece: the first, or the next one after listening. */
  async function startPiece() {
    // Without this a recording on iOS is silent, or plays through the earpiece afterwards.
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' });
    await recorder.prepareToRecordAsync();
    recorder.record(); clock.current = { acc: base.current, since: Date.now() };
  }
  /** Listened, and there is more to say: what was recorded stays, and recording goes on from there. */
  async function carryOn() {
    if (!done || busy) return;
    setBusy(true);
    try {
      const had = await AudioModule.getRecordingPermissionsAsync();
      if (!had.granted && !(await AudioModule.requestRecordingPermissionsAsync()).granted) return;
      // The listened-to note is the first piece (a kept draft too, joined or not); a joined file of earlier pieces
      // replaces them, as it already holds them all.
      const prev = done.uri;
      if (!pieces.current.includes(prev)) { dropFiles(pieces.current); pieces.current = [keepPiece(prev)]; }   // copied: the recorder may write its next piece over its last file
      base.current = done.ms; msRef.current = done.ms;
      setDone(null);
      setPhase('recording');
      await startPiece();
    } catch (e) {
      console.warn('[voice] carry on failed', (e as Error)?.message);
      toast(t.failed);
    } finally { setBusy(false); }
  }
  function pause() { try { recorder.pause(); clock.current = { acc: held(), since: null }; setPhase('paused'); } catch { /* not recording */ } }
  function resume() { try { recorder.record(); clock.current.since = Date.now(); setPhase('recording'); } catch { /* cannot resume */ } }
  /** Ends the recording (the file is complete only once stopped) and turns to listening. */
  async function listen() {
    if (done) { setPhase('review'); return; }
    setBusy(true);
    try {
      await started.current;
      const ms = lengthNow();
      await recorder.stop();
      if (!recorder.uri) { onCancel(); return; }
      // The whole note so far, every piece of it, is what is played back.
      if (pieces.current.length) pieces.current = [...pieces.current, keepPiece(recorder.uri)];
      setDone({ uri: pieces.current.length ? await joinPieces(pieces.current) : recorder.uri, ms });
      setPhase('review');
      await playbackMode();
    } finally { setBusy(false); }
  }

  async function finish() {
    if (busy) return;
    setBusy(true);
    try {
      let uri = done?.uri ?? null, ms = done?.ms ?? msRef.current;
      if (!uri) {
        await started.current; ms = lengthNow(); await recorder.stop(); uri = recorder.uri;
        if (uri && pieces.current.length) uri = await joinPieces([...pieces.current, keepPiece(uri)]);
      }
      if (!uri) { onCancel(); return; }
      // Let go almost at once: too short to be a message. Thrown away, with how it works (the web does the same).
      if (ms < 1000) { sent.current = true; dropDraft(circleId); toast(t.holdToRecord); onCancel(); return; }
      const wave = waveNow();
      if (enc) {
        // An encrypted chat: the recording is read and encrypted on this phone, its shape travels inside the message.
        const e2ee = getE2ee();
        if (!e2ee) throw new Error('not_ready');
        await e2ee.sendVoice(circleId, { bytes: await new File(uri).bytes(), mime: voiceMime(uri) }, ms, wave);
      } else {
        const blob = Platform.OS === 'web' ? await (await fetch(uri)).blob() : undefined;
        await sendVoice(circleId, uri, ms, blob, wave, voiceMime(uri));
      }
      sent.current = true;
      dropDraft(circleId);
      dropFiles(pieces.current); pieces.current = [];
      onSent();
    } catch (e) {
      const code = (e as { code?: string })?.code ?? (e as Error)?.message;
      console.warn('[voice] send failed:', code);
      // invalid_audio: the server refused the file (empty, too large, or a type it does not take); the server log says which.
      Alert.alert(code === 'invalid_audio' ? t.voiceEmptyTitle : t.failed, code === 'invalid_audio' ? t.voiceEmptyBody : undefined);
    } finally {
      setBusy(false);
      await playbackMode();
    }
  }

  async function discard() {
    sent.current = true;   // nothing to keep
    try { if (!done) { await started.current; await recorder.stop(); } } catch { /* nothing recorded */ }
    dropDraft(circleId);
    dropFiles(pieces.current); pieces.current = [];
    await playbackMode();
    onCancel();
  }

  const round = (icon: IconName, label: string, onPress: () => void, tone: 'ghost' | 'brand' | 'danger' = 'ghost') => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={busy} hitSlop={4}
      style={({ pressed }) => [{ width: tone === 'brand' ? 48 : 44, height: tone === 'brand' ? 48 : 44, borderRadius: 24, alignItems: 'center', justifyContent: 'center',
        backgroundColor: tone === 'brand' ? p.brand : tone === 'danger' ? 'transparent' : p.greenSoft }, (pressed || busy) && { opacity: 0.7 }]}>
      <Icon name={icon} size={tone === 'brand' ? 20 : 21} color={tone === 'brand' ? p.onBrand : tone === 'danger' ? p.danger : p.green} />
    </Pressable>
  );

  // Only an end given while this recording runs counts: the one left from an earlier held recording (still in the
  // parent's state) ended every later tap-to-record the moment it began, and it was dropped as too short (T28).
  const endAtStart = useRef(end?.n);
  useEffect(() => { if (end && end.n !== endAtStart.current) { if (end.kind === 'send') void finish(); else void discard(); } }, [end?.n]);   // eslint-disable-line react-hooks/exhaustive-deps

  return (
    // The same floating white pill as the message box, so recording reads as "the box, now listening".
    <View style={[{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: 6, minHeight: 52, borderRadius: 26, backgroundColor: p.card }, elevation(p, 2)]}>
      {/* Throwing it away is as easy to reach as sending it: a voice note is often a false start. */}
      {!holding && round('trash', t.deleteRec, () => { void discard(); }, 'danger')}

      {phase === 'review' && done ? (
        <Review uri={done.uri} ms={done.ms} wave={waveNow()} />
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flex: 1 }}>
          {/* The red dot and the time on a soft red chip: the microphone is live. */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 30, paddingHorizontal: 10, borderRadius: 15, backgroundColor: phase === 'paused' ? p.paper : p.dangerSoft }}>
            <Animated.View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: phase === 'paused' ? p.muted : p.danger, opacity: blink }} />
            <Text style={{ fontSize: type.body, ...font.bold, color: phase === 'paused' ? p.muted : p.danger, fontVariant: ['tabular-nums'] }}>{mmss(elapsed)}</Text>
          </View>
          {/* The voice as it is being recorded, newest on the end. */}
          <View style={{ flex: 1, height: 26, flexDirection: 'row', alignItems: 'center', gap: 2, overflow: 'hidden' }} accessibilityLabel={t.recording}>
            {live.length === 0 ? <Text style={{ fontSize: type.small, ...font.regular, color: p.muted }}>{t.recording}</Text>
              : live.map((v, i) => <View key={i} style={{ width: 3, height: `${Math.max(12, v)}%`, borderRadius: 2, backgroundColor: phase === 'paused' ? p.muted : p.danger, opacity: 0.55 + 0.45 * (i / live.length) }} />)}
          </View>
        </View>
      )}

      {holding ? (
        <View style={{ alignItems: 'flex-end', gap: 2 }} accessibilityLiveRegion="polite">
          <Text style={{ fontSize: type.small, ...font.medium, color: p.muted }}>{I18nManager.isRTL ? '›' : '‹'} {t.slideToCancel}</Text>
          <Text style={{ fontSize: type.small, ...font.regular, color: p.muted }}>▲ {t.slideUpToLock}</Text>
        </View>
      ) : <>
        {phase === 'recording' && round('pause', t.pauseRec, pause)}
        {phase === 'paused' && round('mic', t.resumeRec, resume)}
        {phase === 'paused' && round('play', t.listenRec, () => { void listen(); })}
        {/* Listened to it and there is more to say: carry on recording after what is there (the web can; now the phone too). */}
        {phase === 'review' && round('mic', t.resumeRec, () => { void carryOn(); })}
        {round('send', t.sendVoiceRec, () => { void finish(); }, 'brand')}
      </>}
    </View>
  );
}

/** Listening before sending: play / pause, the waveform filling as it plays, and the time. */
function Review({ uri, ms, wave }: { uri: string; ms: number; wave: number[] }) {
  const p = usePalette();
  const player = useAudioPlayer({ uri });
  const st = useQuietStatus(player);
  const dur = (st.duration || ms / 1000) || 1;
  const frac = Math.min(1, (st.currentTime || 0) / dur);
  const shape = wave.length ? wave : new Array(32).fill(20);
  return (
    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
      <Pressable onPress={() => { if (st.playing) player.pause(); else { if (st.didJustFinish || frac >= 0.999) player.seekTo(0); player.play(); } }}
        accessibilityRole="button" accessibilityLabel={st.playing ? t.pause : t.play}
        style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={st.playing ? 'pause' : 'play'} size={16} color={p.green} />
      </Pressable>
      <View style={{ flex: 1, height: 26, flexDirection: 'row', alignItems: 'center', gap: 2, overflow: 'hidden' }}>
        {shape.slice(0, 40).map((v, i, a) => (
          <View key={i} style={{ flex: 1, height: `${Math.max(12, v)}%`, borderRadius: 2, backgroundColor: i / a.length <= frac ? p.green : `${p.green}40` }} />
        ))}
      </View>
      <Text style={{ fontSize: type.small, ...font.medium, color: p.muted, fontVariant: ['tabular-nums'] }}>{mmss(st.playing ? (st.currentTime || 0) * 1000 : ms)}</Text>
    </View>
  );
}
