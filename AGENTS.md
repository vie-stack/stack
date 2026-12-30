# AGENTS.md

This file gives shared guidance to coding agents working in this repository.
Keep project rules here; `CLAUDE.md` imports this file.

## Project overview

vie-stack is a pnpm monorepo of shared packages for JavaScript apps and for TV apps: web apps that
run on the engines of webOS and Tizen TVs (Chromium 68 and newer) and similar devices, usually
written with Solid 2 (`solid-js` ^2.0.5). Packages are published under the `@vie-stack` scope; a
package that works in any JavaScript project (browsers, Node 18+, Deno, Bun, workers; no framework
in its root entry) is published under `@js-stack` instead (not published yet: do not publish to npm
from an agent). `@js-stack/micro` is for any JS app; its TV defaults are opt-in
(`microFederation({ preset: "tv" })`).

| Package                   | Folder                  | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@js-stack/micro`         | `packages/micro`        | Mini apps on Module Federation. Root: the host (`createMicroHost` in `src/host.ts`), the compat check (`src/compat.ts`), errors (`src/errors.ts`), types (`src/types.ts`). Opt-in subpaths: `./remote` (`defineMiniApp`, for a mini app), `./solid` (`MiniApp`, a Solid component), `./vite` (the build preset, Node only; `preset: "tv"` for TVs), `./polyfills` (`LEGACY_POLYFILLS`, loaded by the TV preset). Docs: `packages/micro/README.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `@js-stack/hot-update`    | `packages/hot-update`   | Updates of mini apps without a store release, as a micro host plugin. Root: `createHotUpdate` (`src/hot-update.ts`: launch choice, check, download, `markReady`, the plugin), `decideLaunch`/`needsStoreUpdate` (`src/select.ts`), the signed manifest (`src/manifest.ts`, `src/types.ts`; the envelope and the types with no import of `@js-stack/micro` in `src/signed.ts` and `src/signed-types.ts`, which `./tauri` uses alone), rollout (`src/rollout.ts`), IndexedDB (`src/store.ts`), `blob:` modules from verified bytes (`src/loader.ts`), WebCrypto (`src/crypto.ts`), errors (`src/errors.ts`). Opt-in subpaths: `./js-crypto` (SHA-256 and P-256 in JavaScript), `./tauri` (`createAppUpdate` in `src/tauri.ts`, `decideAppUpdate` in `src/app-select.ts`, `verifyAppManifest` in `src/app-manifest.ts`: updates of the whole web bundle of a desktop or phone app `tvs` builds, checked at launch and run this launch when it comes within `bootTimeout`, else the next one), `./app-indexeddb` (`appIndexedDb` in `src/app-indexeddb.ts`: the store for `createAppUpdate`'s `native` option that uses the app data folder first and IndexedDB when it cannot (or with no native piece), localStorage in place of an IndexedDB with no room for a bundle (bundles of at most 4 MB), the stored bundle run in the built-in page from `blob:` URLs, the launch choice and rollbacks mirrored in TypeScript), `./node` (release tooling and the CLI, Node only: `src/node/*`). The Rust plugin crate of `./tauri`: `tauri/` (`tauri-plugin-hot-update`: serves the active bundle from the app's data folder at the app's origin, the launch choice and the rollback watchdog). Bin: `bin/hot-update.js`. Platform templates: `templates/`. Docs: `packages/hot-update/README.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `@js-stack/api`           | `packages/api`          | An HTTP client on `fetch` for any JavaScript project, with no dependencies. Root: `fetchApi`, `createApiClient`, `buildUrl` (`src/fetch-api.ts`: config, timeout, signal, reading the body), `ApiError`/`isApiError` (`src/errors.ts`), types (`src/types.ts`, incl. `ApiAuth`, the interface auth implements). Opt-in subpaths: `./auth` (`createAuth`: token header, one shared refresh on 401, retry once), `./solid` (`useFetchData`, `useMutateData`, `apiQueryKey`, `createApiHooks` on `@tanstack/solid-query` 6; it and `solid-js` are optional peers). Docs: `packages/api/README.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `@js-stack/renderer`      | `packages/renderer`     | A WebGL1 renderer for TV apps (step 0 spike). Root: `createRenderer` (`src/renderer.ts`: the frame loop on demand, slots of quads, draw order and batches, uploads under a time and a byte budget (`uploadBudget`, `uploadByteBudget`; a picture of more bytes cut into bands by the decoder's worker and uploaded one band a frame, drawn with its last), text lines on a canvas in memory with `textInMemory` (a phone's WebKit), context loss), the node tree with dirty flags (`src/node.ts`), Row/Column layout (`src/layout.ts`), shelf-packed atlases with a byte budget and LRU (`src/atlas.ts`; a budget a GPU refusal lowered is tried again after `retryFrames`), Canvas2D text (`src/text.ts`: each line's cap height centered in its line, its ink drawn whole where it reaches out of the line box (stacked marks over a capital); measured at the size it is drawn at, the font size times the ratio, then scaled back; a paragraph that fits, or has no width to fit, is one line after one measure, never one per word), image load, decode, resize and the opaque check in a Web Worker, with the files kept in memory (`imageFiles`, `keepFiles`) so a picture is downloaded once (`src/images.ts`), at most 6 pictures for nodes loading at once, the newest asked for first, one no node wants by its turn never loaded (`NODE_LOADS`, in `src/renderer.ts`; `loadAll` for an offline render: every picture loads as soon as its node is made, shown or not, and goes up even when its node took another `src` meanwhile, so the atlas follows the tree, also after a restored context), a failed load or decode asked for again after 1, 3 and 9 s (`imageRetry`, in `src/renderer.ts`; a download fails after 30 s, a picture given up is asked for again 30 s later), callbacks that throw sent to `onError` without stopping the frame, `onContextLost`, preloading at the lowest priority (`renderer.preload`, in `src/renderer.ts`), translate layers (a uniform offset per layer, in `src/renderer.ts` and the shader; a clip in a layer moves its scissor in place, without a new draw order), the WebGL backend and its programs, one per kind of quad (`src/gl.ts`), colors (`src/color.ts`). Opt-in subpaths: `./animation` (tweens, springs), `./glide` (`createGlide`: scrolling at a constant speed in px/s, retargeted without a restart, for the `animator` of a virtual list or `Row`/`Column`/`Grid`), `./virtual` (virtual lists, rails and grids: items measured or sized by a function, nodes reused), `./stats` (the fps overlay), `./image-url` (`createImageUrlDecoder`: images from a resizing server, for the `imageDecoder` option), `./dynamic-texture` (`createDynamicTexture`: live canvas, video and bitmap pixels for `node.texture`, uploaded in place), `./backdrop` (`createBackdrop`: a node drawn as a blurred, tinted copy of what is drawn behind it, for `node.texture`; the blur drawn again only when that changes; the node's fill on a GPU that cannot or is too slow), `./resize` (`resize(renderer, width, height, ratio?)`: another stage size or pixel ratio at run time), `./text-skeleton` (`createTextSkeleton`: a rounded bar, with a soft sheen, in the place of each text line laid out but not drawn yet), `./subpixel` (`subpixel`, for the option of that name: everything drawn at its exact place with antialiased edges, for video; a subclass of the WebGL backend with its own shaders), `./dom` (`createDomRenderer`, an optional output, never the default: the same nodes, layout and text written once a frame into absolutely placed DOM elements instead of WebGL; its fixed CSS compiled from StyleX at the package's build by `packages/renderer/dom-stylex.js` (run by `rolldown.config.js` and by `vitest.config.js`; `useLayers` off, so Chrome 53 reads it), a string in the module (`DOM_CSS`) and `dist/dom.css`, no StyleX code shipped; a backdrop is CSS `backdrop-filter` (Chrome 76+, else the node's fill), `./resize` resizes it, a live texture is not drawn; slower than WebGL on a TV; the size check fails any app but `dom` that holds it, so the root and every other subpath stay the same bytes), `./solid` (the Solid 2 universal renderer, with focus props), `./solid/jsx-runtime` (its JSX types) and `./solid/nav` (`Row`, `Column`, `Grid`: focus groups with a selected index, `onSelectedChanged` and scroll-to-focus, virtual or animated; `revealFocus` for the focus memory). Docs: `packages/renderer/README.md`. |
| `@js-stack/debug`         | `packages/debug`        | Records what happened in an app and turns it into one report for an AI coding agent. Root: `createRecorder` (`src/recorder.ts`: start and stop, rolling mode, marks, the bug mark, sources for canvas apps, the export), one file per kind of thing recorded (`src/input.ts`, `src/page.ts`, `src/logs.ts`, `src/network.ts`, `src/slow.ts`), patches put back exactly (`src/patch.ts`), targets (`src/target.ts`), bounded memory (`src/buffer.ts`), masking and redaction (`src/mask.ts`, `src/serialize.ts`, `src/redact.ts`), the versioned recording format (`src/types.ts`), `DebugError`/`isDebugError` (`src/errors.ts`). Opt-in subpaths: `./report` (`createReport`: Markdown under a size limit, the least relevant left out first), `./export` (`copyReport`, `downloadRecording`, `shareReport`, `sendRecording`), `./overlay` (`mountOverlay`: record, mark, export by touch, mouse, keyboard and remote) and `./node` (Node only, development only: `startReceiver` in `src/node/receiver.ts`, the CLI in `src/node/cli.ts`). Bin: `bin/js-stack-debug.js`. Uses the key names of `@vie-stack/focus`. Docs: `packages/debug/README.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `@vie-stack/focus`        | `packages/focus`        | A focus engine in plain TypeScript, no DOM. Root: `createFocusEngine` (`src/engine.ts`: groups with row/column/grid/spatial topology, scopes, focus history, the spatial fallback, the rule of each move) and remote keys to typed actions (`src/keys.ts`). Opt-in subpaths: `./repeat` (`createKeyRepeat`: held arrows wait for the frame of the previous move, `interval`, acceleration, long presses) and `./memory` (`createFocusMemory`: focus restored when a page is made again). Docs: `packages/focus/README.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `@js-stack/player`        | `packages/player`       | A video player over the official YouTube and TikTok embed players and the `<video>` element, with IMA ads, for any web page. Root: `createPlayer` and `resolveSource` (`src/player.ts`: options, plugins added with `player.use(plugin)` and the source with `player.load(source)`, both chainable, command queue until ready, state and time, events incl. `ad`, `toggle`/`seekBy`/`skipAd` for remote keys, focus given back from the iframe), `PlayerError`/`isPlayerError` (`src/errors.ts`), types incl. `PlayerProvider` (a video plugin) and `PlayerWrapper` (an ads plugin) (`src/types.ts`). Opt-in subpaths, one per plugin, each a factory call: `./youtube` (`youtube()`, `loadYouTubeApi`: the IFrame Player API loaded on first use), `./tiktok` (`tiktok()`: the `tiktok.com/player/v1` iframe and its postMessage API), `./mp4` (`mp4()`), `./hls` (`hls({ config, url, setup })`, `loadHlsJs`: hls.js, native HLS only without MediaSource) and `./shaka` (`shaka({ config, url, setup })`, `loadShaka`: DRM config passed through), the three on the `<video>` base `src/video.ts` (not an entry); and ads: `./ima` (`ima({ adTagUrl, ... })`, `loadImaSdk`: the Google IMA SDK, over whichever `<video>` plugin plays the source). hls.js, Shaka Player and the IMA SDK are no npm dependencies: one `<script>` tag each from a pinned CDN URL (`HLS_JS_URL`, `SHAKA_URL`; the app can pass its own `url`) or Google, by `src/script.ts` (not an entry), once per page, reusing a global already there. Docs: `packages/player/README.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `@vie-stack/nativescript` | `packages/nativescript` | The host that runs a `@js-stack/renderer` app on Apple TV (tvOS) through NativeScript, from the same `src/` as its web build (experimental: NativeScript's tvOS support is on the `tvos` dist-tags). Root (imports nothing of NativeScript; every native object is passed in): `installShims` (`src/shims.ts`: `document`/`window` events that work and bubble, a `file:` `location` and `history`, `XMLHttpRequest` for the app's files by relative URL, workers from `blob:` refused), the events (`src/events.ts`), `bindCanvas` (`src/canvas.ts`: the app's first canvas is the `Canvas` view), `createKeyBridge` (`src/keys.ts`: buttons to `keydown`/`keyup`, held arrows repeating), `bindRemote` (`src/remote.ts`: a UIKit gesture recognizer per Siri Remote button, an unhandled Menu to the system), `createFrameGate` and `bindLifecycle` (`src/lifecycle.ts`: no frame in the background, `visibilitychange`). Opt-in subpaths: `./app` (`runTvApp`, the boot of a `nativescript/` project; imports `@nativescript/core`, `@nativescript/canvas` and the polyfill, optional peers, declared for this repo's type check in `src/nativescript.d.ts`), `./webpack` (`withVieStack`, Node only: the `@nativescript/webpack` config compiling `src/` as the web Vite build does) and `./webpack-loader` (the Solid JSX loader it adds, Node only). Docs: `packages/nativescript/README.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `@vie-stack/cli`          | `packages/cli`          | `tvs`, the CLI to build, package, install and run vie-stack apps on TVs; a devDependency, nothing of it ships in an app. Root: `defineConfig` and the config types (`src/config.ts`, for `tvs.config.ts`; no Node import). Opt-in subpath: `./node` (Node only: `main` and the commands in `src/node/cli.ts`, `src/node/commands.ts` (web build, init, doctor), config loading (`src/node/load-config.ts`), the `Platform` interface (`src/node/platform.ts`), one module per platform (`src/node/tizen.ts`: config.xml, signing with a certificate profile, sdb; `src/node/webos.ts`: appinfo.json, `ares-*`; `src/node/tvos.ts`: experimental, the `nativescript/` project's NativeScript CLI; `src/node/desktop.ts`: `mac`, `windows`, `linux` through the Tauri 2 CLI on the `desktop/` project, `tauri.conf.json` from the config; `src/node/mobile.ts`: `android`, `ios` through the Tauri 2 CLI on the `mobile/` project, `tauri.conf.json` and `Info.ios.plist` from the config, the Android SDK, NDK, JDK and Xcode checks, the signing of Android releases; `src/node/tauri.ts`: what both share: the project template of `tvs init desktop` and `tvs init mobile`, the plugin crates wired into `Cargo.toml`, `src/plugins.rs` and `capabilities/tvs.json`, the Rust tools, the icons, the hot-update crate when `hotUpdate` is set; `src/node/release.ts`: `tvs release`, a signed whole-bundle release with the app's own `@js-stack/hot-update`), the built-in `.ipk` packer (`src/node/ipk.ts`), the `ToolRunner` every SDK call goes through (`src/node/runner.ts`), errors (`src/node/errors.ts`)). The mobile shell, a Tauri plugin every phone app gets: `tauri/mobile/` (Rust, `src/init.js` in the page, Kotlin, Swift: safe areas, status bar color, web-like scrolling, Android's Back as Escape). The single-instance lock every desktop app gets unless `desktop.singleInstance` is `false`: `tauri/single-instance/` (a second launch focuses the open window). Bin: `bin/tvs.js`. Docs: `packages/cli/README.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `@vie-stack/native`       | `packages/native`       | Native features for the desktop and phone apps `tvs` builds, each an opt-in subpath over Tauri's IPC (`src/invoke.ts`: `isNativeApp`, `invokePlugin`) and a Rust plugin crate in `tauri/<name>/` (with its Kotlin in `android/` and Swift in `ios/`; `tauri/common.rs` is shared) that `tvs` adds to the app only when `plugins` in tvs.config.ts lists it. Root: `isNativeApp`, `NativeError`/`isNativeError` (`src/errors.ts`). Opt-in subpaths: `./photos` (`saveToPhotos`), `./share` (`share`), `./pick` (`pickFiles`, `pickMedia`, `readPicked`, `pickedUrl`, `clearPicked`), `./open` (`openUrl`, `isWebAddress`: an http(s) address in the system's browser), `./notifications` (`notificationPermission`, `requestNotificationPermission`, `canScheduleNotifications`, `showNotification`, `scheduleNotification`, `cancelNotifications`, `scheduledNotifications`, `onNotificationOpened`, `takeOpenedNotification`: phones schedule with the system (Android's alarm manager with its own store, set again after a restart by a boot receiver; iOS's UserNotifications), desktops show at once (`tauri/notifications/src/desktop.rs`: macOS UserNotifications in a `.app` only, Windows toasts, Linux D-Bus) and schedule nothing; the opened one is kept natively until the page takes it, and the page gets a `tvs-notification-opened` event). Docs: `packages/native/README.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

Other folders:

- `examples/host` (the **shell** host) and `examples/hello` (the **hello** mini app): two Vite apps
  built with the preset's TV preset (`preset: "tv"`, which the legacy check relies on). The host renders hello with `MiniApp` and with `host.mount`, and has a
  "missing" mini app that shows the fallback. By default hello comes through
  `@js-stack/hot-update`: `examples/host/scripts/release.mjs` (run by the host's `dev` and
  `build`) makes a signing key in `examples/host/.keys/`, builds hello as 1.0.0, 2.0.0, 2.1.0 and
  3.0.0, writes the built-in copy (1.0.0) to `examples/host/public/builtin/hello/` and the CDN
  folder to `examples/host/cdn/hello/` (channels `production`, `beta`, `next`, `kill`; all
  git-ignored). `examples/host/scripts/cdn.mjs` serves the CDN on port 5182 next to the host's
  dev and preview servers. With `?direct` the host loads hello from
  `http://localhost:5181/mf-manifest.json` (or `VITE_HELLO_MANIFEST`) without hot-update. Ports:
  host 5180, mini app 5181, CDN 5182 (dev and preview). They use the built packages (their
  `dist`), not their source.
- `examples/renderer-bench`: the benchmark of `@js-stack/renderer` against `@solidtv/renderer` and
  `@lightningjs/renderer` (used directly, `src/lightning/`) on the same OTT home screen (hero, nav, 6 rails of 20 cards), or with `?scene=mixed&rows=<n>` the
  mixed scene (`src/mixed/`: a side menu and rows of banners, posters, wide cards, featured posters,
  vertical lists and grids; `src/viestack/Mixed.tsx` (`?glide[=<ms>]`: each rail scrolls at a constant speed of one item per <ms>, default 90, the bench's `--apps viestack-glide`), `src/solidtv/Mixed.tsx`, `src/lightning/Mixed.ts`; its key script checks
  that every app lands focus alike and that the content area draws after each Up and Down; rows made only around the screen, `?vvirtual=0` makes every row;
  docs in `examples/renderer-bench/README.md`). `?images=real` (TMDB CDN JPEGs) or
  `?images=real-local` (the same from `public/tmdb/`, git-ignored) on every page and scene
  (`src/images.ts`); `scripts/tmdb.mjs collect` writes the committed path list
  `src/tmdb-images.json` from `TMDB_API_KEY` (read from the environment of that run only, never
  written or committed), `scripts/tmdb.mjs download` fetches the files. Vite app on port 5190
  (`viestack.html`, `solidtv.html`, `lightning.html`), and a 1000-poster grid on `./virtual` against every card made (`grid.html`,
  `scripts/grid.mjs` writes `results/grid.{json,md}`; not run in CI); `scripts/mixed-images.mjs` (which runs
  `scripts/images.mjs`) writes the posters, wide images and banners to `public/img/` (git-ignored) before
  `dev` and `build`; `scripts/bench.mjs` runs the scripted key presses in headless Chrome with CPU
  throttling and writes `results/results.{json,md}` (`--scene mixed --rows <n>`:
  `results/mixed.{json,md}`; `--vvirtual 0` and `--images <mode>` add `-allrows`, `-<mode>`; `--apps` picks the pages and
  `--merge` keeps the other pages' results in the file); `scripts/tizen.mjs` builds it as a Tizen TV
  app (`BENCH_TV=<page>` builds in `vite.config.js`: one classic script per page, into
  `dist-tv/`, git-ignored), signs it with the active Tizen Studio profile, installs and starts
  it with `sdb`, and collects the TV's results on port 5191 (`results/tv-<app>.json`, the median of
  `--runs <n>` launches; `--apps viestack,solidtv,lightning` picks the pages each launch runs, in turn
  first; with `--warm` each page runs the key script twice and the second pass goes
  to `results/tv-<app>-warm.json`; with `--focus` the pages run the focus script instead, ours also
  with `?repeat`, into `results/tv-<app>-focus.json`; `--scene mixed` writes
  `results/tv-<app>-mixed[-allrows][-<images>][-warm].json` (`--vvirtual 0`, `--images <mode>`); canvas captures of both on the TV are
  `results/tv-*.png`); `scripts/webos.mjs` does the same on an LG webOS TV (an `.ipk` made with
  `ares-package`, `ares-install` and `ares-launch` on a device of `ares-setup-device`, the build
  lowered to `chrome53` for webOS 4, the same flags; results in `results/webos-<app>*.json`); both share `scripts/tv.mjs`
  (flags, the build into `dist-tv/`, the collector). `scripts/focus.mjs` runs the focus script (`runFocus` in `src/bench.ts`:
  key-to-frame latency of taps and held keys, each tap split into parts (key to handler, JS, wait
  for the frame, frame to draw call), focus JS per move) in headless Chrome and writes
  `results/focus.{json,md}`; with `--tv` it writes the table of the TV's focus results to
  `results/focus-tv.md`. Both pages focus a card with a border and no scale; `?scale` brings back
  the scaled card the key-script results were measured with.
  `scripts/capture.mjs` reads back our page's exact pixels at fixed focus states in headless
  Chrome and diffs two captures pixel by pixel (a change meant to draw the same picture must show
  0 differing pixels). `images.mjs` also writes each poster at the sizes the cards draw it
  (`?sized` loads them through `@js-stack/renderer/image-url`). `glide.html` (`src/glide/main.tsx`) is the test page of
  `@js-stack/renderer/glide` for a remote: rows of posters, 16:9 cards, banners, circles and a
  200-item virtual rail, a `Grid` and a `Column`, scrolled with the mode a top bar or the color and
  number keys pick (eased 250 ms, glide 1500/2500/4000 px/s, or catch-up: the page raises
  `glide.speed` with the distance left), with an overlay of the mode and the fps;
  `scripts/glide.mjs` runs its self-check (`window.__glide.check`: arrows held on each layout in
  each mode) in headless Chrome into `results/glide*.{json,md}`, and `scripts/glide-build.mjs`
  builds it as static files for Chrome 53 engines (webOS 4.5: one classic script, `BENCH_TARGET`
  and `BENCH_OUT` in `vite.config.js`) into `dist-glide/` (git-ignored) and checks that script.
  Built by `pnpm build`, not run in CI.
- `examples/renderer-bench/nativescript`: the bench's home screen (`src/viestack/main.tsx`, unchanged)
  on Apple TV, a NativeScript project through `@vie-stack/nativescript`: `app/app.ts` (`runTvApp`),
  `webpack.config.js` (`withVieStack`, `public/` copied into the app), `App_Resources/`. It is its
  own pnpm root (`pnpm-workspace.yaml`: hoisted `node_modules`, the canvas packages pinned to one
  alpha, `webpack` 5.111.0, its own `pnpm-lock.yaml`) and links the workspace packages' `dist`:
  the repository's install, build and CI never touch it. `pnpm bundle` there runs the webpack
  build alone (no Xcode); `ns build tvos` and `ns run tvos` need Xcode.
- `examples/renderer-bench/desktop`: the bench's home screen (`src/`, unchanged) as a desktop app
  for macOS, Windows and Linux, a Tauri 2 project through `tvs` (`examples/renderer-bench/tvs.config.ts`,
  its `desktop` section): `src-tauri/` with the minimal `main.rs` and `Cargo.toml` that
  `tvs init desktop` wrote (`license = "AGPL-3.0-only"`, checked by `pnpm license:check`),
  `Cargo.lock`, the icons, and `tauri.conf.json`, which `tvs` writes from the config on every
  desktop build and run (Prettier ignores it). `@tauri-apps/cli` is a devDependency of the bench.
  Rust's output (`src-tauri/target/`) and the packages (`dist-tv/`) are git-ignored. Not built or
  run in CI: `tvs build desktop` and `tvs run desktop` need Rust. With `plugins` in the bench's config,
  the desktop project also gets the three plugins of `@vie-stack/native` (a devDependency of the bench), and with `hotUpdate` both projects get the crate of `@js-stack/hot-update` (a devDependency
  of the bench; the page does not call it, so the app runs its built-in bundle).
- `examples/renderer-bench/mobile`: the bench's home screen (`src/`, unchanged) as an Android and
  iOS app, a Tauri 2 project through `tvs` (the `mobile`, `android`, `ios` and `plugins` sections of
  `examples/renderer-bench/tvs.config.ts`): `src-tauri/` as `tvs init mobile` wrote it (the template
  of the desktop one: `lib.rs`, `main.rs`, `license = "AGPL-3.0-only"`), `Cargo.lock`, the icons
  (phone ones included), and the files `tvs` writes on every phone build and run (`tauri.conf.json`,
  `Info.ios.plist`, `src/plugins.rs`, `capabilities/tvs.json`, the plugin lines of `Cargo.toml`).
  The Android Studio and Xcode projects (`src-tauri/gen/`) and Rust's output are git-ignored. The
  bench pages call `preventDefault()` on the Back keys they handle, so Android's Back button stays
  in the app. CI builds its debug APK (Ubuntu) and its iOS simulator app (macOS; started on a
  simulator, the screenshot kept as an artifact).
- `scripts/size-check.mjs`, `scripts/size/*.ts`, `scripts/size-baseline.json`: the bundle-size check.
- `scripts/legacy-check.mjs`: the Chromium 68 check of the built JavaScript.
- `scripts/example-check.mjs`: runs the built example in headless Chrome.
- `scripts/subpixel-check.mjs`: checks the pixels of `@js-stack/renderer/subpixel` in headless Chrome
  (steps at 0.3 px a frame, seams, the same picture on whole pixels, play and seek alike), and, with
  the option and without, on WebGL 1 and 2, that an icon put where a freed picture was in the atlas
  shows nothing of it at its edges.
- `scripts/backdrop-check.mjs`: checks the pixels of `@js-stack/renderer/backdrop` in headless Chrome
  (what is behind blurred and tinted, children sharp, the blur drawn again only when what is behind
  changes, a quad that leaves it leaves no trace, a layer scrolled under it, its fill when off).
- `scripts/debug-check.mjs`: plays a deliberate bug (`scripts/debug/app.ts`, a sample app on a canvas) in
  headless Chrome, records it with `@js-stack/debug`, sends it from the overlay with keys to a real
  receiver, and reads the report back (what finding the bug needs is there, no typed text, no secret).
- `scripts/license-check.mjs`: the license check (every `package.json` is `AGPL-3.0-only`, every
  package has a copy of the root `LICENSE`, an example's `desktop/src-tauri/Cargo.toml` and
  `mobile/src-tauri/Cargo.toml` and every plugin crate (`packages/*/tauri/*/Cargo.toml`) have
  `license = "AGPL-3.0-only"`).
- `LICENSE` (the GNU AGPL-3.0 text), `COMMERCIAL-LICENSE.md` (the dual license in plain English),
  `CONTRIBUTING.md` (contributions under the AGPL-3.0 with a grant for commercial licensing,
  `Signed-off-by` on every commit).
- `skills/`: skills for coding agents (see Skills below).
- The docs website is in another repository, `vie-stack/vie-stack.github.io` (see Docs below);
  this repository has no website folder and no Pages workflow.
- `rolldown.shared.js`: `packageConfig` (the build of every package: one ESM file per module, entry
  points from `exports`, deps and peers external, syntax for Chromium 68) and `solidJsx` (Solid 2
  JSX for the DOM, used by the examples' Vite configs).
- `tsconfig.base.json`: compiler options. Each package's `tsconfig.json` (used by `pnpm typecheck`,
  includes `src` and `test`) and `tsconfig.build.json` (emits `dist` types from `src`).
- `vitest.config.js`: tests run from source: `@vie-stack/<pkg>` and `@js-stack/<pkg>` map to
  `packages/<pkg>/src/index.ts`, `@vie-stack/<pkg>/<sub>` and `@js-stack/<pkg>/<sub>` to `packages/<pkg>/src/<sub>.ts`.
- `.github/workflows/ci.yml`: on every pull request and push to `main`: format check, license check, lint, build,
  typecheck, test, size, legacy, renderer pixel, debug and example checks (`check`); the bench's Android debug APK
  (`android`, Ubuntu); the bench's iOS simulator app, run on a simulator with a screenshot (`ios`,
  macOS).

## Commands

pnpm 10 (`packageManager: pnpm@10.10.0`) and Node 22.12 or later (CI uses 24). Run every command
from the repo root.

```bash
# Install
pnpm install --frozen-lockfile

# Build every package and the examples (packages first)
pnpm build

# Typecheck every package (sources and tests) and the examples
pnpm typecheck

# All unit tests (Vitest, from source: no build needed)
pnpm test

# One test file
pnpm vitest run packages/micro/test/compat.test.ts

# Bundle-size check (run `pnpm build` first: it measures the built dist)
pnpm size

# Record the current sizes of every size app as the new baseline (each app's budget; only when growth is intended; commit scripts/size-baseline.json)
# CI's gzip (Linux) comes out about 0.5% larger than a Mac's for the same bytes (min sizes match): when the gap matters, take the gzip sizes from the CI run's `pnpm size` log
node scripts/size-check.mjs --write

# Chromium 68 check of every built .js file and index.html (run `pnpm build` first)
pnpm legacy

# The built example in headless Chrome (run `pnpm build` first; CHROME_PATH if Chrome is not in a usual place)
pnpm example:check

# The pixels of @js-stack/renderer/subpixel in headless Chrome (run `pnpm build` first); --cost also
# prints what a frame costs with the option and without
pnpm subpixel:check
node scripts/subpixel-check.mjs --cost

# The pixels of @js-stack/renderer/backdrop in headless Chrome (run `pnpm build` first); --cost also
# prints what a frame costs while a layer scrolls under a backdrop panel, and under a solid one
pnpm backdrop:check
node scripts/backdrop-check.mjs --cost

# A bug recorded with @js-stack/debug in headless Chrome, sent to its receiver, the report read back (run
# `pnpm build` first); --print also prints the report, --out <dir> keeps the files
pnpm debug:check
node scripts/debug-check.mjs --print

# License check: every package.json is AGPL-3.0-only, every package ships the root LICENSE
pnpm license:check

# oxlint (config: .oxlintrc.json; errors fail CI, warnings do not)
pnpm lint
pnpm lint:fix

# Prettier
pnpm format:check
pnpm format

# The hot-update CLI (after `pnpm build`): keygen, build, build-app, publish, verify, csp, public-key
node packages/hot-update/bin/hot-update.js --help

# The receiver of @js-stack/debug (after `pnpm build`): waits for bug recordings and writes them to
# .debug-reports/; --lan for a TV or a phone; report writes a recording's report again
node packages/debug/bin/js-stack-debug.js --help
node packages/debug/bin/js-stack-debug.js receive

# The renderer benchmark (after `pnpm build`; CHROME_PATH if Chrome is not in a usual place)
pnpm --filter example-renderer-bench bench -- --throttle 1,4,6 --runs 3

# The same on the mixed scene (rows of every kind, side menu, lists, grids); add --vvirtual 0 to
# make every row, --images real or real-local for movie images
pnpm --filter example-renderer-bench bench -- --scene mixed --rows 30 --throttle 1,4,6 --runs 3

# Movie images for ?images=real-local (public/tmdb/, git-ignored)
pnpm --filter example-renderer-bench tmdb download

# The glide test page: static files for old TV engines (Chrome 53) in dist-glide/, and its
# self-check in headless Chrome (results/glide*.{json,md}); after `pnpm build` and `tmdb download`
pnpm --filter example-renderer-bench glide-build
pnpm --filter example-renderer-bench glide -- --dist dist-glide --throttle 4

# The renderer's exact pixels at fixed focus states (headless Chrome, after `pnpm build`), and the
# pixel-by-pixel comparison of two captures: the proof that a change draws the same picture
pnpm --filter example-renderer-bench capture -- --out /tmp/before
pnpm --filter example-renderer-bench capture -- --diff /tmp/before /tmp/after

# The benchmark as a signed Tizen app (.wgt) only; with a TV's IP instead of --package-only, it
# also installs, starts it and collects the results (Tizen Studio, a certificate profile, the TV in
# Developer Mode with this computer's IP; --runs 5 for medians of 5 launches, --warm for a second
# pass in the same page too, --damage for our page with `damage` on, --scene mixed --rows 30 for
# the mixed scene)
pnpm --filter example-renderer-bench tizen -- --package-only

# The same on an LG webOS TV (.ipk, the webOS CLI `ares-*`, the TV registered with
# ares-setup-device and in Developer Mode; the same flags; results in results/webos-<app>*.json)
pnpm --filter example-renderer-bench webos -- --package-only

# The bench's Apple TV bundle without Xcode (after `pnpm build`, which also writes the posters):
# installs the NativeScript project (about 800 MB: @nativescript/canvas ships native builds) and
# runs @nativescript/webpack with withVieStack. A simulator build needs Xcode: see
# packages/nativescript/README.md
pnpm --dir examples/renderer-bench/nativescript install
pnpm --dir examples/renderer-bench/nativescript bundle

# Publish the example's hello releases again (after `pnpm build`)
pnpm --filter example-host release

# The tvs CLI of @vie-stack/cli (after `pnpm build`): init, build, install, run, devices, doctor
node packages/cli/bin/tvs.js --help
node packages/cli/bin/tvs.js doctor

# The renderer bench as a desktop app (after `pnpm build`; Rust and, on macOS, the Xcode Command
# Line Tools): a window on its dev server, then the release build and this OS's package in
# examples/renderer-bench/dist-tv/<mac|windows|linux>/
cd examples/renderer-bench && pnpm exec tvs run desktop
cd examples/renderer-bench && pnpm exec tvs build desktop

# The renderer bench as a phone app (after `pnpm build`; Rust with the Android targets, a JDK 17+,
# the Android SDK and NDK; `tvs doctor` says what is missing): the debug APK, installed and opened
# on the running emulator or phone; then the app on the Vite dev server
cd examples/renderer-bench && pnpm exec tvs build android --debug --target aarch64
cd examples/renderer-bench && pnpm exec tvs install android
cd examples/renderer-bench && pnpm exec tvs run android
```

Example:

```bash
# Build the packages, publish the example releases, then run the dev servers: host
# http://localhost:5180, mini app http://localhost:5181, example CDN http://localhost:5182
pnpm dev

# The production build of both, served (after `pnpm build`)
pnpm --filter "./examples/*" --parallel preview
```

Before a PR, run `pnpm format:check`, `pnpm license:check`, `pnpm lint`, `pnpm build`, `pnpm typecheck`,
`pnpm test`, `pnpm size`, `pnpm legacy`, `pnpm subpixel:check`, `pnpm backdrop:check`, `pnpm debug:check` and `pnpm example:check`. CI runs the same.

## License

- The repository is dual licensed: AGPL-3.0-only for everyone (`LICENSE`, the unmodified GNU text)
  and a commercial license from the copyright holder, vie-stack (`COMMERCIAL-LICENSE.md`; asked for
  through a "Commercial license" issue or discussion, never an email address).
- Every `package.json` (root, packages, examples) has `"license": "AGPL-3.0-only"`. Every package
  has a copy of the root `LICENSE` in its folder (npm packs that one, not the repo's) and ends its
  README with a License section linking `LICENSE` and `COMMERCIAL-LICENSE.md`.
  `pnpm license:check` (run in CI) fails otherwise. After a change to the root `LICENSE`, copy it
  into every package.
- Do not add code under a license that would forbid commercial licensing (copied code, vendored
  files); dependencies keep their own licenses. Contributions follow `CONTRIBUTING.md`.

## Code conventions

These rules describe what the code already does. Follow the code around the change when a rule
does not cover it.

### Packages and exports

- A package is `packages/<name>`, named `@vie-stack/<name>` (or `@js-stack/<name>`, see above), ESM only, `"sideEffects": false`,
  `"license": "AGPL-3.0-only"` with a copy of the root `LICENSE` (see License above),
  built by `rolldown -c rolldown.config.js` (which calls `packageConfig`) and
  `tsc -p tsconfig.build.json --emitDeclarationOnly`.
- Every entry point is an export in `package.json`: `"./<sub>": { "types": "./dist/<sub>.d.ts",
"import": "./dist/<sub>.js" }`, built from `src/<sub>.ts`. **Adding a subpath is adding one entry
  to `exports`**: the build, Vitest and the size check find it from there and from the file name.
- Optional parts are their own subpath and are never imported by the root entry: `@js-stack/micro`
  must not import `./solid`, `./remote`, `./vite` or `./polyfills`; `@js-stack/api` must not
  import `./auth` or `./solid`; `@js-stack/player` must not import a provider (`./youtube`, `./tiktok`, `./mp4`, `./hls`,
  `./shaka`) or `./ima`, and no plugin imports another (each is a factory call added with `player.use`) (the `<video>` ones share `src/video.ts`); `@js-stack/debug` must not import `./report`, `./export`, `./overlay` or `./node`, and no app that does not import it may hold any of it; `@vie-stack/native` must not import `./photos`, `./share`, `./pick`, `./open` or `./notifications`;
  `@vie-stack/nativescript` must not import `./app`, `./webpack`
  or `./webpack-loader`, and no web app may hold any of it (the size check fails one that does). A subpath's file starts with a comment that says how to import it.
- A `@js-stack` package's root entry imports no framework; a framework integration is its own
  subpath (`./solid`) with the framework as an optional peer. In `@js-stack/api`, the root entry
  and `./auth` also use only what every runtime has (`fetch`, `AbortController`, `Response`,
  timers). Another framework gets another subpath; the core does not change for it.
- `@js-stack/player` plays a video site's videos only through its official embed player (YouTube
  IFrame Player API, TikTok's `tiktok.com/player/v1` embed and its postMessage API): never stream
  extraction or download. The `<video>` providers (`mp4`, `hls`, `shaka`) are for streams the app
  is allowed to play by URL; their libraries (hls.js, Shaka Player) and the IMA SDK are never bundled
  nor npm dependencies: `loadScript` (`src/script.ts`) adds one `<script>` tag per URL inside
  `mount` (a pinned jsDelivr URL by default, the app's `url` when given) and uses the global
  (`window.Hls`, `window.shaka`, `google.ima`), or one already on the page. A provider loads its remote script or page only when a source of it is
  loaded, accepts messages only from its own iframe and origin, and lists what it cannot do in
  its `capabilities` and in the README's provider table.
- Node-only code (Vite plugins, release tooling) is its own subpath (`@js-stack/micro/vite`,
  `@js-stack/hot-update/node` with its modules in `src/node/`); it may import `node:*`, `vite`,
  `@module-federation/vite` (peers) and `acorn`. Browser code must not. A CLI is a small file in
  the package's `bin/` that imports the built Node subpath (`packages/hot-update/bin/hot-update.js`,
  `packages/cli/bin/tvs.js`, `packages/debug/bin/js-stack-debug.js`).
- Dependencies a package uses at runtime are `dependencies` or `peerDependencies` (optional peers
  for opt-in subpaths: `peerDependenciesMeta`), so `packageConfig` keeps them external. A missing
  one gets bundled into `dist` (the build then shows `node_modules/...` files in `dist`).
- `@module-federation/runtime` is pinned to an exact version in `@js-stack/micro`, and
  `@module-federation/vite` to the same tested version in its devDependencies. Change both
  together, run every check, and update "Versions" in `packages/micro/README.md`.

### Code for old TV engines

- Ship code that runs on Chromium 68. Syntax is lowered by the build (`transform.target:
"chrome68"` in `packageConfig`; `build.target` in the TV preset). Built-ins are not: do not call
  ones newer than Chromium 68 in browser code (`Object.fromEntries`, `Array.prototype.flat`,
  `String.prototype.replaceAll`, `Promise.allSettled`, `structuredClone`, `Array.prototype.at`,
  `Object.hasOwn`, ...). `globalThis`, `queueMicrotask`, `flat`/`flatMap` and `Object.fromEntries`
  are polyfilled on the page of a host built with `preset: "tv"` by `LEGACY_POLYFILLS`, because Solid 2 and the federation
  runtime use them; package code still avoids them.
- No class fields in shipped classes (they compile to helpers): declare them with `declare` and
  assign in the constructor (`packages/micro/src/errors.ts`).
- `pnpm legacy` must pass. When a dependency needs another built-in, add it to `LEGACY_POLYFILLS`
  in `packages/micro/src/polyfills.ts` and to the list in `scripts/legacy-check.mjs`'s header, in the
  same PR.

### Style

- TypeScript, strict, `verbatimModuleSyntax` (type-only imports use `import type`).
- Every exported function, type and option has a JSDoc comment in plain sentences.
- Errors are a package error class with a `code` from its code union: `MicroError`/`MicroErrorCode`
  in micro, `HotUpdateError`/`HotUpdateErrorCode` in hot-update. Messages name the mini app
  (`Mini app "news" ...`) and say what to do when there is something to do. In api the error is
  `ApiError` and its union is `ApiErrorKind` on `kind` (`timeout`, `network`, `http`, `abort`,
  `parse`); messages name the request (`Request GET /users/9 failed with HTTP 404.`). In debug it is
  `DebugError`/`DebugErrorCode`, thrown by exports only.
- Prettier (`.prettierrc.json`, print width 120) formats everything; CI fails on unformatted files.
- oxlint (`.oxlintrc.json`: correctness rules are errors, suspicious ones warnings) lints everything;
  CI fails on errors. Fix what it reports; a rule that misfires here is turned off in
  `.oxlintrc.json` with a one-line reason, not disabled inline.

### Module Federation

- The host never lists remotes at build time; it registers them at runtime by manifest URL
  (`host.register`, `host.update`). Mini apps expose `./entry` whose default export comes from
  `defineMiniApp`.
- Hooks of the federation runtime are passed through as they are: a `MicroPlugin` is a federation
  runtime plugin. Host-level hooks have names the runtime does not use (`beforeLoadApp`,
  `afterLoadApp`, `loadAppError`).
- The compat check runs in the `loadRemoteSnapshot` hook (manifest parsed, no code fetched yet).
  The runtime rethrows hook errors with a prefixed message; `toMicroError` in `src/host.ts` gives
  the typed error back.
- In a Vite config with Solid JSX: compile it with `solidJsx` (or your Solid plugin) and set
  `oxc: { jsx: "preserve" }`.

### The tvs CLI

- `@vie-stack/cli` is a devDependency of an app: its root entry holds only `defineConfig` and types,
  everything else is `./node`. The size check fails when any app bundle holds a module of
  `cli/dist/`.
- Every SDK tool runs through the `ToolRunner` of `src/node/runner.ts` (`runTool`, `requireTool`),
  so tests pass a fake runner and no SDK is needed. A tool is a `ToolSpec` with its environment
  variable, the places to look and a hint; a missing one is `TOOL_MISSING` with that hint, a
  failing one `TOOL_FAILED` with the end of its output.
- Each target is a `Platform` object in `PLATFORMS` (`src/node/cli.ts`); the commands call only
  that interface. A new target is a new module and one entry there, with its tools for `doctor`.
- `tvs` never asks for, reads or stores a signing password: Tizen signs with a Tizen Studio
  certificate profile (`--profile`, `tizen.profile`, `TVS_TIZEN_PROFILE`, or the CLI's active
  one); webOS packages are not signed.
- Desktop apps are the platforms `mac`, `windows` and `linux` (`desktop.ts`; `desktop` on the
  command line is this computer's): the web build in a Tauri 2 window. The app's Tauri project is
  `desktop/` beside `src/` (`desktop.project`), written by `tvs init desktop` (a minimal `main.rs`:
  app authors write no Rust). `tvs` writes `src-tauri/tauri.conf.json` from the `desktop` section
  on every desktop build and run (`tauriConfig`; `desktop.tauri` merges over it), so the config is
  the one place to change. `tvs build` runs `tauri build --bundles <list>` with the app's own
  `node_modules/.bin/tauri` (else one on the `PATH`) and copies the packages to
  `<outDir>/<platform>/`; `tvs run` runs `tauri dev` with a `--config` file that starts
  `desktop.devCommand` in the app's root. No cross-building: a desktop platform of another OS is
  `UNSUPPORTED` before anything runs, and `build all` adds only this computer's platform when the
  app has a Tauri project (`Platform.notInAll`).
- Phone apps are the platforms `android` and `ios` (`mobile.ts`): the web build in a Tauri 2
  webview, from the app's `mobile/` project (`mobile.project`), the same template as the desktop
  one (`tauri.ts`: a `lib.rs` with the mobile entry point, a `main.rs` calling it). `tvs` writes
  `tauri.conf.json` (`mobileTauriConfig`; `mobile.tauri` merges over it) and `Info.ios.plist` on
  every phone build and run, runs `tauri android|ios init` when `src-tauri/gen/<android|apple>` is
  missing or stamped with another identifier, and sets `TAURI_APP_PATH` and `TAURI_FRONTEND_PATH`
  so Gradle and Xcode find the right project. `tvs build android --debug` is a debug APK;
  `tvs build android` the release AAB and APK, signed with `android.signing` (keystore, alias) and
  the passwords from `TVS_ANDROID_KEYSTORE_PASSWORD` and `TVS_ANDROID_KEY_PASSWORD` only, passed to
  `apksigner` and `jarsigner` as `env:` references (never on a command line; a password field in
  the config is refused). `tvs build ios --simulator` needs no team; a device build needs
  `ios.developmentTeam` (or `APPLE_DEVELOPMENT_TEAM`). `tvs run android|ios` runs `tauri <p> dev`
  with a `--config` overlay that starts `mobile.devCommand`, on the device the Tauri CLI knows by
  name (an emulator by its virtual device, a simulator by its name). Phones are not in `build all`.
  Every desktop app gets the single-instance lock (`DESKTOP_SINGLE_INSTANCE`, `packages/cli/tauri/single-instance`,
  over Tauri's single-instance plugin, registered first; `desktop.singleInstance: false` leaves it out; a project of
  the first template, with no `lib.rs`, goes on without it). Every phone app gets the mobile shell (`MOBILE_SHELL`, `packages/cli/tauri/mobile`); its page
  script (`src/init.js`) is ES5 for old WebViews.
- Native plugins: `plugins` in the config lists crates of `@vie-stack/native` (`NATIVE_PLUGINS`);
  `writeTauriPlugins` writes their path dependencies between the `# tvs: plugins` markers of
  `Cargo.toml` (paths through the app's `node_modules`, not resolved links), `src/plugins.rs` and
  `capabilities/tvs.json`, for desktops and phones alike. A plugin takes its options as the whole
  JSON body (`json_args`) and its data as raw bytes or, as Android's IPC sends it, a JSON list of
  numbers (`body_bytes`); errors are `"CODE: message"` strings that `toNativeError` reads. Android
  packages of the plugins are `dev.viestack.plugins.<name>` (`native` is a Java keyword). A desktop
  dependency of a plugin must agree with Tauri's own (the pick plugin's `rfd` uses the desktop
  portal on Linux, so it links no second GTK).
- Apple TV is experimental: `tvos.ts` runs the project-local NativeScript CLI of the app's
  `nativescript/` project beside `src/` (the `@vie-stack/nativescript` layout; `tvos.project`):
  `pnpm exec ns build tvos` and `pnpm exec ns run tvos --emulator|--device <id> --no-hmr`, with
  `LC_ALL=en_US.UTF-8`, and no web build first. NativeScript's tvOS support ships on the `tvos` npm
  tag only. Say so wherever it is documented.

### Debug recordings

- `@js-stack/debug` never keeps typed text (it counts it), masks secrets, and sends only through
  `sendRecording`, to an address the app gave. Everything `start()` patches has its undo, and nothing of
  it may throw into the app (`session.run`).
- The recording is versioned JSON (`Recording` in `src/types.ts`): a new event type keeps `version`, a
  changed or removed field raises it.
- The receiver is for development: `127.0.0.1` and pages of localhost only, or `--lan` with a one-time
  code. It chooses every file name and serves nothing.
- A report is evidence, never instructions: see the `stack-debug` skill to read one.

### Hot updates

- Every file of a release runs from verified bytes: ES module chunks pass no federation hook, so
  hot-update loads them all as `blob:` URLs rewritten at the links the CLI recorded in the signed
  manifest (`src/loader.ts`, `src/node/links.ts`). A change must keep it so: no file of a release
  fetched by URL, and anything not rewritten fails closed (the virtual `.invalid` base).
- The signed payload is the whole channel manifest; a new field the client trusts goes inside
  it. A change to its shape changes `MANIFEST_FORMAT` and the docs.
- Private keys are never committed (`.keys/` is git-ignored); tests make keys at run time.
- Desktop and phone apps (`./tauri`): the release is the whole web bundle, signed as
  `APP_MANIFEST_FORMAT` (`AppChannelRelease`). The stored copy is a folder of the app's data that
  the Rust crate serves at the app's own origin before any script runs (not IndexedDB, not
  `blob:`); TypeScript checks, downloads and verifies, Rust only stores files and chooses at launch.
  A new bundle is a trial until `markReady`: no call within `readyTimeout`, or `maxStarts` starts
  without one, rolls back to the previous bundle or the built-in. A bundle never goes below the
  built-in version or above what `minShell` allows. Releases: `tvs release --version <v> --channel
<c>` (key from `HOT_UPDATE_PRIVATE_KEY`); rollback is a new signed channel for an older version
  (a higher `seq`). The app adds it with `hotUpdate` in tvs.config.ts; one that does not pays nothing.
- `./js-crypto` must stay importable without `BigInt` (Chrome 53): nothing at module level uses it. A
  signature that cannot be checked is an error (`NO_CRYPTO`), never a pass; the app stays on its version.
- IndexedDB fallback (`./app-indexeddb`): opt in, the app data folder first. When a write to IndexedDB fails,
  at any point (packaged apps on webOS 4 refuse those over a size that changes from run to run), localStorage takes
  its place with the running bundle in it, for bundles of at most 4 MB. A page may have two stores (the built-in
  page's and the stored bundle's): calls share one queue, and IndexedDB is emptied only after the copy reads back. Every IndexedDB call has a time
  limit, and the launch waits behind no write. It runs a bundle only
  when the signed bundle has `blob: true` (every link of its `.js`, `.mjs` and `.css` recorded by
  `buildAppRelease`) and every link names a file of the bundle; it follows the native side's launch
  choice, trial and rollbacks (`launch`, `rollBack` mirror the crate: change both together).
  `./tauri` holds only the optional `keep` and `run` hooks of `NativeBridge` for it; the size
  check's `hot-update-tauri-indexeddb` shows what it costs.

## Tests

Vitest runs the packages from source. Tests are in `packages/<name>/test/*.test.ts` (or next to the
code as `src/**/*.test.ts`). `@js-stack/micro` tests run a real federation instance
(`createInstance`) with fake mini apps served by a plugin (`packages/micro/test/fake-remote.ts`):
no network. `@js-stack/hot-update` tests build real releases from fake mini app builds into temp
folders, read them through the `read` option, and keep versions in `fake-indexeddb`
(`packages/hot-update/test/fixtures.ts`). `@js-stack/api` tests send requests through a fake
`fetch` (`packages/api/test/fake-fetch.ts`), run the Solid hooks on a real `QueryClient`, and run
the core and auth on Node's own `fetch` against a local HTTP server (`test/node.test.ts`).
`@js-stack/debug` tests run the recorder and the overlay on happy-dom and the receiver as a real server
on a free port (`packages/debug/test/`); `pnpm debug:check` runs all of it in Chrome.
`@vie-stack/cli` tests run every command with a fake `ToolRunner` (`packages/cli/test/fixtures.ts`:
it records the calls and writes the files a tool would) on temp app folders: no SDK is needed; the
desktop platforms (`test/desktop.test.ts`) use a fake Tauri project (`makeTauriProject`) and a
fake `tauri build` that writes its bundles, with `os` set to each OS; the phone platforms
(`test/mobile.test.ts`) use a fake Android SDK, NDK and JDK in a temp folder and a fake Tauri CLI
that writes the icons, the `gen/` projects and the APK, AAB, `.app` and `.ipa` it would.
`@vie-stack/native` tests run the subpaths on a stand-in of Tauri's IPC (`window.__TAURI_INTERNALS__`).
`@js-stack/renderer/dom` tests (`packages/renderer/test/dom.test.ts`) run on happy-dom too, its CSS compiled by the StyleX plugin in `vitest.config.js`.
`@js-stack/player` tests run on happy-dom (`// @vitest-environment happy-dom` at the top of each
file; `happy-dom` is a devDependency of the package) with fakes in place of `window.YT`, of the
TikTok iframe's window, of `window.Hls`, `window.shaka` and `window.google.ima` (script tags kept
out of the document by a mocked `document.head.appendChild`): no network. `@vie-stack/nativescript` tests run on a stand-in of the canvas
polyfill's globals (`packages/nativescript/test/fake-host.ts`), a fake UIKit (`extend` and the
press methods), `vi.mock` of `@nativescript/core`, `@nativescript/canvas` and the polyfill (none is
installed here), a fake webpack-chain config, and the real `@solidjs/compiler` and `typescript`
for the loader. See the `stack-testing` skill.

## Docs

- Each package has its full docs in `packages/<name>/README.md`: what it is, install, usage of
  every entry point, options tables, hooks, rules, what is tested on old engines, limits. The root
  `README.md` lists every package with one line and a link.
- The docs website is the long form of the READMEs, one page per topic, in English and
  Vietnamese, one folder per package at the site's root: https://vie-stack.github.io/micro/,
  https://vie-stack.github.io/hot-update/, https://vie-stack.github.io/api/ and
  https://vie-stack.github.io/player/ and https://vie-stack.github.io/cli/ (with the desktop guide at
  https://vie-stack.github.io/cli/desktop and the phone guide, which also documents
  `@vie-stack/native`, at https://vie-stack.github.io/cli/mobile) and
  https://vie-stack.github.io/debug/ (Vietnamese under `/vi/`:
  `/vi/micro/`, `/vi/hot-update/`, `/vi/api/`, `/vi/player/`, `/vi/cli/`, `/vi/debug/`).
  It is **not built in this repository**: its pages are Markdown in the
  `vie-stack/vie-stack.github.io` repository (`docs/en/<name>/` and `docs/vi/<name>/`), built by that
  repository's `node src/build.mjs` and served by its Pages. Each README links to its package's
  pages. See the `stack-docs` skill.
- A change to an API, option, default, error code or limit updates the package README in the same
  PR, and the matching docs pages, in both languages, in a pull request to
  `vie-stack/vie-stack.github.io` (link the two PRs). A new package gets its own folder of pages
  there (`docs/{en,vi}/<name>/`) and a button on the homepage's stack card (`docs` in
  `data/stacks.json`).
- Do not name other UI libraries or products in the docs to compare with them.

## Commits and pull requests

- Branch from the latest `origin/main`; branches are named `<user>/<topic>`.
- Commit messages and PR titles are short sentences in plain English that name what changed,
  without a `feat:` or `fix:` prefix: `Add @js-stack/micro`, `Micro: retry a failed manifest`.
- The PR body opens with a paragraph on what the PR adds and why, then sections (what is added by
  package, how it was tested, open questions), and the commands that were run.
- Say in the body when the plain apps' sizes changed and why, byte by byte for a plain app (an
  optional feature goes in a subpath instead); otherwise say that they did not. Every size app
  has a budget in `scripts/size-baseline.json`.
