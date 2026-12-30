package family.tamtim.push

import android.app.NotificationChannel
import androidx.core.app.NotificationManagerCompat
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.util.Log
import android.util.LruCache
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.content.LocusIdCompat
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

/**
 * Chat notifications drawn as WhatsApp draws them on Android: one notification per chat holding its last messages
 * (MessagingStyle), the sender's round photo, the group's name with "Sender: text" lines, a conversation shortcut so
 * Android lists the chat under Conversations, Reply and Mark as read that work without opening the app, and one summary
 * when several chats have something new. The server's push (server/lib/push.ts) says who, where and what; an encrypted
 * chat's push and anything that is not a chat message are left to expo-notifications as before.
 */
object ChatNotifier {
  private const val TAG = "TamtimPush"
  const val GROUP = "family.tamtim.chats"
  private const val CHAT_ID = 1001
  private const val SUMMARY_ID = 1000
  private const val SUMMARY_TAG = "tamtim-summary"
  private const val CALL_ID = 1002
  private const val EXTRA_MISSED = "tamtim.missed"
  const val KEY_REPLY = "reply"
  const val ACTION_REPLY = "family.tamtim.push.REPLY"
  const val ACTION_READ = "family.tamtim.push.READ"
  const val ACTION_DECLINE = "family.tamtim.push.DECLINE"
  private const val GREEN = 0xFF1DAA61.toInt()

  /** The chat on screen while the app is in front (0: none). Its messages make no notification, as in WhatsApp. */
  @Volatile var activeChat = 0

  fun tag(cid: Int) = "circle-$cid"
  private fun nm(ctx: Context) = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
  private fun prefs(ctx: Context) = ctx.getSharedPreferences("tamtim_push", Context.MODE_PRIVATE)
  fun api(ctx: Context) = (prefs(ctx).getString("api", null) ?: "https://tamtim.com").trimEnd('/')
  /** Where this chat's Reply / Mark as read go: the address its push named, else the app's own server. */
  fun apiFor(ctx: Context, cid: Int): String = try {
    prefs(ctx).getString("d$cid", null)?.let { JSONObject(it).optString("api") }?.takeIf { it.startsWith("http") }?.trimEnd('/') ?: api(ctx)
  } catch (e: Exception) { api(ctx) }
  private fun arabic(ctx: Context) = (prefs(ctx).getString("lang", null) ?: Locale.getDefault().language).startsWith("ar")

  fun configure(ctx: Context, api: String, lang: String) {
    prefs(ctx).edit().putString("api", api).putString("lang", lang).apply()
    channels(ctx)
  }

  private class Words(val you: String, val reply: String, val read: String, val newMsg: String, val notSent: String,
    val messages: String, val groups: String, val calls: String, val missedCalls: String, val missedCall: String,
    val incoming: String, val answer: String, val decline: String, val summary: (Int, Int) -> String,
    val callBack: String, val message: String, val missedN: (Int) -> String,
    val ongoing: String, val calling: String, val hangUp: String, val ongoingCalls: String)
  private val EN = Words("You", "Reply", "Mark as read", "New message", "Not sent. Tap to open the chat", "Messages", "Groups", "Calls",
    "Missed calls", "Missed voice call", "Incoming voice call", "Answer", "Decline",
    { m, c -> "$m ${if (m == 1) "message" else "messages"} from $c ${if (c == 1) "chat" else "chats"}" },
    "Call back", "Message", { n -> if (n == 1) "Missed voice call" else "$n missed voice calls" },
    "Ongoing voice call", "Calling…", "Hang up", "Ongoing calls")
  private val AR = Words("أنت", "رد", "تمييز كمقروءة", "رسالة جديدة", "لم تُرسل. اضغط لفتح المحادثة", "الرسائل", "المجموعات", "المكالمات",
    "المكالمات الفائتة", "مكالمة صوتية فائتة", "مكالمة صوتية واردة", "قبول", "رفض",
    { m, c -> "$m رسائل من $c محادثات" },
    "معاودة الاتصال", "مراسلة", { n -> when { n == 1 -> "مكالمة صوتية فائتة"; n == 2 -> "مكالمتان صوتيتان فائتتان"; n <= 10 -> "$n مكالمات صوتية فائتة"; else -> "$n مكالمة صوتية فائتة" } },
    "مكالمة صوتية جارية", "جارٍ الاتصال…", "إنهاء المكالمة", "المكالمات الجارية")
  private fun words(ctx: Context) = if (arabic(ctx)) AR else EN

