package family.tamtim.push

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.OutcomeReceiver
import android.telecom.CallAudioState
import android.telecom.CallEndpoint
import android.telecom.CallEndpointException
import android.telecom.Connection
import android.telecom.ConnectionRequest
import android.telecom.ConnectionService
import android.telecom.DisconnectCause
import android.telecom.PhoneAccount
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import android.util.Log
import androidx.annotation.RequiresApi
import java.util.concurrent.ConcurrentHashMap

/**
 * Tamtim calls as Android's own calls (a self-managed ConnectionService, Android 8 and later), as WhatsApp does:
 *  - Bluetooth headsets and car audio get the call, and their buttons answer and hang up;
 *  - a mobile-network call that comes in puts ours on hold (and back), instead of both fighting for the microphone;
 *  - speaker / earpiece / Bluetooth are switched through Telecom, which owns the routing during a call.
 * The ring the user sees is still our own full-screen notification (onShowIncomingCallUi draws it). The sound itself is
 * WebRTC's, so nothing here depends on the call provider. Older Android, or Telecom refusing: everything goes on as before.
 */
@RequiresApi(Build.VERSION_CODES.O)
class TamtimCallService : ConnectionService() {

  override fun onCreateIncomingConnection(account: PhoneAccountHandle?, request: ConnectionRequest): Connection {
    val x = request.extras?.getBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS) ?: request.extras ?: Bundle()
    // The call ended while Telecom was setting it up (cancelled, or answered and hung up elsewhere): nothing to ring.
    if (CallSystem.settle(x.getInt("cid"))) return Connection.createCanceledConnection()
    val c = CallSystem.make(applicationContext, x, incoming = true)
    // Answered already in the app (the call came in while it was open): straight to active, no ring of ours.
    if (x.getBoolean("answered")) c.setActive() else { c.setRinging(); c.ringFor() }
    return c
  }

  override fun onCreateIncomingConnectionFailed(account: PhoneAccountHandle?, request: ConnectionRequest) {
    // Telecom will not take it (another call it cannot hold, for one): the ring is shown the old way.
    val x = request.extras?.getBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS) ?: request.extras ?: return
    // Only the request is dropped: a Connection already there for this chat (an earlier report of the same ring) stays.
    val over = CallSystem.settle(x.getInt("cid"))
    if (!over && !x.getBoolean("inApp") && !x.getBoolean("answered")) CallSystem.ringFallback(applicationContext, x)
  }

  override fun onCreateOutgoingConnection(account: PhoneAccountHandle?, request: ConnectionRequest): Connection {
    val x = request.extras?.getBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS) ?: request.extras ?: Bundle()
    if (CallSystem.settle(x.getInt("cid"))) return Connection.createCanceledConnection()   // hung up before Telecom got here
    return CallSystem.make(applicationContext, x, incoming = false).apply { setDialing() }
  }

  override fun onCreateOutgoingConnectionFailed(account: PhoneAccountHandle?, request: ConnectionRequest) {
    val x = request.extras?.getBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS) ?: request.extras ?: return
    CallSystem.settle(x.getInt("cid"))   // the call itself goes on in the app, only without the system's help
  }
}

/** One Tamtim call as Telecom sees it. Every user action on it (car, headset, lock screen, a phone call coming in) goes to the app. */
@RequiresApi(Build.VERSION_CODES.O)
class TamtimConnection(private val ctx: Context, val cid: Int, private val ring: Bundle) : Connection() {
  init {
    connectionProperties = PROPERTY_SELF_MANAGED
    connectionCapabilities = CAPABILITY_HOLD or CAPABILITY_SUPPORT_HOLD or CAPABILITY_MUTE
    audioModeIsVoip = true
    setAddress(CallSystem.address(cid), TelecomManager.PRESENTATION_ALLOWED)
    setCallerDisplayName(ring.getString("name") ?: "Tamtim", TelecomManager.PRESENTATION_ALLOWED)
  }

  /** Telecom says now is the moment to show the ring: our own full-screen notification, unless the app shows it. */
  override fun onShowIncomingCallUi() {
    // Off the main thread (the notice loads the caller's photo and tells the server it rings), and only if still ringing then.
    if (!ring.getBoolean("inApp")) CallSystem.ringFallback(ctx, ring) { state == STATE_RINGING }
  }

