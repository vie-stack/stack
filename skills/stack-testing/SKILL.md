---
name: stack-testing
description: How to test vie-stack - Vitest from source, @js-stack/micro tests on a real Module Federation instance with fake mini apps (fake-remote.ts), Solid helper tests with createRoot and createEffect, @js-stack/api tests on a fake fetch, @js-stack/player tests on happy-dom with fake YouTube and TikTok players, window.Hls, window.shaka and google.ima, @vie-stack/nativescript tests on a stand-in of the canvas polyfill's globals, a fake UIKit and mocked NativeScript modules, the focus engine and the renderer's CPU-side parts (layout, atlas, nodes, animation, virtual lists) and its DOM output on happy-dom, the browser check of the built example (scripts/example-check.mjs), @js-stack/debug tests on happy-dom and a real receiver, and the renderer benchmark. Use when writing or fixing tests, or deciding what a change needs tested.
---

# Testing

```bash
pnpm test                                            # every test (Vitest, from source: no build needed)
pnpm vitest run packages/micro/test/compat.test.ts   # one file
pnpm typecheck                                       # types, tests included
pnpm build && pnpm example:check                     # the built example in headless Chrome
```

`vitest.config.js` maps `@vie-stack/<pkg>` and `@vie-stack/<pkg>/<sub>` (and the same names under
`@js-stack`) to `src`, and uses Solid's
client build (`browser` condition), so tests need no build.

## Unit tests of @js-stack/micro

Tests import the package by its public names (`@js-stack/micro`, `@js-stack/micro/remote`,
`@js-stack/micro/solid`), not relative paths.

Mini apps are faked, the federation runtime is real: `fakeRemotes({ name: FakeRemote })` in
`packages/micro/test/fake-remote.ts` returns `{ plugin, urls, requests }`. Its plugin answers the
runtime's `fetch` for each mini app's `mf-manifest.json` and its `loadEntry` with a container whose
`./entry` is `module`. `FakeRemote`:

- `module`: what `./entry` resolves to (`{ default: entry }` or the entry); `failingModule(msg)`
  throws when the runtime runs it.
- `shared`: the manifest's shared list (for the compat check).
- `down: true`: the manifest request fails with HTTP 500.

Each call makes fresh URLs (the runtime caches entries by URL for the whole process). Build the
host on `createInstance({ name: <unique>, shared: { ... } })` and pass `fake.plugin` in `plugins`;
`setup()` in `packages/micro/test/host.test.ts` does this.

What each change needs:

- Host API, fallback order, plugin hooks: `packages/micro/test/host.test.ts`. Assert the error
  `code`, `app`, and the exact message when the message is the point.