  /** Messages and Groups ring as messages; Calls ring as a phone call; missed calls are quiet. The user can change each in Settings. */
  fun channels(ctx: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val w = words(ctx)
    val m = nm(ctx)
    // "messages" is the channel the app has always used: the name is updated, the user's own choices for it are kept.
    m.createNotificationChannel(NotificationChannel("messages", w.messages, NotificationManager.IMPORTANCE_HIGH))
    m.createNotificationChannel(NotificationChannel("groups", w.groups, NotificationManager.IMPORTANCE_HIGH))
    m.createNotificationChannel(NotificationChannel("calls", w.calls, NotificationManager.IMPORTANCE_HIGH).apply {
      setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
      enableVibration(true)
    })
    m.createNotificationChannel(NotificationChannel("missed_calls", w.missedCalls, NotificationManager.IMPORTANCE_DEFAULT))
    // The call in progress: pinned at the top of the shade while the call lasts, as WhatsApp's "Ongoing voice call", but
    // without a sound or buzz of its own. Normal importance: a low one put it in the collapsed "silent" section (ColorOS).
    m.deleteNotificationChannel("ongoing_calls")
    m.createNotificationChannel(NotificationChannel("call_progress", w.ongoingCalls, NotificationManager.IMPORTANCE_DEFAULT).apply {
      setSound(null, null); enableVibration(false); setShowBadge(false)
    })
  }

  /** WhatsApp's "Ongoing voice call": the caller's name, a running clock once connected, Hang up, and a tap back into the
   *  call. Shown by OngoingCallService, which also keeps the microphone working while the app is not on screen. */
  fun ongoingCall(ctx: Context, cid: Int, name: String, since: Long, hangUp: PendingIntent): android.app.Notification {
    channels(ctx)
    val w = words(ctx)
    val person = Person.Builder().setName(name).setKey("call-$cid").setIcon(IconCompat.createWithBitmap(letter(name))).build()
    val b = NotificationCompat.Builder(ctx, "call_progress").setSmallIcon(smallIcon(ctx)).setColor(GREEN)
      .setCategory(NotificationCompat.CATEGORY_CALL).setOngoing(true).setOnlyAlertOnce(true)
      .setContentTitle(name).setContentText(if (since > 0) w.ongoing else w.calling)
      .setContentIntent(openApp(ctx, cid))
      .setStyle(NotificationCompat.CallStyle.forOngoingCall(person, hangUp))
    if (since > 0) b.setUsesChronometer(true).setWhen(since).setShowWhen(true)
    return b.build()
  }