  private val main = Handler(Looper.getMainLooper())
  /** A ring nobody answers ends here too, if the server's "call ended" never arrives (the notice itself times out at 45 s). */
  fun ringFor(ms: Long = 46_000) {
    main.postDelayed({ if (state == STATE_RINGING) { ChatNotifier.clearCall(ctx, cid, endCall = false); end(DisconnectCause.MISSED) } }, ms)
  }

  override fun onAnswer() { CallSystem.action(ctx, cid, "answer", ring) }
  override fun onAnswer(videoState: Int) { onAnswer() }
  override fun onReject() { declinePushed(); CallSystem.action(ctx, cid, "reject", ring); end(DisconnectCause.REJECTED) }
  override fun onDisconnect() { if (state == STATE_RINGING) declinePushed(); CallSystem.action(ctx, cid, "end", ring); end(DisconnectCause.LOCAL) }

  /** A ring that came by push (the app closed or asleep in the background, so its JavaScript may know nothing of the call):
   *  declined here, natively, the ring stops and the caller is told. A decline from the app as well does no harm. */
  private fun declinePushed() {
    if (!ring.getBoolean("inApp")) ChatNotifier.declineClosed(ctx, cid, ring.getString("act"), ring.getString("call"))
  }
  override fun onAbort() { Log.i(TAG, "Telecom aborted call $cid"); end(DisconnectCause.CANCELED) }
  override fun onHold() { setOnHold(); CallSystem.action(ctx, cid, "hold") }
  override fun onUnhold() { setActive(); CallSystem.action(ctx, cid, "unhold") }
  override fun onSilence() { ChatNotifier.clearCall(ctx, cid, endCall = false) }   // the volume key while it rings

  @Deprecated("Android 14 reports endpoints instead; kept for 8–13")
  override fun onCallAudioStateChanged(state: CallAudioState) {
    if (Build.VERSION.SDK_INT >= 34) return
    CallSystem.audio(routeName(state.route), allRoutes(state.supportedRouteMask), state.isMuted)
  }

  @RequiresApi(34) override fun onCallEndpointChanged(endpoint: CallEndpoint) { current = endpoint; report() }
  @RequiresApi(34) override fun onAvailableCallEndpointsChanged(list: List<CallEndpoint>) { endpoints = list; report() }
  @RequiresApi(34) override fun onMuteStateChanged(isMuted: Boolean) { muted = isMuted; report() }

  private var current: Any? = null
  private var endpoints: List<Any> = emptyList()
  private var muted = false

  @RequiresApi(34)
  private fun report() {
    // Until Telecom says where the sound is, nothing is reported (a guess of "earpiece" would undo a Speaker tap).
    val cur = (current as? CallEndpoint)?.let { endpointName(it.endpointType) } ?: return
    CallSystem.audio(cur, endpoints.mapNotNull { (it as? CallEndpoint)?.let { e -> endpointName(e.endpointType) } }.distinct(), muted)
  }

  /** Speaker, earpiece, Bluetooth or a wired headset, as the app asks. */
  fun route(to: String) {
    if (Build.VERSION.SDK_INT >= 34) {
      val e = endpoints.mapNotNull { it as? CallEndpoint }.firstOrNull { endpointName(it.endpointType) == to } ?: return
      requestCallEndpointChange(e, ctx.mainExecutor, object : OutcomeReceiver<Void, CallEndpointException> {
        override fun onResult(r: Void?) {}
        override fun onError(err: CallEndpointException) { Log.w(TAG, "route $to refused: ${err.code}") }
      })
    } else {
      val r = when (to) { "speaker" -> CallAudioState.ROUTE_SPEAKER; "bluetooth" -> CallAudioState.ROUTE_BLUETOOTH
        "wired" -> CallAudioState.ROUTE_WIRED_HEADSET; else -> CallAudioState.ROUTE_EARPIECE }
      @Suppress("DEPRECATION") setAudioRoute(r)
    }
  }

  fun end(cause: Int) {
    if (state == STATE_DISCONNECTED) return
    main.removeCallbacksAndMessages(null)
    setDisconnected(DisconnectCause(cause)); destroy(); CallSystem.forget(cid, this)
  }

