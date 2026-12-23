// swift-tools-version:5.5
// The iOS side of @vie-stack/native/notifications; the app's Xcode project builds it with the Tauri API.

import PackageDescription

let package = Package(
  name: "tauri-plugin-tvs-notifications",
  platforms: [
    .macOS(.v10_13),
    .iOS(.v15),
  ],
  products: [
    .library(name: "tauri-plugin-tvs-notifications", type: .static, targets: ["tauri-plugin-tvs-notifications"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(name: "tauri-plugin-tvs-notifications", dependencies: [.byName(name: "Tauri")], path: "Sources")
  ]
)
