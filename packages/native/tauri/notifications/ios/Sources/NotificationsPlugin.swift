import SwiftRs
import Tauri
import UIKit
import UserNotifications
import WebKit

class NoteArgs: Decodable {
  let id: Int
  let title: String
  let body: String?
  let data: String?
  /// ms since 1970 (`schedule` only).
  let at: Double?
}

class CancelArgs: Decodable {
  let ids: [Int]
}

struct Scheduled: Encodable {
  let id: Int
  let title: String
  let body: String
  let data: String?
  let at: Double?
}

struct ScheduledList: Encodable {
  let notifications: [Scheduled]
}

struct Opened: Encodable {
  let id: Int
  let data: String?
}

/// `opened` is left out when there is none (JSONEncoder drops nil).
struct OpenedResult: Encodable {
  let opened: Opened?
}

private let dataKey = "tvs.data"
private let atKey = "tvs.at"

/// Local notifications through UserNotifications: shown at once or at a date (the system keeps
/// the scheduled ones and shows them with the app closed); the one the user taps is kept for
/// `takeOpened`, and the page is told when it runs.
class NotificationsPlugin: Plugin, UNUserNotificationCenterDelegate {
  private var webview: WKWebView?
  private var opened: Opened?

  override init() {
    super.init()
    // Set as the app starts, so the tap that launched it comes here too.
    UNUserNotificationCenter.current().delegate = self
  }

  @objc public override func load(webview: WKWebView) {
    self.webview = webview
  }

  private func state(_ done: @escaping (String) -> Void) {
    UNUserNotificationCenter.current().getNotificationSettings { settings in
      switch settings.authorizationStatus {
      case .authorized, .provisional, .ephemeral: done("granted")
      case .denied: done("denied")
      default: done("prompt")
      }
    }
  }

  @objc public func permission(_ invoke: Invoke) {
    state { invoke.resolve($0) }
  }

  @objc public func requestPermission(_ invoke: Invoke) {
    state { now in
      if now != "prompt" { return invoke.resolve(now) }
      UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, _ in
        invoke.resolve(granted ? "granted" : "denied")
      }
    }
  }

  private func content(_ args: NoteArgs) -> UNMutableNotificationContent {
    let content = UNMutableNotificationContent()
    content.title = args.title
    content.body = args.body ?? ""
    content.sound = .default
    var info: [String: Any] = [:]
    if let data = args.data { info[dataKey] = data }
    if let at = args.at { info[atKey] = at }
    content.userInfo = info
    return content
  }

  private func add(_ invoke: Invoke, _ request: UNNotificationRequest) {
    state { now in
      if now != "granted" {
        return invoke.reject("notifications are not allowed: ask with requestPermission first", code: "DENIED")
      }
      UNUserNotificationCenter.current().add(request) { error in
        if let error = error {
          invoke.reject("the system refused it: \(error.localizedDescription)", code: "FAILED")
        } else {
          invoke.resolve()
        }
      }
    }
  }

  @objc public func show(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(NoteArgs.self)
    add(invoke, UNNotificationRequest(identifier: String(args.id), content: content(args), trigger: nil))
  }

  @objc public func schedule(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(NoteArgs.self)
    guard let at = args.at else { return invoke.reject("schedule needs at", code: "BAD_INPUT") }
    let date = Date(timeIntervalSince1970: at / 1000)
    if date <= Date() { return invoke.reject("its time has passed", code: "BAD_INPUT") }
    // The date in the phone's calendar and time zone, to the second.
    let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
    let trigger = UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
    add(invoke, UNNotificationRequest(identifier: String(args.id), content: content(args), trigger: trigger))
  }

  @objc public func cancel(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(CancelArgs.self)
    let ids = args.ids.map { String($0) }
    let center = UNUserNotificationCenter.current()
    center.removePendingNotificationRequests(withIdentifiers: ids)
    center.removeDeliveredNotifications(withIdentifiers: ids)
    invoke.resolve()
  }

  @objc public func scheduled(_ invoke: Invoke) {
    UNUserNotificationCenter.current().getPendingNotificationRequests { requests in
      let list: [Scheduled] = requests.compactMap { r in
        guard let id = Int(r.identifier) else { return nil }
        var at = r.content.userInfo[atKey] as? Double
        if at == nil, let next = (r.trigger as? UNCalendarNotificationTrigger)?.nextTriggerDate() {
          at = next.timeIntervalSince1970 * 1000
        }
        return Scheduled(
          id: id, title: r.content.title, body: r.content.body, data: r.content.userInfo[dataKey] as? String, at: at)
      }
      invoke.resolve(ScheduledList(notifications: list))
    }
  }

  @objc public func takeOpened(_ invoke: Invoke) {
    let found = opened
    opened = nil
    invoke.resolve(OpenedResult(opened: found))
  }

  // A notification that comes while the app is in front shows as a banner too.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler([.banner, .list, .sound])
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    let request = response.notification.request
    opened = Opened(id: Int(request.identifier) ?? 0, data: request.content.userInfo[dataKey] as? String)
    DispatchQueue.main.async {
      self.webview?.evaluateJavaScript("window.dispatchEvent(new Event('tvs-notification-opened'))")
    }
    completionHandler()
  }
}

@_cdecl("init_plugin_tvs_notifications")
func initPlugin() -> Plugin {
  return NotificationsPlugin()
}
