import Photos
import SwiftRs
import Tauri
import UIKit
import WebKit

/// What the Rust side sends: a file of the app and its kind (iOS has no album without full access).
class SaveArgs: Decodable {
  let path: String
  let kind: String
}

/// Saves images and videos to the Photos library, with the add-only permission (the text of
/// NSPhotoLibraryAddUsageDescription, which tvs writes from ios.photoLibraryUsage).
class PhotosPlugin: Plugin {
  @objc public func save(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(SaveArgs.self)
    let url = URL(fileURLWithPath: args.path)
    guard FileManager.default.fileExists(atPath: url.path) else {
      invoke.reject("\(args.path) does not exist", code: "BAD_INPUT")
      return
    }
    PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
      guard status == .authorized || status == .limited else {
        invoke.reject("the photo library permission was refused: allow it in Settings", code: "DENIED")
        return
      }
      var id: String?
      PHPhotoLibrary.shared().performChanges({
        let request = PHAssetCreationRequest.forAsset()
        let options = PHAssetResourceCreationOptions()
        options.originalFilename = url.lastPathComponent
        request.addResource(with: args.kind == "video" ? .video : .photo, fileURL: url, options: options)
        id = request.placeholderForCreatedAsset?.localIdentifier
      }) { ok, error in
        if ok {
          invoke.resolve(["uri": id ?? ""])
        } else {
          invoke.reject("saving to the photo library failed: \(error?.localizedDescription ?? "unknown error")", code: "FAILED")
        }
      }
    }
  }
}

@_cdecl("init_plugin_tvs_photos")
func initPlugin() -> Plugin {
  return PhotosPlugin()
}
