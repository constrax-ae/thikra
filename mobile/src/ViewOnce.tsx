// View once, the phone's counterpart of the web's ViewOnceBubble (web/src/Privacy.tsx): a photo, video or voice note
// each recipient can open one time (the server enforces it). The sender sees how many opened it. Opening asks first; the
// viewer shows it, and closing ends it. In an encrypted chat it is decrypted only when opened, into a temporary file
// that is deleted when the viewer closes (never kept in the cache like other photos).
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, StatusBar, View } from 'react-native';
import { Text } from './Text';
import { allowScreenshots, blockScreenshots } from './screenGuard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { File, Paths } from 'expo-file-system';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useVideoPlayer, VideoView } from 'expo-video';
import { api, ApiError, avatarSource, sessionHeaders, type Msg } from './api';
import { API_URL } from './config';
import { getE2ee, keptReader } from './e2ee';
import { askConfirm, toast } from './feedback';
import { t } from './i18n';
import { Icon, type IconName } from './icons';
import { Avatar, Txt } from './ui';
import { font, space, type Palette } from './theme';

type Shown = { kind: 'image' | 'video' | 'voice'; uri: string; temp?: File; headers?: Record<string, string> };

function VideoOnce({ uri, headers }: { uri: string; headers?: Record<string, string> }) {
  const player = useVideoPlayer({ uri, headers }, p => { p.play(); });
  return <VideoView player={player} style={{ width: '100%', aspectRatio: 16 / 9 }} nativeControls contentFit="contain" />;
}
/** The waveform the sender recorded, or a steady made-up one (an old note has none), resampled to `n` bars of 0..1. */
function barsOf(wave: number[] | null | undefined, n: number): number[] {
  if (!wave?.length) return Array.from({ length: n }, (_, i) => 0.3 + 0.5 * Math.abs(Math.sin(i * 0.9) * Math.cos(i * 0.37)));
  const max = Math.max(...wave, 1);
  return Array.from({ length: n }, (_, i) => Math.max(0.12, wave[Math.floor((i / n) * wave.length)] / max));
}

/**
 * A view-once voice note, as WhatsApp plays one: full screen and dark, who sent it with the view-once ring round their
 * photo, the time large, the note's own waveform filling in green as it plays, and one big play / pause. It starts by itself.
 */
