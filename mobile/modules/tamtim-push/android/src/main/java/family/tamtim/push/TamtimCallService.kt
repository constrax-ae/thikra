package family.tamtim.push

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Bundle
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
    val c = CallSystem.make(applicationContext, x, incoming = true)
    // Answered already in the app (the call came in while it was open): straight to active, no ring of ours.
    if (x.getBoolean("answered")) c.setActive() else c.setRinging()
    return c
  }

  override fun onCreateIncomingConnectionFailed(account: PhoneAccountHandle?, request: ConnectionRequest) {
    // Telecom will not take it (another call it cannot hold, for one): the ring is shown the old way.
    val x = request.extras?.getBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS) ?: request.extras ?: return
    CallSystem.forget(x.getInt("cid"))
    if (!x.getBoolean("inApp") && !x.getBoolean("answered")) CallSystem.ringFallback(applicationContext, x)
  }

  override fun onCreateOutgoingConnection(account: PhoneAccountHandle?, request: ConnectionRequest): Connection {
    val x = request.extras?.getBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS) ?: request.extras ?: Bundle()
    return CallSystem.make(applicationContext, x, incoming = false).apply { setDialing() }
  }

  override fun onCreateOutgoingConnectionFailed(account: PhoneAccountHandle?, request: ConnectionRequest) {
    val x = request.extras?.getBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS) ?: request.extras ?: return
    CallSystem.forget(x.getInt("cid"))   // the call itself goes on in the app, only without the system's help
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
    if (!ring.getBoolean("inApp")) CallSystem.ringFallback(ctx, ring)
  }

  override fun onAnswer() { CallSystem.action(ctx, cid, "answer") }
  override fun onAnswer(videoState: Int) { onAnswer() }
  override fun onReject() { CallSystem.action(ctx, cid, "reject"); end(DisconnectCause.REJECTED) }
  override fun onDisconnect() { CallSystem.action(ctx, cid, "end"); end(DisconnectCause.LOCAL) }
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
    val cur = (current as? CallEndpoint)?.let { endpointName(it.endpointType) } ?: "earpiece"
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
    if (calls.containsKey(cid)) return true   // the push and the app both report the same ring
    val tm = telecom(ctx) ?: return false
    val x = Bundle(ring).apply { putInt("cid", cid); putString("name", name); putBoolean("inApp", inApp); putBoolean("answered", answered) }
    return try {
      if (!tm.isIncomingCallPermitted(handle(ctx)) && !answered) return false
      tm.addNewIncomingCall(handle(ctx), Bundle().apply { putBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS, x) })
      true
    } catch (e: Exception) { Log.w(TAG, "incoming refused: ${e.message}"); false }
  }

  /** I call someone: Telecom knows from the start, so Bluetooth carries the ringback too. */
  fun outgoing(ctx: Context, cid: Int, name: String) {
    if (!ok() || cid <= 0 || calls.containsKey(cid)) return
    val tm = telecom(ctx) ?: return
    try {
      if (!tm.isOutgoingCallPermitted(handle(ctx))) return
      val x = Bundle().apply { putInt("cid", cid); putString("name", name); putBoolean("inApp", true) }
      tm.placeCall(CallSystem.address(cid), Bundle().apply {
        putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, handle(ctx)); putBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS, x)
      })
    } catch (e: SecurityException) { Log.w(TAG, "outgoing refused: ${e.message}") } catch (e: Exception) { Log.w(TAG, "outgoing: ${e.message}") }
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
    val c = calls[cid] as? TamtimConnection ?: return
    c.end(when (reason) { "missed" -> DisconnectCause.MISSED; "rejected" -> DisconnectCause.REJECTED; "remote" -> DisconnectCause.REMOTE
      "busy" -> DisconnectCause.BUSY; "error" -> DisconnectCause.ERROR; else -> DisconnectCause.LOCAL })
  }

  fun endAll() { if (ok()) calls.keys.toList().forEach { end(it, "local") } }

  fun route(to: String) { if (ok()) calls.values.forEach { (it as? TamtimConnection)?.route(to) } }

  internal fun audio(route: String, routes: List<String>, muted: Boolean) =
    emit?.invoke("callAudio", mapOf("route" to route, "routes" to routes, "muted" to muted))

  /** Something the user did through the system. With the app not running, Answer opens it on the ring (as the notice does). */
  internal fun action(ctx: Context, cid: Int, what: String) {
    Log.i(TAG, "system action $what on call $cid")   // a car, headset, lock screen or Telecom itself (not the app's own buttons)
    val e = emit
    if (e != null) { e("callAction", mapOf("action" to what, "circle" to cid)); return }
    if (what == "answer") try { ChatNotifier.answerIntent(ctx, cid).send() } catch (x: Exception) { Log.w(TAG, "answer: ${x.message}") }
  }

  internal fun ringFallback(ctx: Context, x: Bundle) {
    val d = HashMap<String, String>()
    for (k in x.keySet()) (x.get(k) as? String)?.let { d[k] = it }
    ChatNotifier.ringNotice(ctx, x.getInt("cid"), d)
  }
}
