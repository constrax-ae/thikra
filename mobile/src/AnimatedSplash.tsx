// The moment the app opens, as WhatsApp does it: the logo alone on a plain page (white, or near-black in dark mode), then
// straight into the app. The native splash is the same picture; this view takes its place, adds the one line under it, lets
// the logo breathe once, and opens into the first screen. About a second; with animations off it simply goes.
import { useEffect, useRef } from 'react';
import { Animated, Easing, Image, StyleSheet, View } from 'react-native';
import { MAX_SCALE } from './Text';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { motionOn } from './prefs';
import { font, NATIVE_DRIVER, useIsDark, usePalette } from './theme';
import { t } from './i18n';

/** The logo and its size: the same as app.json's expo-splash-screen (image, imageWidth 200). */
const LOGO = { light: require('../assets/lockup-light.png'), dark: require('../assets/lockup-dark.png') };
const W = 200, H = 200 * 655 / 900;

/** The plain page with the logo in the middle; also what shows while the session is being read. */
export function SplashPage({ line, scale }: { line?: Animated.Value; scale?: Animated.Value }) {
  const p = usePalette();
  const dark = useIsDark();
  const inset = useSafeAreaInsets();
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: p.paper, alignItems: 'center', justifyContent: 'center' }]}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Animated.View style={scale && { transform: [{ scale }] }}>
        <Image source={dark ? LOGO.dark : LOGO.light} style={{ width: W, height: H }} resizeMode="contain" accessibilityLabel={t.appName} />
      </Animated.View>
      {line && (
        <Animated.Text maxFontSizeMultiplier={MAX_SCALE} style={{ position: 'absolute', bottom: inset.bottom + 28, left: 24, right: 24, textAlign: 'center', fontSize: 14, ...font.regular, color: p.muted, opacity: line }}>{t.tagline}</Animated.Text>
      )}
    </View>
  );
}

export function AnimatedSplash({ onDone }: { onDone: () => void }) {
  const line = useRef(new Animated.Value(0)).current;
  const out = useRef(new Animated.Value(1)).current;
  const scale = useRef(new Animated.Value(1)).current;   // starts at the still picture's own size, so nothing jumps
  useEffect(() => {
    const T = (v: Animated.Value, toValue: number, duration: number, easing = Easing.out(Easing.quad)) =>
      Animated.timing(v, { toValue, duration, easing, useNativeDriver: NATIVE_DRIVER });
    const run = motionOn() ? Animated.sequence([
      Animated.parallel([T(line, 1, 300), T(scale, 0.94, 300, Easing.inOut(Easing.quad))]),
      Animated.spring(scale, { toValue: 1.04, friction: 5, tension: 90, useNativeDriver: NATIVE_DRIVER, restSpeedThreshold: 0.5, restDisplacementThreshold: 0.01 }),
      Animated.parallel([T(out, 0, 260, Easing.in(Easing.quad)), T(scale, 1.18, 260, Easing.in(Easing.quad))]),
    ]) : T(out, 0, 150);
    run.start(({ finished }) => { if (finished) onDone(); });
    return () => run.stop();
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: out, zIndex: 100 }]}><SplashPage line={line} scale={scale} /></Animated.View>;
}
