package family.tamtim.push

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * A voice call in progress, as WhatsApp keeps one on Android: a pinned "Ongoing voice call" notification (name, running
 * clock, Hang up) and, more important, a foreground service of the microphone kind. Without it Android (11 and later) takes
 * the microphone away as soon as the app leaves the screen, so the other side stopped hearing you when you pressed Home or
 * switched apps. The iPhone has CallKit for this; this is Android's.
 */
class OngoingCallService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_HANG_UP) {
      // The app is running (a call is on), so the JavaScript side ends the call properly (tells the other side, logs it).
      Log.i("TamtimPush", "Hang up pressed on the ongoing-call notice")
      onHangUp?.invoke()
      stop()
      return START_NOT_STICKY
    }
    val cid = intent?.getIntExtra("circle", 0) ?: 0
    val name = intent?.getStringExtra("name") ?: "Tamtim"
    val since = intent?.getLongExtra("since", 0L) ?: 0L
    val hang = PendingIntent.getService(this, 4_000_000 + cid, Intent(this, OngoingCallService::class.java).setAction(ACTION_HANG_UP),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val n = ChatNotifier.ongoingCall(this, cid, name, since, hang)
    try {
      // Microphone (any sound engine the app uses: WebRTC records through the same AudioRecord) and, as a calling app,
      // phone call. If the phone-call type is refused, the microphone alone still keeps the sound going.
      val mic = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0
      val phone = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL else 0
      try { ServiceCompat.startForeground(this, NOTIFICATION_ID, n, mic or phone) }
      catch (e: Exception) { ServiceCompat.startForeground(this, NOTIFICATION_ID, n, mic) }
    } catch (e: Exception) {
      // Not allowed now (Android 14 refuses a microphone service started from the background): the call goes on as before.
      Log.w("TamtimPush", "ongoing call service not started", e)
      stopSelf()
    }
    return START_NOT_STICKY
  }

  private fun stop() {
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  /** The app was swiped away mid-call: nothing is left to hold the call, so the notification goes with it. */
  override fun onTaskRemoved(rootIntent: Intent?) { Log.i("TamtimPush", "app swiped away during a call"); onHangUp?.invoke(); stop() }

  companion object {
    private const val NOTIFICATION_ID = 1003
    private const val ACTION_HANG_UP = "family.tamtim.push.HANG_UP"
    /** Set by the module: Hang up on the notification ends the call in the app. */
    @Volatile var onHangUp: (() -> Unit)? = null

    /** Starts the service, or updates it (from "Calling…" to the running clock once connected). */
    fun show(ctx: Context, cid: Int, name: String, since: Long) {
      // Only with the microphone allowed: a microphone service without it fails to start, and Android then closes the app
      // (a foreground service that never came to the foreground). The call itself asks for the microphone first.
      if (ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) return
      val i = Intent(ctx, OngoingCallService::class.java).putExtra("circle", cid).putExtra("name", name).putExtra("since", since)
      try { ContextCompat.startForegroundService(ctx, i) } catch (e: Exception) { Log.w("TamtimPush", "ongoing call not shown", e) }
    }

    fun hide(ctx: Context) {
      try { ctx.stopService(Intent(ctx, OngoingCallService::class.java)) } catch (e: Exception) { /* already gone */ }
    }
  }
}
