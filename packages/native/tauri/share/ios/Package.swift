// swift-tools-version:5.5
// The iOS side of @vie-stack/native/share; the app's Xcode project builds it with the Tauri API.

import PackageDescription

let package = Package(
  name: "tauri-plugin-tvs-share",
  platforms: [
    .macOS(.v10_13),
    .iOS(.v15),
  ],
  products: [
    .library(name: "tauri-plugin-tvs-share", type: .static, targets: ["tauri-plugin-tvs-share"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(name: "tauri-plugin-tvs-share", dependencies: [.byName(name: "Tauri")], path: "Sources")
  ]
)
