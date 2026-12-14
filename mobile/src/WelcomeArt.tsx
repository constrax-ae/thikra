// The drawing on the welcome page, where WhatsApp has its round of doodles: our logo in a pale green round, small line
// drawings of family life going slowly round it, and a few pieces of a family chat (a photo, a voice message, a heart, a
// sealed letter) that pop in and float. All drawn here; with animations off it stands still.
import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing, Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Defs, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { Icon, type IconName } from './icons';
import { motionOn } from './prefs';
import { NATIVE_DRIVER, useIsDark, usePalette } from './theme';
import { t } from './i18n';

const SIZE = 320, DISC = 276, RING = 112, DOODLE = 22;
const DOODLES: IconName[] = ['heart', 'camera', 'mic', 'cake', 'phone', 'star', 'smile', 'lock', 'location', 'book', 'moon', 'image', 'group', 'calendar'];

/** Pops in after `delay`, then bobs up and down for as long as the page is open. */
function Floating({ x, y, delay, turn = 0, lift = 6, children }: { x: number; y: number; delay: number; turn?: number; lift?: number; children: ReactNode }) {
  const still = !motionOn();
  const pop = useRef(new Animated.Value(still ? 1 : 0)).current;
  const bob = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) return;
    const half = (toValue: number) => Animated.timing(bob, { toValue, duration: 1700 + delay / 2, easing: Easing.inOut(Easing.sin), useNativeDriver: NATIVE_DRIVER });
    const enter = Animated.spring(pop, { toValue: 1, delay, friction: 6, tension: 70, useNativeDriver: NATIVE_DRIVER });
    const loop = Animated.loop(Animated.sequence([half(1), half(0)]));
    enter.start(); loop.start();
    return () => { enter.stop(); loop.stop(); };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Animated.View style={{ position: 'absolute', left: x, top: y, opacity: pop.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1], extrapolate: 'clamp' }),
      transform: [{ translateY: bob.interpolate({ inputRange: [0, 1], outputRange: [lift / 2, -lift / 2] }) }, { rotate: `${turn}deg` }, { scale: pop }] }}>
      {children}
    </Animated.View>
  );
}

/** One bar of the voice message, rising and falling. */
function Bar({ h, i, color }: { h: number; i: number; color: string }) {
  const v = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!motionOn()) return;
    const to = (toValue: number) => Animated.timing(v, { toValue, duration: 380 + (i * 67) % 260, easing: Easing.inOut(Easing.quad), useNativeDriver: NATIVE_DRIVER });
    const loop = Animated.loop(Animated.sequence([to(0.45), to(1)]));
    loop.start();
    return () => loop.stop();
  }, [i, v]);
  return <Animated.View style={{ width: 3, height: h, borderRadius: 2, backgroundColor: color, transform: [{ scaleY: v }] }} />;
}

