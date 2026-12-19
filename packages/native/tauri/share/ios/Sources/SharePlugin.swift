import SwiftRs
import Tauri
import UIKit
import WebKit

class SharedFile: Decodable {
  let path: String
}

class ShareArgs: Decodable {
  let title: String?
  let text: String?
  let url: String?
  let files: [SharedFile]?
}

/// iOS's activity sheet with text, an address and the app's files. On an iPad it opens as a
/// popover from the middle of the webview.
class SharePlugin: Plugin {
  private var webview: WKWebView?

  @objc public override func load(webview: WKWebView) {
    self.webview = webview
  }

  @objc public func share(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ShareArgs.self)
    var items: [Any] = []
    if let text = args.text { items.append(text) }
    if let url = args.url.flatMap({ URL(string: $0) }) { items.append(url) }
    for f in args.files ?? [] { items.append(URL(fileURLWithPath: f.path)) }
    DispatchQueue.main.async {
      guard let presenter = self.manager.viewController else {
        invoke.reject("there is no screen to show the share sheet on", code: "FAILED")
        return
      }
      let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
      if let title = args.title { sheet.setValue(title, forKey: "subject") }
      sheet.completionWithItemsHandler = { activity, completed, _, error in
        if let error = error {
          invoke.reject("sharing failed: \(error.localizedDescription)", code: "FAILED")
          return
        }
        var result: JsonObject = ["completed": completed]
        if let activity = activity { result["activity"] = activity.rawValue }
        invoke.resolve(result)
      }
      if let popover = sheet.popoverPresentationController, let view = self.webview ?? presenter.view {
        popover.sourceView = view
        popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
        popover.permittedArrowDirections = []
      }
      presenter.present(sheet, animated: true)
    }
  }
}

@_cdecl("init_plugin_tvs_share")
func initPlugin() -> Plugin {
  return SharePlugin()
}
