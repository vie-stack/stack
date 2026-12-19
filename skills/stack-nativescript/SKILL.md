---
name: stack-nativescript
description: Work on @vie-stack/nativescript, the host that runs a @js-stack/renderer app on Apple TV (tvOS) through NativeScript from the same src/ as its web build - the shims over @nativescript/canvas-polyfill, the canvas binding, the Siri Remote and the Menu rule, the frame gate and lifecycle, runTvApp, the @nativescript/webpack helper and its Solid JSX loader, the example's NativeScript project (examples/renderer-bench/nativescript), and what can be checked without Xcode. Use when changing any of these, adding an Apple TV project to an app, or debugging an app that runs on the web but not on Apple TV.
---

# @vie-stack/nativescript

Read `AGENTS.md` and `packages/nativescript/README.md` first. tvOS has no browser and no WebView:
the app runs in NativeScript (V8 in a native app), `@nativescript/canvas` gives a WebGL view, and
`@nativescript/canvas-polyfill` gives browser-shaped globals. This package fills what the polyfill
lacks so a browser app runs unchanged.

## Files

| File                    | What                                                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `src/shims.ts`          | `installShims`: document/window events, `location` and `history`, `XMLHttpRequest.open`, blob workers.           |
| `src/events.ts`         | `createHostEvent` (methods as own properties) and `createListenerMap`.                                           |
| `src/canvas.ts`         | `bindCanvas`: the first `createElement("canvas")` is the view; mount ids get a stand-in.                         |
| `src/keys.ts`           | `createKeyBridge`, `REMOTE_KEYS` (Menu is `Backspace`/8, Play/Pause `MediaPlayPause`/179).                       |
| `src/remote.ts`         | `bindRemote`: one `UIGestureRecognizer` subclass instance per button, `MenuMode`.                                |
| `src/lifecycle.ts`      | `createFrameGate` (wraps `requestAnimationFrame`), `bindLifecycle` (`suspend`/`resume`).                         |
| `src/app.ts`            | `./app`: `runTvApp`, the only module that imports NativeScript.                                                  |
| `src/nativescript.d.ts` | The few NativeScript types `./app` uses, for this repo's type check (nothing of NativeScript is installed here). |
| `src/webpack.ts`        | `./webpack` (Node only): `withVieStack` on a webpack-chain config.                                               |
| `src/webpack-loader.ts` | `./webpack-loader` (Node only): `@solidjs/compiler` (universal) then `typescript.transpileModule`.               |

## Rules

- The root entry imports nothing of NativeScript: native objects (the view, `Application`, the
  UIKit classes through `runtime`, the global object through `host`) are passed in, so tests use
  stand-ins. Only `./app` imports `@nativescript/*` (optional peers).
- Nothing of the package goes into a web build: an app imports it only from its `nativescript/`
  project. `scripts/size-check.mjs` fails any size app holding `nativescript/dist`.
- `./webpack` and `./webpack-loader` are ESM loaded by `require()` from a CommonJS
  `webpack.config.js` (Node 22.12+): their exports keep a `default` condition. They are in
  `NODE_ONLY` of `scripts/legacy-check.mjs`. The rest ships to the device and follows the
  Chromium 68 rules like any package (the legacy check reads it).
- A shim fixes only what the polyfill lacks, and says why in its comment. When a polyfill update
  fixes one, take the shim out (check against the alpha pinned in the example).
- Menu: an unhandled Menu (no `preventDefault()` on its `keydown`) goes to the system, which shows
  the Home screen; App Review expects that on an app's first screen. Keep the default
  `"unhandled"`.
- Keep the versions in the README's table, the example's `package.json` and
  `pnpm-workspace.yaml` overrides together. `@nativescript/webpack` 5.0.39-tvos.0 needs `webpack`
  5.111 or older (5.112 removed `lib/dependencies/WorkerDependency`).

## The example

`examples/renderer-bench/nativescript` runs the bench's `src/viestack/main.tsx`, unchanged. It is
its own pnpm root (not in the repository's workspace or CI) and links the packages' `dist`, so run
`pnpm build` at the root first (it also writes the posters into `public/img`).

```bash
pnpm build
pnpm --dir examples/renderer-bench/nativescript install
pnpm --dir examples/renderer-bench/nativescript bundle
```

`bundle` runs the webpack build alone into `platforms/tvos/nativescript/app/` (`main.mjs` is the
bench's code; `img/` and `fonts/` come from `public/`). That is the check that runs without Xcode:
it proves the JSX, the resolution (one `solid-js`, its client build) and the copy. The install is
about 800 MB (`@nativescript/canvas` ships native builds); delete its `node_modules` after.

On a Mac with Xcode and the tvOS platform, from that folder (not run in this repository's checks):

```bash
LC_ALL=en_US.UTF-8 pnpm exec ns run tvos --emulator --no-hmr
```

`tvs build tvos` and `tvs run tvos` of `@vie-stack/cli` run the same commands from an app's root
(its `tvs.config.ts`, `tvos.project` default `nativescript`); keep the two in step (see the
`stack-cli` skill).

## Tests

`packages/nativescript/test/`: `fake-host.ts` stands in for the polyfill's globals (a window
emitter that copies events, a document that drops listeners, an XHR that records URLs, frames run
by hand). `remote.test.ts` fakes UIKit's `extend` and calls the press methods with fake press
sets. `app.test.ts` mocks `@nativescript/core`, `@nativescript/canvas` and the polyfill with
`vi.mock`. `webpack.test.ts` uses a fake webpack-chain config and runs the loader on real sources
with the real `@solidjs/compiler` and `typescript`. `lifecycle.test.ts` also checks that the real
`createRenderer()` takes the bound view as its canvas.

What the tests do not prove: that UIKit delivers presses as faked, that the polyfill's canvas
draws, or that the app runs on tvOS. Say in a PR whether a simulator or device run was done.
