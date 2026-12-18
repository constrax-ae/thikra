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
import { useAudioPlayer } from 'expo-audio';
import { useVideoPlayer, VideoView } from 'expo-video';
import { api, ApiError, sessionHeaders, type Msg } from './api';
import { API_URL } from './config';
import { getE2ee, keptReader } from './e2ee';
import { askConfirm, toast } from './feedback';
import { t } from './i18n';
import { Icon, type IconName } from './icons';
import { Txt } from './ui';
import { font, radius, space, type Palette } from './theme';

type Shown = { kind: 'image' | 'video' | 'voice'; uri: string; temp?: File; headers?: Record<string, string> };

function VideoOnce({ uri, headers }: { uri: string; headers?: Record<string, string> }) {
  const player = useVideoPlayer({ uri, headers }, p => { p.play(); });
  return <VideoView player={player} style={{ width: '100%', aspectRatio: 16 / 9 }} nativeControls contentFit="contain" />;
}
function VoiceOnce({ uri, headers }: { uri: string; headers?: Record<string, string> }) {
  const player = useAudioPlayer({ uri, headers });
  useEffect(() => { player.play(); }, [player]);
  return <View style={{ alignItems: 'center', gap: space.sm, padding: space.xl }}><Icon name="mic" size={40} color="#fff" /><Text style={{ color: '#fff', ...font.medium }}>{t.priv.viewOnceVoice}</Text></View>;
}

export function ViewOnceBubble({ msg, mine, meId, p, onChanged }: { msg: Msg; mine: boolean; meId: number; p: Palette; onChanged: () => void }) {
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
        <View style={{ flex: 1, backgroundColor: '#000', justifyContent: 'center', paddingTop: inset.top, paddingBottom: inset.bottom + space.lg }}>
          <View style={{ flex: 1, justifyContent: 'center' }}>
            {!shown ? <ActivityIndicator color="#fff" />
              : shown.kind === 'image' ? <Image source={shown.headers ? { uri: shown.uri, headers: shown.headers } : { uri: shown.uri }} style={{ width: '100%', height: '100%' }} resizeMode="contain" />
              : shown.kind === 'video' ? <VideoOnce uri={shown.uri} headers={shown.headers} />
              : <VoiceOnce uri={shown.uri} headers={shown.headers} />}
          </View>
          <Text style={{ color: 'rgba(255,255,255,0.75)', ...font.regular, fontSize: 12, textAlign: 'center', paddingHorizontal: space.xl, marginTop: space.md }}>{t.priv.viewOnceClosing} {t.priv.viewOnceNote}</Text>
          <Pressable onPress={close} accessibilityRole="button" style={{ marginTop: space.md, marginHorizontal: space.xl, minHeight: 48, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: '#fff', ...font.medium, fontSize: 16 }}>{t.priv.viewOnceClose}</Text>
          </Pressable>
        </View>
      </Modal>
    </View>
  );
}