  companion object {
    private const val TAG = "TamtimCall"
    fun routeName(r: Int) = when (r) { CallAudioState.ROUTE_SPEAKER -> "speaker"; CallAudioState.ROUTE_BLUETOOTH -> "bluetooth"
      CallAudioState.ROUTE_WIRED_HEADSET -> "wired"; CallAudioState.ROUTE_STREAMING -> "streaming"; else -> "earpiece" }
    fun allRoutes(mask: Int) = listOf(CallAudioState.ROUTE_EARPIECE, CallAudioState.ROUTE_SPEAKER, CallAudioState.ROUTE_BLUETOOTH,
      CallAudioState.ROUTE_WIRED_HEADSET).filter { mask and it != 0 }.map { routeName(it) }
    @RequiresApi(34)
    fun endpointName(t: Int) = when (t) { CallEndpoint.TYPE_SPEAKER -> "speaker"; CallEndpoint.TYPE_BLUETOOTH -> "bluetooth"
      CallEndpoint.TYPE_WIRED_HEADSET -> "wired"; CallEndpoint.TYPE_STREAMING -> "streaming"; else -> "earpiece" }
  }
}

/** The calls Telecom holds for us, one per chat, and the way the app and the push code reach them. */
object CallSystem {
  private const val TAG = "TamtimCall"
  private val calls = ConcurrentHashMap<Int, Any>()   // TamtimConnection (Any: the class exists only on Android 8+)
  /** Set by the module while the app runs: (event, data) to JavaScript. */
  @Volatile var emit: ((String, Map<String, Any?>) -> Unit)? = null
  /** Asked of Telecom, which has not made the Connection yet (it does so a moment later): chat -> (when asked, ended meanwhile). */
  private val pending = ConcurrentHashMap<Int, Pair<Long, Boolean>>()

  /** Telecom answered a request for this chat (with a Connection or a refusal): true if the call was over by then. */
  internal fun settle(cid: Int): Boolean = pending.remove(cid)?.second == true

  /** A request for this chat is on its way: not one already over, and not one Telecom dropped without a word (after 5 s). */
  private fun asking(cid: Int): Boolean = pending[cid]?.let { !it.second && SystemClock.elapsedRealtime() - it.first < 5_000 } == true
  private fun ask(cid: Int) { pending[cid] = SystemClock.elapsedRealtime() to false }

  private fun ok() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O

  /** The call's address. A SIP form: some makers' Telecom (Oppo's ColorOS) refuses a call whose address is neither a number nor
   *  SIP ("number is empty"), and a plain number is no good either: chat 112 or 911 must never look like an emergency call. */
  fun address(cid: Int): Uri = Uri.fromParts(PhoneAccount.SCHEME_SIP, "c$cid@tamtim.family", null)

  @RequiresApi(Build.VERSION_CODES.O)
  private fun handle(ctx: Context) = PhoneAccountHandle(ComponentName(ctx, TamtimCallService::class.java), "tamtim")

  /** Telecom has to know the app as a calling app (its own calls, not the phone's) before it takes any. */
  @RequiresApi(Build.VERSION_CODES.O)
  private fun telecom(ctx: Context): TelecomManager? = try {
    val tm = ctx.getSystemService(Context.TELECOM_SERVICE) as TelecomManager
    tm.registerPhoneAccount(PhoneAccount.builder(handle(ctx), "Tamtim").setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
      .setSupportedUriSchemes(listOf(PhoneAccount.SCHEME_SIP)).build())
    tm
  } catch (e: Exception) { Log.w(TAG, "telecom unavailable: ${e.message}"); null }

  @RequiresApi(Build.VERSION_CODES.O)
  internal fun make(ctx: Context, x: Bundle, incoming: Boolean): TamtimConnection {
    val cid = x.getInt("cid")
    (calls[cid] as? TamtimConnection)?.end(DisconnectCause.OTHER)   // a stale one for the same chat
    return TamtimConnection(ctx, cid, x).also { calls[cid] = it }
  }

  internal fun forget(cid: Int, only: Any? = null) { if (only == null) calls.remove(cid) else calls.remove(cid, only) }

