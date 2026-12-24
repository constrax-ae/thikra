import ExpoModulesCore
import UIKit

// Starts PushKit as the app launches, before JavaScript: a VoIP push that woke a closed app must be answered at once.
public class TamtimVoipAppDelegate: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication,
                          didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    VoipCenter.shared.start()
    MessageActions.shared.start()   // Reply / Mark as read on a message notification, even with the app closed
    return true
  }
}
