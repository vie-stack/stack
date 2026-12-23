---
name: stack-cli
description: Work on @vie-stack/cli, the tvs binary that builds, packages, installs and runs vie-stack apps on Samsung Tizen, LG webOS, Apple TV, as desktop apps (macOS, Windows, Linux) and as phone apps (Android, iOS) through Tauri 2 - tvs.config.ts and defineConfig, the commands (init, init desktop, init mobile, build, install, run, devices, doctor), the Platform interface and adding a platform, SDK tools through the ToolRunner, Tizen config.xml and certificate-profile signing, webOS appinfo.json and the built-in .ipk packer, Apple TV through the NativeScript CLI, the desktop/ and mobile/ Tauri projects and tauri.conf.json, the mobile shell (safe areas, status bar, Back), Android signing, the native plugins of @vie-stack/native, and checking on a real TV, desktop, emulator or simulator. Use when asked to change tvs, add a command, option, platform or plugin, or debug a TV install, a desktop or a phone build.
---

# @vie-stack/cli (tvs)

Read `AGENTS.md` (The tvs CLI) and `packages/cli/README.md` first.

| What                             | Where                                                                     |
| -------------------------------- | ------------------------------------------------------------------------- |
| Config types, `defineConfig`     | `src/config.ts` (the root entry: no Node import)                          |
| Loading and checks               | `src/node/load-config.ts` (`loadConfig`, `resolveConfig`)                 |
| Commands and help                | `src/node/cli.ts` (`main`, `USAGE`, `PLATFORMS`)                          |
| Web build, init, doctor          | `src/node/commands.ts`                                                    |
| Platform interface               | `src/node/platform.ts`                                                    |
| Tizen, webOS, Apple TV           | `src/node/tizen.ts`, `src/node/webos.ts`, `src/node/tvos.ts`              |
| Desktop (mac, windows, linux)    | `src/node/desktop.ts` (Tauri 2: config, tools, platforms)                 |
| Phones (android, ios)            | `src/node/mobile.ts` (Tauri 2: config, Info.plist, tools, signing, runs)  |
| Shared Tauri parts               | `src/node/tauri.ts` (template, plugins, Rust tools, icons)                |
| The mobile shell                 | `tauri/mobile/` (Rust, `src/init.js`, Kotlin, Swift)                      |
| The desktop single-instance lock | `tauri/single-instance/` (Rust; `desktop.singleInstance`, on by default)  |
| Native plugins                   | `packages/native/tauri/<name>/` and `packages/native/src/<name>.ts`       |
| `.ipk` packer (tar, ar)          | `src/node/ipk.ts`                                                         |
| Running and finding tools        | `src/node/runner.ts` (`ToolRunner`, `ToolSpec`, `requireTool`, `runTool`) |
| Errors                           | `src/node/errors.ts` (`TvsError`, `TvsErrorCode`)                         |
| Binary                           | `bin/tvs.js` (imports `dist/node.js`: build first)                        |

## Rules

- Nothing of the CLI goes into an app: the root entry is types and `defineConfig`; the rest is
  `./node`. `pnpm size` fails if any app holds `cli/dist/`.
- Call an SDK tool only through `requireTool` and `runTool` with the context's runner. Give a new
  tool a `ToolSpec` (name, role, env var, home paths, hint; `verify` when the file can exist and
  still not work, as xcodebuild without Xcode) and return it from its platform's `tools()` so
  `tvs doctor` shows it.
- Never ask for, read or store a password or key. Tizen signs with a certificate profile, chosen by
  `--profile`, `tizen.profile`, `TVS_TIZEN_PROFILE`, else the active profile of the file in
  `tizen cli-config -l`.
- An error is a `TvsError` whose message says what to do; `TOOL_FAILED` carries the end of the
  tool's output and a hint for known failures (the Tizen `Check certificate error`).
- A TV package hands the remote's Back to the app, which goes back itself (a tv-ui app closes its open
  layer, then its screen, and exits on its first screen): webOS's `appinfo.json` has
  `disableBackHistoryAPI: true` by default (with `false` webOS also goes back in the page's history:
  two steps per press), Tizen's `config.xml` has `hwkey-event="enable"`.
- A new option goes in `src/config.ts` (JSDoc), is checked in `resolveConfig` when it has a format,
  and goes in the README's tables and the docs page.

## Add a platform

1. A module `src/node/<name>.ts` exporting a `Platform`: `name`, `title`, `usesWebBuild`,
   `tools()`, `unavailable()` when it needs a given OS, `build`, `install`, `launch`
   (`launchInstalls` when its tool installs as part of a run), `devices`.
2. Add its name to `PlatformName` (`src/config.ts`), its settings to `TvsConfig`, and it to
   `PLATFORMS` in `src/node/cli.ts`. `build all` takes every platform with `usesWebBuild`.
3. Tests in `test/cli.test.ts` with the fake runner (the exact command lines), and generators or
   parsers in `test/generate.test.ts`.
4. README, docs page, `AGENTS.md`, this skill.

