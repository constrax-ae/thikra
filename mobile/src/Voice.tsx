// A voice note, laid out exactly as the web's (web/src/VoiceUi.tsx VoiceMessage):
//
//   [ play ]  ▂▅▇▃●▆▂▅▇▃   [ 1× ]
//             🎙 0:12 · Show text          12:14 ✓✓
//
// - Smooth: while it plays, the played part and the dot are moved every frame (requestAnimationFrame), with the time
//   between the player's reports filled in by the shared smoothTime() — the web's way, so it glides rather than steps.
// - The real waveform (thin 3 px bars, the played part in the accent colour, the rest faint); tap or drag along it to move;
//   a dot rides the edge of the played part. In Arabic it runs, and fills, from the right.
// - Speed 1× / 1.5× / 2× (remembered on this phone); one note plays at a time; a listener's first play is reported once,
//   and the sender sees the mic turn the accent colour when everyone has listened.
// - A note from an encrypted chat is downloaded and decrypted on this phone before it plays.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { alignOwn } from './textDir';
import Reanimated, { useAnimatedStyle, useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { Animated, Easing, I18nManager, PanResponder, Pressable, View } from 'react-native';
import { Text } from './Text';
import { createAudioPlayer, type AudioPlayer, type AudioSource } from 'expo-audio';
import { useQuietStatus } from './audioStatus';
import { Storage } from 'expo-sqlite/kv-store';
import { bars as toBars, nextSpeed, nextVoiceNote } from '../../core/voice';
import { api, ApiError, mediaSource, transcribeVoice, type Msg } from './api';
import { askConfirm, toast } from './feedback';
import { decryptedUri } from './media';
import { t } from './i18n';
import { voiceNextOn } from './prefs';
import { Icon } from './icons';
import { dur, font, radius, space, NATIVE_DRIVER, type Palette } from './theme';

const clock = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const SPEED_KEY = 'tamtim_voice_speed';
const savedSpeed = () => { try { const v = Number(Storage.getItemSync(SPEED_KEY)); return v === 1.5 || v === 2 ? v : 1; } catch { return 1; } };
/** One voice at a time on this phone: starting a note pauses the one that was playing. */
let current: AudioPlayer | null = null;

// Playing on (the web's MED-02): each note on screen says how to start it, and the open chat says the order its messages
// are shown in. When a note ends, the message right after it plays if it is a voice note too (core nextVoiceNote).
const starters = new Map<number, () => void>();
/**
 * The note that is playing owns the lock screen's controls. On Android that is what keeps it playing with the screen
 * off (a media playback service; without it the system refused audio focus once locked, and every note after it stayed
 * silent); on the iPhone it shows the note on the lock screen. Handed on when the next note starts, cleared only when
 * none follows: cleared first, the service stopped, and Android does not let a locked phone start it again.
 */
function lockScreen(player: AudioPlayer, on: boolean, author?: string | null) {
  try {
    if (on) player.setActiveForLockScreen(true, { title: t.voice, artist: author ?? 'Tamtim' }, { showSeekForward: false, showSeekBackward: false });
    else player.clearLockScreenControls();
  } catch { /* not supported here: plays as before */ }
}
let order: ReadonlyArray<{ id: number; voice: boolean }> = [];
/** The open chat's messages, oldest first, as shown. */
export function setVoiceOrder(list: ReadonlyArray<{ id: number; voice: boolean }>) { order = list; }
function playAfter(endedId: number) {
  if (!voiceNextOn()) return;
  const next = nextVoiceNote(order, endedId);
  if (next !== null) starters.get(next)?.();
}

/** Where the sound comes from: the server for a readable chat, this phone's decrypted copy for an encrypted one. */
function useVoiceSource(msg: Msg): AudioSource | null {
  const att = msg.attachments?.[0];
  const [local, setLocal] = useState<string | null>(null);
  useEffect(() => {
    if (!att?.enc) return;
    let on = true;
    decryptedUri(att).then(u => { if (on) setLocal(u); }).catch(() => {});
    return () => { on = false; };
  }, [att?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (att?.enc) return local ? { uri: local } : null;
  return mediaSource(`/api/messages/${msg.id}/audio`);
}

/**
 * The note's player, made only once it is wanted (`source` given). Every voice note used to make its own as it was drawn,
 * which on Android is native work on the main thread: 0.2 to 0.8 s per note, so a chat with a few voice notes took two or
 * three seconds to open. WhatsApp loads a note when it is played; so does this.
 */
function useLazyPlayer(source: AudioSource | null): AudioPlayer | null {
  const [player, setPlayer] = useState<AudioPlayer | null>(null);
  const key = source ? JSON.stringify(source) : '';
  useEffect(() => {
    if (!key) { setPlayer(null); return; }
    const made = createAudioPlayer(source, { updateInterval: 100 });
    setPlayer(made);
    return () => { if (current === made) current = null; try { made.remove(); } catch { /* already gone */ } };
  }, [key]);   // eslint-disable-line react-hooks/exhaustive-deps
  return player;
}

export function VoiceNote({ msg, mine, p, meId, others, meta }: { msg: Msg; mine: boolean; p: Palette; meId: number; others: number; meta?: ReactNode }) {
  const source = useVoiceSource(msg);
  // No player until the note is first played (or dragged to a place): see useLazyPlayer.
  const [armed, setArmed] = useState(false);
  const player = useLazyPlayer(armed ? source : null);
  const st = useQuietStatus(player);
  // What was asked for before the player existed: play, and from where (seconds).
  const wanted = useRef<{ play: boolean; at: number | null }>({ play: false, at: null });
  const [speed, setSpeed] = useState(savedSpeed);
  const [showText, setShowText] = useState(false);
  // "Show as text" for a note that came without words (as the web's): sent alone to the speech service when asked,
  // after a one-time consent; the text stays on this phone, for this reader only.
  const txKey = `tamtim_tx_${msg.id}`;
  const [ownText, setOwnText] = useState<string | null>(() => { try { return Storage.getItemSync(txKey); } catch { return null; } });
  const [txBusy, setTxBusy] = useState(false);
  const words = msg.transcript?.trim() ? msg.transcript : ownText?.trim() ? ownText : null;
  const canTranscribe = !words && !msg.viewOnce && !msg.attachments?.[0]?.enc && !msg.encrypted && msg.id > 0;
  const transcribe = async () => {
    if (txBusy) return;
    let ok = false;
    try { ok = Storage.getItemSync('tamtim_tx_ok') === '1'; } catch { ok = false; }
    if (!ok) {
      if (!(await askConfirm({ title: t.priv.transcribe, body: t.priv.transcribeAsk, ok: t.priv.transcribeYes }))) return;
      try { Storage.setItemSync('tamtim_tx_ok', '1'); } catch { /* asked again next time */ }
    }
    setTxBusy(true);
    try {
      const text = (await transcribeVoice(msg.id)).trim();
      if (!text) { toast(t.priv.transcribeFail); return; }
      try { Storage.setItemSync(txKey, text); } catch { /* shown, not kept */ }
      setOwnText(text); setShowText(true);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      toast(code === 'transcribe_off' ? t.priv.transcribeOff : code === 'too_many_requests' ? t.priv.transcribeLimit : t.priv.transcribeFail);
    } finally { setTxBusy(false); }
  };
  const told = useRef(false);
  const rtl = I18nManager.isRTL;
  const total = (st.duration ? st.duration * 1000 : 0) || msg.audioMs || 0;
  const pos = (st.currentTime ?? 0) * 1000;

  // The accent colour on the played part, the button and the dot: the web's --voice-accent for each side.
  const accent = mine ? p.voiceAccent : p.green;
  const accentInk = mine ? p.voiceAccentInk : p.onBrand;
  const ink = mine ? p.mineInk : p.ink;
  const quiet = mine ? p.mineMuted : p.muted;

  // ---- progress, on the UI thread -----------------------------------------------------------------------------
  // The position is worked out on the phone's UI thread every frame, from the last known playback time, the moment it was
  // known and the speed (a clock that never waits for JavaScript, so a busy chat cannot make it stutter). The player's
  // own reports (ten a second) only correct it when it has drifted, so there are no visible jumps.
  const [w, setW] = useState(0);
  const width = useSharedValue(0);
  const prog = useSharedValue(0);      // 0..1, what is drawn
  const base = useSharedValue(0);      // seconds at the last sync
  const since = useSharedValue(-1);    // UI-clock ms of that sync (-1: take the next frame's)
  const rate = useSharedValue(1);
  const len = useSharedValue(0);       // seconds
  const playingSv = useSharedValue(false);
  const dragging = useRef(false);
  const draggingSv = useSharedValue(false);
  useEffect(() => { width.value = w; }, [w, width]);
  const frames = useFrameCallback(f => {
    'worklet';
    if (!playingSv.value || draggingSv.value || len.value <= 0) return;
    if (since.value < 0) since.value = f.timestamp;
    const t = base.value + ((f.timestamp - since.value) / 1000) * rate.value;
    prog.value = Math.min(1, Math.max(0, t / len.value));
  }, false);
  // Only while this note plays: a frame callback left on asks for every frame, for every voice note on screen, for
  // as long as the chat is open.
  useEffect(() => { frames.setActive(st.playing); }, [st.playing]);   // eslint-disable-line react-hooks/exhaustive-deps
  const sync = (seconds: number) => { base.value = seconds; since.value = -1; };
  useEffect(() => { len.value = (player?.duration || total / 1000) || 0; }, [st.duration, total]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { rate.value = speed; if (st.playing && player) sync(player.currentTime); }, [speed]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    playingSv.value = st.playing;
    if (st.playing) sync(st.currentTime ?? 0);
    else if (!dragging.current) prog.value = total ? Math.min(1, pos / total) : 0;
  }, [st.playing]);   // eslint-disable-line react-hooks/exhaustive-deps
  // A report from the player: corrects the clock only when it has drifted by more than a third of a second.
  useEffect(() => {
    if (!st.playing || dragging.current || !len.value) return;
    const shown = prog.value * len.value, real = st.currentTime ?? 0;
    if (Math.abs(shown - real) > 0.3) sync(real);
  }, [st.currentTime]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (st.didJustFinish && player) { player.seekTo(0); player.pause(); playingSv.value = false; prog.value = 0; sync(0); playAfter(msg.id); if (current === player) lockScreen(player, false); } }, [st.didJustFinish]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { player?.setPlaybackRate(speed); }, [speed, player]);
  // The player has just been made for a tap or a drag: do what was asked.
  useEffect(() => {
    if (!player) return;
    const w = wanted.current;
    wanted.current = { play: false, at: null };
    if (w.at !== null) { player.seekTo(w.at); sync(w.at); }
    if (w.play) toggle();
  }, [player]);   // eslint-disable-line react-hooks/exhaustive-deps
  // The ring round the button breathes in while it plays.
  const ring = useRef(new Animated.Value(0)).current;
  useEffect(() => { Animated.timing(ring, { toValue: st.playing ? 1 : 0, duration: dur.quick, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE_DRIVER }).start(); }, [st.playing, ring]);

  const playedBy = msg.playedBy ?? [];
  const played = mine ? others > 0 && playedBy.length >= others : playedBy.includes(meId);
  // How to start this note from outside (the one before it has just ended). Always the latest render's start.
  const startRef = useRef<() => void>(() => {});
  useEffect(() => { const id = msg.id; starters.set(id, () => startRef.current()); return () => { starters.delete(id); }; }, [msg.id]);
  function toggle() {
    if (!player) { wanted.current.play = true; setArmed(true); return; }
    if (st.playing) { player.pause(); return; }
    if (current && current !== player) { try { current.pause(); } catch { /* already gone */ } }
    current = player;
    player.setPlaybackRate(speed);
    lockScreen(player, true, msg.author);
    player.play();
    if (!mine && !played && !told.current && !msg.encrypted) { told.current = true; api(`/messages/${msg.id}/played`, { method: 'POST', body: {} }).catch(() => { told.current = false; }); }
  }
  startRef.current = () => { if (!st.playing) toggle(); };
  const cycle = () => { const next = nextSpeed(speed); setSpeed(next); player?.setPlaybackRate(next); try { Storage.setItemSync(SPEED_KEY, String(next)); } catch { /* not remembered */ } };

  // ---- seeking: tap or drag along the waveform -----------------------------------------------------------------
  const wRef = useRef(0); wRef.current = w;
  const totalRef = useRef(0); totalRef.current = total;
  const playerRef = useRef<AudioPlayer | null>(null); playerRef.current = player;
  const at = (x: number) => { const width = wRef.current || 1; const f = Math.max(0, Math.min(1, x / width)); return rtl ? 1 - f : f; };
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 4,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: e => { dragging.current = true; draggingSv.value = true; prog.value = at(e.nativeEvent.locationX); },
    onPanResponderMove: e => { prog.value = at(e.nativeEvent.locationX); },
    onPanResponderRelease: e => {
      const f = at(e.nativeEvent.locationX);
      dragging.current = false; draggingSv.value = false; prog.value = f;
      if (totalRef.current) { const sec = (f * totalRef.current) / 1000; if (playerRef.current) { playerRef.current.seekTo(sec); sync(sec); } else { wanted.current.at = sec; setArmed(true); } }
    },
    onPanResponderTerminate: () => { dragging.current = false; draggingSv.value = false; },
  }), []);   // eslint-disable-line react-hooks/exhaustive-deps

  // Layout is already mirrored in Arabic (I18nManager): 'row' runs right to left and 'start' is the right edge, so
  // the played part grows from the play button. Only the dot's translateX (a transform, never mirrored) and the touch
  // position (always measured from the left) are flipped by hand.
  // The real shape (the sender's phone measured it), as many 3 px bars as fit; older notes get a stable made-up one.
  const fit = Math.max(12, Math.floor(w / 5));
  const shape = useMemo(() => {
    const src = msg.waveform?.length ? msg.waveform : Array.from({ length: 40 }, (_, i) => 22 + Math.round(((Math.sin(msg.id * 12.9898 + i * 78.233) * 43758.5453) % 1 + 1) % 1 * 70));
    return toBars(src, Math.min(fit, src.length));
  }, [msg.id, msg.waveform, fit]);
  const row = (lit: boolean) => (
    <View style={{ width: w, height: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      {shape.map((h, i) => (
        <View key={i} style={{ width: 3, height: 36 * (Math.max(14, Math.min(100, h)) / 100), borderRadius: 2, backgroundColor: lit ? accent : ink, opacity: lit ? 1 : 0.34 }} />
      ))}
    </View>
  );
  const fillStyle = useAnimatedStyle(() => ({ width: prog.value * width.value }));
  const dotStyle = useAnimatedStyle(() => ({ transform: [{ translateX: (rtl ? -1 : 1) * prog.value * width.value }] }));
  // Built on each render (about forty small views): kept in a memo, the bars vanished on iPhone after the theme was
  // switched with the chat open, until the chat was opened again (T40).
  const quietRow = w > 0 ? row(false) : null;
  const litRow = w > 0 ? row(true) : null;
  const ready = !!source;
  const time = clock(st.playing || pos > 0 ? pos : total);

  return (
    <View style={{ minWidth: 248, maxWidth: 320 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <Pressable onPress={toggle} disabled={!ready} accessibilityRole="button" accessibilityLabel={st.playing ? t.pause : t.playVoice} hitSlop={4}
          style={({ pressed }) => ({ transform: [{ scale: pressed ? 0.9 : 1 }] })}>
          <Animated.View style={{ position: 'absolute', top: -5, left: -5, right: -5, bottom: -5, borderRadius: 27, backgroundColor: accent, opacity: ring.interpolate({ inputRange: [0, 1], outputRange: [0, 0.22] }) }} />
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: accent, alignItems: 'center', justifyContent: 'center', opacity: ready ? 1 : 0.5 }}>
            <Icon name={st.playing ? 'pause' : 'play'} size={20} color={accentInk} />
          </View>
        </Pressable>
        {/* The waveform: faint underneath, the accent copy on top clipped to the played part, the dot at its edge. */}
        <View style={{ flex: 1, height: 36 }} onLayout={e => setW(e.nativeEvent.layout.width)} {...pan.panHandlers}
          accessibilityRole="adjustable" accessibilityLabel={t.voice} accessibilityValue={{ min: 0, max: 100, now: total ? Math.round((pos / total) * 100) : 0 }}>
          {quietRow}
          {w > 0 && (
            <Reanimated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, bottom: 0, start: 0, overflow: 'hidden' }, fillStyle]}>
              <View style={{ position: 'absolute', top: 0, start: 0 }}>{litRow}</View>
            </Reanimated.View>
          )}
          {w > 0 && (
            <Reanimated.View pointerEvents="none" style={[{ position: 'absolute', top: 12, start: -6, width: 12, height: 12, borderRadius: 6, backgroundColor: accent,
              borderWidth: 2, borderColor: mine ? p.mine : p.other }, dotStyle]} />
          )}
        </View>
        <Pressable onPress={cycle} accessibilityRole="button" accessibilityLabel={`${t.playbackSpeed} ${speed}×`} hitSlop={8}
          style={({ pressed }) => ({ height: 28, minWidth: 44, paddingHorizontal: 8, borderRadius: radius.pill, backgroundColor: `${ink}1c`, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.95 : 1 }] })}>
          <Text style={{ fontSize: 12, ...font.medium, color: ink, fontVariant: ['tabular-nums'] }}>{speed}×</Text>
        </Pressable>
      </View>
      {/* Length (and whether it was listened to), the text, and the bubble's time and ticks, on one line. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: 4, paddingStart: 56, minHeight: 20 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }} accessibilityLabel={played ? t.voicePlayed : t.voiceNotPlayed}>
          {!mine && !played && <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: accent }} />}
          <Icon name="mic" size={12} color={played ? accent : quiet} />
          <Text style={{ fontSize: 11, ...font.regular, color: quiet, fontVariant: ['tabular-nums'] }}>{time}</Text>
        </View>
        {canTranscribe && (
          <Pressable onPress={() => { void transcribe(); }} disabled={txBusy} accessibilityRole="button" hitSlop={10} style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
            <Icon name="file" size={12} color={p.green} />
            <Text style={{ fontSize: 11, ...font.medium, color: p.green }}>{txBusy ? t.priv.transcribing : t.priv.transcribe}</Text>
          </Pressable>
        )}
        {!!words && (
          <Pressable onPress={() => setShowText(v => !v)} accessibilityRole="button" accessibilityState={{ expanded: showText }} hitSlop={10} style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
            <Icon name="down" size={13} color={p.green} rotate={showText ? 180 : 0} />
            <Text style={{ fontSize: 11, ...font.medium, color: p.green }}>{showText ? t.hideTranscript : t.showTranscript}</Text>
          </Pressable>
        )}
        <View style={{ flex: 1 }} />
        {meta}
      </View>
      {showText && !!words && (
        <Text style={{ marginTop: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, backgroundColor: `${ink}14`, fontSize: 14, ...font.regular, color: ink, lineHeight: 21, ...alignOwn(words) }}>{words}</Text>
      )}
    </View>
  );
}