  /** A call rings (from the push with the app closed, or in the app). False: Telecom is not there, ring the old way. */
  fun incoming(ctx: Context, cid: Int, name: String, ring: Bundle, inApp: Boolean = false, answered: Boolean = false): Boolean {
    if (!ok() || cid <= 0) return false
    if (calls.containsKey(cid) || asking(cid)) return true   // the push and the app both report the same ring
    val tm = telecom(ctx) ?: return false
    val x = Bundle(ring).apply { putInt("cid", cid); putString("name", name); putBoolean("inApp", inApp); putBoolean("answered", answered) }
    return try {
      if (!tm.isIncomingCallPermitted(handle(ctx)) && !answered) return false
      ask(cid)
      tm.addNewIncomingCall(handle(ctx), Bundle().apply { putBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS, x) })
      true
    } catch (e: Exception) { pending.remove(cid); Log.w(TAG, "incoming refused: ${e.message}"); false }
  }

  /** I call someone: Telecom knows from the start, so Bluetooth carries the ringback too. */
  fun outgoing(ctx: Context, cid: Int, name: String) {
    if (!ok() || cid <= 0 || calls.containsKey(cid) || asking(cid)) return
    val tm = telecom(ctx) ?: return
    try {
      if (!tm.isOutgoingCallPermitted(handle(ctx))) return
      val x = Bundle().apply { putInt("cid", cid); putString("name", name); putBoolean("inApp", true) }
      ask(cid)
      tm.placeCall(CallSystem.address(cid), Bundle().apply {
        putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, handle(ctx)); putBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS, x)
      })
    } catch (e: SecurityException) { pending.remove(cid); Log.w(TAG, "outgoing refused: ${e.message}") }
    catch (e: Exception) { pending.remove(cid); Log.w(TAG, "outgoing: ${e.message}") }
  }

  /** The call connected (answered here, or the other side answered mine). */
  fun active(ctx: Context, cid: Int) {
    ChatNotifier.clearCall(ctx, cid, endCall = false)   // the ring notice goes once the call is on
    if (!ok()) return
    val c = calls[cid] as? TamtimConnection ?: return
    if (c.state != Connection.STATE_ACTIVE) c.setActive()
  }

  /** The call is over, for any reason. */
  fun end(cid: Int, reason: String) {
    if (!ok()) return
    // Not made yet: Telecom will be told it is over when it asks for the Connection (settle).
    val c = calls[cid] as? TamtimConnection ?: run { pending.computeIfPresent(cid) { _, v -> v.first to true }; return }
    c.end(when (reason) { "missed" -> DisconnectCause.MISSED; "rejected" -> DisconnectCause.REJECTED; "remote" -> DisconnectCause.REMOTE
      "busy" -> DisconnectCause.BUSY; "error" -> DisconnectCause.ERROR; else -> DisconnectCause.LOCAL })
  }

  fun endAll() { if (ok()) calls.keys.toList().forEach { end(it, "local") } }

  fun route(to: String) { if (ok()) calls.values.forEach { (it as? TamtimConnection)?.route(to) } }

  internal fun audio(route: String, routes: List<String>, muted: Boolean) {
    Log.i(TAG, "audio route $route of $routes, muted $muted")   // to match against the app's speaker button when it disagrees
    emit?.invoke("callAudio", mapOf("route" to route, "routes" to routes, "muted" to muted))
  }

  /** Something the user did through the system. With the app not running, Answer opens it on the ring (as the notice does). */
  internal fun action(ctx: Context, cid: Int, what: String, ring: Bundle? = null) {
    Log.i(TAG, "system action $what on call $cid")   // a car, headset, lock screen or Telecom itself (not the app's own buttons)
    val e = emit
    e?.invoke("callAction", mapOf("action" to what, "circle" to cid))
    // Answer opens the app on the call when its JavaScript cannot be relied on to know of it: not running, or the ring came
    // by push while it slept in the background. (An answer reaching the app twice is harmless: only a ringing call is taken.)
    if (what == "answer" && (e == null || ring?.getBoolean("inApp") == false)) try { ChatNotifier.answerIntent(ctx, cid).send() } catch (x: Exception) { Log.w(TAG, "answer: ${x.message}") }
  }

  internal fun ringFallback(ctx: Context, x: Bundle, stillRinging: () -> Boolean = { true }) {
    val d = HashMap<String, String>()
    for (k in x.keySet()) (x.get(k) as? String)?.let { d[k] = it }
    val cid = x.getInt("cid")
    // Silenced (volume key) or over while the photo loads: no notice after all.
    val since = SystemClock.elapsedRealtime()
    val live = { stillRinging() && !ChatNotifier.clearedSince(cid, since) }
    Thread { try { ChatNotifier.ringNotice(ctx, cid, d, live) } catch (e: Exception) { Log.w(TAG, "ring: ${e.message}") } }.start()
  }
}
