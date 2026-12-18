// A new message arriving at the bottom of a chat, as in WhatsApp: the room for it opens over a fifth of a second, so the
// messages above glide up instead of jumping, and the bubble rises into it from the bottom edge. Driven by an animated
// height (not a layout animation, which does not run inside the chat's list); once open, the height is let go, so the
// bubble can still grow (a reaction, a photo loading).
import { useEffect, useState, type ReactNode } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import Reanimated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

const OPEN_MS = 260;

export function GrowIn({ children }: { children: ReactNode }) {
  const h = useSharedValue(0);
  const [measured, setMeasured] = useState(false);
  const [open, setOpen] = useState(false);
  const box = useAnimatedStyle(() => ({ height: h.value }));
  useEffect(() => {
    if (!measured) return;
    const t = setTimeout(() => setOpen(true), OPEN_MS + 40);
    return () => clearTimeout(t);
  }, [measured]);
  const onLayout = (e: LayoutChangeEvent) => {
    if (measured) return;
    setMeasured(true);
    h.value = withTiming(e.nativeEvent.layout.height, { duration: OPEN_MS, easing: Easing.out(Easing.cubic) });
  };
  // The same two views throughout (only their styles change), so the bubble inside is never rebuilt.
  return (
    <Reanimated.View style={open ? undefined : [{ overflow: 'hidden' }, box]}>
      <View onLayout={open ? undefined : onLayout} style={open ? undefined : { position: 'absolute', top: 0, start: 0, end: 0 }}>
        {children}
      </View>
    </Reanimated.View>
  );
}
