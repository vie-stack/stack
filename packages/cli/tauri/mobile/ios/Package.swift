// swift-tools-version:5.5
// The iOS side of the tvs mobile shell; the app's Xcode project builds it with the Tauri API.

import PackageDescription

let package = Package(
  name: "tauri-plugin-tvs-mobile",
  platforms: [
    .macOS(.v10_13),
    .iOS(.v15),
  ],
  products: [
    .library(name: "tauri-plugin-tvs-mobile", type: .static, targets: ["tauri-plugin-tvs-mobile"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(name: "tauri-plugin-tvs-mobile", dependencies: [.byName(name: "Tauri")], path: "Sources")
  ]
)