export function WelcomeArt() {
  const p = usePalette();
  const dark = useIsDark();
  const still = !motionOn();
  const win = useWindowDimensions();
  const k = Math.max(0.7, Math.min(1.15, (win.width - 40) / SIZE, (win.height - 440) / SIZE));   // fills the width, gives way on a short phone
  const disc = useRef(new Animated.Value(still ? 1 : 0)).current;
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) return;
    const enter = Animated.spring(disc, { toValue: 1, friction: 8, tension: 50, useNativeDriver: NATIVE_DRIVER });
    const loop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 48000, easing: Easing.linear, useNativeDriver: NATIVE_DRIVER }));
    enter.start(); loop.start();
    return () => { enter.stop(); loop.stop(); };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const round = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const edge = { borderWidth: 3, borderColor: p.paper };   // the page's own colour round each piece, so it stands off the round

  return (
    // Always drawn left to right: it is a picture, and mirroring it would turn the logo's side of things round.
    <View style={{ width: SIZE * k, height: SIZE * k, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: SIZE, height: SIZE, direction: 'ltr', transform: [{ scale: k }] }} accessible accessibilityRole="image" accessibilityLabel={t.appName}>
      <Animated.View style={{ position: 'absolute', left: (SIZE - DISC) / 2, top: (SIZE - DISC) / 2, width: DISC, height: DISC, borderRadius: DISC / 2, backgroundColor: p.greenSoft,
        alignItems: 'center', justifyContent: 'center', opacity: disc, transform: [{ scale: disc.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1] }) }] }}>
        {/* One picture that turns, not fourteen: the drawings are placed facing outwards and never move on their own. */}
        <Animated.View shouldRasterizeIOS renderToHardwareTextureAndroid style={[StyleSheet.absoluteFill, { opacity: dark ? 0.5 : 0.42, transform: [{ rotate: round }] }]}>
          {DOODLES.map((name, i) => {
            const a = (i / DOODLES.length) * Math.PI * 2;
            return (
              <View key={name} style={{ position: 'absolute', left: DISC / 2 + Math.cos(a) * RING - DOODLE / 2, top: DISC / 2 + Math.sin(a) * RING - DOODLE / 2, transform: [{ rotate: `${a + Math.PI / 2}rad` }] }}>
                <Icon name={name} size={DOODLE} color={p.green} strokeWidth={1.6} />
              </View>
            );
          })}
        </Animated.View>
        <Image source={dark ? require('../assets/lockup-dark.png') : require('../assets/lockup-light.png')} style={{ width: 150, height: 150 * 655 / 900 }} resizeMode="contain" />
      </Animated.View>

      {/* A family photo: hills and a sun. */}
      <Floating x={2} y={26} delay={250} turn={-8}>
        <View style={[edge, { width: 84, height: 70, borderRadius: 16, overflow: 'hidden' }]}>
          <Svg width="100%" height="100%" viewBox="0 0 78 64" preserveAspectRatio="xMidYMid slice">
            <Defs><LinearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor="#ffd98a" /><Stop offset="1" stopColor="#ff9f6b" /></LinearGradient></Defs>
            <Rect width="78" height="64" fill="url(#sky)" />
            <Circle cx="55" cy="24" r="9" fill="#fff3d0" />
            <Path d="M0 50 Q20 28 42 46 T78 40 V64 H0Z" fill="#2f8f6b" />
            <Path d="M0 58 Q26 42 50 56 T78 54 V64 H0Z" fill="#1c6b4e" />
          </Svg>
        </View>
      </Floating>

      {/* A voice message being played. */}
      <Floating x={206} y={46} delay={450} turn={5} lift={8}>
        <View style={[edge, { height: 46, borderRadius: 23, borderBottomRightRadius: 8, paddingHorizontal: 13, backgroundColor: p.brand, flexDirection: 'row', alignItems: 'center', gap: 3 }]}>
          <View style={{ marginRight: 4 }}><Icon name="play" size={15} color={p.onBrand} /></View>
          {[9, 17, 12, 22, 15, 20, 10].map((h, i) => <Bar key={i} h={h} i={i} color={p.onBrand} />)}
        </View>
      </Floating>

      {/* Someone loved it. */}
      <Floating x={10} y={222} delay={650} turn={-6} lift={9}>
        <View style={[edge, { width: 58, height: 58, borderRadius: 29, backgroundColor: dark ? '#4a1826' : '#ffe1e8', alignItems: 'center', justifyContent: 'center' }]}>
          <Svg width={30} height={30} viewBox="0 0 24 24"><Path d="M12 20.5C5.6 15.9 3 12.7 3 9.2 3 6.6 5 4.6 7.5 4.6c1.8 0 3.5 1 4.5 2.6 1-1.6 2.700-2.600 4.500-2.600C19 4.600 21 6.600 21 9.200c0 3.500-2.600 6.700-9 11.300Z" fill="#f0476b" /></Svg>
        </View>
      </Floating>

      {/* A sealed letter, Tamtim's own. */}
      <Floating x={222} y={228} delay={850} turn={7}>
        <View style={[edge, { borderRadius: 14, overflow: 'hidden' }]}>
          <Svg width={78} height={54} viewBox="0 0 78 54">
            <Rect width="78" height="54" fill="#f7e3b4" />
            <G stroke="#d3a64c" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round"><Path d="M2 52 29 26M76 52 49 26" /></G>
            <Path d="M0 0H78L43 29Q39 32 35 29Z" fill="#efd193" stroke="#d3a64c" strokeWidth="1.6" strokeLinejoin="round" />
            <Circle cx="39" cy="29" r="9.500" fill="#c9973a" />
            <Path d="M39 33.200c-3-2.100-4.400-3.500-4.400-5.200 0-1.300 1-2.200 2.200-2.200.9 0 1.700.5 2.200 1.200.5-.7 1.300-1.200 2.200-1.200 1.200 0 2.200.9 2.200 2.200 0 1.700-1.400 3.100-4.400 5.200Z" fill="#fff6df" />
          </Svg>
        </View>
      </Floating>
    </View>
    </View>
  );
}
