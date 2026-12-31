import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, Text, useWindowDimensions } from 'react-native';
import Svg, { Circle, Defs, G, Mask, Path, Rect } from 'react-native-svg';
import { INTRO_COLORS, INTRO_PIECES, INTRO_TAGLINE, INTRO_VIEW, introMotions, introTiming, type IntroShape } from '../../core/brand-intro.ts';
import { NATIVE_DRIVER, font } from './theme';
import { motionOn } from './prefs';

/**
 * The opening of the app: the pieces of the logo fly in and settle, Arabic name over the English one, then the line under it.
 * The same pieces and the same motion as the web (core/brand-intro.ts). A tap skips it; with "reduce motion" on, it only shows the
 * finished logo for a moment. `onDone` is called exactly once.
 */
export function Intro({ dark, onDone }: { dark: boolean; onDone: () => void }) {
  const c = INTRO_COLORS[dark ? 'dark' : 'light'];
  const { width: screenW } = useWindowDimensions();
  const W = Math.min(screenW * 0.78, 340);
  const k = W / INTRO_VIEW.w;
  const H = INTRO_VIEW.h * k;

  const motions = useRef(introMotions()).current;
  const progress = useRef(INTRO_PIECES.map(() => new Animated.Value(0))).current;
  const tag = useRef(new Animated.Value(0)).current;
  const finished = useRef(false);
  const done = () => { if (!finished.current) { finished.current = true; onDone(); } };

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    const t = introTiming();
    AccessibilityInfo.isReduceMotionEnabled().then(reduce => {
      if (cancelled) return;
      if (reduce || !motionOn()) {   // the phone's "remove animations", or the app's own Animations switch off
        progress.forEach(v => v.setValue(1));
        tag.setValue(1);
        timer = setTimeout(done, 900);
        return;
      }
      progress.forEach((v, i) => Animated.timing(v, { toValue: 1, duration: motions[i].dur, delay: motions[i].delay, easing: Easing.bezier(0.2, 1.15, 0.35, 1), useNativeDriver: NATIVE_DRIVER }).start());
      Animated.timing(tag, { toValue: 1, duration: t.tagMs, delay: t.tagAt, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE_DRIVER }).start();
      timer = setTimeout(done, t.endAt);
    }).catch(() => { timer = setTimeout(done, 300); });
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const shape = (s: IntroShape, j: number) => {
    if (s.t === 'circle') return <Circle key={j} cx={s.cx} cy={s.cy} r={s.r} fill={c.a} />;
    if (s.t === 'smile') return <Path key={j} d={s.d} fill="none" stroke={c.a} strokeWidth={s.w} strokeLinecap="round" />;
    const col = c[s.fill];
    return <Path key={j} d={s.d} fill={col} stroke={col} strokeWidth={s.w} strokeLinejoin="round" fillRule="evenodd" mask={s.mask ? `url(#${s.mask.id})` : undefined} />;
  };

  return (
    <Pressable onPress={done} accessibilityRole="image" accessibilityLabel="TamTim · تمتم"
      style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.paper }}>
      <Animated.View style={{ width: W, height: H }}>
        {INTRO_PIECES.map((p, i) => {
          const m = motions[i], v = progress[i];
          const masks = p.shapes.flatMap(s => (s.t === 'path' && s.mask ? [s.mask] : []));
          return (
            <Animated.View key={i} pointerEvents="none"
              style={{
                position: 'absolute', left: 0, top: 0, width: W, height: H,
                opacity: v.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, 1, 1], extrapolate: 'clamp' }),
                transformOrigin: [(p.c[0] - INTRO_VIEW.x) * k, (p.c[1] - INTRO_VIEW.y) * k, 0],   // x, y, z: the phone refuses two values
                transform: [
                  { translateX: v.interpolate({ inputRange: [0, 1], outputRange: [m.dx * k, 0] }) },
                  { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [m.dy * k, 0] }) },
                  { rotate: v.interpolate({ inputRange: [0, 1], outputRange: [`${m.rot}deg`, '0deg'] }) },
                  { scale: v.interpolate({ inputRange: [0, 1], outputRange: [m.scale, 1] }) },
                ],
              }}>
              <Svg width={W} height={H} viewBox={`${INTRO_VIEW.x} ${INTRO_VIEW.y} ${INTRO_VIEW.w} ${INTRO_VIEW.h}`}>
                {masks.length > 0 && (
                  <Defs>
                    {masks.map(mk => (
                      <Mask key={mk.id} id={mk.id} maskUnits="userSpaceOnUse" x={mk.x} y={mk.y} width={mk.w} height={mk.h}>
                        <Rect x={mk.x} y={mk.y} width={mk.w} height={mk.h} fill="#fff" />
                        <Path d={mk.hd} fill="#000" fillRule="evenodd" />
                      </Mask>
                    ))}
                  </Defs>
                )}
                {p.xf ? <G transform={p.xf}>{p.shapes.map(shape)}</G> : p.shapes.map(shape)}
              </Svg>
            </Animated.View>
          );
        })}
      </Animated.View>
      <Animated.View pointerEvents="none" style={{ marginTop: 22, alignItems: 'center', opacity: tag, transform: [{ translateY: tag.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] }}>
        <Text style={{ ...font.medium, fontSize: 16, color: c.tag, writingDirection: 'rtl', textAlign: 'center' }}>{INTRO_TAGLINE.ar}</Text>
        <Text style={{ ...font.regular, fontSize: 12, color: c.tag, marginTop: 5, textAlign: 'center' }}>{INTRO_TAGLINE.en}</Text>
      </Animated.View>
    </Pressable>
  );
}
