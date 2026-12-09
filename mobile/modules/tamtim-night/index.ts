// Android only (see android/…/TamtimNightModule.kt). On iPhone the app's own setting already reaches the sheets
// (Appearance.setColorScheme sets the window's style), and the launch screen cannot follow an app setting.
import { requireOptionalNativeModule } from 'expo';

const native = requireOptionalNativeModule<{ setMode(mode: string): void }>('TamtimNight');

export function setAppNightMode(mode: 'light' | 'dark' | 'system'): void {
  try { native?.setMode(mode); } catch { /* an older build without the module: the phone's theme is used there */ }
}