  /** Back into the app (the call screen is on top of whatever was open), without opening a chat. */
  private fun openApp(ctx: Context, cid: Int): PendingIntent {
    val i = (ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: Intent()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
    return PendingIntent.getActivity(ctx, 3_000_000 + cid, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  /** Draws the push if it is ours to draw. False: expo-notifications shows it as before. */
  fun handle(ctx: Context, d: Map<String, String>): Boolean {
    if (d["enc"] != null) return false   // an encrypted chat's push: unchanged
    val cid = (d["circle"] ?: d["circleId"])?.toIntOrNull() ?: 0
    if (cid <= 0) return false           // statuses, reminders, support: unchanged
    channels(ctx)
    return when (d["category"]) {
      "call" -> when (d["kind"]) {
        "missed_call" -> { missedCall(ctx, cid, d); true }
        "incoming_call" -> { incomingCall(ctx, cid, d); true }
        "call_ended" -> { clearCall(ctx, cid); true }   // the ring ended (answered elsewhere, cancelled, timed out)
        else -> false
      }
      "message" -> { message(ctx, cid, d); true }
      // A server from before the richer push: the title is the sender (or the group), the text is the line.
      null -> if (d["url"] == null && d["title"] != null) { message(ctx, cid, d); true } else false
      else -> false
    }
  }

  // ---- messages --------------------------------------------------------------------------------------------------------

  private fun message(ctx: Context, cid: Int, d: Map<String, String>) {
    if (activeChat == cid) return   // the chat is open in front of the user: the message is already on screen
    prefs(ctx).edit().putString("d$cid", JSONObject(d as Map<*, *>).toString()).apply()
    val w = words(ctx)
    val hidden = d["kind"] == "hidden"
    val rich = d["category"] == "message"
    val group = d["isGroup"] == "true"
    val chatName = (if (rich) d["chatName"] else null) ?: d["title"] ?: "Tamtim"
    val senderName = if (rich) d["senderName"].orEmpty().ifEmpty { chatName } else d["title"] ?: "Tamtim"
    val text = if (hidden) (d["message"] ?: w.newMsg) else (if (rich) d["preview"] else null) ?: d["message"] ?: d["body"] ?: w.newMsg

    if (hidden) {
      // A locked chat or "show previews" off: only "New message", no name and no photo (WhatsApp's rule).
      val b = base(ctx, cid, "messages", d).setContentTitle("Tamtim").setContentText(text)
      d["act"]?.let { b.addAction(readAction(ctx, cid, it, w)) }
      post(ctx, tag(cid), CHAT_ID, b)
      summary(ctx)
      return
    }

    val senderKey = d["senderId"]?.let { "u$it" } ?: "n$senderName"
    val avatar = d["avatar"]?.let { photo(it, senderKey) } ?: letter(senderName)
    val sender = Person.Builder().setName(senderName).setKey(senderKey).setIcon(IconCompat.createWithBitmap(avatar)).build()
    val style = history(ctx, cid, w) ?: NotificationCompat.MessagingStyle(me(w))
    style.setGroupConversation(group)
    style.conversationTitle = if (group) chatName else null
    style.addMessage(NotificationCompat.MessagingStyle.Message(text, System.currentTimeMillis(), sender))

    val shortcut = shortcut(ctx, cid, chatName, if (group) letter(chatName, true) else avatar, if (group) null else sender)
    val b = base(ctx, cid, if (group) "groups" else "messages", d).setStyle(style)
      .setContentTitle(chatName).setContentText(if (group) "$senderName: $text" else text)
    if (!group) b.setLargeIcon(avatar)
    shortcut?.let { b.setShortcutInfo(it) }
    d["act"]?.let { b.addAction(replyAction(ctx, cid, it, w)).addAction(readAction(ctx, cid, it, w)) }
    post(ctx, tag(cid), CHAT_ID, b)
    summary(ctx)
  }

  /** After a reply from the notification: the reply shows in the same notification ("You: …"), quietly. */
  fun addMine(ctx: Context, cid: Int, text: String, sent: Boolean) {
    val raw = prefs(ctx).getString("d$cid", null) ?: return
    val j = JSONObject(raw)
    val d = j.keys().asSequence().associateWith { j.get(it).toString() }
    val w = words(ctx)
    val group = d["isGroup"] == "true"
    val chatName = d["chatName"] ?: d["title"] ?: "Tamtim"
    val style = history(ctx, cid, w) ?: NotificationCompat.MessagingStyle(me(w))
    style.setGroupConversation(group)
    style.conversationTitle = if (group) chatName else null
    style.addMessage(NotificationCompat.MessagingStyle.Message(if (sent) text else "$text\n${w.notSent}", System.currentTimeMillis(), null as Person?))
    val b = base(ctx, cid, if (group) "groups" else "messages", d).setStyle(style).setOnlyAlertOnce(true)
      .setContentTitle(chatName).setContentText(text)
    ShortcutManagerCompat.getDynamicShortcuts(ctx).firstOrNull { it.id == "chat-$cid" }?.let { b.setShortcutInfo(it) }
    d["act"]?.let { b.addAction(replyAction(ctx, cid, it, w)).addAction(readAction(ctx, cid, it, w)) }
    post(ctx, tag(cid), CHAT_ID, b)
  }

  /** Opening the chat, or Mark as read: its notifications go (also the ones from before this build), and its missed-call
   *  notice too, as WhatsApp does once Call back or Message has been tapped. */
  fun clear(ctx: Context, cid: Int) {
    val m = nm(ctx)
    for (s in m.activeNotifications) if (s.tag == tag(cid) || s.tag?.startsWith("${tag(cid)}:") == true) m.cancel(s.tag, s.id)
    m.cancel("missed-$cid", CALL_ID)
    summary(ctx)
  }

  private fun me(w: Words) = Person.Builder().setName(w.you).setKey("me").build()

  /** The messages already in this chat's notification, so the new one is added under them (as WhatsApp stacks them). */
  private fun history(ctx: Context, cid: Int, w: Words): NotificationCompat.MessagingStyle? {
    val s = nm(ctx).activeNotifications.firstOrNull { it.tag == tag(cid) && it.id == CHAT_ID } ?: return null
    val old = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(s.notification) ?: return null
    // Rebuilt around "You" in the reader's language; the messages (and their senders' photos) are kept.
    // Not `.apply { }`: MessagingStyle has its own apply(Notification.Builder) method, which Kotlin would pick.
    val style = NotificationCompat.MessagingStyle(me(w))
    for (m in old.messages) style.addMessage(m)
    return style
  }

  private fun base(ctx: Context, cid: Int, channel: String, d: Map<String, String>): NotificationCompat.Builder {
    val b = NotificationCompat.Builder(ctx, channel)
      .setSmallIcon(smallIcon(ctx)).setColor(GREEN)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE).setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true).setGroup(GROUP).setShowWhen(true).setWhen(System.currentTimeMillis())
      .setContentIntent(openChat(ctx, cid))
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
    (d["unread"] ?: d["badge"])?.toIntOrNull()?.let { b.setNumber(it) }   // the launcher's badge, where it shows one
    return b
  }

  private fun summary(ctx: Context) {
    val m = nm(ctx)
    val chats = m.activeNotifications.filter { it.id == CHAT_ID && it.tag?.startsWith("circle-") == true }
    if (chats.isEmpty()) { m.cancel(SUMMARY_TAG, SUMMARY_ID); return }
    val w = words(ctx)
    val inbox = NotificationCompat.InboxStyle()
    var count = 0
    for (s in chats) {
      val st = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(s.notification)
      val last = st?.messages?.lastOrNull()
      count += st?.messages?.size ?: 1
      val who = st?.conversationTitle ?: last?.person?.name ?: s.notification.extras.getCharSequence(NotificationCompat.EXTRA_TITLE)
      inbox.addLine("$who: ${last?.text ?: s.notification.extras.getCharSequence(NotificationCompat.EXTRA_TEXT) ?: ""}")
    }
    inbox.setSummaryText(w.summary(count, chats.size))
    val b = NotificationCompat.Builder(ctx, "messages").setSmallIcon(smallIcon(ctx)).setColor(GREEN)
      .setStyle(inbox).setContentTitle("Tamtim").setContentText(w.summary(count, chats.size))
      .setGroup(GROUP).setGroupSummary(true).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
      .setAutoCancel(true).setContentIntent(openApp(ctx))
    post(ctx, SUMMARY_TAG, SUMMARY_ID, b)
  }

  // ---- calls -----------------------------------------------------------------------------------------------------------

  /** As WhatsApp: the caller's name and photo, "Missed voice call" (or "3 missed voice calls" when they tried again), the
   *  time, and Call back / Message. A hidden-preview push (a locked chat) keeps the plain title and no photo. */
  private fun missedCall(ctx: Context, cid: Int, d: Map<String, String>) {
    val w = words(ctx)
    val name = d["senderName"] ?: d["title"] ?: "Tamtim"
    val open = d["senderName"] != null
    val key = d["senderId"]?.let { "u$it" } ?: "n$name"
    // How many calls from this chat are still unseen: the one already on screen says, plus this one.
    val before = try { nm(ctx).activeNotifications.firstOrNull { it.tag == "missed-$cid" && it.id == CALL_ID }?.notification?.extras?.getInt(EXTRA_MISSED, 0) ?: 0 } catch (e: Exception) { 0 }
    val n = before + 1
    val b = NotificationCompat.Builder(ctx, "missed_calls").setSmallIcon(smallIcon(ctx)).setColor(GREEN)
      .setCategory(NotificationCompat.CATEGORY_MISSED_CALL).setAutoCancel(true)
      .setContentTitle(name).setContentText(w.missedN(n)).setNumber(n)
      .setWhen(System.currentTimeMillis()).setShowWhen(true)
      .addExtras(android.os.Bundle().apply { putInt(EXTRA_MISSED, n) })
      .setContentIntent(openChat(ctx, cid))
    if (open) {
      b.setLargeIcon(d["avatar"]?.let { photo(it, key) } ?: letter(name))
      // Call back rings them straight away from the chat; Message opens the chat to write. One-to-one only, as WhatsApp.
      if (d["isGroup"] != "true" && d["isGroup"] != "1") {
        b.addAction(NotificationCompat.Action.Builder(IconCompat.createWithResource(ctx, smallIcon(ctx)), w.callBack, openChat(ctx, cid, "callback", 1_000_000)).build())
        b.addAction(NotificationCompat.Action.Builder(IconCompat.createWithResource(ctx, smallIcon(ctx)), w.message, openChat(ctx, cid, null, 2_000_000)).build())
      }
    }
    clearCall(ctx, cid, reason = "missed")   // the ring is over
    // Its own slot: "call_ended" clears the ringing notification only, never the missed-call notice (WhatsApp keeps it).
    post(ctx, "missed-$cid", CALL_ID, b)
  }

  /** A ringing call while the app is closed: full screen on a locked phone, Answer and Decline (CallStyle on Android 12+). */
  /** A call rings: handed to Android's Telecom (Bluetooth, car, phone calls on hold), which then asks for the ring notice
   *  (TamtimCallService). Without Telecom (Android 7, or refused) the notice is shown straight away, as before. */
  private fun incomingCall(ctx: Context, cid: Int, d: Map<String, String>) {
    val ring = android.os.Bundle().apply { d.forEach { (k, v) -> putString(k, v) } }
    if (!CallSystem.incoming(ctx, cid, d["senderName"] ?: d["title"] ?: "Tamtim", ring)) ringNotice(ctx, cid, d)
  }

  /** Answer on the ring: the app opens on the chat and answers. */
  fun answerIntent(ctx: Context, cid: Int): PendingIntent = openChat(ctx, cid, "call")

  /** The full-screen ring, WhatsApp's: name, photo, Answer and Decline. */
  fun ringNotice(ctx: Context, cid: Int, d: Map<String, String>, stillRinging: () -> Boolean = { true }) {
    val w = words(ctx)
    val name = d["senderName"] ?: d["title"] ?: "Tamtim"
    val key = d["senderId"]?.let { "u$it" } ?: "n$name"
    val pic = d["avatar"]?.let { photo(it, key) } ?: letter(name)
    val caller = Person.Builder().setName(name).setKey(key).setIcon(IconCompat.createWithBitmap(pic)).setImportant(true).build()
    val answer = openChat(ctx, cid, "call")
    val decline = PendingIntent.getBroadcast(ctx, cid, Intent(ctx, ActionReceiver::class.java).setAction(ACTION_DECLINE)
      .putExtra("cid", cid).putExtra("t", d["act"]).putExtra("call", d["call"]), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val b = NotificationCompat.Builder(ctx, "calls").setSmallIcon(smallIcon(ctx)).setColor(GREEN)
      .setCategory(NotificationCompat.CATEGORY_CALL).setPriority(NotificationCompat.PRIORITY_MAX)
      .setContentTitle(name).setContentText(w.incoming).setLargeIcon(pic)
      .setOngoing(true).setAutoCancel(true).setTimeoutAfter(45_000)
      .setFullScreenIntent(answer, true).setContentIntent(answer)
      .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, decline, answer))
    if (!stillRinging()) return   // ended while the photo loaded
    post(ctx, "call-$cid", CALL_ID, b)
    // As WhatsApp: the caller sees "Ringing…" once this phone really rings, which with the app closed only this code knows
    // (no JavaScript runs to ask the server). Only for a ring the phone can show: notifications on and the calls channel not
    // silenced. The signed token in the push says who and which chat; the server checks it as it does for Decline.
    val act = d["act"]
    if (act != null && canRing(ctx) && !callAct(ctx, cid, "ringing", act, d["call"])) Log.w(TAG, "could not say the call rings")
  }

