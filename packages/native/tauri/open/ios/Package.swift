// swift-tools-version:5.5
// The iOS side of @vie-stack/native/open; the app's Xcode project builds it with the Tauri API.

import PackageDescription

let package = Package(
  name: "tauri-plugin-tvs-open",
  platforms: [
    .macOS(.v10_13),
    .iOS(.v15),
  ],
  products: [
    .library(name: "tauri-plugin-tvs-open", type: .static, targets: ["tauri-plugin-tvs-open"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(name: "tauri-plugin-tvs-open", dependencies: [.byName(name: "Tauri")], path: "Sources")
  ]
)
