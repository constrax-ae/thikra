// A new message arriving at the bottom of a chat, as in WhatsApp: the room for it opens over a fifth of a second, so the
// messages above glide up instead of jumping, and the bubble rises into it from the bottom edge. Driven by an animated
// height (not a layout animation, which does not run inside the chat's list) that keeps following the bubble, so it
// can still grow (a reaction, a link's preview, a photo loading).
import { useRef, type ReactNode } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import Reanimated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

const OPEN_MS = 260;

export function GrowIn({ children }: { children: ReactNode }) {
  const h = useSharedValue(0);
  const first = useRef(true);
  const box = useAnimatedStyle(() => ({ height: h.value }));
  // The row always follows the bubble's own height. Letting the height go once open did not work: Reanimated keeps the
  // last height it set on the native view, so a bubble that grew afterwards (a link's preview arriving, a photo
  // loading) was cut off at the height it opened to.
  const onLayout = (e: LayoutChangeEvent) => {
    const to = e.nativeEvent.layout.height;
    if (first.current) { first.current = false; h.value = withTiming(to, { duration: OPEN_MS, easing: Easing.out(Easing.cubic) }); return; }
    h.value = withTiming(to, { duration: 160, easing: Easing.out(Easing.cubic) });
  };
  // The same two views throughout, so the bubble inside is never rebuilt.
  return (
    <Reanimated.View style={[{ overflow: 'hidden' }, box]}>
      <View onLayout={onLayout} style={{ position: 'absolute', top: 0, start: 0, end: 0 }}>
        {children}
      </View>
    </Reanimated.View>
  );
}
