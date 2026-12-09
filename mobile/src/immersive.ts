// Full screen for the photo viewer and the video player on Android: the navigation bar is hidden before their window
// opens (React Native copies the app window's bar visibility into it), and comes back when they close. Without this a
// light Android bar sat under the black viewer whenever the app's theme was light (T20). A swipe from the edge still
// shows the bar for a moment. iPhone: nothing to do (no bar there).
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { setVisibilityAsync } from 'expo-navigation-bar';

/** True once the bar is out of the way and the full-screen window may open. */
export function useImmersive(on: boolean): boolean {
  const [ready, setReady] = useState(Platform.OS !== 'android');
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    if (!on) { setReady(false); return; }
    let live = true;
    setVisibilityAsync('hidden').catch(() => undefined).finally(() => { if (live) setReady(true); });
    return () => { live = false; setVisibilityAsync('visible').catch(() => undefined); };
  }, [on]);
  return ready || Platform.OS !== 'android';
}
