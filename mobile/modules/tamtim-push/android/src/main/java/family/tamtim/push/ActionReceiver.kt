package family.tamtim.push

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.app.RemoteInput
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import kotlin.concurrent.thread

/**
 * Reply, Mark as read and Decline from a notification, without opening the app. They use the signed token the push
 * carried (server/routes/push.ts /api/push/act/…), not the session: it allows exactly this person, this chat.
 */
class ActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val ctx = context.applicationContext
    val cid = intent.getIntExtra("cid", 0)
    val token = intent.getStringExtra("t")
    when (intent.action) {
      ChatNotifier.ACTION_READ -> {
        ChatNotifier.clear(ctx, cid)   // goes at once; the server is told behind it
        if (token != null) background { post(ctx, cid, "/api/push/act/read", JSONObject().put("t", token)) }
      }
      ChatNotifier.ACTION_REPLY -> {
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(ChatNotifier.KEY_REPLY)?.toString()?.trim()
        if (text.isNullOrEmpty() || token == null) return
        background {
          // The same id on a retry: the server does not send it twice.
          val body = JSONObject().put("t", token).put("text", text).put("client_msg_id", "nr-${UUID.randomUUID()}")
          ChatNotifier.addMine(ctx, cid, text, post(ctx, cid, "/api/push/act/reply", body))
        }
      }
      ChatNotifier.ACTION_DECLINE -> {
        ChatNotifier.clearCall(ctx, cid, reason = "rejected")
        if (token != null) background { post(ctx, cid, "/api/push/act/decline", JSONObject().put("t", token).apply { intent.getStringExtra("call")?.toIntOrNull()?.let { put("call", it) } }) }
      }
    }
  }

  private fun background(work: () -> Unit) {
    val pending = goAsync()
    thread { try { work() } catch (e: Exception) { Log.w("TamtimPush", "action: ${e.message}") } finally { pending.finish() } }
  }

  private fun post(ctx: Context, cid: Int, path: String, body: JSONObject): Boolean = try {
    val c = URL(ChatNotifier.apiFor(ctx, cid) + path).openConnection() as HttpURLConnection
    c.requestMethod = "POST"; c.doOutput = true; c.connectTimeout = 8000; c.readTimeout = 8000
    c.setRequestProperty("content-type", "application/json")
    c.outputStream.use { it.write(body.toString().toByteArray()) }
    val code = c.responseCode
    c.disconnect()
    code in 200..299
  } catch (e: Exception) { false }
}
