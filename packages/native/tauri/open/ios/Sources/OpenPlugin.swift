import SwiftRs
import Tauri
import UIKit
import WebKit

class OpenArgs: Decodable {
  let url: String
}

/// Gives an http(s) address to the system (Safari, or the browser the user chose).
class OpenPlugin: Plugin {
  @objc public func openUrl(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(OpenArgs.self)
    guard let url = URL(string: args.url), let scheme = url.scheme?.lowercased(),
      scheme == "http" || scheme == "https", url.host != nil
    else {
      invoke.reject("open takes an http or https address", code: "BAD_INPUT")
      return
    }
    DispatchQueue.main.async {
      UIApplication.shared.open(url, options: [:]) { opened in
        if opened {
          invoke.resolve()
        } else {
          invoke.reject("the system did not open the address", code: "FAILED")
        }
      }
    }
  }
}

@_cdecl("init_plugin_tvs_open")
func initPlugin() -> Plugin {
  return OpenPlugin()
}