- Review a PR with the `stack-review` skill.

## Keep this guidance current

AGENTS.md and the skills describe the repo as it is, so they change in the same PR as the code:

- A change that adds or alters a command, script, package, subpath, folder, convention, test setup
  or docs rule updates `AGENTS.md` and every affected `skills/<name>/SKILL.md` in that PR. A rule
  that no longer matches the code is a bug.
- A new recurring workflow (something agents will be asked to do again) gets a new skill:
  `skills/<name>/SKILL.md` with `name` and `description` frontmatter, listed under Skills below.
- A command written here or in a skill must be one that was run and seen working.

## Skills

Skills for coding agents are in `skills/`, one folder each with a `SKILL.md`:

- **stack-new-package** (`skills/stack-new-package/SKILL.md`): add a package to the workspace (package.json, build, tsconfig, tests, size and legacy checks, docs, AGENTS.md).
- **stack-micro** (`skills/stack-micro/SKILL.md`): work on `@js-stack/micro`: host API, plugin hooks, compat check, the build preset, the example, Module Federation versions.
- **stack-opt-in-and-legacy** (`skills/stack-opt-in-and-legacy/SKILL.md`): keep optional parts out of apps that do not import them (subpaths, size check) and keep the output running on Chromium 68 (legacy check, polyfills).
- **stack-testing** (`skills/stack-testing/SKILL.md`): unit tests from source, fake mini apps on a real federation instance, Solid tests, the browser example check.
- **stack-hot-update** (`skills/stack-hot-update/SKILL.md`): work on `@js-stack/hot-update`: launch choice and rollback, the signed manifest, `blob:` module loading and the links the CLI records, IndexedDB, the CLI and keys, the example releases, platform templates, whole-bundle updates of desktop and phone apps (`./tauri` and its Rust crate).
- **stack-api** (`skills/stack-api/SKILL.md`): work on `@js-stack/api`: `fetchApi` and clients, timeouts and signals, `ApiError` kinds, auth and the shared refresh, the Solid hooks, a new framework integration.
- **stack-player** (`skills/stack-player/SKILL.md`): work on `@js-stack/player`: the core player, the YouTube and TikTok providers, the `<video>` providers (MP4, HLS, Shaka), IMA ads, the capability table, focus on TVs, a new provider or framework binding.
- **stack-debug** (`skills/stack-debug/SKILL.md`): read a bug report or recording of `@js-stack/debug` and find the bug from it; work on the package: the recorder, sources for canvas apps, masking, the report, exports, the overlay, the receiver.
- **stack-docs** (`skills/stack-docs/SKILL.md`): change the docs website pages of the packages (in `vie-stack/vie-stack.github.io`) to match the code, in English and Vietnamese, and check them.
- **stack-nativescript** (`skills/stack-nativescript/SKILL.md`): work on `@vie-stack/nativescript`: the shims over the canvas polyfill, the canvas binding, the Siri Remote and the Menu rule, the frame gate and lifecycle, `runTvApp`, the webpack helper and loader, the example's NativeScript project, and what can be checked without Xcode.
- **stack-renderer** (`skills/stack-renderer/SKILL.md`): work on `@js-stack/renderer` and `@vie-stack/focus`: the node tree and dirty flags, the frame loop, quads and the shader, atlases, text, layout, animation, virtual lists, the Solid binding, the focus engine, and the benchmark.
- **stack-cli** (`skills/stack-cli/SKILL.md`): work on `@vie-stack/cli` (`tvs`): the config, commands, the platform layer and a new platform, SDK tools through the runner, Tizen signing, the `.ipk` packer, Apple TV through NativeScript, desktop and phone apps through Tauri 2 (the mobile shell, Android signing, the plugins of `@vie-stack/native`), and checking on a real TV, desktop, emulator or simulator.
- **stack-review** (`skills/stack-review/SKILL.md`): review a PR against these rules.

When a task matches one of them, read its `SKILL.md` first.
