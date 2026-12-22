import { Image as CachedImg } from 'expo-image';
import type { ImageStyle, StyleProp } from 'react-native';

/**
 * A picture from the server, kept on the phone's disk once seen: it still shows offline and after the app restarts (QA #6, #9).
 */
export function NetImage({ source, style, label, autoplay }: { source: { uri: string; headers?: Record<string, string> }; style?: StyleProp<ImageStyle>; label?: string;
  /** An animated picture (a GIF): false holds it on its first frame. */ autoplay?: boolean }) {
  return <CachedImg source={source} cachePolicy="disk" contentFit="cover" transition={0} autoplay={autoplay}
    style={style as never} accessibilityLabel={label} accessibilityIgnoresInvertColors />;
}
