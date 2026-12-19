import ObjectiveC
import SwiftRs
import Tauri
import UIKit
import WebKit

/// The shell's settings in tauri.conf.json (plugins.tvs-mobile), written by tvs.
struct ShellConfig: Decodable {
  let themeColor: String?
  let orientation: String?
}

/// What the page script sends: its theme-color meta and its background, as #rrggbb.
class ThemeArgs: Decodable {
  let meta: String?
  let background: String?
}

/// The status bar style the app's view controller reports (see `useStatusBarStyle`).
private var statusBarStyle: UIStatusBarStyle = .default

/// The iOS side of the tvs mobile shell: the page scrolls and bounces as in Safari, the webview is
/// kept inside the safe areas (the status bar, the notch or Dynamic Island, the home indicator, in
/// every orientation), and the area around it and the status bar take the app's theme color, with
/// dark or light status bar text to stay readable.
/// The orientations are in the app's Info.plist, which tvs writes.
class MobileShellPlugin: Plugin {
  private var webview: WKWebView?
  private var config: ShellConfig?
  private var color: UIColor?

  @objc public override func load(webview: WKWebView) {
    self.webview = webview
    config = try? parseConfig(ShellConfig.self)
    // The webview turns the bounce off; a page on a phone scrolls as it does in Safari.
    webview.scrollView.bounces = true
    pinToSafeArea(webview, tries: 20)
    if let c = parse(config?.themeColor) { apply(c) }
  }

  /// The webview fills its parent edge to edge, and a WKWebView, unlike Safari, lays the page out
  /// under the notch in landscape: its frame is pinned to the parent's safe area instead, so the
  /// page is laid out inside it on every side, as on Android. The parent shows the theme color.
  private func pinToSafeArea(_ webview: WKWebView, tries: Int) {
    guard let parent = webview.superview else {
      if tries > 0 {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { self.pinToSafeArea(webview, tries: tries - 1) }
      }
      return
    }
    let guide = parent.safeAreaLayoutGuide
    webview.translatesAutoresizingMaskIntoConstraints = false
    NSLayoutConstraint.activate([
      webview.leadingAnchor.constraint(equalTo: guide.leadingAnchor),
      webview.trailingAnchor.constraint(equalTo: guide.trailingAnchor),
      webview.topAnchor.constraint(equalTo: guide.topAnchor),
      webview.bottomAnchor.constraint(equalTo: guide.bottomAnchor),
    ])
    // Inside the safe area there is nothing left to inset: no second gap at the top.
    webview.scrollView.contentInsetAdjustmentBehavior = .never
    if let c = color { parent.backgroundColor = c }
  }

  @objc public func theme(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ThemeArgs.self)
    if let next = parse(args.meta) ?? parse(config?.themeColor) ?? parse(args.background) {
      DispatchQueue.main.async { self.apply(next) }
    }
    invoke.resolve()
  }

  private func parse(_ hex: String?) -> UIColor? {
    guard let hex = hex, hex.count == 7, hex.hasPrefix("#"), let v = UInt32(hex.dropFirst(), radix: 16) else {
      return nil
    }
    return UIColor(
      red: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255,
      blue: CGFloat(v & 0xff) / 255, alpha: 1)
  }

  private func apply(_ c: UIColor) {
    if color == c { return }
    color = c
    guard let webview = webview else { return }
    webview.backgroundColor = c
    webview.scrollView.backgroundColor = c
    webview.underPageBackgroundColor = c
    webview.superview?.backgroundColor = c
    webview.window?.backgroundColor = c
    var r: CGFloat = 0
    var g: CGFloat = 0
    var b: CGFloat = 0
    var a: CGFloat = 0
    c.getRed(&r, green: &g, blue: &b, alpha: &a)
    let luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
    statusBarStyle = luminance > 0.5 ? .darkContent : .lightContent
    if let controller = webview.window?.rootViewController ?? findController(webview) {
      useStatusBarStyle(controller)
      controller.setNeedsStatusBarAppearanceUpdate()
    }
  }

  private func findController(_ view: UIView) -> UIViewController? {
    var responder: UIResponder? = view
    while let r = responder {
      if let c = r as? UIViewController { return c }
      responder = r.next
    }
    return nil
  }

  /// The app's view controller is the webview runtime's own class: its `preferredStatusBarStyle`
  /// is replaced (on that class only) to report the style of the theme color.
  private func useStatusBarStyle(_ controller: UIViewController) {
    let cls: AnyClass = type(of: controller)
    let selector = #selector(getter: UIViewController.preferredStatusBarStyle)
    let block: @convention(block) (AnyObject) -> Int = { _ in statusBarStyle.rawValue }
    class_replaceMethod(cls, selector, imp_implementationWithBlock(block), "q@:")
  }
}

@_cdecl("init_plugin_tvs_mobile")
func initPlugin() -> Plugin {
  return MobileShellPlugin()
}
