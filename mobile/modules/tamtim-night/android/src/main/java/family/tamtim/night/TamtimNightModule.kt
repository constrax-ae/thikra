package family.tamtim.night

import android.app.UiModeManager
import android.content.Context
import android.os.Build
import io.github.expo.modules.v2.ExpoModule
import io.github.expo.modules.v2.JS
import io.github.expo.modules.v2.Module
import io.github.expo.modules.v2.react.androidContext

// Tells Android the theme chosen in the app (Appearance in the You tab), not only React Native.
// Android 12+ keeps it for the app: the start screen, and the windows Android draws for sheets (their
// navigation bar), then follow the app's theme instead of the phone's. Older Android: nothing to do.
@ExpoModule("TamtimNight")
class TamtimNightModule : Module() {
  @JS
  fun setMode(mode: String) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    val ui = androidContext.getSystemService(Context.UI_MODE_SERVICE) as UiModeManager
    ui.setApplicationNightMode(
      when (mode) {
        "dark" -> UiModeManager.MODE_NIGHT_YES
        "light" -> UiModeManager.MODE_NIGHT_NO
        else -> UiModeManager.MODE_NIGHT_AUTO
      }
    )
  }
}