- Compat rules: `packages/micro/test/compat.test.ts` for `checkShared`/`satisfies`, plus a
  `host.test.ts` case when the behavior of a load changes (refused before the code loads: the
  module's `get` is never called).
- Solid helper: `packages/micro/test/solid.test.ts`. Render `MiniApp` in `createRoot` and record its
  value with `createEffect(() => view(), { effect, error })`; wait with `vi.waitFor`. Errors reach
  the effect's `error`.

The runtime logs its own warnings to stderr in failing-load tests; that is expected.

## Unit tests of @js-stack/hot-update

`packages/hot-update/test/fixtures.ts`:

- `fakeDist(dir, version)` writes a small built mini app (ES module entry, static and dynamic
  imports, `new URL(..., import.meta.url)`, CSS with `url()`); `releaseSetup()` builds a built-in
  release and CDN releases from it with the real `buildRelease`/`publishChannel` into temp
  folders and gives the `read` option that serves them (`setOffline`, `tamper`, `reads`).
- `fakeTv()` is one TV: a `fake-indexeddb` factory; each `store()` opens it again, as a new
  launch does.
- `fakeModules()` replaces `blob:` URLs and `import()` (`moduleEnv`): it records the rewritten
  texts and returns a federation container for the remote entry.

`test/hot-update.test.ts` runs launches on a real federation instance and micro host
(`launch(setup, tv)`). Keys are made at run time (`testKey()`); never commit one.

What each change needs: launch choice and rollback in `select.test.ts` (pure) and a flow in
`hot-update.test.ts`; manifest rules in `manifest.test.ts`; crypto in `crypto.test.ts` (against
Node's signatures); link kinds, the CLI and `buildRelease` in `release.test.ts`.

## Unit tests of @vie-stack/cli

`packages/cli/test/fixtures.ts`: `fakeRunner(tools, respond)` is a `ToolRunner` with the tools
"on the PATH" given by name and path (`ALL_TOOLS`); it records every call (`calls`) and answers
with `respond(call)`, which may write the files the real tool would (the `.wgt` of
`tizen package`). `makeApp(config)` is a temp folder with a built `dist/` and the config as
`tvs.config.mjs`. Run commands with `main(argv, { runner, cwd, env, home, os, log, error })` and
assert the exact command lines and the files written.

- `config.test.ts`: loading (`.mjs`, `.ts` importing `defineConfig`, `--config`), the checks of
  `resolveConfig`, `initConfig`.
- `generate.test.ts`: `config.xml`, `appinfo.json`, `tar`/`ar`/`packIpk` read back with a small
  reader in the test, and the device list readers.
- `cli.test.ts`: every command and platform, missing tools, failing tools, device choice, `doctor`.
- `desktop.test.ts`: the desktop platforms (`mac`, `windows`, `linux`, `desktop`), with
  `makeTauriProject(dir)` (a `src-tauri/` with `Cargo.toml`, icons and the app's own
  `node_modules/.bin/tauri`) and a fake `tauri build` that writes bundles under
  `src-tauri/target/release/bundle`; pass `os` (`darwin`, `win32`, `linux`) to `main` to test each
  OS, its doctor checks and the refusal to cross-build. `tauriConfig` and the scaffold are tested
  there too.
- `mobile.test.ts`: the phone platforms (`android`, `ios`) on an app made by `tvs init mobile`
  with its own `node_modules/.bin/tauri` and a stand-in `@vie-stack/native`, a fake Android SDK,
  NDK and JDK in a temp folder (`makeAndroidSdk`, passed as `ANDROID_HOME` and `JAVA_HOME`), and
  a fake Tauri CLI that writes what the real one does (icons, `gen/android`, `gen/apple`, the APK,
  AAB, simulator `.app` and `.ipa`). It asserts the exact command lines, the environment the Tauri
  CLI gets, the signing calls (and that no password is on a command line), the doctor's output,
  the device each run picks, `mobileTauriConfig`, `iosInfoPlist`, `pluginsRs` and
  `cargoWithPlugins`.

## Unit tests of @vie-stack/native

`packages/native/test/native.test.ts` sets `window.__TAURI_INTERNALS__` to a stand-in whose
`invoke` records each call (command, args, headers) and answers; it checks what each subpath
sends, the errors (`NOT_NATIVE` without it, a plugin's `CODE: message`, `NOT_INCLUDED`), and
picked files read back from an `ArrayBuffer` or a list of numbers. The Rust, Kotlin and Swift
sides are compiled by the bench's phone builds (CI's `android` and `ios` jobs) and checked by hand
on an emulator (see the `stack-cli` skill).

What a real SDK and TV do is checked by hand (see the `stack-cli` skill).

## Unit tests of @js-stack/api

`packages/api/test/fake-fetch.ts`: `fakeFetch(route)` returns `{ fetch, requests }`. `route(req)`
answers a `Response`, a promise of one, or `"hang"` (no answer until the request's signal
aborts, which rejects with an `AbortError` as the real `fetch` does). `json(value, status)` makes a
JSON response. Pass the fake as the `fetch` option; nothing touches the network.

- `fetch-api.test.ts`: URLs, bodies, response types, each `ApiError` kind and its message.
  Timeouts use `vi.useFakeTimers()` and `vi.advanceTimersByTimeAsync`; end with
  `expect(vi.getTimerCount()).toBe(0)` to prove the timer was cleared.
- `auth.test.ts`: `setup()` is a server whose valid token changes with `expire()` and whose
  `/refresh` answers after `release()`, so requests can be sent while a refresh is in flight.
  Count `refreshToken` and `onAuthError` calls and the headers each request was sent with.
- `solid.test.ts`: hooks run in `createRoot` with a `QueryClient` (retries off) passed as
  `queryClient`, no provider. Change a signal, `flush()`, then `vi.waitFor` the data. Dispose the
  roots after each test.
- `node.test.ts`: the root entry and auth on Node's own `fetch` against a `node:http` server on
  a random port, with no fake.

## Unit tests of @js-stack/debug

`packages/debug/test/fixtures.ts`: `recorders()` makes started recorders and stops them after each test
(their own `onFailure` calls must stay empty), `press`, `typeText` and `page` play a person on happy-dom,
`eventsOf(recorder, type)` exports, `recording(events)` is a recording by hand for the report.

- `recorder.test.ts`: every part (on happy-dom, with `fetch`, `XMLHttpRequest` and `PerformanceObserver`
  replaced), typed text never kept, sources, limits, redaction, and `stop()`: property descriptors and
  listeners as before. A new patch or listener is covered there.
- `mask.test.ts`: what is masked and what must stay readable, as tables.
- `report.test.ts`: the exact steps, and the size limit on a long recording.
- `export.test.ts`: exports, `sendRecording` and the overlay's keys, on a fake `XMLHttpRequest`.
- `receiver.test.ts`: a real server on a free port in a temp folder, with requests from other origins and
  hosts, wrong codes and bodies too large.

`scripts/debug-check.mjs` (`pnpm debug:check`, after `pnpm build`; in CI) plays the deliberate bug of
`scripts/debug/app.ts` in headless Chrome, sends it with the overlay's keys to a receiver that wants a code,
and reads `report.md` and `recording.json`. `--print` prints the report: read it after a change to it.

## Unit tests of @js-stack/player

The player needs a DOM: each test file starts with `// @vitest-environment happy-dom` (`happy-dom`
is a devDependency of `packages/player`). Nothing loads from the network:

- `player.test.ts`: the core with a fake provider (`fakeProvider()` records commands and hands the
  test its `ProviderContext`, to report ready, states, time and errors): source parsing, `use`
  (chained, same name replaces) and `load` (again: the old mount destroyed, its reports dropped), the
  command queue before `ready`, events, `toggle`/`seekBy`, `setVolume` by capability, focus given
  back after a window `blur` (fake timers), `destroy`.
- `youtube.test.ts`: `window.YT` is a `FakeYTPlayer` class. The loader test runs first, while
  `window.YT` is unset, with `document.head.appendChild` mocked so happy-dom never fetches the
  script (it fails any script load); call the script's `onerror` or `window.onYouTubeIframeAPIReady`
  yourself.
- `tiktok.test.ts`: the container stays out of the document (happy-dom would load
  `tiktok.com`), and `HTMLIFrameElement.prototype.contentWindow` returns a stub with a
  `postMessage` spy. Messages are `MessageEvent`s on `window` with `origin: TIKTOK_ORIGIN` and
  `source` the stub.

- `video.test.ts`: `mp4()`, `hls()`, `shaka()`. hls.js and Shaka are `window.Hls = FakeHls` and
  `window.shaka = fakeShaka`. happy-dom has no `MediaSource`: the file defines `window.MediaSource`
  so `hls()` picks hls.js, and the native HLS test deletes it for its run. The loader test runs first, while neither is set, with
  `document.head.appendChild` mocked (`scripts()`): it calls the tags' `onload`/`onerror` and
  checks one tag per URL for two players, the app's `url`, and reuse of a global; `HTMLMediaElement.prototype.play`/`canPlayType` are spied, and the
  test fires the video's events itself (`loadedmetadata`, `playing`, `ended`, ...), defining
  `duration` and `error` on the element. Await a `setTimeout(0)` (or `vi.waitFor`) for the
  attach step, which runs after the library's promise.
- `ima.test.ts`: `window.google.ima` is `fakeIma()` (loader and manager whose listeners the test
  calls: `loaded()`, `state.manager.<type>()`, `state.loader.adError(...)`). The SDK loader test
  runs first with `document.head.appendChild` mocked. Every ad error case asserts the content's
  `play` and that no `error` event came. An iframe provider with `ima()` gets no ad event and
  appends no script.

Behaviour of the real embed players, streams and ads is checked by hand in a browser (see the
`stack-player` skill).

## Unit tests of @vie-stack/nativescript

No NativeScript is installed in the repository, and none is needed:

- `test/fake-host.ts`: the globals the canvas polyfill leaves (a window whose emitter copies each
  event, a document that drops listeners, an empty `location`, an `XMLHttpRequest` that records
  the URLs it opens, a `Worker`, frames run by `host.frame()`). Pass it as `host`.
- `remote.test.ts`: a fake UIKit (`extend` makes a subclass with the methods given); a press is a
  call of `pressesBeganWithEvent` with a fake press set, and the test reads the recognizer's
  `state` (began, ended, failed: the press went to the system).
- `app.test.ts`: `vi.mock` of `@nativescript/core`, `@nativescript/canvas` and
  `@nativescript/canvas-polyfill`, and `vi.stubGlobal` of the fake host's globals.
- `webpack.test.ts`: a fake webpack-chain config that records what `withVieStack` sets; the loader
  runs on real sources with the real `@solidjs/compiler` and `typescript`.

The real bundle is checked by `pnpm --dir examples/renderer-bench/nativescript bundle` (see the
`stack-nativescript` skill); a simulator run needs Xcode.

## Unit tests of @vie-stack/focus and @js-stack/renderer

The focus engine has no DOM: `packages/focus/test/engine.test.ts` builds trees with `add` and
`rect` functions and asserts `move()`'s `to`, `rule` and `entry` (say which rule decided in the
test name). A change to a move rule needs a case for that rule and one for the spatial fallback.
`repeat.test.ts` drives `createKeyRepeat` with an injected clock (`now`) and Vitest's fake timers
for long presses; `memory.test.ts` makes pages again and awaits a `setTimeout(0)` for `attach`.
The Solid helpers (`packages/renderer/test/nav.test.ts`) render with `createComponent` into a
bare `Node` root (`render(code, { root }, engine)`: no WebGL) and `flush()` after signal writes.

The renderer's tests run without WebGL: they test what the CPU does, on `Node`s with no renderer
attached (`node.test.ts`: dirty flags, tree, colors, `layoutText` with a fake `measure`),
`layout.test.ts` (`layoutChildren`/`runLayout`, and how many containers were laid out again),
`atlas.test.ts` (`ShelfPacker`, `TextureCache` with a fake backend: budget, LRU, a new image taking the
place of the least recently drawn one of its size, the rule that a texture drawn in the last 2 frames is never evicted), `animation.test.ts` (`createAnimator` and
`createVirtualList` on a fake renderer whose `addTicker` you step by hand; `glide.test.ts` the same for
`createGlide`: constant speed by frame time, a new target mid-motion, landing on the target) and `virtual.test.ts`
(grids, `reuse`, measured and function sizes, and focus moved through a 1000-item grid by a real
`@vie-stack/focus` engine registered from `mounted`/`destroy`).

`renderer.test.ts` runs the real `createRenderer` on `test/fake-gl.ts`: a canvas whose WebGL
context is a no-op `Proxy` that keeps the vertex buffer (`quads()` reads each non-empty quad's
position and texture coordinates, freed slots included; `drawn()` reads only the quads the last
drawn frame's `drawElements` calls drew, so a node removed or hidden is gone from it), and `fakeImages(files)`, which installs `XMLHttpRequest` (PNG
headers of the sizes given; `null` or a missing URL is a 404) and `createImageBitmap` (records its
crop and size). `settle()` flushes frames while the decodes resolve. Use it for what the CPU writes
for the GPU (image fit and UVs, image events, `onLayout`, a subtree removed and inserted again); how it looks is still checked in a
browser by the benchmark example (see the `stack-renderer` skill). The bench's mixed scene
(`?scene=mixed`) also checks that both apps move focus as its script says (`mismatches` 0 in
`results/mixed.json`) and that the content area draws something after every Up and Down (`blank` 0:
a column of the frame's pixels is read back; `bench` exits with 1 otherwise).

## The subpixel check

`scripts/subpixel-check.mjs` (`pnpm subpixel:check`, after `pnpm build`; in CI) bundles the built
renderer, draws scenes with `/subpixel` in headless Chrome and reads their pixels: the steps of text,
boxes, images, clips and layers at 0.3 px a frame, the same picture as without the option on whole
pixels, text at rest, seams, and a frame played to against the same one drawn first. `--cost` prints frame
times. `packages/renderer/test/subpixel.test.ts` tests what goes to the GPU (`extra()` of `fake-gl.ts` is
its second vertex buffer).

## The backdrop check

`scripts/backdrop-check.mjs` (`pnpm backdrop:check`, after `pnpm build`; in CI) draws stripes, boxes and
a layer under a panel with `/backdrop` in headless Chrome and reads the pixels: the stripes behind it are
flat (blurred) and the tint is mixed in, its child is sharp, and `backdrop.stats.updates` grows only when
what is behind it changes. `--cost` prints frame times. `packages/renderer/test/backdrop.test.ts` tests
the GL side with `fake-gl.ts` (`createdFramebuffers`, `framebufferDraws`, `passes`; `noFramebuffer` in
`FakeGPU` for a GPU that cannot draw into a texture).

`packages/renderer/test/dom.test.ts` (`// @vitest-environment happy-dom`) tests `@js-stack/renderer/dom`: a
renderer made with `schedule: () => {}` and a `measure` of its own, flushed by hand, its elements read through
`elementOf(node)` (place, size, color, the text's spans, the `<img>` and its load told once, a subtree put
back as one element, `onLayout`, the CSS once and with no `@layer`, `/resize`, a backdrop as
`backdrop-filter` and its fallback with `CSS.supports` stubbed). Vitest compiles `dom.ts`'s StyleX with the
same plugin as the build (`domStyles` from `packages/renderer/dom-stylex.js`, in `vitest.config.js`).

## The example check

`scripts/example-check.mjs` serves `examples/hello` and `examples/host` with `vite preview`
(ports 5181 and 5180; the host's preview also starts the example CDN on 5182), opens the host in
headless Chrome (`CHROME_PATH`, else the usual install paths; CI uses the runner's
`google-chrome`) and checks:

- micro, with `?direct`: the component renders and reacts, the shared singletons come from the
  host only, `host.mount`/`unmount`, the fallback, and a compat refusal (the manifest is rewritten
  to need `solid-js ^2.9.0`) with no mini app code fetched;
- hot-update, in one browser context per TV (IndexedDB persists across reloads): built-in copy,
  download, restart from `blob:` modules with no file fetched, offline start, tampered manifest
  and file, rollback, needs store update, kill switch, `?jscrypto`, and a second host server on
  5183 with the CSP of `hot-update csp` as a response header.

Add a check there when you change what the example shows.