  /** Declined with the app closed, from a car, a headset or the system (not the notice's own button, ActionReceiver): the ring
   *  goes at once, and the server tells the caller, with the signed token the push brought. */
  fun declineClosed(ctx: Context, cid: Int, act: String?, call: String?) {
    nm(ctx).cancel("call-$cid", CALL_ID)
    if (act != null) Thread { if (!callAct(ctx, cid, "decline", act, call)) Log.w(TAG, "could not decline the call") }.start()
  }

  /** POST /api/push/act/<what> for a ringing call; never on the main thread. */
  private fun callAct(ctx: Context, cid: Int, what: String, act: String, call: String?): Boolean = try {
    val c = URL(apiFor(ctx, cid) + "/api/push/act/" + what).openConnection() as HttpURLConnection
    c.requestMethod = "POST"; c.doOutput = true; c.connectTimeout = 5000; c.readTimeout = 5000
    c.setRequestProperty("content-type", "application/json")
    val body = JSONObject().put("t", act).apply { call?.let { put("call", it) } }
    c.outputStream.use { it.write(body.toString().toByteArray()) }
    val ok = c.responseCode in 200..299
    c.disconnect(); ok
  } catch (e: Exception) { false }

  /** Would a ringing call be shown at all: notifications allowed for the app, and its calls channel not turned off. */
  private fun canRing(ctx: Context): Boolean {
    if (!NotificationManagerCompat.from(ctx).areNotificationsEnabled()) return false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val ch = nm(ctx).getNotificationChannel("calls") ?: return true
      if (ch.importance == NotificationManager.IMPORTANCE_NONE) return false
    }
    return true
  }

  /** When each chat's ring was last taken down (silenced, answered, over): a ring still being built then is not shown. */
  private val cleared = java.util.concurrent.ConcurrentHashMap<Int, Long>()
  fun clearedSince(cid: Int, t: Long): Boolean = (cleared[cid] ?: 0L) >= t

  /** The ring notice goes; with endCall the call Telecom holds for it ends too (declined, missed, or over elsewhere). */
  fun clearCall(ctx: Context, cid: Int, endCall: Boolean = true, reason: String = "remote") {
    cleared[cid] = android.os.SystemClock.elapsedRealtime()
    nm(ctx).cancel("call-$cid", CALL_ID)
    if (endCall) CallSystem.end(cid, reason)
  }

  // ---- pieces ----------------------------------------------------------------------------------------------------------

  private fun replyAction(ctx: Context, cid: Int, act: String, w: Words): NotificationCompat.Action {
    val input = RemoteInput.Builder(KEY_REPLY).setLabel(w.reply).build()
    // Mutable: Android writes the typed text into it.
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)
    val pi = PendingIntent.getBroadcast(ctx, cid * 4 + 1, Intent(ctx, ActionReceiver::class.java).setAction(ACTION_REPLY)
      .putExtra("cid", cid).putExtra("t", act), flags)
    return NotificationCompat.Action.Builder(IconCompat.createWithResource(ctx, smallIcon(ctx)), w.reply, pi)
      .addRemoteInput(input).setAllowGeneratedReplies(true).setShowsUserInterface(false)
      .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY).build()
  }

  private fun readAction(ctx: Context, cid: Int, act: String, w: Words): NotificationCompat.Action {
    val pi = PendingIntent.getBroadcast(ctx, cid * 4 + 2, Intent(ctx, ActionReceiver::class.java).setAction(ACTION_READ)
      .putExtra("cid", cid).putExtra("t", act), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    return NotificationCompat.Action.Builder(IconCompat.createWithResource(ctx, smallIcon(ctx)), w.read, pi)
      .setShowsUserInterface(false).setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ).build()
  }

  /** The chat's own address (app/chat/[id].tsx): tapping opens exactly that chat. */
  private fun openChat(ctx: Context, cid: Int, extra: String? = null, slot: Int = 0): PendingIntent {
    val uri = Uri.parse("tamtim://chat/$cid${if (extra != null) "?open=$extra" else ""}")
    val i = Intent(Intent.ACTION_VIEW, uri).setPackage(ctx.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    // `slot` keeps buttons apart: two PendingIntents with the same request code would overwrite each other's link.
    return PendingIntent.getActivity(ctx, slot + cid * 4 + (if (extra != null) 3 else 0), i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun openApp(ctx: Context): PendingIntent {
    val i = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: Intent()
    return PendingIntent.getActivity(ctx, 0, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  /** A conversation shortcut: Android then shows the chat in the Conversations section, with its photo. */
  private fun shortcut(ctx: Context, cid: Int, name: String, pic: Bitmap, person: Person?): ShortcutInfoCompat? = try {
    val sc = ShortcutInfoCompat.Builder(ctx, "chat-$cid").setShortLabel(name).setLongLived(true)
      .setIcon(IconCompat.createWithAdaptiveBitmap(adaptive(pic)))
      .setIntent(Intent(Intent.ACTION_VIEW, Uri.parse("tamtim://chat/$cid")).setPackage(ctx.packageName))
      .setLocusId(LocusIdCompat("chat-$cid"))
      .apply { if (person != null) setPerson(person) }
      .build()
    ShortcutManagerCompat.pushDynamicShortcut(ctx, sc)
    sc
  } catch (e: Exception) { Log.w(TAG, "shortcut: ${e.message}"); null }

  private fun smallIcon(ctx: Context): Int {
    val id = ctx.resources.getIdentifier("notification_icon", "drawable", ctx.packageName)
    return if (id != 0) id else ctx.applicationInfo.icon
  }

  private fun post(ctx: Context, tag: String, id: Int, b: NotificationCompat.Builder) {
    try { nm(ctx).notify(tag, id, b.build()) } catch (e: SecurityException) { Log.w(TAG, "notifications not allowed") }
  }

  // The sender's photo, round. The address is signed for a day (server/lib/pushActions.ts); a few are kept in memory.
  private val photos = LruCache<String, Bitmap>(24)
  private fun photo(url: String, key: String): Bitmap? {
    photos.get(key)?.let { return it }
    return try {
      val c = URL(url).openConnection() as HttpURLConnection
      c.connectTimeout = 4000; c.readTimeout = 4000
      val bmp = c.inputStream.use { BitmapFactory.decodeStream(it) } ?: return null
      round(bmp).also { photos.put(key, it) }
    } catch (e: Exception) { null }
  }

  private fun round(src: Bitmap, size: Int = 192): Bitmap {
    val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val c = Canvas(out)
    val p = Paint(Paint.ANTI_ALIAS_FLAG)
    c.drawOval(RectF(0f, 0f, size.toFloat(), size.toFloat()), p)
    p.xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC_IN)
    val side = minOf(src.width, src.height)
    val from = Rect((src.width - side) / 2, (src.height - side) / 2, (src.width + side) / 2, (src.height + side) / 2)
    c.drawBitmap(src, from, Rect(0, 0, size, size), p)
    return out
  }

  /** No photo: a grey circle with the first letter, as the app shows people without one. */
  private fun letter(name: String, group: Boolean = false, size: Int = 192): Bitmap {
    val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val c = Canvas(out)
    c.drawOval(RectF(0f, 0f, size.toFloat(), size.toFloat()), Paint(Paint.ANTI_ALIAS_FLAG).apply { color = if (group) 0xFF2A7A57.toInt() else 0xFF6B7C85.toInt() })
    val ch = name.trim().firstOrNull()?.uppercase() ?: "?"
    val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFFFFFFF.toInt(); textSize = size * 0.45f; typeface = Typeface.DEFAULT_BOLD; textAlign = Paint.Align.CENTER }
    c.drawText(ch, size / 2f, size / 2f - (p.descent() + p.ascent()) / 2, p)
    return out
  }

  /** Adaptive icons are cropped to the middle 72 of 108: the round photo goes in that middle. */
  private fun adaptive(pic: Bitmap): Bitmap {
    val size = 288
    val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val inset = (size * 18 / 108f).toInt()
    Canvas(out).drawBitmap(pic, null, Rect(inset, inset, size - inset, size - inset), Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
    return out
  }
}
