package family.tamtim.push

import android.util.Log
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

/**
 * Takes the place of expo-notifications' Firebase service (plugins/withTamtimPush.js): chat messages and calls are drawn
 * by ChatNotifier; everything else (and the token) goes to expo-notifications exactly as before.
 */
class TamtimMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    try {
      if (ChatNotifier.handle(applicationContext, remoteMessage.data)) return
    } catch (e: Throwable) {
      Log.w("TamtimPush", "drawing failed, falling back: ${e.message}")
    }
    super.onMessageReceived(remoteMessage)
  }
}