Apple TV (`tvos.ts`) is the example of a platform without the web build: it runs the app's
`nativescript/` project beside `src/` (the layout of `@vie-stack/nativescript`, see the
`stack-nativescript` skill; `tvos.project` names another folder) through its own CLI:
`pnpm exec ns build tvos` and `pnpm exec ns run tvos --emulator|--device <id> --no-hmr`, in the
project, with `LC_ALL=en_US.UTF-8` (Ruby's `xcodeproj` gem needs a UTF-8 locale). The CLI is found
in `<project>/node_modules/.bin/ns` (`nsTool`, a `ToolSpec` with `find`), never on the `PATH`: the
stable `nativescript` has no tvOS, which ships on the `tvos` npm tag (check with
`npm view nativescript dist-tags` before changing what the docs say).

## Desktop (Tauri 2)

`desktop.ts` makes three platforms from one factory (`desktopPlatform("mac" | "windows" |
"linux")`); `desktop` on the command line is the one of `host.os` (`hostDesktop`).

- The app's Tauri project is `desktop/src-tauri/` beside `src/` (`desktop.project`), written by
  `tvs init desktop` (`tauriScaffold` in `tauri.ts`, shared with phones: `Cargo.toml` with a `[lib]`,
  `build.rs`, `src/lib.rs` (the app, with `#[cfg_attr(mobile, tauri::mobile_entry_point)]`),
  `src/main.rs` (calls it), `.gitignore`). Keep them minimal: app authors write no Rust. A project of
  the first template (no `lib.rs`) still builds while it has no plugins.
- `tauri.conf.json` is generated (`tauriConfig`, `writeTauriConfig`) on every desktop build and
  run, from the config; `desktop.tauri` merges over it (`mergeJson`: objects merge, arrays
  replace). A new desktop option is a field of `DesktopConfig`, a check in `resolveConfig`, a line
  in `tauriConfig`, the README table and the docs page.
- `tvs build`: `tauri build --bundles <desktopBundles>` in `src-tauri/`, then the files of
  `target/release/bundle/<kind>/` copied to `<outDir>/<platform>/` (`CARGO_TARGET_DIR` is
  honoured). Icons: `tauri icon` once, from `icon` or a placeholder, when `icons/icon.png` is
  missing (the phone icons it also writes are removed).
- `tvs run`: `tauri dev --config <outDir>/<platform>/tauri.dev.json`, a file (not inline JSON:
  Windows runs `tauri.cmd` through a shell) whose `build.beforeDevCommand` starts
  `desktop.devCommand` with `cwd` the app's root.
- No cross-building: `unavailable(host)` refuses another OS before the web build, with the command
  to run on this machine; `notInAll` keeps other OSes and apps without a project out of `all`.
- Tools: `rustc`, `cargo` (`~/.cargo/bin` too; its folder goes first on the Tauri CLI's `PATH`),
  `tauriTool(root)` (the app's own, else the `PATH`), and per OS `XCODE_CLT_TOOL`
  (`xcode-select -p`), `MSVC_TOOL` (`vswhere` with the VC tools component) and `WEBVIEW2_TOOL`
  (registry), `WEBKITGTK_TOOL` (`pkg-config --exists webkit2gtk-4.1`), each with a `verify` and
  an install hint.
- Signing and notarizing stay with Tauri's own environment variables; `tvs` never reads them.

## Phones (Tauri 2)

`mobile.ts` makes `android` and `ios` from one factory (`mobilePlatform`).

- The project is `mobile/src-tauri/` (`mobile.project`), written by `tvs init mobile` (or `init
android`, `init ios`) with the same template. On every build and run `writeMobileProject` writes
  `tauri.conf.json` (`mobileTauriConfig`: identifier, the window on `web.entry`, the Android and
  iOS bundle settings, the shell's `plugins.tvs-mobile` settings; `mobile.tauri` over it),
  `Info.ios.plist` (orientations, the photo library text) and the plugins (`writeTauriPlugins`).
- `prepare` checks the tools, makes the icons (keeping the phone ones), and runs `tauri <p> init
--ci --skip-targets-install` when `gen/<android|apple>/.tvs-stamp` is missing or names another
  identifier or library. The Tauri CLI runs with `TAURI_APP_PATH` and `TAURI_FRONTEND_PATH`
  (Gradle and Xcode call it back from the app's root, where `desktop/` may also be), and on Android
  `ANDROID_HOME`, `NDK_HOME`, `JAVA_HOME` from the tools found.
- Android builds: `--debug` copies the debug APK; a release copies or signs (`signAndroid`:
  `zipalign -P 16`, `apksigner` with `--ks-pass env:`, `jarsigner -storepass:env`). Passwords live
  in the environment only; `resolveConfig` refuses password fields. iOS: `--simulator` is `--target
aarch64-sim --no-sign --debug`; a device build needs the team and exports an `.ipa`.
- Runs: `tauri <p> dev --config <outDir>/<p>/tauri.dev.json [device]`. The Tauri CLI matches a
  device by name, not serial: `pickDevice` passes nothing when one Android device runs, an AVD name
  when none runs, the AVD of `adb -s <serial> emu avd name` (or a phone's `ro.product.model`) for
  `--device`, and the booted simulator's name on iOS. With no match the Tauri CLI opens Android
  Studio, so get the name right.
- The shell (`tauri/mobile`): Kotlin `MobileShellPlugin` (edge to edge with insets as padding, bar
  colors and icons, orientation, an `OnBackPressedCallback` that sends Escape to the page and waits
  for the page's `back` command, else goes back or closes), Swift `MobileShellPlugin` (scroll
  bounce back on, colors, the status bar style), `src/init.js` (ES5: the theme color through a
  `MutationObserver`, the Back answer from a bubble listener on `window`). Each command it calls
  is in `build.rs` `COMMANDS` and `permissions/default.toml`.
- A plugin of `@vie-stack/native`: a crate in `packages/native/tauri/<name>/` (`tauri-plugin-tvs-<name>`,
  `license = "AGPL-3.0-only"`, `links`), its commands in `build.rs` and `permissions/default.toml`,
  `include!("../../common.rs")` for files and errors, Kotlin in `android/` (package
  `dev.viestack.plugins.<name>`), Swift in `ios/`, an entry in `NATIVE_PLUGINS` and
  `NativePluginName`, a subpath in `packages/native/src/<name>.ts`, a size app, the README tables.
  The `known` list of `plugins` in `load-config.ts` too. A plugin with desktop code of its own per OS
  keeps it in one module behind `#[cfg(desktop)]` (`notifications`: `src/desktop.rs`, a `platform` module
  per OS), and checks it with `cargo check` and `cargo check --target x86_64-pc-windows-msvc` from its
  crate folder. A plugin that tells the page of something the user did outside it (`notifications`:
  the notification opened) keeps it natively until the page takes it with a command and evaluates
  `window.dispatchEvent(new Event(...))` in the webview: the apps' capability grants only the
  plugins' permission sets, not Tauri's event plugin. On macOS, UserNotifications aborts a process
  with no bundle (`tvs run desktop`): check `NSBundle.mainBundle` first.

## Hot updates

`hotUpdate` in tvs.config.ts (`true` or `{ out, app, minShell, readyTimeout, maxStarts }`) adds the
crate of `@js-stack/hot-update` (`HOT_UPDATE_PLUGIN` in `src/node/tauri.ts`, through the app's
`node_modules`) to the desktop and phone projects, `plugins["hot-update"]` to `tauri.conf.json` and
`hot-update:default` to the capability. The template's `lib.rs` runs
`plugins::context(tauri::generate_context!())`; `src/plugins.rs` defines `context` (the identity
without hot updates); an older `lib.rs` is patched, a changed one is refused with what to write.
`tvs release --version <v> [--channel] [--rollout] [--kill-switch] [--key-id]`
(`src/node/release.ts`) runs the web build (not with `--skip-web`; `NOT_BUILT` without its entry) and signs it with the app's own `@js-stack/hot-update`
(imported from its `node_modules`, not a dependency of the CLI) into `hotUpdate.out`. The private
key comes from `HOT_UPDATE_PRIVATE_KEY` (the PEM) or `HOT_UPDATE_PRIVATE_KEY_FILE` only, never the
config. Tests: `test/hot-update.test.ts`.

## Check

```bash
pnpm vitest run packages/cli
pnpm --filter @vie-stack/cli build
node packages/cli/bin/tvs.js --help
node packages/cli/bin/tvs.js doctor
node packages/cli/bin/tvs.js devices
```

A desktop build for real (Rust installed; on macOS the Xcode Command Line Tools), on the bench:

```bash
cd examples/renderer-bench
pnpm exec tvs doctor
pnpm exec tvs build desktop    # about 1 GB of Rust output in desktop/src-tauri/target (git-ignored)
pnpm exec tvs run desktop
```

Windows and Linux builds can only be checked on those OSes; say in the PR body which OS ran what.

A phone build for real (Rust with the Android targets, a JDK 17+, the Android SDK and NDK, an
emulator or a phone with USB debugging; `tvs doctor` lists what is missing):

```bash
cd examples/renderer-bench
pnpm exec tvs build android --debug --target aarch64   # about 1.5 GB of Rust output, git-ignored
pnpm exec tvs install android
pnpm exec tvs run android
```

On a tight disk, `CARGO_PROFILE_DEV_DEBUG=0 CARGO_INCREMENTAL=0` keep the Rust output small, and
`mobile/src-tauri/gen/android/app/build` can go after each build. The page of the app is reachable
for checks from the computer: `adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>`,
then the DevTools protocol on `localhost:9333` (call the plugins with
`window.__TAURI_INTERNALS__.invoke`). iOS needs Xcode; CI's `ios` job builds the simulator app,
starts it and keeps a screenshot.

On a real TV (by hand, never in CI): in a folder with a built web app and a `tvs.config.ts`,
`tvs build all`, then `tvs run tizen --device <TV IP>` (Developer Mode on, this computer's IP as
Host PC IP, a certificate profile whose distributor certificate lists the TV's DUID) or
`tvs run webos --device <ares device>`. Remove the test app afterwards
(`tizen uninstall -p <packageId>.<appName> -s <serial>`; on webOS, the remove option in
`ares-install --help`), and write in the PR body what ran on which TV.