function VoiceOnce({ uri, headers, who, photo, wave }: { uri: string; headers?: Record<string, string>; who: string;
  photo?: ReturnType<typeof avatarSource>; wave?: number[] | null }) {
  const player = useAudioPlayer({ uri, headers }, { updateInterval: 100 });
  const st = useAudioPlayerStatus(player);
  useEffect(() => { player.play(); }, [player]);
  const total = st.duration || 0, at = Math.min(st.currentTime || 0, total || Infinity);
  const ended = total > 0 && at >= total - 0.15 && !st.playing;
  const clock = (s: number) => { const n = Math.max(0, Math.round(s)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
  const toggle = () => {
    if (st.playing) { player.pause(); return; }
    if (ended) void player.seekTo(0);
    player.play();
  };
  const bars = barsOf(wave, 46);
  // Once it has played to the end it looks as it did before: every bar grey, the whole length shown.
  const started = !ended && (st.playing || at > 0);
  const done = total && started ? at / total : 0;
  return (
    <View style={{ alignItems: 'center', paddingHorizontal: space.xl }}>
      {/* Their photo in the green view-once ring, the "1" badge on it. */}
      <View style={{ width: 132, height: 132, borderRadius: 66, borderWidth: 3, borderColor: '#25d366', alignItems: 'center', justifyContent: 'center' }}>
        <Avatar name={who} size={116} photo={photo} />
        <View style={{ position: 'absolute', bottom: -2, end: -2, width: 34, height: 34, borderRadius: 17, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="once" size={26} color="#25d366" />
        </View>
      </View>
      <Text style={{ color: '#fff', ...font.heavy, fontSize: 44, marginTop: space.xl, fontVariant: ['tabular-nums'], letterSpacing: 0.5 }}>{clock(started ? at : total)}</Text>
      <Text style={{ color: 'rgba(255,255,255,0.6)', ...font.regular, fontSize: 14, marginTop: 2, opacity: started ? 1 : 0 }}>{clock(total)}</Text>
      {/* The waveform: played bars green, the rest grey. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', alignSelf: 'stretch', height: 56, marginTop: space.xl }}
        accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: Math.round(total), now: Math.round(at) }}>
        {bars.map((h, i) => (
          <View key={i} style={{ width: 3, borderRadius: 1.5, height: Math.max(4, h * 56), backgroundColor: i / bars.length < done ? '#25d366' : 'rgba(255,255,255,0.28)' }} />
        ))}
      </View>
      <Pressable onPress={toggle} accessibilityRole="button" accessibilityLabel={st.playing ? t.pause : t.playVoice} hitSlop={10}
        style={({ pressed }) => ({ width: 76, height: 76, borderRadius: 38, marginTop: space.xl * 1.5, backgroundColor: '#25d366', alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.94 : 1 }] })}>
        {!st.isLoaded ? <ActivityIndicator color="#fff" /> : <Icon name={st.playing ? 'pause' : 'play'} size={34} color="#fff" />}
      </Pressable>
    </View>
  );
}

export function ViewOnceBubble({ msg, mine, meId, p, onChanged, photoAt }: { msg: Msg; mine: boolean; meId: number; p: Palette; onChanged: () => void;
  /** The sender's photo version, for the voice player. */ photoAt?: string | null }) {
  const inset = useSafeAreaInsets();
  const [shown, setShown] = useState<Shown | null>(null);
  const [opening, setOpening] = useState(false);
  const file = msg.attachments?.[0];
  const isVoice = msg.kind === 'voice';
  const what = isVoice ? t.priv.viewOnceVoice : file?.kind === 'video' ? t.priv.viewOnceVideo : t.priv.viewOncePhoto;
  const whatIcon: IconName = isVoice ? 'mic' : file?.kind === 'video' ? 'video' : 'image';
  const opened = msg.viewOnce?.openedBy ?? [];
  const mineOpened = opened.includes(meId);
  const gone = !isVoice ? !file : !msg.hasAudio;
  const line = mine ? (opened.length ? t.priv.viewOnceBy.replace('{n}', String(opened.length)) : t.priv.viewOnceNotYet)
    : mineOpened ? t.priv.viewOnceOpened : gone ? t.priv.viewOnceExpired : t.priv.viewOnceTap;

  async function open() {
    if (!(await askConfirm({ title: t.priv.viewOnce, body: `${t.priv.viewOnceConfirm}\n\n${t.priv.viewOnceNote}`, ok: t.priv.viewOnceOpenNow }))) return;
    setOpening(true);
    try {
      await api(`/messages/${msg.id}/open`, { body: {} });
      await blockScreenshots();
      const kind: Shown['kind'] = isVoice ? 'voice' : file?.kind === 'video' ? 'video' : 'image';
      if (file?.enc) {
        const e2ee = getE2ee() ?? keptReader();   // keptReader: encryption switched off, an old file opened with the key this phone kept
        if (!e2ee) throw new Error('not_ready');
        const bytes = await e2ee.openAttachment(file as never);
        const temp = new File(Paths.cache, `once-${msg.id}-${Date.now()}`);
        temp.create(); temp.write(bytes);
        setShown({ kind, uri: temp.uri, temp });
      } else {
        const path = isVoice ? `/api/messages/${msg.id}/audio` : `/api/media/${file?.id}`;
        setShown({ kind, uri: `${API_URL}${path}`, headers: sessionHeaders() ?? {} });
      }
    } catch (e) { void allowScreenshots(); toast((t.errors as Record<string, string>)[e instanceof ApiError ? e.code : 'generic'] ?? t.priv.viewOnceFail); }
    finally { setOpening(false); }
  }
  // Leaving the chat with it open still removes the decrypted copy.
  const tempRef = useRef<File | undefined>(undefined);
  tempRef.current = shown?.temp;
  const shownRef = useRef(false);
  shownRef.current = !!shown;
  // Left the chat with it open: the copy goes, and screenshots are allowed again.
  useEffect(() => () => { try { tempRef.current?.delete(); } catch { /* gone */ } if (shownRef.current) void allowScreenshots(); }, []);
  function close() {
    try { shown?.temp?.delete(); } catch { /* already gone */ }
    setShown(null);
    void allowScreenshots();
    onChanged();
  }

  return (
    <View style={{ minWidth: 220 }}>
      {/* As WhatsApp draws it: the circled 1, what it is, and a tap to open it. No frame. */}
      <Pressable disabled={mine || mineOpened || gone || opening} onPress={() => { void open(); }} accessibilityRole="button" accessibilityHint={!mine && !mineOpened && !gone ? t.priv.viewOnceOpenNow : undefined}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 4, opacity: pressed ? 0.7 : 1 })}>
        {opening ? <ActivityIndicator color={p.green} style={{ width: 28 }} /> : <Icon name="once" size={26} color={!mine && !mineOpened && !gone ? p.green : mine ? p.mineMuted : p.muted} />}
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Icon name={whatIcon} size={14} color={mine ? p.mineInk : p.ink} />
            <Txt weight="medium" style={{ color: mine ? p.mineInk : p.ink }}>{what}</Txt>
          </View>
          <Txt size="caption" style={{ color: mine ? p.mineMuted : p.muted }}>{line}</Txt>
        </View>
      </Pressable>
      <Modal visible={!!shown} animationType="fade" onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
        <StatusBar barStyle="light-content" />
        <View style={{ flex: 1, backgroundColor: '#000', paddingTop: inset.top, paddingBottom: inset.bottom + space.md }}>
          {/* WhatsApp's top bar: close on the left, who sent it and what it is in the middle. */}
          <View style={{ height: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.sm }}>
            <Pressable onPress={close} accessibilityRole="button" accessibilityLabel={t.priv.viewOnceClose} hitSlop={8}
              style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? 'rgba(255,255,255,0.12)' : 'transparent' })}>
              <Icon name="x" size={24} color="#fff" />
            </Pressable>
            <View style={{ flex: 1, alignItems: 'center' }}>
              <Text numberOfLines={1} style={{ color: '#fff', ...font.heavy, fontSize: 16 }}>{msg.author ?? ''}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Icon name="once" size={13} color="rgba(255,255,255,0.7)" />
                <Text style={{ color: 'rgba(255,255,255,0.7)', ...font.regular, fontSize: 12.5 }}>{t.priv.viewOnceFor} · {what}</Text>
              </View>
            </View>
            <View style={{ width: 44 }} />
          </View>
          <View style={{ flex: 1, justifyContent: 'center' }}>
            {!shown ? <ActivityIndicator color="#fff" />
              : shown.kind === 'image' ? <Image source={shown.headers ? { uri: shown.uri, headers: shown.headers } : { uri: shown.uri }} style={{ width: '100%', height: '100%' }} resizeMode="contain" />
              : shown.kind === 'video' ? <VideoOnce uri={shown.uri} headers={shown.headers} />
              : <VoiceOnce uri={shown.uri} headers={shown.headers} who={msg.author ?? ''} photo={msg.userId ? avatarSource(msg.userId, photoAt) : undefined} wave={msg.waveform} />}
          </View>
          <Text style={{ color: 'rgba(255,255,255,0.55)', ...font.regular, fontSize: 12, lineHeight: 17, textAlign: 'center', paddingHorizontal: space.xl * 1.5, marginTop: space.md }}>{t.priv.viewOnceClosing}</Text>
        </View>
      </Modal>
    </View>
  );
}

