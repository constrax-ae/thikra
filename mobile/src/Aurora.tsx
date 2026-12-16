// The brand's living background, shared by the animated splash and the sign-in screen so one hands over to the other
// without a seam: deep green, a slow drift of green light, and the logo's gold dots twinkling softly.
// With animations off (Appearance, or the phone's Reduce Motion) everything is drawn still.
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Animated, Easing, StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { motionOn } from './prefs';

/** The splash and hero colour: the brand green, a shade deeper so the cream logo glows on it. Also the native splash's. */
export const BRAND_DEEP = '#103529';

// Endless loops run on the native driver where they can: driven from JavaScript, the Memory card's background (its drift
// and 22 twinkles, on a tab that stays mounted) kept the JS thread busy for good, and everything else waited behind it.
const loop = (v: Animated.Value, ms: number, easing = Easing.inOut(Easing.sin), delay = 0, native = true) => Animated.loop(Animated.sequence([
  Animated.delay(delay),
  Animated.timing(v, { toValue: 1, duration: ms, easing, useNativeDriver: native }),
  Animated.timing(v, { toValue: 0, duration: ms, easing, useNativeDriver: native }),
]));

/** Fills its parent. `intro` (0 → 1) lets the splash fade the lights in; the sign-in screen leaves it at 1. */
export function Aurora({ intro }: { intro?: Animated.Value }) {
  const { width } = useWindowDimensions();
  const drift = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!motionOn()) return;
    // With the sign-in screen's fade-in (`intro`, run from JavaScript) on the same views, the drift stays on JavaScript too.
    const l = loop(drift, 9000, undefined, 0, !intro);
    l.start();
    return () => l.stop();
  }, [drift, intro]);
  const lights = intro ?? 1;
  const blob = (id: string, color: string, size: number, x: [number, number], y: [number, number], o: number) => (
    <Animated.View pointerEvents="none" style={{ position: 'absolute', width: size, height: size, opacity: lights,
      transform: [{ translateX: drift.interpolate({ inputRange: [0, 1], outputRange: x }) }, { translateY: drift.interpolate({ inputRange: [0, 1], outputRange: y }) }] }}>
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={color} stopOpacity={o} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width={size} height={size} fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
  );
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id="base" x1="0" y1="0" x2="0.4" y2="1">
            <Stop offset="0" stopColor="#0b2a20" />
            <Stop offset="0.6" stopColor="#144d37" />
            <Stop offset="1" stopColor="#103529" />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#base)" />
      </Svg>
      {blob('gold', '#1daa61', width * 1.1, [-width * 0.55, -width * 0.35], [-width * 0.45, -width * 0.3], 0.3)}
      {blob('leaf', '#21c063', width * 1.2, [width * 0.15, width * 0.3], [-width * 0.1, width * 0.05], 0.26)}
      {blob('sun', '#71eb85', width * 0.7, [width * 0.5, width * 0.35], [width * 0.45, width * 0.3], 0.22)}
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: lights }]}><Twinkles /></Animated.View>
    </View>
  );
}

/** The logo's gold dots, scattered and twinkling, each on its own slow beat. */
function Twinkles() {
  const dots = useMemo(() => Array.from({ length: 22 }, (_, i) => ({
    left: `${(i * 37 + 7) % 100}%` as const, top: `${(i * 53 + 11) % 100}%` as const,
    size: i % 3 === 0 ? 4.4 : i % 3 === 1 ? 3 : 2.2, base: i % 2 ? 0.22 : 0.38, ms: 1800 + (i * 431) % 2600, delay: (i * 277) % 2000,
  })), []);
  const values = useRef(dots.map(() => new Animated.Value(0))).current;
  useEffect(() => {
    if (!motionOn()) return;
    const all = values.map((v, i) => loop(v, dots[i]!.ms, Easing.inOut(Easing.quad), dots[i]!.delay));
    all.forEach(l => l.start());
    return () => all.forEach(l => l.stop());
  }, [values, dots]);
  return (
    <>
      {dots.map((d, i) => (
        <Animated.View key={i} style={{ position: 'absolute', left: d.left, top: d.top, width: d.size, height: d.size, borderRadius: d.size,
          backgroundColor: '#f0d28a', opacity: values[i]!.interpolate({ inputRange: [0, 1], outputRange: [d.base * 0.35, d.base * 1.6] }),
          transform: [{ scale: values[i]!.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.25] }) }] }} />
      ))}
    </>
  );
}

/** The logo breathes: a very slow, very small swell. */
export function Breathe({ children }: { children: ReactNode }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!motionOn()) return;
    const l = loop(v, 2800, Easing.inOut(Easing.quad));
    l.start();
    return () => l.stop();
  }, [v]);
  return <Animated.View style={{ transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.035] }) }] }}>{children}</Animated.View>;
}
