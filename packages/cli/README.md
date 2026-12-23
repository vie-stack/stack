# @vie-stack/cli

`tvs`, the one CLI for vie-stack apps on TVs, desktops and phones: it builds the web app, packages
it for Samsung Tizen (a signed `.wgt`) and LG webOS (an `.ipk`), installs and starts it on a TV,
lists devices and checks the SDK tools. The same web build runs as a desktop app on macOS, Windows
and Linux in a Tauri 2 window (see [Desktop](#desktop-macos-windows-linux)), and as a phone app on
Android and iOS in a Tauri 2 webview (see [Phones](#phones-android-ios)), with native plugins from
[`@vie-stack/native`](../native/README.md) when the config asks for them. Apple TV is experimental:
tvOS has no WebView, so `tvs` builds and runs the app's NativeScript project there
(`@vie-stack/nativescript`, from the same `src/`).

It is a **devDependency**: `tvs.config.ts` and the `tvs` binary run in Node. Nothing of this
package goes into the app's bundle (the size check fails if a module of it does).

Docs: https://vie-stack.github.io/cli/, the desktop guide https://vie-stack.github.io/cli/desktop and
the phone guide https://vie-stack.github.io/cli/mobile (Vietnamese: https://vie-stack.github.io/vi/cli/,
https://vie-stack.github.io/vi/cli/desktop, https://vie-stack.github.io/vi/cli/mobile).

## Install

```bash
pnpm add -D @vie-stack/cli
pnpm exec tvs init      # writes tvs.config.ts
pnpm exec tvs doctor    # which SDK tools are there, and how to get the others
```

Node 22.12 or later. The SDKs are installed apart, and only for the platforms you use (see
[Platforms](#platforms)).

## Commands

| Command                                                                                      | What it does                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tvs init [--id <id>] [--name <name>] [--force]`                                             | Writes `tvs.config.ts` from `package.json`, with a new random Tizen package id. Refuses to overwrite a config without `--force`.                                                                                                                                                                                                                                                                              |
| `tvs init desktop [--force]`                                                                 | Writes the Tauri 2 project of the desktop apps (`desktop/src-tauri`, see [Desktop](#desktop-macos-windows-linux)). Keeps files that exist without `--force`.                                                                                                                                                                                                                                                  |
| `tvs init mobile [--force]`                                                                  | Writes the Tauri 2 project of the phone apps (`mobile/src-tauri`, see [Phones](#phones-android-ios)); `tvs init android` and `tvs init ios` do the same. Keeps files that exist without `--force`.                                                                                                                                                                                                            |
| `tvs build <tizen\|webos\|tvos\|mac\|windows\|linux\|desktop\|android\|ios\|all>`            | Runs the web build (`web.command`), then packages. `desktop` is the desktop platform of this computer's OS. `all` is `tizen`, `webos` and this computer's desktop platform when the app has a Tauri project, with one web build (phones are built on their own). Options: `--skip-web`, `--profile <name>`, `--packager <auto\|ares\|builtin>`; for phones `--debug`, `--simulator` (iOS), `--target <list>`. |
| `tvs install <tizen\|webos\|android> [--device <name>]`                                      | Installs the package `tvs build` wrote (Android: the newest signed or debug APK, with `adb install -r`).                                                                                                                                                                                                                                                                                                      |
| `tvs run <tizen\|webos\|tvos\|mac\|windows\|linux\|desktop\|android\|ios> [--device <name>]` | Builds (unless `--no-build`), installs and starts the app. `--skip-web` skips only the web build. A desktop or phone platform opens the app on the web dev server instead (`tauri dev`), on an emulator, a simulator or a connected phone.                                                                                                                                                                    |
| `tvs release [--version <v>] [--channel <name>]`                                             | Hot updates of the desktop and phone apps (`hotUpdate`): the web build, then the signed release of the web bundle (see [Hot updates](#hot-updates)).                                                                                                                                                                                                                                                          |
| `tvs devices`                                                                                | The devices each SDK sees: `sdb devices`, `ares-setup-device --list`, the Apple TV and iOS simulators, `adb devices` and the Android virtual devices, this computer for its desktop platform.                                                                                                                                                                                                                 |
| `tvs doctor`                                                                                 | Which tools are installed (`tizen`, `sdb`, `ares-*`, `ns`, `xcodebuild`, `xcrun`; `rustc`, `cargo`, `tauri` and this OS's desktop needs; the Rust targets, the JDK, the Android SDK and NDK, `adb`, Xcode and XcodeGen for phones), which are missing or broken, and how to get them.                                                                                                                         |

Every command takes `--config <file>` (default: `tvs.config.ts`, `.mts`, `.js` or `.mjs` in the
current folder). Exit code 0 on success, 1 on an error; the error says what to do.

## Config

```ts
// tvs.config.ts
import { defineConfig } from "@vie-stack/cli";

export default defineConfig({
  id: "com.example.news",
  name: "News",
  version: "1.0.0",
  icon: "tv/icon.png",
  web: { command: "vite build", dir: "dist" },
  tizen: { packageId: "AbCdE12345", profile: "my-tv" },
  webos: { packager: "auto" },
  tvos: { project: "nativescript" },
  desktop: { window: { width: 1280, height: 720 }, bundle: ["dmg", "nsis", "appimage", "deb"] },
  mobile: { themeColor: "#0b0d12", orientation: "any" },
  android: { minSdk: 24, signing: { keystore: "keys/release.jks", alias: "news" } },
  ios: { developmentTeam: "ABCDE12345" },
  plugins: ["photos", "share", "pick"],
});
```

`defineConfig` only types the object. TypeScript configs load natively on Node 22.18 and later;
on 22.13 to 22.17 `tvs` strips the types itself (`module.stripTypeScriptTypes`); on 22.12 name
the file `tvs.config.js`.

| Option        | Default        | What it is                                                                                                                                            |
| ------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`          | (required)     | The app id, reverse-DNS (`com.example.news`).                                                                                                         |
| `name`        | (required)     | The name the TV shows.                                                                                                                                |
| `version`     | (required)     | `major.minor.patch`, numbers only.                                                                                                                    |
| `description` |                | A short description (Tizen `config.xml`).                                                                                                             |
| `vendor`      |                | Who makes the app (Tizen `<author>`, webOS `vendor`).                                                                                                 |
| `icon`        | a placeholder  | A square PNG (Tizen shows 117 x 117, webOS 80 x 80, desktops and phones up to 1024 x 1024). Without one, `tvs build` writes a plain icon and says so. |
| `web.command` | `"vite build"` | The web build, run in a shell in the config's folder with `node_modules/.bin` on the `PATH`. `false` skips it.                                        |
| `web.dir`     | `"dist"`       | The folder the web build writes.                                                                                                                      |
| `web.entry`   | `"index.html"` | The page the TV opens, in `web.dir`.                                                                                                                  |
| `outDir`      | `"dist-tv"`    | Where packages are written (and each platform's staging folder, `<outDir>/<platform>/app`).                                                           |

`tizen`:

| Option            | Default                    | What it is                                                                                     |
| ----------------- | -------------------------- | ---------------------------------------------------------------------------------------------- |
| `packageId`       | (required for Tizen)       | 10 letters or digits. `tvs init` makes one.                                                    |
| `appName`         | `name`, letters and digits | The second part of the Tizen application id `<packageId>.<appName>`, and the `.wgt` file name. |
| `widgetId`        | `"http://" + id`           | The widget id in `config.xml`.                                                                 |
| `profile`         | see [Signing](#signing)    | The Tizen Studio certificate profile.                                                          |
| `privileges`      | `[]`                       | More privileges (full URIs); `http://tizen.org/privilege/internet` is always there.            |
| `access`          | `["*"]`                    | `<access origin>` entries.                                                                     |
| `requiredVersion` | `"2.3"`                    | `required_version`.                                                                            |

`webos`:

| Option                  | Default               | What it is                                                                                          |
| ----------------------- | --------------------- | --------------------------------------------------------------------------------------------------- |
| `id`                    | `id`, lowercase       | The webOS app id: lowercase letters, digits, `.`, `+`, `-`; not `com.palm`, `com.webos`, `com.lge`. |
| `vendor`                | `vendor`, else `name` | `vendor` in `appinfo.json`.                                                                         |
| `largeIcon`             |                       | A 130 x 130 PNG.                                                                                    |
| `resolution`            | `"1920x1080"`         | `resolution` in `appinfo.json`.                                                                     |
| `disableBackHistoryAPI` | `true`                | The app handles Back (key 461); webOS does not also go back in the page's history.                  |
| `packager`              | `"auto"`              | `"ares"` (`ares-package`), `"builtin"` (in JavaScript, no SDK) or `"auto"` (ares when installed).   |
| `appinfo`               | `{}`                  | More `appinfo.json` fields; they override the generated ones.                                       |

`tvos`: `project` (default `"nativescript"`): the folder of the NativeScript project beside `src/`
that runs the app on Apple TV (see [`@vie-stack/nativescript`](../nativescript/README.md)).

`desktop` (see [Desktop](#desktop-macos-windows-linux)):

| Option                          | Default                           | What it is                                                                                                                                                                        |
| ------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `project`                       | `"desktop"`                       | The folder of the Tauri project (it holds `src-tauri/`), beside `src/`.                                                                                                           |
| `identifier`                    | `id`                              | The bundle identifier: reverse-DNS with letters, digits, `-` and `.` only (no `_`), not ending in `.app`.                                                                         |
| `window.width`, `window.height` | `1280`, `720`                     | The window's size in pixels.                                                                                                                                                      |
| `window.fullscreen`             | `false`                           | Open the window full screen.                                                                                                                                                      |
| `window.resizable`              | `true`                            | Let the user resize the window.                                                                                                                                                   |
| `window.title`                  | `name`                            | The window's title.                                                                                                                                                               |
| `bundle`                        | per OS, see below                 | The packages: `app`, `dmg` (macOS), `msi`, `nsis` (Windows), `appimage`, `deb`, `rpm` (Linux). Each OS makes its own and leaves the others.                                       |
| `devCommand`                    | `"vite --port 1420 --strictPort"` | The dev server `tvs run` starts in the config's folder. `false`: start it yourself.                                                                                               |
| `devUrl`                        | `"http://localhost:1420"`         | The address of that dev server.                                                                                                                                                   |
| `tauri`                         | `{}`                              | More `tauri.conf.json` fields, merged over the generated ones (objects merge; arrays such as `app.windows` replace).                                                              |
| `singleInstance`                | `true`                            | One copy of the app at a time: opening it again shows and focuses the window already open (`tauri/single-instance`, over Tauri's single-instance plugin). `false` allows several. |

`mobile` (see [Phones](#phones-android-ios)):

| Option        | Default                                  | What it is                                                                                                                                                   |
| ------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `project`     | `"mobile"`                               | The folder of the phone apps' Tauri project (it holds `src-tauri/`), beside `src/`.                                                                          |
| `identifier`  | `id`                                     | The Android package name and iOS bundle id: reverse-DNS, each part a letter then letters, digits or `_` (no `-`).                                            |
| `themeColor`  | the page's                               | `#rrggbb`: the status bar's and the safe areas' color. Without it, the page's `<meta name="theme-color">`, else its background; icons light or dark to suit. |
| `orientation` | `"any"`                                  | `"any"`, `"portrait"` or `"landscape"`.                                                                                                                      |
| `devCommand`  | `"vite --port 1420 --strictPort --host"` | The dev server `tvs run android\|ios` starts in the config's folder (`--host`: a phone reaches it over the network). `false`: start it yourself.             |
| `devUrl`      | `"http://localhost:1420"`                | The address of that dev server.                                                                                                                              |
| `tauri`       | `{}`                                     | More `tauri.conf.json` fields, merged over the generated ones.                                                                                               |

`android`:

| Option             | Default                 | What it is                                                                                   |
| ------------------ | ----------------------- | -------------------------------------------------------------------------------------------- |
| `minSdk`           | `24`                    | The lowest Android API level (21 or more).                                                   |
| `versionCode`      | from `version`          | The store's version number (1 to 2100000000).                                                |
| `release`          | `["aab", "apk"]`        | What a release build makes: `aab` (for a store), `apk` (to install directly).                |
| `signing.keystore` | `TVS_ANDROID_KEYSTORE`  | The release keystore (a path from the config's folder). Never committed: keep it out of git. |
| `signing.alias`    | `TVS_ANDROID_KEY_ALIAS` | The key's alias in it.                                                                       |

The passwords come only from the environment: `TVS_ANDROID_KEYSTORE_PASSWORD`, and
`TVS_ANDROID_KEY_PASSWORD` when the key has its own (else the keystore's). A config with a password
field is refused.

`ios`:

| Option                 | Default                  | What it is                                                                                                  |
| ---------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `developmentTeam`      | `APPLE_DEVELOPMENT_TEAM` | The 10-character Apple team id that signs a device build (a simulator build needs none).                    |
| `minimumSystemVersion` | `"15.0"`                 | The lowest iOS version.                                                                                     |
| `exportMethod`         | `"app-store-connect"`    | How a device build's `.ipa` is exported: `app-store-connect`, `release-testing` or `debugging` (`--debug`). |
| `photoLibraryUsage`    | a sentence with `name`   | The text iOS shows when the `photos` plugin first asks to add to the library.                               |

`plugins` (default `[]`): the native plugins of [`@vie-stack/native`](../native/README.md) to build
into the desktop and phone apps: `"photos"`, `"share"`, `"pick"`, `"open"`, `"notifications"`. Each is a Rust crate (with its
Kotlin and Swift code) that `tvs` adds to the Tauri project; an app that lists none has none of
their code, native or JavaScript.

`hotUpdate` (default off; `true` for the defaults): hot updates of the desktop and phone apps'
web bundle with [`@js-stack/hot-update/tauri`](../hot-update/README.md#desktop-and-phone-apps)
(add `@js-stack/hot-update` to the app's dependencies). `tvs` then builds its Tauri plugin into
both projects (its line in `Cargo.toml` and `src/plugins.rs`, `hot-update:default` in
`capabilities/tvs.json`, `plugins["hot-update"]` in `tauri.conf.json`) and passes the app's context
through `plugins::context`, which serves the active bundle. `tvs release` writes the bundle's
release (see [Hot updates](#hot-updates)).

| Option         | Default              | What it is                                                                                                                                                                 |
| -------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `out`          | `"<outDir>/updates"` | The release folder `tvs release` writes (`files/`, `versions/`, `<channel>.json`). Keep it between releases.                                                               |
| `app`          | `id`                 | The app identifier the bundles are signed for (pass the same `app` to `createAppUpdate` when the native identifier, `desktop.identifier` or `mobile.identifier`, differs). |
| `minShell`     | none                 | The lowest native app version (`version` at a store release) that runs the bundles built now. Raise it when the native side changes.                                       |
| `readyTimeout` | `15000`              | Milliseconds a new bundle has to call `markReady()` before it is rolled back.                                                                                              |
| `maxStarts`    | `2`                  | Launches of a new bundle without `markReady()` before the next launch rolls it back.                                                                                       |

`tvs` checks the whole config before it runs anything and lists every problem at once.

## Platforms

### Samsung Tizen

Tools: the Tizen CLI (`tizen`, from Tizen Studio) and `sdb`. `tvs` finds them on the `PATH`, in
`TIZEN_CLI` and `SDB`, or in `~/tizen-studio/` (and `sdb` in the VS Code Tizen extension's
folder).

- `tvs build tizen` copies `web.dir` to `<outDir>/tizen/app`, writes `config.xml` (`tizenConfigXml`)
  and `icon.png`, runs `tizen package -t wgt -s <profile>`, and moves the signed package to
  `<outDir>/<appName>.wgt`.
- `tvs install tizen` and `tvs run tizen` use `--device <serial>` as `sdb devices` lists it, or a
  TV's IP (`sdb connect <ip>:26101` first). Without `--device`, the only connected TV; with none or
  several, the error says what to pass. Then `tizen install` and `tizen run -p <packageId>.<appName>`.
- The TV must be in Developer Mode with this computer's IP as Host PC IP.

#### Signing

`tvs` never asks for or stores a password. The `.wgt` is signed with a Tizen Studio certificate
profile (an author certificate and a Samsung distributor certificate; their passwords are in the
profile). The profile is `--profile`, else `tizen.profile`, else `TVS_TIZEN_PROFILE`, else the
active profile of the profiles file the Tizen CLI uses (`tizen cli-config -l`). When the TV refuses
the signature (`Check certificate error`), the distributor certificate does not list the TV's DUID:
make a profile with the TV connected and pass it.

### LG webOS

Tools: the webOS CLI (`npm install -g @webos-tools/cli`): `ares-package` (optional),
`ares-install`, `ares-launch`, `ares-setup-device`.

- `tvs build webos` copies `web.dir` to `<outDir>/webos/app`, writes `appinfo.json`
  (`webosAppInfo`) and the icons, then writes `<outDir>/<id>_<version>_all.ipk` with
  `ares-package --no-minify` (the web build is minified already) or, without it, the built-in
  packer (`packIpk`: the same `ar` and `tar` layout, made in JavaScript).
- `tvs install webos` and `tvs run webos` run `ares-install` and `ares-launch` with
  `--device <name>` (a device added with `ares-setup-device`), or the ares default device.

### Apple TV (experimental)

tvOS has no WebView, so the web build cannot run there. The app runs instead in a small
NativeScript project beside its `src/`, booted by
[`@vie-stack/nativescript`](../nativescript/README.md), whose webpack build compiles the same `src/`
(`examples/renderer-bench/nativescript/` is one). `tvs` runs that project's own NativeScript CLI:

```text
app/
  src/              the app, shared with the web build
  nativescript/     tvos.project (default): nativescript.config.ts, app/app.ts, webpack.config.js
  tvs.config.ts
```

- `tvs build tvos` runs `pnpm exec ns build tvos` in `nativescript/` (into
  `platforms/tvos/build/`). There is no web build first.
- `tvs run tvos` runs `pnpm exec ns run tvos --emulator --no-hmr` (a booted Apple TV simulator), or
  `pnpm exec ns run tvos --device <id> --no-hmr`. `tvs install tvos` is not offered: the
  NativeScript CLI installs as part of a run.
- Both run with `LC_ALL=en_US.UTF-8`: the NativeScript CLI merges xcconfig files with Ruby's
  `xcodeproj` gem (`gem install --user-install xcodeproj`), which fails without a UTF-8 locale.
- The NativeScript CLI is the project's own (`nativescript/node_modules/.bin/ns`, from
  `nativescript` `9.2.0-tvos.0` in its devDependencies; run `pnpm install` there). A global `ns` is
  not used: the stable CLI (9.1.2) has no `tvos` platform. NativeScript's tvOS support ships on the
  `tvos` npm tag only.
- It needs macOS, Xcode selected with `xcode-select`, and its tvOS platform (`xcodebuild
-downloadPlatform tvOS`). `tvs doctor` checks `pnpm`, the project's `ns`, `xcodebuild` (Xcode's,
  not the Command Line Tools' shim) and `xcrun`.
- `tvs devices` lists the Apple TV simulators (`xcrun simctl list devices available`).
- The NativeScript CLI's limits apply: on a network-paired Apple TV, no HMR, debugger or console
  streaming.

### Desktop (macOS, Windows, Linux)

The web build runs in a Tauri 2 window: the system web engine (WKWebView on macOS, WebView2 on
Windows, WebKitGTK on Linux) in a small Rust shell. The Tauri project sits beside `src/`, as the
NativeScript one does:

```text
app/
  src/                 the app, shared with every platform
  desktop/             desktop.project (default), written by tvs init desktop
    src-tauri/
      Cargo.toml       the Rust package (tauri 2), with the plugins' lines that tvs writes
      build.rs
      src/lib.rs       the app: opens the window of tauri.conf.json with the plugins
      src/main.rs      the desktop binary: calls lib.rs
      src/plugins.rs   written by tvs from plugins on every build and run
      tauri.conf.json  written by tvs from tvs.config.ts on every desktop build and run
      capabilities/tvs.json  the plugins' permissions, written by tvs
      icons/           made by tauri icon from icon on the first build
  tvs.config.ts
```

App authors write no Rust: `lib.rs` only opens the window. A project made by the first template
(a `main.rs` and no `lib.rs`) keeps working without plugins; `tvs init desktop --force` moves it to
this one. `tauri.conf.json` is generated from
`tvs.config.ts` (name, version, `desktop.identifier`, the window opening `web.entry`, `web.dir` as
the frontend, `desktop.devUrl`, the icons, then `desktop.tauri` over them), so the config stays the
one place to change; do not edit the file by hand.

- `tvs build mac` (or `windows`, `linux`, or `desktop` for this computer's OS) runs the web build,
  writes `tauri.conf.json`, makes the icons with `tauri icon` when `src-tauri/icons/` has none
  (from `icon`, or a placeholder), runs `tauri build --bundles <list>` in `src-tauri/`, and copies
  the packages to `<outDir>/<platform>/`.
- The packages are those of `desktop.bundle` the OS makes. Defaults: `app` and `dmg` on macOS,
  `nsis` (a setup `.exe`) on Windows, `deb` and `appimage` on Linux.
- **No cross-building**: each desktop platform builds only on its own OS (Tauri builds for the OS
  it runs on). `tvs build windows` on a Mac stops at once and says to build on Windows; build each
  OS on a machine (or CI runner) of that OS. `tvs build all` adds only this computer's platform,
  and only when the app has a Tauri project.
- `tvs run mac` runs `tauri dev`: Tauri starts `desktop.devCommand` in the app's folder, waits for
  `desktop.devUrl` and opens the window on it (the dev server reloads on changes). There is no
  build first and no `tvs install mac`: a desktop app is installed from its package.
- The Tauri CLI is the app's own (`node_modules/.bin/tauri`, from `@tauri-apps/cli` 2 in its
  devDependencies), else a `tauri` on the `PATH`. Rust's `cargo` is found on the `PATH`, in
  `CARGO`, or in `~/.cargo/bin`; its folder goes first on the `PATH` the Tauri CLI runs with.
- `tvs doctor` checks `rustc`, `cargo` and `tauri`, and what the OS needs: the Xcode Command Line
  Tools on macOS (`xcode-select -p`), the MSVC C++ build tools (`vswhere`) and the WebView2 runtime
  (the registry) on Windows, WebKitGTK 4.1 (`pkg-config --exists webkit2gtk-4.1`) on Linux, each
  with how to install it.
- Signing and notarizing use Tauri's own environment variables (`APPLE_SIGNING_IDENTITY` and the
  others); `tvs` never asks for or stores them. Without them the packages are unsigned.

`examples/renderer-bench/desktop/` is one: the bench's unchanged `src/` as a desktop app.

### Phones (Android, iOS)

The same web build runs in a Tauri 2 webview on Android (the system WebView) and iOS (WKWebView),
from a Tauri project of its own beside `src/` (`mobile.project`, default `mobile/`): the same
template as the desktop one, written by `tvs init mobile`. The Android Studio and Xcode projects
(`src-tauri/gen/`, git-ignored) are made by the Tauri CLI on the first build of each, and made
again when `mobile.identifier` changes. `tvs` writes `tauri.conf.json`, `Info.ios.plist` (merged
into the app's) and the plugins from `tvs.config.ts` on every phone build and run.

Every phone app has the **mobile shell** (`tauri/mobile` in this package, a Tauri plugin in Rust,
Kotlin and Swift) with these defaults:

- **Web-like scrolling**: the page scrolls as in a browser (iOS keeps its bounce, which Tauri turns
  off), with no zoom.
- **Safe areas**: the page is laid out inside the status bar, the navigation bar, the notch and the
  keyboard (Android: edge to edge with the insets as padding; iOS: the safe area). Those areas show
  the theme color.
- **Status bar color**: `mobile.themeColor`, else the page's `<meta name="theme-color">` (followed
  when the page changes it), else its background color; the bar's icons turn dark on a light color.
- **Android's Back button goes to the page** as an `Escape` key (`keyCode` 27, `isTrusted`), like a
  TV remote's Back. A page that handles it calls `preventDefault()`; when none does, the webview goes
  back in its history, then the app closes.
- **Orientation**: `mobile.orientation`.

Building:

- `tvs build android --debug` gives a debug APK, signed with the debug key, ready for
  `tvs install android`: `<outDir>/android/<name>-<version>-debug.apk`.
- `tvs build android` gives the release AAB and APK (`android.release`). With `android.signing`
  and `TVS_ANDROID_KEYSTORE_PASSWORD`, the APK is aligned (`zipalign -P 16`) and signed
  (`apksigner`), the AAB signed (`jarsigner`), as `<name>-<version>.apk` and `.aab`; the passwords
  reach the tools through the environment only. Without signing settings they are
  `-unsigned.apk` and `-unsigned.aab`, and `tvs` says so.
- `--target aarch64,x86_64` limits the ABIs (`aarch64`, `armv7`, `i686`, `x86_64`; default all four).
- `tvs build ios --simulator` gives an unsigned debug `.app` for the simulator
  (`<outDir>/ios/simulator/`, `--target aarch64-sim` or `x86_64`). It needs no Apple account.
- `tvs build ios` gives a signed `.ipa` for devices (`<outDir>/ios/`), with the team id of
  `ios.developmentTeam` or `APPLE_DEVELOPMENT_TEAM` and `ios.exportMethod`. It needs an Apple
  developer account and its certificates in the keychain (Xcode, Settings, Accounts).
- iOS builds only on macOS with Xcode; Android builds on macOS, Windows and Linux.

Running:

- `tvs run android` starts `mobile.devCommand`, then `tauri android dev`: the app opens on the
  running emulator or the one connected phone, loading the dev server (live reload). With no device
  it starts the first Android virtual device; with more than one it asks for `--device <serial>`.
- `tvs run ios` does the same on the booted iOS simulator (else the first iPhone simulator), or
  `--device <name>`.
- `tvs install android [--device <serial>]` installs the newest built APK with `adb`.

`tvs doctor` checks, for Android: `rustc`, `cargo`, the Android Rust targets
(`rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android
x86_64-linux-android`), the Tauri CLI, a JDK 17 or later (`JAVA_HOME`, Android Studio's), the
Android SDK (`ANDROID_HOME`, or Android Studio's) with platform-tools, a platform and build-tools,
the NDK (`NDK_HOME`, or the newest in the SDK), `adb`, and as optional tools the emulator,
`apksigner` and `zipalign`. For iOS: the iOS Rust targets, Xcode (`xcodebuild`), `simctl` and
XcodeGen. Each missing or broken tool comes with the command that installs it.

`examples/renderer-bench/mobile/` is one: the bench's unchanged `src/` as a phone app, with the
three plugins built in.

### Hot updates

With `hotUpdate` in the config, the desktop and phone apps take newer web bundles between store
releases (the app calls `createAppUpdate(...).boot()` of `@js-stack/hot-update/tauri` before it
starts). A release is a tag in CI:

```bash
# The signing key, once (keep the private key out of git: give its PEM to CI as a secret).
pnpm exec hot-update keygen --out ~/keys
# The public key the app's build carries, from the same secret.
HOT_UPDATE_PRIVATE_KEY="$(cat ~/keys/default.private.pem)" pnpm exec hot-update public-key
# On a tag v1.4.2: the web build, then the release folder and production.json signed for 1.4.2.
HOT_UPDATE_PRIVATE_KEY=... pnpm exec tvs release --version v1.4.2 --channel production
# A rollback: production.json signed again for a version published before.
HOT_UPDATE_PRIVATE_KEY=... pnpm exec hot-update publish --out dist-tv/updates --channel production --version 1.4.1
```

`tvs release [--version <v>] [--channel <name>] [--rollout <0-100>] [--kill-switch] [--key-id <id>]
[--skip-web]` runs the web build, then writes `hotUpdate.out`: every file of `web.dir` by its
SHA-256 in `files/`, `versions/<version>.json` (`--version`, default the config's `version`; a
tag's `v` is dropped), and with `--channel` the signed `<channel>.json` (the private key from
`HOT_UPDATE_PRIVATE_KEY`, its id from `--key-id`, else `HOT_UPDATE_KEY_ID`, else `default`).
Publish the folder as it is on a static host with CORS (keep its old files). The bundle must not
need a newer native app than `hotUpdate.minShell`: the native side (Rust, plugins, permissions,
`tauri.conf.json`) changes only with a store release.

### Another platform

Each platform is a `Platform` object (`@vie-stack/cli/node`): its tools (for `doctor`), `build`,
`install`, `launch`, `devices`, and whether it uses the web build. The commands call only that
interface, so another target is one more object in `PLATFORMS` (or in `main(argv, { platforms })`).

## Node API

`@vie-stack/cli/node` exports what the binary uses: `main`, `loadConfig`, `resolveConfig`,
`initConfig`, `initDesktop`, `initMobile`, `doctor`, the platforms (`tizenPlatform`, `webosPlatform`,
`tvosPlatform`, `macPlatform`, `windowsPlatform`, `linuxPlatform`, `androidPlatform`, `iosPlatform`),
the generators (`tizenConfigXml`, `webosAppInfo`, `packIpk`, `tauriConfig`, `desktopScaffold`,
`mobileTauriConfig`, `iosInfoPlist`, `pluginsRs`, `cargoWithPlugins`), the device list readers, `createRunner`
and the `ToolRunner` interface every SDK call goes through (tests pass a fake one).

## Errors

`TvsError` with a `code`: `BAD_ARGS`, `CONFIG_NOT_FOUND`, `BAD_CONFIG`, `TOOL_MISSING` (with how
to get the tool), `TOOL_FAILED` (with the end of the tool's output and a hint when one is known),
`NOT_BUILT` (run `tvs build` first), `NO_DEVICE`, `UNSUPPORTED` (also a desktop platform of
another OS).

## Tested

- Unit tests (Vitest, every SDK tool mocked): config loading and checks, `config.xml` and
  `appinfo.json`, the `.ipk` archive read back, the device list readers, and every command's
  calls to the tools, the desktop commands included (`tauri.conf.json`, the bundles of each OS,
  the doctor's checks on macOS, Windows and Linux), and the phone commands (`tauri.conf.json` and
  `Info.ios.plist`, the plugins in `Cargo.toml`, the doctor's checks for Android and iOS, the
  debug, release and signed Android builds, the simulator and device iOS builds, the device each
  run picks).
- By hand on macOS with the real tools: `tvs build all` with Tizen Studio and the webOS CLI (the
  built-in `.ipk` matches the layout `ares-package` writes); `tvs run tizen --device <IP>` built,
  signed, installed and started the app on a Samsung TV (UA43TU8000). `tvs doctor` and `tvs
devices` against the installed SDKs.
- By hand on macOS (Apple Silicon) with Rust 1.99 and `@tauri-apps/cli` 2.13.1: `tvs init
desktop`, `tvs doctor`, `tvs build desktop` (a release build of the renderer bench and its
  `.dmg`) and `tvs run desktop` (the window on the bench's Vite dev server).
- By hand on macOS (Apple Silicon) with Android Studio's SDK (build-tools 36, NDK 27.2), JDK 21
  and an Android 12 (API 31) emulator: `tvs doctor`, `tvs build android --debug --target aarch64`,
  `tvs install android` and the app on the emulator (the bench in landscape inside the insets, the
  status bar in its theme color, Back handled by the page, then closing the app from the launcher
  page; saving to Pictures, the share sheet with a file, the picker and reading the copy back);
  `tvs run android` (the app opened on the Vite dev server; the bench's own dev build stops on a
  Solid dev-mode check there, as it does in a desktop browser).
- In CI (`.github/workflows/ci.yml`): the bench's debug APK on Ubuntu, and its iOS simulator
  build on macOS, installed and started on a simulator with a screenshot kept as an artifact.
- Not tested: a release AAB and APK signed with a real keystore, a physical Android phone, a
  device build of iOS (`.ipa`, it needs an Apple developer account), and the iOS plugins by hand.
  The Windows and Linux desktop builds on those OSes (mocked only). The built-in `.ipk` and `tvs run webos` on an LG TV or emulator, and the Apple TV
  commands with Xcode (tested with the tools mocked only).

## Limits

- No signing for webOS (webOS apps are not signed by the developer) and no store upload.
- `tvs run` does not watch files or reload; use the web dev server for that.
- Windows: the SDKs' `.bat` and `.cmd` tools run through a shell; not tested there.
- Desktop: no cross-building (each OS builds its own packages), no store upload, and no updater.
- Phones: no store upload; iOS builds only on a Mac. The Android WebView of a phone is whatever
  the phone has (Chromium 68 and newer is the support line, as on TVs).

## License

Dual licensed: [AGPL-3.0-only](LICENSE) for everyone, or a commercial license for those who cannot
meet the AGPL-3.0's terms (for example in a closed-source app or service). See
[COMMERCIAL-LICENSE.md](https://github.com/vie-stack/stack/blob/main/COMMERCIAL-LICENSE.md).
