// Screenshots and screen recording off while something private is on screen (a view-once photo, video or voice note).
// Android: the system's secure flag, so a screenshot or recording comes out black. iOS: screen recording and mirroring are
// hidden; a screenshot cannot be stopped there, which the view-once note already tells the sender.
// Loaded on demand: an app built before this module was added must keep working (it simply cannot block).
import { requireOptionalNativeModule } from 'expo';
type ScreenCapture = typeof import('expo-screen-capture');
let mod: ScreenCapture | null | undefined;
function load(): ScreenCapture | null {
  if (mod !== undefined) return mod;
  // Asked first: the package throws while loading when the app lacks it, and a debug build reports that as a crash.
  try { mod = requireOptionalNativeModule('ExpoScreenCapture') ? require('expo-screen-capture') as ScreenCapture : null; } catch { mod = null; }
  return mod;
}
const KEY = 'tamtim-private';
/** Before the private screen opens: on Android the flag is copied onto a popup window only when it is created. */
export async function blockScreenshots(): Promise<void> { try { await load()?.preventScreenCaptureAsync(KEY); } catch { /* not available on this build */ } }
export async function allowScreenshots(): Promise<void> { try { await load()?.allowScreenCaptureAsync(KEY); } catch { /* not available */ } }
