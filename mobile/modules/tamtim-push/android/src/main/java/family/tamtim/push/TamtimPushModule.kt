package family.tamtim.push

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class TamtimPushModule : Module() {
  private val ctx get() = requireNotNull(appContext.reactContext).applicationContext

  override fun definition() = ModuleDefinition {
    Name("TamtimPush")
    Function("configure") { api: String, lang: String -> ChatNotifier.configure(ctx, api, lang) }
    Function("setActiveChat") { id: Int -> ChatNotifier.activeChat = id }
    Function("clearChat") { id: Int -> ChatNotifier.clear(ctx, id) }
    // A voice call in progress: the pinned notification and the service that keeps the microphone in the background.
    Events("hangUp", "callAction", "callAudio")
    OnCreate {
      OngoingCallService.onHangUp = { sendEvent("hangUp", mapOf<String, Any>()) }
      CallSystem.emit = { name, data -> sendEvent(name, data) }
    }
    OnDestroy { OngoingCallService.onHangUp = null; CallSystem.emit = null; CallSystem.endAll() }
    // The call as Android's Telecom sees it (TamtimCallService): Bluetooth/car, hold for a phone call, audio routes.
    Function("callIncoming") { circle: Int, name: String, answered: Boolean -> CallSystem.incoming(ctx, circle, name, android.os.Bundle(), inApp = true, answered = answered) }
    Function("callOutgoing") { circle: Int, name: String -> CallSystem.outgoing(ctx, circle, name) }
    Function("callActive") { circle: Int -> CallSystem.active(ctx, circle) }
    Function("callEnd") { circle: Int, reason: String -> ChatNotifier.clearCall(ctx, circle, reason = reason) }   // the ring notice too
    Function("callRoute") { to: String -> CallSystem.route(to) }
    Function("showOngoingCall") { circle: Int, name: String, since: Double -> OngoingCallService.show(ctx, circle, name, since.toLong()) }
    Function("hideOngoingCall") { OngoingCallService.hide(ctx) }
  }
}
