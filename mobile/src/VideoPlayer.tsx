// A video, full screen, with the system's own controls (play, scrub, picture-in-picture, AirPlay). A video from an
// encrypted chat is downloaded and decrypted on this phone first and plays from its cache; any other one streams from
// the server with this person's session.
import { useEffect, useState } from 'react';
import { useImmersive } from './immersive';
import { ActivityIndicator, Modal, Pressable, StatusBar, Text, View } from 'react-native';
import { useIsDark } from './theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useVideoPlayer, VideoView, type VideoSource } from 'expo-video';
import { sessionHeaders, type Attachment } from './api';
import { API_URL } from './config';
import { decryptedUri } from './media';
import { t } from './i18n';
import { Icon } from './icons';
import { font } from './theme';

function Player({ source }: { source: VideoSource }) {
  const player = useVideoPlayer(source, p => { p.play(); });
  return <VideoView player={player} style={{ flex: 1 }} nativeControls contentFit="contain" allowsPictureInPicture />;
}

export function VideoPlayer({ att, onClose }: { att: Attachment | null; onClose: () => void }) {
  const inset = useSafeAreaInsets();
  const [source, setSource] = useState<VideoSource | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setSource(null); setFailed(false);
    if (!att) return;
    if (!att.enc) { setSource({ uri: `${API_URL}/api/media/${att.id}`, headers: sessionHeaders() ?? {} }); return; }
    let on = true;
    decryptedUri(att).then(uri => { if (on) setSource({ uri }); }).catch(() => { if (on) setFailed(true); });
    return () => { on = false; };
  }, [att?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Closed: the app's own status bar again. Android's player sets the system bars itself, outside React Native's record of
  // them, and the icons stayed white on the app's light background after a video.
  const dark = useIsDark();
  const full = useImmersive(!!att);
  useEffect(() => { if (!att) StatusBar.setBarStyle(dark ? 'light-content' : 'dark-content', true); }, [att, dark]);
  return (
    <Modal visible={full && !!att} animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent supportedOrientations={['portrait', 'landscape']}>
      <StatusBar barStyle="light-content" />
      {/* Kept clear of the system bars: the window reaches under them, and on Android the player's own time and
          full-screen controls sat on the navigation buttons. */}
      <View style={{ flex: 1, backgroundColor: '#000', paddingBottom: inset.bottom, paddingTop: inset.top }}>
        {source ? <Player source={source} /> : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            {failed ? <Text style={{ color: '#fff', fontFamily: font.regular }}>{t.failed}</Text> : <ActivityIndicator color="#fff" size="large" />}
          </View>
        )}
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t.close} hitSlop={10}
          style={{ position: 'absolute', top: inset.top + 6, left: 10, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="x" size={24} color="#fff" />
        </Pressable>
      </View>
    </Modal>
  );
}
