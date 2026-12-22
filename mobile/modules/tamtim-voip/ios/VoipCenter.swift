// Calls with the app closed (TAM-08). The server rings an iPhone whose app is not open with a VoIP push (Apple PushKit).
// iOS wakes the app for it and requires the call to be shown through CallKit straight away, so that happens here, in
// native code, before JavaScript is even running. CallKit's Answer / Decline / Mute are passed on to the app's call code
// (mobile/src/calls.tsx), and the audio is handed to WebRTC only when CallKit has switched it on.
import AVFoundation
import CallKit
import Foundation
import PushKit
import UIKit
import WebRTC

final class VoipCenter: NSObject, PKPushRegistryDelegate, CXProviderDelegate {
  static let shared = VoipCenter()

  private var registry: PKPushRegistry?
  private var provider: CXProvider?
  private(set) var token: String?
  /// The calls CallKit is showing: our call id → CallKit's id, and what the app needs to know about each.
  private var ids: [String: UUID] = [:]
  private var info: [String: [String: Any]] = [:]
  /// Sends an event to JavaScript (set by the module once it exists).
  var emitter: ((String, [String: Any]) -> Void)?
  /// The call's voice goes through Agora: WebRTC's own audio unit stays off (two of them would fight over the microphone).
  private var agora = false
  /// CallKit has switched the audio on for the call it shows.
  private var kitAudio = false

  /// Who may run the microphone and speaker: Agora alone, WebRTC once CallKit allows it, or WebRTC by itself.
  private func applyAudio() {
    let rtc = RTCAudioSession.sharedInstance()
    if agora { rtc.useManualAudio = true; rtc.isAudioEnabled = false }
    else if !ids.isEmpty { rtc.useManualAudio = true; rtc.isAudioEnabled = kitAudio }
    else { rtc.useManualAudio = false; rtc.isAudioEnabled = true }
  }

  /// Set by the app while a call's voice goes through Agora.
  func setAgora(_ on: Bool) { agora = on; applyAudio() }

  /// Started as the app launches, so a push that woke a closed app is caught.
  func start() {
    if registry != nil { return }
    let cfg = CXProviderConfiguration()
    cfg.supportsVideo = false
    cfg.maximumCallGroups = 1
    cfg.maximumCallsPerCallGroup = 1
    cfg.supportedHandleTypes = [.generic]
    cfg.includesCallsInRecents = false
    let p = CXProvider(configuration: cfg)
    p.setDelegate(self, queue: nil)
    provider = p
    let r = PKPushRegistry(queue: .main)
    r.delegate = self
    r.desiredPushTypes = [.voIP]
    registry = r
  }

  private func emit(_ name: String, _ body: [String: Any]) { emitter?(name, body) }

  private func callId(for uuid: UUID) -> String? { ids.first(where: { $0.value == uuid })?.key }

  private func forget(_ call: String) {
    ids.removeValue(forKey: call)
    info.removeValue(forKey: call)
    // No CallKit call left: WebRTC manages the audio itself again (calls made with the app open).
    if ids.isEmpty { kitAudio = false }
    applyAudio()
  }

  // MARK: JavaScript

  /// The calls CallKit is showing now (for an app that has just started after a push).
  func snapshot() -> [[String: Any]] { Array(info.values) }

  /// The call is over on our side (hung up, the caller gave up, answered elsewhere): CallKit stops showing it.
  func endCall(_ call: String) {
    guard let uuid = ids[call] else { return }
    provider?.reportCall(with: uuid, endedAt: Date(), reason: .remoteEnded)
    forget(call)
  }

  // MARK: PushKit

  func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
    let hex = credentials.token.map { String(format: "%02x", $0) }.joined()
    token = hex
    emit("token", ["token": hex])
  }

  func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
    token = nil
  }

  func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload,
                    for type: PKPushType, completion: @escaping () -> Void) {
    let d = payload.dictionaryPayload
    let call = (d["call"] as? String) ?? UUID().uuidString
    let name = (d["name"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "Tamtim"
    let uuid = ids[call] ?? UUID()
    ids[call] = uuid
    var entry: [String: Any] = ["call": call, "name": name, "answered": false]
    if let circle = d["circle"] as? Int { entry["circle"] = circle }
    if let from = d["from_id"] as? Int { entry["fromId"] = from }
    if let at = d["avatar_at"] as? String { entry["avatarAt"] = at }
    // A group call (TAM-09): answering joins it, declining declines it (the app tells them apart by this).
    if let group = d["group"] as? Bool, group { entry["group"] = true }
    info[call] = entry

    let update = CXCallUpdate()
    update.remoteHandle = CXHandle(type: .generic, value: name)
    update.localizedCallerName = name
    update.hasVideo = false
    update.supportsHolding = false
    update.supportsGrouping = false
    update.supportsUngrouping = false
    update.supportsDTMF = false
    // CallKit decides when the microphone and speaker may start: WebRTC waits for it (provider didActivate below).
    kitAudio = false
    applyAudio()
    // iOS requires every VoIP push to report a call, at once, or it stops waking the app.
    provider?.reportNewIncomingCall(with: uuid, update: update) { [weak self] error in
      if error != nil { self?.forget(call) }
      completion()
    }
    emit("incoming", entry)
  }

  // MARK: CallKit

  func providerDidReset(_ provider: CXProvider) {
    for call in Array(ids.keys) { emit("end", ["call": call]) }
    ids.removeAll(); info.removeAll(); kitAudio = false
    applyAudio()
  }

  func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
    guard let call = callId(for: action.callUUID) else { action.fail(); return }
    info[call]?["answered"] = true
    let s = AVAudioSession.sharedInstance()
    try? s.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth])
    emit("answer", ["call": call])
    action.fulfill()
  }

  func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    if let call = callId(for: action.callUUID) {
      let answered = (info[call]?["answered"] as? Bool) ?? false
      emit("end", ["call": call, "answered": answered])
      forget(call)
    }
    action.fulfill()
  }

  func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
    if let call = callId(for: action.callUUID) { emit("mute", ["call": call, "muted": action.isMuted]) }
    action.fulfill()
  }

  func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
    RTCAudioSession.sharedInstance().audioSessionDidActivate(audioSession)
    kitAudio = true
    applyAudio()
  }

  func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
    RTCAudioSession.sharedInstance().audioSessionDidDeactivate(audioSession)
    kitAudio = false
    applyAudio()
  }
}
