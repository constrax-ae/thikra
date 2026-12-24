import ExpoModulesCore

// What the app's JavaScript sees of VoipCenter (calls with the app closed, TAM-08).
public class TamtimVoipModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TamtimVoip")
    Events("token", "incoming", "answer", "end", "mute")

    OnCreate {
      DispatchQueue.main.async {
        VoipCenter.shared.start()
        VoipCenter.shared.emitter = { [weak self] name, body in self?.sendEvent(name, body) }
      }
    }

    Function("getToken") { () -> String? in
      DispatchQueue.main.sync { VoipCenter.shared.token }
    }
    Function("getCalls") { () -> [[String: Any]] in
      DispatchQueue.main.sync { VoipCenter.shared.snapshot() }
    }
    Function("endCall") { (call: String) in
      DispatchQueue.main.async { VoipCenter.shared.endCall(call) }
    }
    Function("setAgora") { (on: Bool) in
      DispatchQueue.main.async { VoipCenter.shared.setAgora(on) }
    }
    // Message notifications (ios/MessageActions.swift): the buttons' words in the app's language, and clearing a chat's
    // notifications once it is read, with the icon set to what is still unread (-1 leaves the icon alone).
    Function("setNotificationWords") { (words: [String: String]) in
      MessageActions.shared.setWords(words)
    }
    Function("clearChat") { (circle: Int, unread: Int) in
      MessageActions.clear(circle: circle, unread: unread >= 0 ? unread : nil)
    }
  }
}
