// The moment the app opens. The native splash (deep green, the cream logo) is a still picture; as soon as the app is
// ready this view takes its place pixel for pixel (same colour, same logo, same size), so nobody sees the hand-over.
// Then the brand comes to life: the lights fade in, the gold dots twinkle, the logo settles, and the whole thing fades
// into the first screen. About 1.5 seconds; with animations off it simply fades away.
import { useEffect, useRef } from 'react';
import { Animated, Easing, Image, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Aurora, BRAND_DEEP } from './Aurora';
import { motionOn } from './prefs';
import { NATIVE_DRIVER } from './theme';
import { t } from './i18n';

/** The splash picture and its size: the same as app.json's expo-splash-screen (image, imageWidth 320). */
export const SPLASH_IMAGE = require('../assets/splash-dark.png');
export const SPLASH_W = 320, SPLASH_H = 320 * 860 / 1000;

export function AnimatedSplash({ onDone }: { onDone: () => void }) {
  const lights = useRef(new Animated.Value(0)).current;
  const logo = useRef(new Animated.Value(0)).current;
  const out = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const T = (v: Animated.Value, toValue: number, duration: number, easing = Easing.out(Easing.cubic)) =>
      Animated.timing(v, { toValue, duration, easing, useNativeDriver: NATIVE_DRIVER });
    const run = motionOn()
      ? Animated.sequence([
          Animated.parallel([T(lights, 1, 700), T(logo, 1, 900, Easing.out(Easing.back(1.4)))]),
          Animated.delay(250),
          T(out, 0, 420, Easing.in(Easing.quad)),
        ])
      : T(out, 0, 200);
    run.start(({ finished }) => { if (finished) onDone(); });
    return () => run.stop();
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: BRAND_DEEP, opacity: out, zIndex: 100 }]}>
      <StatusBar style="light" />
      <Aurora intro={lights} />
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
        <Animated.View style={{ transform: [
          { scale: logo.interpolate({ inputRange: [0, 0.6, 1], outputRange: [1, 1.05, 1] }) },
          { translateY: out.interpolate({ inputRange: [0, 1], outputRange: [-18, 0] }) },
        ] }}>
          <Image source={SPLASH_IMAGE} style={{ width: SPLASH_W, height: SPLASH_H }} resizeMode="contain" accessibilityLabel={t.appName} />
        </Animated.View>
      </View>
    </Animated.View>
  );
}
