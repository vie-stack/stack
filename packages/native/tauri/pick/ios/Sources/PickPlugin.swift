import PhotosUI
import SwiftRs
import Tauri
import UIKit
import UniformTypeIdentifiers
import WebKit

class PickArgs: Decodable {
  let dir: String
  let multiple: Bool?
  let types: [String]?
  let kind: String?
}

/// iOS's Files picker (a copy of each file) and Photos picker (no permission). The picked files
/// are copied into the folder Rust gave.
class PickPlugin: Plugin, UIDocumentPickerDelegate, PHPickerViewControllerDelegate {
  private var pending: Invoke?
  private var dir: URL?

  @objc public func pickFiles(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PickArgs.self)
    var types: [UTType] = []
    for t in args.types ?? [] {
      if t.hasPrefix(".") {
        if let u = UTType(filenameExtension: String(t.dropFirst())) { types.append(u) }
      } else if t.hasSuffix("/*") {
        switch t {
        case "image/*": types.append(.image)
        case "video/*": types.append(.movie)
        case "audio/*": types.append(.audio)
        case "text/*": types.append(.text)
        default: break
        }
      } else if let u = UTType(mimeType: t) {
        types.append(u)
      }
    }
    if types.isEmpty { types = [.item] }
    start(invoke, args.dir)
    DispatchQueue.main.async {
      let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
      picker.allowsMultipleSelection = args.multiple ?? false
      picker.delegate = self
      self.present(picker, invoke)
    }
  }

  @objc public func pickMedia(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PickArgs.self)
    var config = PHPickerConfiguration()
    config.selectionLimit = (args.multiple ?? false) ? 0 : 1
    switch args.kind {
    case "image": config.filter = .images
    case "video": config.filter = .videos
    default: config.filter = .any(of: [.images, .videos])
    }
    start(invoke, args.dir)
    DispatchQueue.main.async {
      let picker = PHPickerViewController(configuration: config)
      picker.delegate = self
      self.present(picker, invoke)
    }
  }

  private func start(_ invoke: Invoke, _ dir: String) {
    pending?.resolve(["files": []])
    pending = invoke
    self.dir = URL(fileURLWithPath: dir)
  }

  private func present(_ picker: UIViewController, _ invoke: Invoke) {
    guard let presenter = manager.viewController else {
      pending = nil
      invoke.reject("there is no screen to show the picker on", code: "FAILED")
      return
    }
    presenter.present(picker, animated: true)
  }

  private func finish(_ files: [JsonObject]) {
    pending?.resolve(["files": files])
    pending = nil
  }

  private func fail(_ message: String) {
    pending?.reject(message, code: "FAILED")
    pending = nil
  }

  /// Moves or copies `source` into `<dir>/<index>/` and describes it for the page.
  private func keep(_ source: URL, _ index: Int, move: Bool) throws -> JsonObject {
    guard let dir = dir else { throw NSError(domain: "tvs-pick", code: 1) }
    let folder = dir.appendingPathComponent(String(index))
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let dest = folder.appendingPathComponent(source.lastPathComponent)
    if move {
      try FileManager.default.moveItem(at: source, to: dest)
    } else {
      try FileManager.default.copyItem(at: source, to: dest)
    }
    let size = (try? FileManager.default.attributesOfItem(atPath: dest.path)[.size] as? NSNumber)?.intValue ?? 0
    let type = UTType(filenameExtension: dest.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
    return ["path": dest.path, "name": dest.lastPathComponent, "type": type, "size": size]
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    do {
      // asCopy: the URLs are the app's own copies in its temporary folder.
      finish(try urls.enumerated().map { try keep($0.element, $0.offset, move: true) })
    } catch {
      fail("the picked file cannot be kept: \(error.localizedDescription)")
    }
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    finish([])
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    if results.isEmpty { return finish([]) }
    var files = [JsonObject?](repeating: nil, count: results.count)
    var failure: String?
    let lock = NSLock()
    let group = DispatchGroup()
    for (i, result) in results.enumerated() {
      let provider = result.itemProvider
      let type = provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) ? UTType.movie : UTType.image
      group.enter()
      // The file is deleted when the handler returns: it is copied inside it.
      provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, error in
        defer { group.leave() }
        var kept: JsonObject?
        var problem: String?
        if let url = url {
          do { kept = try self.keep(url, i, move: false) } catch { problem = error.localizedDescription }
        } else {
          problem = error?.localizedDescription ?? "no file"
        }
        lock.lock()
        files[i] = kept
        if let problem = problem { failure = problem }
        lock.unlock()
      }
    }
    group.notify(queue: .main) {
      if let failure = failure { return self.fail("the picked item cannot be read: \(failure)") }
      self.finish(files.compactMap { $0 })
    }
  }
}

@_cdecl("init_plugin_tvs_pick")
func initPlugin() -> Plugin {
  return PickPlugin()
}
