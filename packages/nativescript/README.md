# @vie-stack/nativescript

**Docs: https://vie-stack.github.io/nativescript/** (English) and
https://vie-stack.github.io/vi/nativescript/ (Vietnamese).

Runs a `@js-stack/renderer` app on Apple TV (tvOS) from the same `src/` as its web build. tvOS has
no browser and no WebView, so the app runs in [NativeScript](https://docs.nativescript.org/)
instead: JavaScript on V8 inside a native app, with the renderer drawing WebGL1 into an
`@nativescript/canvas` view. A small `nativescript/` project beside `src/` holds the native app;
nothing in `src/` is written for it.

What it does:

- **Canvas**: the app's own `createRenderer()` gets the `Canvas` view as its canvas (`bindCanvas`).
- **Shims**: the browser globals the renderer and a browser app read that
  `@nativescript/canvas-polyfill` lacks or installs in a shape they cannot use (`installShims`):
  working `document`/`window` events, a `file:` `location` and `history`, `XMLHttpRequest` (and
  `fetch`) for the app's own files by relative URL, and workers from `blob:` URLs refused so the
  renderer decodes images on the main thread.
- **Siri Remote**: arrows, Select, Menu and Play/Pause as `keydown`/`keyup` on `document`, a held
  arrow repeating as a keyboard's does (`createKeyBridge`, `bindRemote`). `@vie-stack/focus` and the
  app's key handlers work unchanged. A Menu the app does not handle goes to the system, which shows
  the Home screen.
- **Lifecycle**: no frame runs while the app is in the background, and `document` becomes `hidden`
  with a `visibilitychange` event (`createFrameGate`, `bindLifecycle`).
- **Build**: a helper for `@nativescript/webpack` (`withVieStack`) that compiles `src/` as the web
  Vite build does. NativeScript's Vite integration has no tvOS platform; the web build keeps Vite.

`runTvApp` (`@vie-stack/nativescript/app`) puts the pieces together in one call. Nothing of this
package goes into a web build: only the `nativescript/` project imports it (the size check fails
any web app that holds a module of it).

Apple TV support in NativeScript is new: it ships on the `tvos` npm dist-tags only, and
`@nativescript/canvas` has tvOS builds from its 3.0.0 alphas. Treat this package as experimental.

## Install

In the `nativescript/` project (its own pnpm root, see [Project](#project)), next to the app's own
runtime dependencies (`@js-stack/renderer`, `solid-js`, `@solidjs/universal`, whatever `src/`
imports: the project resolves modules on its own). The example's
[`package.json`](../../examples/renderer-bench/nativescript/package.json) is a complete list.

| Package                         | Version used     | Why                                                                                      |
| ------------------------------- | ---------------- | ---------------------------------------------------------------------------------------- |
| `nativescript` (the `ns` CLI)   | `9.2.0-tvos.0`   | The first CLI with the `tvos` platform (`tvos` tag).                                     |
| `@nativescript/core`            | `9.2.0-tvos.0`   | `tvos` tag.                                                                              |
| `@nativescript/tvos`            | `9.1.0`          | The tvOS runtime.                                                                        |
| `@nativescript/webpack`         | `5.0.39-tvos.0`  | `tvos` tag. Needs `webpack` 5.111 or older: 5.112 removed a file its worker loader uses. |
| `@nativescript/canvas`          | `3.0.0-alpha.23` | The newest alpha; tvOS slices since `3.0.0-alpha.10`.                                    |
| `@nativescript/canvas-polyfill` | `3.0.0-alpha.23` | Same alpha as the canvas.                                                                |
| `@solidjs/compiler`             | `^2.0.4`         | The JSX compiler of the web build, used by the webpack loader.                           |

`@nativescript/canvas-polyfill` asks for `"*"` of its sibling packages, which installs their latest
line: pin `@nativescript/canvas`, `@nativescript/canvas-media` and `@nativescript/canvas-svg` to the
same alpha with `overrides` (below). From `3.0.0-alpha.23`, `@nativescript/canvas-svg` has tvOS
slices too, so it needs no stand-in.

## Project

```text
my-app/
  src/                     the app, shared with the web build
  public/                  its fonts and images, shared with the web build
  vite.config.js           the web build
  nativescript/
    app/app.ts             the boot: runTvApp({ entry: () => import("../../src/main") })
    App_Resources/tvOS/    Info.plist, build.xcconfig (and iOS/: the CLI reads the team there)
    nativescript.config.ts
    webpack.config.js      withVieStack(...)
    tsconfig.json
    package.json
    pnpm-workspace.yaml    makes this folder its own pnpm root
```

`examples/renderer-bench/nativescript/` in this repository is a complete one, around the renderer
bench's unchanged `src/`.

`pnpm-workspace.yaml`:

```yaml
# Flat node_modules: the NativeScript CLI finds plugins by walking node_modules, and
# @nativescript/canvas finds its native headers there.
nodeLinker: hoisted
onlyBuiltDependencies:
  - "@nativescript/core"
  - "@nativescript/webpack"
  - nativescript
overrides:
  "@nativescript/canvas": 3.0.0-alpha.23
  "@nativescript/canvas-media": 3.0.0-alpha.23
  "@nativescript/canvas-svg": 3.0.0-alpha.23
  webpack: 5.111.0
```

`nativescript.config.ts`:

```ts
import type { NativeScriptConfig } from "@nativescript/core";

export default {
  id: "com.example.app",
  projectName: "MyApp",
  appPath: "app",
  appResourcesPath: "App_Resources",
  bundler: "webpack",
  cli: { packageManager: "pnpm" },
} as NativeScriptConfig;
```

## Boot: `@vie-stack/nativescript/app`

```ts
// nativescript/app/app.ts
import { runTvApp } from "@vie-stack/nativescript/app";

runTvApp({ entry: () => import("../../src/main") });
```

`runTvApp` imports `@nativescript/canvas-polyfill` first, installs the shims and the frame gate,
then starts NativeScript with one full-screen `Canvas` view (under the title-safe insets too: the
app keeps its own safe area, as on a TV browser). When the view is ready it binds it as the canvas,
creates the key bridge, reads the Siri Remote, binds the lifecycle, and then imports the entry.
Import the entry with `import()`, as above: the globals must be in place before the app's modules
run.

| Option           | Default           | What it does                                                                                 |
| ---------------- | ----------------- | -------------------------------------------------------------------------------------------- |
| `entry`          | (required)        | Imports the app's web entry, unchanged.                                                      |
| `search`         | `""`              | `location.search` the app starts with (`"?stats"`).                                          |
| `hash`           | `""`              | `location.hash` the app starts with (`"#/home"`).                                            |
| `ids`            | `["app", "root"]` | Mount ids the app looks up (see `bindCanvas`).                                               |
| `menu`           | `"unhandled"`     | What Menu does: see [Menu](#menu).                                                           |
| `repeatDelay`    | `400`             | Milliseconds a held arrow waits before its first repeat.                                     |
| `repeatInterval` | `100`             | Milliseconds between repeats of a held arrow.                                                |
| `background`     | `"#000000"`       | The color behind the canvas.                                                                 |
| `onPress`        | none              | Called after every remote press, `{ button, phase, handled, toSystem }`, for logs.           |
| `onError`        | `console.error`   | Called when the boot or the entry fails (the view's ready callback would swallow the error). |

It returns `{ ready, gate, canvas, bridge, remote, lifecycle }`: `ready` resolves when the entry
has loaded; the others are filled in when the view is ready. `remote` stays `undefined` where there
is no UIKit remote to read.

## Build: `@vie-stack/nativescript/webpack`

```js
// nativescript/webpack.config.js
const webpack = require("@nativescript/webpack");
const { withVieStack } = require("@vie-stack/nativescript/webpack");

module.exports = (env) => {
  webpack.init(env);
  webpack.chainWebpack((config) => {
    withVieStack(config, {
      src: "../src",
      publicDir: "../public",
      alias: { "~": "../src" },
      stubs: ["shaka-player"],
    });
  });
  return webpack.resolveConfig();
};
```

The module is ESM; `require()` of it needs Node 22.12 or newer.

`withVieStack(config, options)` changes `@nativescript/webpack`'s config (a webpack-chain `Config`):

- `.tsx` and `.jsx` files go through the Solid JSX loader (`@vie-stack/nativescript/webpack-loader`):
  `@solidjs/compiler` in universal mode for `@js-stack/renderer/solid`, as the web build's Vite
  plugin does, then TypeScript's types stripped.
- `.tsx` and `.jsx` resolve, and `./a.js` finds `./a.ts`, as in Vite.
- Packages resolve with the `browser`, `import`, `module` and mode (`development`/`production`)
  conditions. The base config targets `node`, which would give `solid-js`'s server build, whose
  signals never update.
- Packages come from the project's own `node_modules` first: `src/` sits outside the project, and
  a second copy of `solid-js` (the web build's, beside `src/`) would split the app's reactivity.
- `import.meta.env` as Vite defines it: `MODE`, `DEV`, `PROD`, `SSR` (`false`), `BASE_URL` (`"/"`),
  and the members you add. Webpack's own definitions (from `optimization.nodeEnv`, with `SSR` true
  for its `node` target) are turned off, and `process.env.NODE_ENV` is defined here instead.
- The files of `publicDir` are copied to the app folder, where the app's URLs for them
  (`./img/a.png`, `/fonts/b.woff`) find them.
- The polyfill's optional `@nativescript/audio-context` and `@nativescript/canvas-gamepad` are ignored, and the bundle's type check
  (`ForkTsCheckerWebpackPlugin`) is turned off: the web build does not type-check either.

| Option       | Default                                    | What it does                                                                                                                                                                        |
| ------------ | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src`        | every `.tsx`/`.jsx` outside `node_modules` | The app's source folders, which get the JSX loader. Relative to the project folder.                                                                                                 |
| `jsx`        | `{}`                                       | Loader options: `moduleName` (default `"@js-stack/renderer/solid"`), `moduleNames` (`[{ test, moduleName }]`, per file by a regular expression string), `generate` (`"universal"`). |
| `alias`      | `{}`                                       | Import names to paths, as `resolve.alias` in the Vite config.                                                                                                                       |
| `stubs`      | `[]`                                       | Packages with no Apple TV build that pages the app does not open there still import: each resolves to an empty module.                                                              |
| `publicDir`  | none                                       | The web build's `public/`, copied to the app folder.                                                                                                                                |
| `env`        | `{}`                                       | More `import.meta.env` members (`VITE_API_URL`, ...); one given here wins over the defaults.                                                                                        |
| `conditions` | `[]`                                       | Export conditions to try before the defaults.                                                                                                                                       |
| `typeCheck`  | `false`                                    | Keeps the bundle's type check.                                                                                                                                                      |
| `webpack`    | the project's `webpack`                    | The `webpack` module, for `DefinePlugin` and `IgnorePlugin`.                                                                                                                        |

## The pieces: `@vie-stack/nativescript`

The root entry imports nothing of NativeScript: every native object is passed in, so each piece
can be used on its own (and is tested with stand-ins).

### `installShims(options?)`

Call it after `@nativescript/canvas-polyfill` and before the app's code. Installs once; a second
call returns what the first installed (`{ appPath, location }`).

- `document.addEventListener`, `removeEventListener` and `dispatchEvent` that work (the polyfill's
  document drops every listener), and events dispatched on `document` that bubble on to `window`.
  Listeners get the dispatched event itself, so `preventDefault()` is seen by the sender.
- `window.dispatchEvent` and the global `addEventListener` on the same listeners. `window`
  listeners are still registered with the polyfill too, for the events it raises (`resize`).
- `location`: `file://<app folder>/index.html` with `search` and `hash`. Setting `hash` raises
  `hashchange`; leaving the page (`href`, `assign`, `reload`) has nowhere to go and only warns.
  `history` (`pushState`, `replaceState`, `back`, `forward`, `go`) moves over it and raises
  `popstate`.
- `XMLHttpRequest.open` (and `fetch`, built on it) reads URLs relative to the page, `/` paths and
  the bundle's `file:///app/` from the app folder (`resolveAppUrl`). The polyfill reads only
  `file://`, `~/` and absolute file paths.
- `new Worker("blob:...")` throws: a worker runs without the polyfill (no `XMLHttpRequest`, no
  `createImageBitmap`). The renderer's image decoder catches it and decodes on the main thread.

| Option              | Default            | What it does                                  |
| ------------------- | ------------------ | --------------------------------------------- |
| `appPath`           | `document.baseURI` | The app folder (the polyfill sets `baseURI`). |
| `search`            | `""`               | `location.search` to start with.              |
| `hash`              | `""`               | `location.hash` to start with.                |
| `refuseBlobWorkers` | `true`             | Refuses workers from `blob:` URLs.            |
| `host`              | `globalThis`       | The global object (tests pass a stand-in).    |

### `bindCanvas(view, options?)`

Makes the `Canvas` view the canvas of an app that makes its own (`createRenderer()` with no
`canvas`): the app's first `document.createElement("canvas")` after the call gets the view, and the
later ones (the renderer's text canvas) get the polyfill's offscreen canvases. `getElementById`
returns a stand-in for the mount ids (`ids`, default `["app", "root"]`) the layout has no view for:
its `appendChild` keeps nothing, the view is in the layout already. Returns
`{ element, claimed, unbind() }`. For an app that passes its canvas itself,
`canvasElement(view)` is the view as an `HTMLCanvasElement`.

The renderer sizes its drawing buffer to its stage (`width`, `height` and `ratio`; 1920x1080 by
default); the view shows it full screen.

### `createKeyBridge(options?)`

Turns button presses into key events on `target` (default `document`):

| Siri Remote | `key`            | `keyCode` | `@vie-stack/focus` action |
| ----------- | ---------------- | --------- | ------------------------- |
| Up          | `ArrowUp`        | 38        | `up`                      |
| Down        | `ArrowDown`      | 40        | `down`                    |
| Left        | `ArrowLeft`      | 37        | `left`                    |
| Right       | `ArrowRight`     | 39        | `right`                   |
| Select      | `Enter`          | 13        | `enter`                   |
| Menu        | `Backspace`      | 8         | `back`                    |
| Play/Pause  | `MediaPlayPause` | 179       | `playPause`               |

`press(button)` dispatches `keydown` and, for the repeat buttons (default the arrows), repeated
`keydown`s with `repeat: true` after `repeatDelay` (400 ms) every `repeatInterval` (100 ms);
`release(button)` stops them and dispatches `keyup`; `tap(button)` is both. Each returns whether a
listener called `preventDefault()`. `releaseAll()` releases every held button. The events are
`isTrusted`, with `key`, `code`, `keyCode` and `which`.

### `bindRemote(bridge, window, options?)`

Reads the Siri Remote on `Application.ios.window` (its root view controller's view: presses reach
the recognizers between the focused view and it) with one UIKit gesture recognizer per button,
and presses them on the bridge. A recognizer that recognizes takes its press from the system, so
the app gets it. Returns `{ unbind(), pause(keep?), resume() }`: `pause` stops reading every button
but `keep`, which then reach the views below and the system (a native player shown over the canvas
takes the remote). tvOS only: it throws where `UIGestureRecognizer` is missing.

#### Menu

tvOS expects Menu on an app's first screen to go to the Home screen, and App Review checks it.

| `menu`        | Menu goes to the system (Home)                                     |
| ------------- | ------------------------------------------------------------------ |
| `"unhandled"` | when no `keydown` listener called `preventDefault()`. The default. |
| `"system"`    | always, after the app got its `keydown` and `keyup`.               |
| `"app"`       | never. The app must leave its first screen some other way.         |

With `"unhandled"`, the app's Back handler calls `preventDefault()` only when it went back
somewhere: on the first screen it leaves the key alone. `focus.handleKey(event)` returns a result
for every key it knows, handled or not; check `result.handledBy` before preventing the default.

### `createFrameGate(host?)` and `bindLifecycle(application, options)`

`createFrameGate` wraps the global `requestAnimationFrame` (and `window`'s): `pause()` holds every
frame callback, `resume()` runs the held ones on the next frame. The renderer's loop, animations
and anything else on frames stop where they are. Install it before the app's code: code that keeps
the function it found keeps the ungated one.

`bindLifecycle(Application, { gate, bridge?, document?, onSuspend?, onResume? })` listens to
NativeScript's `suspend` and `resume`: on suspend the held buttons are released, `document` becomes
`hidden` with a `visibilitychange` event, and the gate pauses (tvOS ends an app that makes GL calls
in the background); on resume the document becomes `visible` and frames go on. The app comes back
in the same process, with its state.

## Run

From `nativescript/`, on a Mac with Xcode and its tvOS platform (`xcodebuild -downloadPlatform tvOS`):

```bash
pnpm install
# Build, install and run on a booted Apple TV simulator
LC_ALL=en_US.UTF-8 pnpm exec ns run tvos --emulator --no-hmr
# Or build only (into platforms/tvos/build/)
LC_ALL=en_US.UTF-8 pnpm exec ns build tvos
```

From the app's root, `tvs run tvos` and `tvs build tvos` of [`@vie-stack/cli`](../cli/README.md) run
the same two commands in `nativescript/`.

The CLI merges xcconfig files with Ruby's `xcodeproj` gem (`gem install --user-install
xcodeproj`), which fails without a UTF-8 locale. In the simulator the Mac's arrows, Return and
Escape are the remote's arrows, Select and Menu; Window > Show Apple TV Remote has the rest.

The bundle alone, without Xcode (what the repository checked):

```bash
pnpm exec webpack --config webpack.config.js --env tvos --env platform=tvos --env production
```

## Tested

- Unit tests (Vitest, NativeScript mocked): the shims on a stand-in of the polyfill's globals, the
  canvas binding (with the real `createRenderer`), the key bridge's events and repeats and
  `@vie-stack/focus` driven by them, the remote's recognizers and the Menu modes on a fake UIKit,
  the frame gate and the lifecycle, `runTvApp` on a mocked `@nativescript/core`, the webpack helper
  on a fake webpack-chain config and the loader on real sources.
- The renderer bench's unchanged `src/` bundled by the real `@nativescript/webpack` (`tvos` tag)
  with `withVieStack`: one `solid-js`, its client build, JSX compiled for `@js-stack/renderer/solid`,
  the posters and fonts copied.
- Not run here: a simulator or device build (it needs Xcode).

## Limits

- Experimental: NativeScript's tvOS support and `@nativescript/canvas`'s tvOS builds are
  pre-releases.
- No `<video>`: there is no DOM. A player on Apple TV is a native view (`AVPlayer`), not covered.
- Swipes on the touch surface are not read; navigation is by clicks of the remote.
- No web inspector (no WebView): debug in the browser first, then with the console on the simulator.
- Workers from `blob:` URLs are refused, so the renderer decodes images on the main thread.
- No other page to go to: `location.href = ...` only warns.

## License

Dual licensed: [AGPL-3.0-only](LICENSE) for everyone, or a commercial license for those who cannot
meet the AGPL-3.0's terms (for example in a closed-source app or service). See
[COMMERCIAL-LICENSE.md](https://github.com/vie-stack/stack/blob/main/COMMERCIAL-LICENSE.md).
