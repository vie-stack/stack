# vie-stack

Shared packages for JavaScript apps and for TV apps (webOS, Tizen and other TV web engines,
Chromium 68 and newer), in one pnpm workspace. Packages that work in any JavaScript project
(browsers, Node, Deno, Bun, workers) are published under the `@js-stack` scope, TV-specific ones
under `@vie-stack`.

Docs: https://vie-stack.github.io/micro/, https://vie-stack.github.io/hot-update/,
https://vie-stack.github.io/api/, https://vie-stack.github.io/player/,
https://vie-stack.github.io/nativescript/, https://vie-stack.github.io/cli/ and https://vie-stack.github.io/debug/ (English), and https://vie-stack.github.io/vi/micro/,
https://vie-stack.github.io/vi/hot-update/, https://vie-stack.github.io/vi/api/,
https://vie-stack.github.io/vi/player/, https://vie-stack.github.io/vi/nativescript/,
https://vie-stack.github.io/vi/cli/ and https://vie-stack.github.io/vi/debug/ (Vietnamese).

| Package                                                      | What it is                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@js-stack/micro`](packages/micro/README.md)                | Micro-frontends on Module Federation for any JS app: a host loads separately deployed mini apps from their manifest, checks their shared dependencies, mounts them, falls back when one fails, and passes hooks to plugins. TV preset opt-in.                                                                                                                                                         |
| [`@js-stack/hot-update`](packages/hot-update/README.md)      | Updates mini apps without a store release: signed releases from a static CDN, kept in IndexedDB, every chunk verified before it runs, applied on the next launch, rolled back when a version does not start; with a CLI to build and sign releases.                                                                                                                                                   |
| [`@js-stack/api`](packages/api/README.md)                    | A small HTTP client on `fetch` for any JavaScript project: one config object per request, timeouts, cancellation, one error type; opt-in auth with one shared token refresh (`./auth`) and Solid hooks on `@tanstack/solid-query` (`./solid`).                                                                                                                                                        |
| [`@js-stack/renderer`](packages/renderer/README.md)          | A WebGL1 renderer for TV apps (step 0): a retained node tree drawn on demand by a small program per kind of quad, image and text atlases under a byte budget, rows and columns, and opt-in animation, virtual lists, an fps overlay, images from a resizing server, live canvas and video textures, resizing, exact places with antialiased edges for video, an optional DOM output, and Solid 2 JSX. |
| [`@js-stack/debug`](packages/debug/README.md)                | Records what happened in any JS app (input, navigation, console, errors, requests) and turns it into one report an AI coding agent can act on: private by default, bounded in memory, sources for canvas apps; opt-in Markdown report, copy, download, share and send, an overlay for touch, keyboard and TV remote, and a dev-only receiver.                                                         |
| [`@vie-stack/focus`](packages/focus/README.md)               | A focus engine in plain TypeScript: groups (row, column, grid, spatial), scopes, focus history, a spatial fallback and remote keys as typed actions; every move says which rule decided it. Opt-in: held keys and long presses, focus memory across pages.                                                                                                                                            |
| [`@js-stack/player`](packages/player/README.md)              | A small video player API over the official YouTube and TikTok embed players and the `<video>` element (MP4, HLS, DASH and DRM, hls.js and Shaka Player loaded from a CDN), with IMA ads: play, pause, seek, mute, volume, events; each provider and the ads an opt-in plugin added with `player.use` and loaded on first use, and no focus trap for TV remotes.                                       |
| [`@vie-stack/nativescript`](packages/nativescript/README.md) | Runs a `@js-stack/renderer` app on Apple TV (tvOS) through NativeScript from the same `src/` as its web build: browser shims over the canvas polyfill, the Siri Remote as key events, no frames in the background, and a webpack helper (experimental).                                                                                                                                               |
| [`@vie-stack/cli`](packages/cli/README.md)                   | `tvs`, one CLI to build, package, install and run vie-stack apps on Samsung Tizen (signed `.wgt`) and LG webOS (`.ipk`), as desktop apps on macOS, Windows and Linux and as phone apps on Android and iOS (Tauri 2), with devices and a doctor for the SDK tools; Apple TV through NativeScript (experimental). A devDependency: nothing ships in the app.                                            |
| [`@vie-stack/native`](packages/native/README.md)             | Native features for the desktop and phone apps `tvs` builds: save an image or a video to the photo library, the system share sheet, pick files, photos and videos. Each one an opt-in subpath and a Rust plugin built into the app only when `tvs.config.ts` lists it.                                                                                                                                |

## Try the example

```bash
pnpm install
pnpm dev
```

`pnpm dev` builds the packages, publishes the hello mini app's example releases
(`examples/host/scripts/release.mjs`) and starts the servers:

- http://localhost:5180: the **shell** host (`examples/host`). It shows the hello mini app twice:
  inside its Solid tree with `MiniApp`, and with `host.mount` into a plain element; its "missing"
  button loads a mini app that does not exist, to show the fallback. hello comes through
  `@js-stack/hot-update`: the built-in copy (1.0.0) on the first start, then 2.0.0 from the example
  CDN after a reload. `?channel=beta` gets 3.0.0, which never reports ready and is rolled back
  after its timeout (`?readyTimeout=<ms>`, default 5000); `?channel=next` needs a store update;
  `?channel=kill` turns the kill switch on. Clear the site's data to start over as a new TV.
- http://localhost:5182: the example CDN (`examples/host/cdn/`, made by the release script).
- http://localhost:5181: the **hello** mini app (`examples/hello`), which serves its
  `mf-manifest.json` and exposes `./entry`. The host loads it from there, without hot-update, with
  `?direct` (or from `VITE_HELLO_MANIFEST`).

## Develop

Node 22.12 or later and pnpm 10. From the repo root:

```bash
pnpm install --frozen-lockfile
pnpm build            # every package and the examples
pnpm typecheck
pnpm test             # Vitest, from source
pnpm size             # bundle-size check (after build)
pnpm legacy           # Chromium 68 check of the built JavaScript (after build)
pnpm subpixel:check   # the pixels of @js-stack/renderer/subpixel in headless Chrome (after build)
pnpm backdrop:check   # the pixels of @js-stack/renderer/backdrop in headless Chrome (after build)
pnpm debug:check      # a bug recorded, sent and reported by @js-stack/debug in headless Chrome (after build)
pnpm example:check    # the built example in headless Chrome (after build)
pnpm license:check    # every package.json is AGPL-3.0-only, every package ships LICENSE
pnpm format:check
```

CI runs all of them on every pull request. See [AGENTS.md](AGENTS.md) for the repository's rules
and layout.

## License

Every package is dual licensed: [AGPL-3.0-only](LICENSE) for everyone, or a commercial license for
those who cannot meet the AGPL-3.0's terms (for example in a closed-source app or service). See
[COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md). Contributions are accepted under the terms in
[CONTRIBUTING.md](CONTRIBUTING.md).
