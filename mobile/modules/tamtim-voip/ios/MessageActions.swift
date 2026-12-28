import ExpoNotifications
import Foundation
import UIKit
import UserNotifications

/**
 WhatsApp's Reply and Mark as read on a message notification, done here in native code so they work while the app stays
 closed: the notification carries a signed token and the server address (`act`, `api`, server/lib/pushActions.ts), so
 nothing here needs the session or JavaScript. After either one, that chat's notifications are cleared and the icon shows
 what is still unread. A plain tap is left to expo-notifications, which opens the chat.
 */
final class MessageActions: NSObject, NotificationDelegate {
  static let shared = MessageActions()
  static let category = "message"
  static let reply = "reply"
  static let read = "read"
  /// A missed call (the server's push category "call"): WhatsApp's Call back and Message.
  static let callCategory = "call"
  static let callBack = "callback"
  static let message = "message"
  private static let wordsKey = "tamtim.notificationWords"

  private var started = false
  func start() {
    if started { return }
    started = true
    NotificationCenterManager.shared.addDelegate(self)
    registerCategory()
  }

  /// The words on the buttons, in the app's language (JavaScript passes them; English until it does).
  func setWords(_ words: [String: String]) {
    UserDefaults.standard.set(words, forKey: Self.wordsKey)
    registerCategory()
  }

  private func registerCategory() {
    let w = UserDefaults.standard.dictionary(forKey: Self.wordsKey) as? [String: String] ?? [:]
    let reply = UNTextInputNotificationAction(identifier: Self.reply, title: w["reply"] ?? "Reply", options: [],
                                              icon: UNNotificationActionIcon(systemImageName: "arrowshape.turn.up.left"),
                                              textInputButtonTitle: w["send"] ?? "Send", textInputPlaceholder: w["placeholder"] ?? "Message")
    let read = UNNotificationAction(identifier: Self.read, title: w["read"] ?? "Mark as read", options: [],
                                    icon: UNNotificationActionIcon(systemImageName: "checkmark.message"))
    // A missed call: Call back and Message both open the app (a call needs it in front), where JavaScript reads which
    // button it was (app/_layout.tsx) and opens the chat, dialling for Call back.
    let callBack = UNNotificationAction(identifier: Self.callBack, title: w["callBack"] ?? "Call back", options: [.foreground],
                                        icon: UNNotificationActionIcon(systemImageName: "phone.arrow.up.right"))
    let write = UNNotificationAction(identifier: Self.message, title: w["message"] ?? "Message", options: [.foreground],
                                     icon: UNNotificationActionIcon(systemImageName: "message"))
    let missed = UNNotificationCategory(identifier: Self.callCategory, actions: [callBack, write], intentIdentifiers: [],
                                        hiddenPreviewsBodyPlaceholder: w["missedHidden"] ?? "Missed call", options: [])
    let message = UNNotificationCategory(identifier: Self.category, actions: [reply, read], intentIdentifiers: ["INSendMessageIntent"],
                                         hiddenPreviewsBodyPlaceholder: w["hidden"] ?? "New message", options: [])
    let center = UNUserNotificationCenter.current()
    center.getNotificationCategories { existing in
      center.setNotificationCategories(existing.filter { $0.identifier != Self.category && $0.identifier != Self.callCategory }.union([message, missed]))
    }
  }

  // MARK: NotificationDelegate

  func didReceive(_ response: UNNotificationResponse, completionHandler: @escaping () -> Void) -> Bool {
    let id = response.actionIdentifier
    guard id == Self.reply || id == Self.read else { return false }   // a tap: expo-notifications opens the chat
    let info = response.notification.request.content.userInfo
    let data = (info["body"] as? [String: Any]) ?? [:]
    guard let token = data["act"] as? String, let api = data["api"] as? String else { return true }
    let circle = (data["circle"] as? NSNumber)?.intValue ?? Int("\(data["circle"] ?? "")") ?? 0
    var body: [String: Any] = ["t": token]
    let path: String
    if id == Self.reply {
      let text = (response as? UNTextInputNotificationResponse)?.userText.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
      if text.isEmpty { return true }
      body["text"] = text
      body["client_msg_id"] = "n-\(response.notification.request.identifier.prefix(40))"   // the same reply sent twice is stored once
      path = "/api/push/act/reply"
    } else {
      path = "/api/push/act/read"
    }
    // A reply that could not go is said so, as WhatsApp does, on a notification that opens the chat.
    let failed: (() -> Void)? = id == Self.reply ? { Self.notSent(response.notification.request.content) } : nil
    send(api + path, body: body, circle: circle, failed: failed)
    return true
  }

  /// Posts, keeping the app awake until the server answers (iOS gives a closed app a few seconds), then tidies up.
  private func send(_ url: String, body: [String: Any], circle: Int, attempt: Int = 0, failed: (() -> Void)? = nil) {
    guard let u = URL(string: url) else { return }
    var req = URLRequest(url: u, timeoutInterval: 20)
    req.httpMethod = "POST"
    req.setValue("application/json", forHTTPHeaderField: "content-type")
    req.httpBody = try? JSONSerialization.data(withJSONObject: body)
    var task: UIBackgroundTaskIdentifier = .invalid
    let begin = { task = UIApplication.shared.beginBackgroundTask(withName: "tamtim.notification.action") }
    if Thread.isMainThread { begin() } else { DispatchQueue.main.sync(execute: begin) }
    URLSession.shared.dataTask(with: req) { data, res, _ in
      let status = (res as? HTTPURLResponse)?.statusCode ?? 0
      if status == 0 && attempt < 2 {
        // No network for a moment: try again shortly, as WhatsApp keeps a reply until it goes.
        DispatchQueue.global().asyncAfter(deadline: .now() + 2) { self.send(url, body: body, circle: circle, attempt: attempt + 1, failed: failed) }
      } else if (200..<300).contains(status) {
        let unread = (try? JSONSerialization.jsonObject(with: data ?? Data())) .flatMap { ($0 as? [String: Any])?["unread"] as? Int }
        Self.clear(circle: circle, unread: unread)
      } else {
        failed?()
      }
      DispatchQueue.main.async { UIApplication.shared.endBackgroundTask(task) }
    }.resume()
  }

  private static func notSent(_ from: UNNotificationContent) {
    let w = UserDefaults.standard.dictionary(forKey: wordsKey) as? [String: String] ?? [:]
    let c = UNMutableNotificationContent()
    c.title = from.title
    c.body = w["notSent"] ?? "Message not sent. Tap to open the chat."
    c.threadIdentifier = from.threadIdentifier
    c.userInfo = from.userInfo   // the same chat: a tap opens it
    c.sound = .default
    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "notsent-\(UUID().uuidString)", content: c, trigger: nil))
  }

  /// Removes a chat's notifications (WhatsApp clears them once the chat is read) and sets the icon to what is still unread.
  static func clear(circle: Int, unread: Int?) {
    let center = UNUserNotificationCenter.current()
    center.getDeliveredNotifications { list in
      let ids = list.filter { n in
        let d = n.request.content.userInfo["body"] as? [String: Any]
        let c = (d?["circle"] as? NSNumber)?.intValue ?? Int("\(d?["circle"] ?? "")")
        return c == circle || n.request.content.threadIdentifier == "circle-\(circle)"
      }.map { $0.request.identifier }
      center.removeDeliveredNotifications(withIdentifiers: ids)
    }
    if let unread { center.setBadgeCount(max(0, unread)) }
  }
}
