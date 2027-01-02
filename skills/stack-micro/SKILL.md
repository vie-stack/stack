---
name: stack-micro
description: Work on @js-stack/micro - the Module Federation host API (createMicroHost - register, update, load, mount), MicroPlugin hooks and the federation runtime hooks they pass through, the shared-dependency compat check, fallbacks and MicroError codes, the Solid MiniApp helper, defineMiniApp, the Vite preset (microFederation, framework singletons, the opt-in TV preset: Chromium 68 target, polyfills, TV singletons), the example host and mini app, and Module Federation version upgrades. Use when changing packages/micro or examples/, or when a mini app fails to load in the example.
---

# @js-stack/micro

Read `AGENTS.md` and `packages/micro/README.md` (the user docs) first. The long form of those
docs is https://vie-stack.github.io/micro/.

## Where things are

| File                                 | What                                                                                                                  |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `packages/micro/src/host.ts`         | `createMicroHost`: registration, load cache, compat plugin, fallbacks, mount.                                         |
| `packages/micro/src/compat.ts`       | `checkShared`, `satisfies` (the runtime's `satisfy`).                                                                 |
| `packages/micro/src/errors.ts`       | `MicroError`, `MicroCompatError`, `compatMessage`.                                                                    |
| `packages/micro/src/types.ts`        | `MiniAppEntry`, `MiniAppConfig`, `MicroPlugin`, `Fallback`, ...                                                       |
| `packages/micro/src/remote.ts`       | `./remote`: `defineMiniApp`.                                                                                          |
| `packages/micro/src/solid.ts`        | `./solid`: `MiniApp`.                                                                                                 |
| `packages/micro/src/vite.ts`         | `./vite`: `microFederation`, `sharedSingletons`, `DEFAULT_SINGLETONS`, `TV_SINGLETONS`, `TV_TARGET`.                  |
| `packages/micro/src/node/classic.ts` | The plain scripts of `preset: "webos4"`: `writeClassic`, `toClassic`.                                                 |
| `packages/micro/src/node/split.ts`   | `split` of the plain scripts: the libraries' group, `splitRemote`, the loader.                                        |
| `packages/micro/src/polyfills.ts`    | `./polyfills`: `LEGACY_POLYFILLS` and `WEBOS4_POLYFILLS` (strings), loaded by the TV presets with `import()` when on. |
| `packages/micro/test/`               | Tests; `fake-remote.ts` serves fake mini apps to a real federation instance.                                          |
| `examples/host`, `examples/hello`    | The shell host and the hello mini app.                                                                                |

## How a load runs

`host.load(name)`: plugins' `beforeLoadApp` (may change the manifest URL) → `registerRemotes`
(with `force` when the URL changed) → `federation.loadRemote("<name>/entry")`: `beforeRequest` →
`fetch` (manifest) → `loadRemoteSnapshot` (the compat plugin `js-stack-micro:compat` throws
`MicroCompatError` here) → `loadEntry` → `import()` of the entry → module. Then `asEntry` (default
export or the module itself), `afterLoadApp`. Failures go through `toMicroError` and `recover`:
plugins' `loadAppError`, the app's `fallback`, the host's `fallback`, else reject. A successful
load is cached per name until `register`/`update`; a failed one is not.

Rules when changing it:

- Keep the root entry free of the subpaths (`./solid`, `./remote`, `./vite`, `./polyfills`). `pnpm size` fails
  otherwise.
- A new host hook gets a name the federation runtime does not use (check the hook names in
  `@module-federation/runtime-core`'s `dist/core.d.ts`, `remote/index.d.ts`,
  `shared/index.d.ts`, `plugins/snapshot/SnapshotHandler.d.ts`).
- A thrown error inside a federation hook is rethrown by the runtime with
  `[ Federation Runtime ]: ` prefixed to its message. Keep the typed error on the side (as
  `refused` does) and restore it in `toMicroError`.
- ES module remotes are loaded with `import()`: `createScript` does not run for them and the
  remote's other chunks pass no hook. Say so if a change relies on seeing every file.
  `@js-stack/hot-update` loads every chunk from verified `blob:` URLs for that reason; a change to
  the hooks it uses (`beforeLoadApp`, `fetch`, `loadEntry`, `createScript`, `createLink`) needs
  its tests and `pnpm example:check` to pass (see the `stack-hot-update` skill).
- A new option, hook, error code or default goes into `packages/micro/README.md` (the tables) in
  the same PR, and into the matching docs pages (`docs/{en,vi}/micro/` in
  `vie-stack/vie-stack.github.io`; see the `stack-docs` skill).

## The preset (`./vite`)

- Singletons: `sharedSingletons` reads the app's package.json and shares the matching deps with
  `singleton: true`, `requiredVersion` (from the range; `^installed` for `workspace:`), and
  `shareKey: name`. Keep the `shareKey`: without it `@module-federation/vite` 1.26 also shares a
  built-in list of Solid 1 subpaths of `solid-js` in dev, and the dev server fails with
  `"./jsx-dev-runtime" is not exported ... solid-js`.
- Generic by default: `DEFAULT_SINGLETONS` holds framework runtimes only (`solid-js`,
  `@solidjs/*`, `react`, `react-dom`, `vue`), no `build.target` is forced and no polyfills are
  added. TV-only defaults go behind `preset: "tv"`, never into the generic ones.
- `preset: "tv"`: `buildTarget` `TV_TARGET` (`"chrome68"`, unless the config sets
  `build.target`), `polyfills: true`, and `TV_SINGLETONS` added to the list. An explicit
  `buildTarget`, `polyfills` or `singletons` wins over the preset. Tests: `test/vite.test.ts`
  (mocks `@module-federation/vite` to read the options it gets).
- `preset: "webos4"`: the same for Chrome 53 (`WEBOS4_TARGET`), with `WEBOS4_POLYFILLS` and `classic: true`. The
  federation plugin needs ES module chunks, so `writeClassic` runs in `writeBundle`, on the written files: it
  bundles `remoteEntry.js`, and the module scripts of each page, into one iife each with Vite's `build`, deletes
  the chunks and corrects `mf-manifest.json`. `toClassic` first replaces what a script cannot hold: `import.meta`
  (`__jsStackAddress`, which asks the script tag's `__jsStackFile` of hot-update first), and `import()` of a computed name (it finds the
  chunks the module names in a string, as the plugin's bootstrap does, and rejects for the rest). Tests:
  `test/classic.test.ts` (real builds, run on node:vm) and `pnpm webos4:check`. The federation plugin does nothing
  under Vitest without `MFE_VITE_NO_TEST_ENV_CHECK=true`.
- `split` (`src/node/split.ts`): Vite writes the chunks with no hash in their names, the libraries in `libs` and
  `libs-lazy` (`librariesGroup`, which reads the module graph at `buildEnd`; it leaves out what only a shared package's
  `__prebuild__` fallback uses). `splitRemote` turns each into one CommonJS script with a second build
  (`preserveModules`), wrapped as `document.currentScript.__jsStackChunk(function (...) {...})`, and names it by the hash of
  its text. Chunks name each other without a hash; only `__jsStackChunks` in `remoteEntry.js` maps a name to a file:
  keep it so, and keep build paths out of the text, or an update downloads the libraries again. The loader is ES5
  text in that file, so a change to it needs no new host. hot-update's CLI reads these names (`chunkErrors` in its
  `src/node/links.ts`): change both. Tests: `test/split.test.ts` (a page where eval is off).
- Other plugins may change the written scripts after `writeClassic` (a lowering plugin puts its helpers first in a file):
  `settleClassic`, in `closeBundle`, puts what is around a script inside its call (`enclose`) and names the file again.
- The federation plugin sets `build.modulePreload` before ours: `microFederation` always replaces it with `classic`,
  or a build adds preload links to chunks that are gone. The plugin also ends `remoteEntry.js` with a loop that adds
  such links (`appendInitWarmup`): `dropWarmup` in `src/node/classic.ts` removes it from both plain outputs, known by
  what it does in the syntax tree, not by its text. Look at it again when the plugin is upgraded.
- `generateBundle` lowers the plain `.js` assets the federation plugin emits (the host's
  `mf-entry-bootstrap`) to the resolved `build.target`, which Vite does not.
- The polyfills (`src/polyfills.ts`) go first in `index.html` (`transformIndexHtml`,
  `head-prepend`), imported with `import()` only when on, so `vite.js` does not load them
  otherwise.
- The examples use `preset: "tv"`: `pnpm legacy` needs their output for Chromium 68 and the
  polyfills first in each `index.html`.

## The example

```bash
pnpm dev                                         # builds the packages, then host :5180, mini app :5181, CDN :5182
pnpm build && pnpm example:check                 # the production build in headless Chrome
pnpm --filter "./examples/*" --parallel preview  # serve the production build yourself
```

The host loads hello through `@js-stack/hot-update` by default; open
http://localhost:5180/?direct to load it from the mini app's own server with micro alone. The
examples import the packages from their `dist`: after changing a package, rebuild it (`pnpm dev`
does) before looking at the example. Vite configs compile Solid JSX with `solidJsx`
from `rolldown.shared.js` and set `oxc: { jsx: "preserve" }`.

When the example breaks: open http://localhost:5180 and read the console; the dev servers' output
shows plugin errors (`Internal server error: ...`). `window.__FEDERATION__.__SHARE__` lists which
instance provided each shared package.

## Upgrading Module Federation

`@module-federation/runtime` is pinned (exact) in `dependencies`, `@module-federation/vite` in
`devDependencies` (peer `^`). Upgrade both together, then run `pnpm build`, `pnpm test`,
`pnpm legacy` (new runtime code may call newer built-ins: polyfill or report them),
`pnpm webos4:check`, `pnpm example:check` and `pnpm dev` (the dev server has its own code paths), and update
"Versions" in `packages/micro/README.md`. Check whether the Solid subpath list issue above is
fixed; if so, the `shareKey` workaround may go.
