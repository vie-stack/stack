---
name: stack-opt-in-and-legacy
description: Keep vie-stack packages small and runnable on old TV engines - optional parts as subpath exports that the root entry never imports, the bundle-size check (scripts/size-check.mjs, scripts/size/*.ts, the baseline), and the Chromium 68 legacy check (scripts/legacy-check.mjs, LEGACY_POLYFILLS, the TV preset of microFederation). Use when adding a subpath or a dependency, when pnpm size or pnpm legacy fails, or when asked about which TV engines are supported.
---

# Opt-in parts and old engines

## Opt-in: an app pays only for what it imports

- Each optional part is a subpath export (`@js-stack/micro/solid`, `@js-stack/hot-update/js-crypto`,
  `@js-stack/api/auth`, `@js-stack/api/solid`, `@js-stack/renderer/animation`,
  `@js-stack/renderer/glide`,
  `@js-stack/player/youtube`), built from its own
  `src/<sub>.ts`. The root entry (`src/index.ts`) and the modules it imports never import a
  subpath. Types may be shared through a types-only file (`src/types.ts`).
- Packages are `"sideEffects": false` and built one file per module (`preserveModules` in
  `packageConfig`), so a bundler drops what is not imported. Do not write a module that runs code
  at import time.

## The size check

`scripts/size-check.mjs` bundles each app in `scripts/size/` with rolldown (minified, from the
built `dist`, with `solid-js`, `@solidjs/*`, `@module-federation/*` and `@tanstack/*` external)
and gzips it.

- **The DOM renderer** (`dom.ts`, `@js-stack/renderer/dom`): no app but the size app `dom` may hold
  `renderer/dist/dom.js`, plain or not, and `dom` holds none of the WebGL modules (`renderer`, `gl`,
  `atlas`, `images`) and nothing of StyleX. Its StyleX is compiled at the package's build
  (`packages/renderer/dom-stylex.js`), so the root and every other subpath are the same bytes with it.
- **Plain apps** (`plain-*.ts`): must hold no module matching `OPT_IN`; `plain-remote` must also
  hold none of the host side (`HOST_SIDE`: micro's host modules and all of hot-update), and
  `plain-host` nothing of hot-update, `plain-renderer` nothing of focus, `plain-focus` nothing of
  the renderer. `plain-api` (the `@js-stack/api` client alone) holds nothing of micro or
  hot-update, and the other plain apps nothing of api. `plain-player-<provider>` (youtube, tiktok, mp4,
  hls, shaka) is `@js-stack/player` with one plugin (`createPlayer(el).use(<provider>()).load(...)`): it holds no other provider's module and no
  `ima.js` (only mp4, hls and shaka hold `video.js`), nothing of the other packages, and the other
  plain apps nothing of the player. Only hls and shaka hold `script.js` (the script loader);
  hls.js, Shaka Player and the IMA SDK load from a URL at run time and are in no bundle. `plain-hot-update` is the host with
  `createHotUpdate`; `plain-renderer` a renderer with a few nodes; `plain-focus` the focus engine
  with a rail.
- **Every app**: holds no module of `@vie-stack/cli` (`cli/dist/`): it is a devDependency whose
  config and binary run in Node. It has no size app.
- **Other apps**: the cost of one subpath over the plain app named in their first line
  (`// vs: plain-remote`), else `plain-host`.
- **Every app** has a budget: it must not grow more than 1% (at least 8 bytes) past its size in
  `scripts/size-baseline.json`. An opt-in part that grows fails like a plain app; a new app has no
  baseline until `--write`.

- **No app** holds a module of `@vie-stack/nativescript` (`NATIVESCRIPT`): it is the Apple TV host,
  imported only by an app's `nativescript/` project, never by a web build.
- `plain-debug` is `@js-stack/debug`'s recorder: it holds none of `report`, `export`, `overlay` or `node`
  (in `OPT_IN`), and of the other packages only the key names of `@vie-stack/focus`. No app but the `debug`
  ones holds anything of `debug/dist/`, and none its receiver. `debug-report`, `debug-export` and
  `debug-overlay` are each subpath over it (`export` holds the report, `overlay` both).
- `plain-native` is `@vie-stack/native`'s root (`isNativeApp`, the errors): it holds none of
  `photos`, `share`, `pick`, `open` or `notifications` (in `OPT_IN`), and no other plain app holds anything of
  `native/dist/`. `native-photos`, `native-share`, `native-pick`, `native-open` and `native-notifications` are each subpath over it.

Adding an opt-in subpath:

1. Add `scripts/size/<sub>.ts`: the plain app plus the subpath.
2. Add its dist module to `OPT_IN` (micro's `solid`, `vite` and `polyfills`, hot-update's
   `js-crypto`, `tauri`, `app-indexeddb`, `node` and `node/*`, api's `auth` and `solid`, renderer's `animation`, `glide`, `virtual`,
   `stats`, `image-url`, `dynamic-texture`, `backdrop`, `resize`, `subpixel`, `solid`, `solid/jsx-runtime` and `solid/nav`, focus's `repeat` and `memory`, debug's `report`, `export`, `overlay`, `node` and `node/*` today).
3. `pnpm build && node scripts/size-check.mjs --write` (its budget), then `pnpm size`.

When an app grew on purpose: `node scripts/size-check.mjs --write`, commit
`scripts/size-baseline.json`, and say why in the PR body (for a plain app, what each added byte
pays for: an optional feature belongs in a subpath, where apps that do not use it pay nothing).

## Old engines: Chromium 68

The engines of webOS and Tizen TVs of recent years are Chromium 68 or newer. `@js-stack/micro`'s
preset is generic by default: an app opts in to the TV output with
`microFederation({ preset: "tv" })` (the examples do; the legacy check relies on it).

- Syntax is lowered by the builds: `transform.target: "chrome68"` in `packageConfig`
  (`rolldown.shared.js`) and `build.target: "chrome68"` from the TV preset (`TV_TARGET`), which also
  lowers the federation plugin's plain `.js` assets.
- Built-ins are not polyfilled by the builds. `LEGACY_POLYFILLS` (`packages/micro/src/polyfills.ts`,
  the `./polyfills` subpath), which the TV preset puts first in every page it builds, defines the ones Solid 2 and the federation runtime need:
  `globalThis`, `queueMicrotask`, `Array.prototype.flat`/`flatMap`, `Object.fromEntries`. Package
  code avoids built-ins newer than Chromium 68 altogether.

`pnpm legacy` (`scripts/legacy-check.mjs`, after `pnpm build`) reads every `.js` in
`packages/*/dist` (but `NODE_ONLY` modules: `dist/vite.js`, `dist/node.js`, `dist/node/`,
`dist/webpack.js`, `dist/webpack-loader.js`) and
`examples/*/dist` (the host's `dist/builtin/` included: the built-in copy of the mini app):

- parses it as ES2020 and rejects optional chaining and `??` (the ES2020 parser rejects top-level
  await, class fields, logical assignment);
- scans for built-ins newer than Chromium 68 (`APIS`), the polyfilled ones excepted;
- checks that each `dist/index.html` starts with the polyfills.

When it fails:

- Syntax in a package's `dist`: check `transform.target` in `packageConfig`.
- Syntax in an example's `dist`: a file Vite did not lower. If it is an asset the federation
  plugin emits, the preset's `generateBundle` should catch it (it lowers every `.js` asset).
- A built-in: if it is in your code, do not use it. If a dependency needs it, add a guarded
  polyfill to `LEGACY_POLYFILLS`, remove it from `APIS`, and update the polyfill lists in
  `scripts/legacy-check.mjs`, `AGENTS.md`, this skill and `packages/micro/README.md`.

What this does not prove: that the code runs on a real Chromium 68, webOS or Tizen device. The
check is static, and `pnpm example:check` uses a current Chrome. Say that in PRs that touch it.
