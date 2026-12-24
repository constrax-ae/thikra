package family.tamtim.push

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import org.json.JSONObject
import kotlin.concurrent.thread

/** Debug builds only (src/debug): `am broadcast -a family.tamtim.push.DEBUG_SHOW -n family.tamtim.app/family.tamtim.push.DebugShowReceiver --es json '{...}'`. */
class DebugShowReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val raw = intent.getStringExtra("json") ?: return
    val j = JSONObject(raw)
    val data = j.keys().asSequence().associateWith { j.get(it).toString() }
    val pending = goAsync()
    thread { try { ChatNotifier.handle(context.applicationContext, data) } finally { pending.finish() } }
  }
}
