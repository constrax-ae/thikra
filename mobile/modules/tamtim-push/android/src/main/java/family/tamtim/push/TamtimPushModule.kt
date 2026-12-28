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
    Events("hangUp")
    OnCreate { OngoingCallService.onHangUp = { sendEvent("hangUp", mapOf<String, Any>()) } }
    OnDestroy { OngoingCallService.onHangUp = null }
    Function("showOngoingCall") { circle: Int, name: String, since: Double -> OngoingCallService.show(ctx, circle, name, since.toLong()) }
    Function("hideOngoingCall") { OngoingCallService.hide(ctx) }
  }
}
