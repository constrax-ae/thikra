// Full screen for the photo viewer and the video player on Android: the navigation bar is hidden before their window
// opens (React Native copies the app window's bar visibility into it), and comes back when they close. Without this a
// light Android bar sat under the black viewer whenever the app's theme was light (T20). A swipe from the edge still
// shows the bar for a moment. iPhone: nothing to do (no bar there).
import { createElement, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Platform, StatusBar } from 'react-native';
import { setVisibilityAsync } from 'expo-navigation-bar';

/** True once the bar is out of the way and the full-screen window may open. */
export function useImmersive(on: boolean): boolean {
  const [ready, setReady] = useState(Platform.OS !== 'android');
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    if (!on) { setReady(false); return; }
    let live = true;
    hiding(+1);
    setVisibilityAsync('hidden').catch(() => undefined).finally(() => { if (live) setReady(true); });
    return () => { live = false; setVisibilityAsync('visible').catch(() => undefined); hiding(-1); };
  }, [on]);
  return ready || Platform.OS !== 'android';
}


/** A dark full-screen window (the photo preview) needs white status-bar icons, and Android gives the window the icons the
 *  app window has when it opens: on a light chat they were dark on black, so only coloured app icons showed. White icons
 *  are set first, and the window opens a frame later; the chat's own come back when it closes. */
export function useLightStatusBar(on: boolean): boolean {
  const [ready, setReady] = useState(Platform.OS !== 'android');
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    if (!on) { setReady(false); return; }
    const entry = StatusBar.pushStackEntry({ barStyle: 'light-content', animated: false });
    const t = setTimeout(() => setReady(true), 16);
    return () => { clearTimeout(t); StatusBar.popStackEntry(entry); };
  }, [on]);
  return ready || Platform.OS !== 'android';
}

// While the bar is hidden for a full-screen window, Android tells the app there is no room at the bottom, and the chat
// behind was laid out again without it; after closing, its message box sat under the bar for most of a second (the room
// comes back only once the window has gone), then jumped up. So the app keeps the room it had until the bar is back.
let hidden = 0, settledAt = 0;
const listeners = new Set<() => void>();
function hiding(d: number) {
  hidden = Math.max(0, hidden + d);
  if (!hidden) settledAt = Date.now() + 2500;
  listeners.forEach(f => f());
}
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const snapshot = () => hidden;

/** Under the app's safe-area provider: the insets everyone reads, with the bottom held while a full-screen window hides the bar. */
export function SteadyInsets({ children }: { children: ReactNode }) {
  const real = useSafeAreaInsets();
  const off = useSyncExternalStore(subscribe, snapshot);
  const last = useRef(real.bottom);
  if (real.bottom > 0) last.current = real.bottom;
  const hold = Platform.OS === 'android' && real.bottom === 0 && last.current > 0 && (off > 0 || Date.now() < settledAt);
  const bottom = hold ? last.current : real.bottom;
  // The same object while the numbers are the same, so a hide or show alone re-renders nothing below.
  const value = useMemo(() => ({ top: real.top, left: real.left, right: real.right, bottom }), [real.top, real.left, real.right, bottom]);
  return createElement(SafeAreaInsetsContext.Provider, { value }, children);
}
