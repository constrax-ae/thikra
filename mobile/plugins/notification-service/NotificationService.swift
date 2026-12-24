import Intents
import UserNotifications

/**
 Draws a Tamtim message notification as WhatsApp's: the sender's round photo on the left with the Tamtim icon as a small
 badge (an iOS "communication notification"), the chat's name for a group, and every message of one chat stacked together.
 The server sends the fields (server/push.ts phoneData): senderName, senderId, chatName, isGroup, circle, preview, and a
 one-day signed `avatar` link this extension fetches without a session. A notification without a sender (previews off, a
 locked chat, an announcement) is shown exactly as it came.
 */
class NotificationService: UNNotificationServiceExtension {
  private var deliver: ((UNNotificationContent) -> Void)?
  private var fallback: UNNotificationContent?

  override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
    deliver = contentHandler
    fallback = request.content
    let d = request.content.userInfo["body"] as? [String: Any] ?? [:]
    guard let name = d["senderName"] as? String, !name.isEmpty else { return finish(request.content) }
    let circle = text(d["circle"]) ?? ""
    let group = bool(d["isGroup"])
    let chat = d["chatName"] as? String ?? ""
    let senderId = text(d["senderId"]) ?? name

    photo(d["avatar"] as? String) { image in
      let handle = INPersonHandle(value: "tamtim-\(senderId)", type: .unknown)
      let sender = INPerson(personHandle: handle, nameComponents: nil, displayName: name, image: image,
                            contactIdentifier: nil, customIdentifier: "tamtim-\(senderId)")
      let me = INPerson(personHandle: INPersonHandle(value: "tamtim-me", type: .unknown), nameComponents: nil, displayName: nil,
                        image: nil, contactIdentifier: nil, customIdentifier: nil, isMe: true)
      // A group is told apart by more than one recipient and a group name: iOS then titles it with the chat's name.
      let others = group ? [me, INPerson(personHandle: INPersonHandle(value: "tamtim-chat-\(circle)", type: .unknown), nameComponents: nil,
                                         displayName: chat, image: nil, contactIdentifier: nil, customIdentifier: nil)] : [me]
      let intent = INSendMessageIntent(recipients: others, outgoingMessageType: .outgoingMessageText,
                                       content: request.content.body, speakableGroupName: group ? INSpeakableString(spokenPhrase: chat) : nil,
                                       conversationIdentifier: "circle-\(circle)", serviceName: nil, sender: sender, attachments: nil)
      if group, let image { intent.setImage(image, forParameterNamed: \.speakableGroupName) }
      let interaction = INInteraction(intent: intent, response: nil)
      interaction.direction = .incoming
      interaction.donate { _ in
        do {
          let updated = try request.content.updating(from: intent).mutableCopy() as! UNMutableNotificationContent
          // iOS writes the sender above a group's text itself: "Amal: …" from the server would say the name twice.
          if group, let line = d["preview"] as? String, !line.isEmpty { updated.body = line }
          self.finish(updated)
        } catch {
          self.finish(request.content)
        }
      }
    }
  }

  override func serviceExtensionTimeWillExpire() {
    if let fallback { finish(fallback) }   // out of time (a slow photo): the plain notification, never none
  }

  private func finish(_ content: UNNotificationContent) {
    guard let deliver else { return }
    self.deliver = nil
    deliver(content)
  }

  private func photo(_ link: String?, then: @escaping (INImage?) -> Void) {
    guard let link, let url = URL(string: link) else { return then(nil) }
    var req = URLRequest(url: url, timeoutInterval: 8)
    req.cachePolicy = .returnCacheDataElseLoad
    URLSession.shared.dataTask(with: req) { data, res, _ in
      let ok = ((res as? HTTPURLResponse)?.statusCode ?? 0) == 200
      then(ok ? data.map { INImage(imageData: $0) } : nil)
    }.resume()
  }

  private func text(_ v: Any?) -> String? { v.map { "\($0)" } }
  private func bool(_ v: Any?) -> Bool { (v as? Bool) ?? (v as? NSNumber)?.boolValue ?? ((v as? String) == "true") }
}
