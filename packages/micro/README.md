# @js-stack/micro

**Docs: https://vie-stack.github.io/micro/** (English) and
https://vie-stack.github.io/vi/micro/ (Vietnamese): this README in long form, one page per
topic, with diagrams.

Micro-frontends on [Module Federation](https://module-federation.io) for any JavaScript app. A
**host** (the app's shell) loads **mini apps** (federation remotes) that are built and deployed on
their own, at runtime, from the URL of their `mf-manifest.json`. Host and mini apps share one copy
of the framework runtime (`solid-js`, `react`, `vue`, ...). The host API is framework-free; a
helper renders a mini app inside a Solid tree.

What it adds to the federation runtime:

- **Host API**: register mini apps by name and manifest URL, load them, mount and unmount them
  (framework-free), or render them inside a Solid tree (`@js-stack/micro/solid`).
- **Compat check**: a mini app that needs newer shared singletons than the host has is refused
  with a clear error, before any of its code is fetched.
- **Errors and fallbacks**: typed errors (`MicroError` with a `code`), a fallback entry per mini
  app or for the whole host, an `onError` hook.
- **Plugins**: one object carries the host's own hooks around a mini app load and any hook of the
  federation runtime (`beforeRequest`, `fetch`, `loadEntry`, `createScript`, `errorLoadRemote`,
  ...), so a later package can rewrite URLs, serve from a local cache, verify signatures or roll
  back (see [Plugin hooks](#plugin-hooks); `@js-stack/hot-update` is such a plugin).
- **Mini app convention**: `defineMiniApp` and an exposed `./entry` (`@js-stack/micro/remote`).
- **Build preset**: `@module-federation/vite` with the singletons filled in from package.json and
  a manifest (`@js-stack/micro/vite`). `preset: "tv"` adds what TVs and other old engines need:
  output for Chromium 68 and polyfills (see [Running on TVs and old engines](#running-on-tvs-and-old-engines)).

Each optional part is its own subpath, so an app pays only for what it imports:

| Import                      | For                                     | Size (min+gzip, without the federation runtime)           |
| --------------------------- | --------------------------------------- | --------------------------------------------------------- |
| `@js-stack/micro`           | the host                                | about 1.9 KB                                              |
| `@js-stack/micro/solid`     | the host, to render a mini app in Solid | about 80 B more                                           |
| `@js-stack/micro/remote`    | a mini app's entry                      | about 130 B (nothing of the host side)                    |
| `@js-stack/micro/vite`      | `vite.config.js` (Node only)            | not shipped to the browser                                |
| `@js-stack/micro/polyfills` | the legacy polyfills' source, a string  | about 380 B more (the TV presets inline it in index.html) |

The federation runtime (`@module-federation/runtime`, about 21 KB min+gzip) is in every host
already: the build plugin puts it there. `pnpm size` in this repository measures the numbers above.

## Install

Host:

```bash
pnpm add @js-stack/micro
pnpm add -D vite @module-federation/vite
# Only for the Solid helper:
pnpm add solid-js
```

Mini app:

```bash
pnpm add @js-stack/micro
pnpm add -D vite @module-federation/vite
```

`@module-federation/runtime` comes with `@js-stack/micro` (pinned to the version the package is
tested with). `@module-federation/vite`, `vite` and `solid-js` are optional peers: install the ones
you use.

## How it fits together

```text
 shell (host)                                    news (mini app)
 vite.config.js: microFederation({              vite.config.js: microFederation({
   name: "shell" })                                name: "news",
                                                   exposes: { "./entry": "./src/entry.tsx" } })
 src/main.tsx:                                   src/entry.tsx:
   createMicroHost({ apps: [{                      export default defineMiniApp({
     name: "news",                                   meta: { name: "news", version: "1.4.0" },
     manifest: ".../news/mf-manifest.json" }] })     mount(target, { props }) { ... },
   host.mount("news", element)                       component: News })
          |                                                   |
          |  1. fetch mf-manifest.json (shared versions)      |  vite build -> dist/
          |  2. compat check                                  |    mf-manifest.json
          |  3. import remoteEntry.js and ./entry             |    remoteEntry.js
          |     (shared singletons come from the host)        |    assets/...
          +-------------------------------------------------> static host / CDN
```

The host is built with no remotes. It registers them at runtime, so a mini app is deployed (and
updated) without rebuilding the host.

## Host usage

On the docs site: https://vie-stack.github.io/micro/host

```ts
import { createMicroHost } from "@js-stack/micro";

const host = createMicroHost({
  apps: [{ name: "news", manifest: "https://cdn.example.com/news/1.4.0/mf-manifest.json" }],
  fallback: (error) => ({
    mount(target) {
      (target as HTMLElement).textContent = `News is not available (${error.code}).`;
    },
  }),
  onError: (error) => report(error.code, error.app, error.message),
});

const news = await host.mount("news", document.getElementById("slot"), { city: "Hanoi" });
// later
news.unmount();
```

### `createMicroHost(options)`

| Option       | Type                                               | What it does                                                                                                                                                            |
| ------------ | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps`       | `MiniAppConfig[]`                                  | Mini apps to register now.                                                                                                                                              |
| `fallback`   | `(error: MicroError) => MiniAppEntry \| undefined` | The entry to use when a mini app has no fallback of its own and fails to load or is refused. Return `undefined` to keep the error.                                      |
| `onError`    | `(error: MicroError) => void`                      | Called with every load or mount error, also when a fallback then takes over.                                                                                            |
| `plugins`    | `MicroPlugin[]`                                    | Host hooks and federation runtime hooks (see [Plugin hooks](#plugin-hooks)).                                                                                            |
| `compat`     | `"error" \| "warn" \| "off"`                       | What to do with a mini app that needs newer shared singletons. Default `"error"`: refuse it. `"warn"` logs the issues and loads it.                                     |
| `shared`     | `Record<string, string \| HostShared>`             | The host's shared versions, by package. Default: read from the federation instance (the `shared` of the host's build). Set it to override one.                          |
| `federation` | instance or `() => instance`                       | The federation instance to load through. Default: the one the build plugin created (`getInstance()`), read at first use; if there is none, a new instance named `name`. |
| `name`       | `string`                                           | Name of the instance created when there is none. Default `"host"`.                                                                                                      |

`MiniAppConfig`:

| Field      | What it is                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- |
| `name`     | The mini app's federation name (`name` in its build config).                                                              |
| `manifest` | URL of its `mf-manifest.json` (recommended: the compat check reads it) or of its `remoteEntry.js` (no compat check then). |
| `expose`   | The exposed module to load. Default `"./entry"`.                                                                          |
| `fallback` | Used instead of the host's `fallback` for this mini app.                                                                  |

### The host object

| Member                        | What it does                                                                                                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `register(app \| apps)`       | Registers mini apps. Registering a name again replaces it and drops what was loaded of it.                                                                                                        |
| `update(name, manifest)`      | Points a registered mini app at another manifest (another version). The next `load` or `mount` fetches it. What is mounted now stays until it is unmounted.                                       |
| `get(name)`, `apps()`         | The registered mini apps.                                                                                                                                                                         |
| `load(name)`                  | Checks the shared versions, loads the code and resolves with the entry. A loaded entry is kept until `update` or `register` replaces it; a failed load is not kept, so the next call tries again. |
| `mount(name, target, props?)` | `load`, then the entry's `mount(target, { props, name })`. Resolves with `{ entry, unmount }`. `unmount` is safe to call twice.                                                                   |
| `use(...plugins)`             | Adds plugins; their federation hooks are registered on the instance at once.                                                                                                                      |
| `shared()`                    | The shared versions the compat check compares against.                                                                                                                                            |
| `federation`                  | The federation instance.                                                                                                                                                                          |

When a load fails, the host tries, in order: each plugin's `loadAppError`, the mini app's
`fallback`, the host's `fallback`. The first that gives an entry wins; if none does, the promise
rejects with the `MicroError`.

### Errors

Every error is a `MicroError` with `code`, `app` (the mini app's name) and `cause` (the original
error, when there is one):

| `code`           | When                                                                                                             |
| ---------------- | ---------------------------------------------------------------------------------------------------------------- |
| `NOT_REGISTERED` | `load`, `mount` or `update` named a mini app that was never registered.                                          |
| `LOAD_FAILED`    | The manifest, the remote entry or the exposed module did not load (network, 404, a throw while the module ran).  |
| `INCOMPATIBLE`   | The compat check refused it: a `MicroCompatError`, with `issues`.                                                |
| `INVALID_ENTRY`  | The exposed module is not a mini app entry (no `mount` and no `component`), or the call needs the part it lacks. |
| `MOUNT_FAILED`   | The entry's `mount` threw or rejected.                                                                           |
| `NO_FEDERATION`  | There is no federation instance to load through.                                                                 |

### Solid: `MiniApp`

`@js-stack/micro/solid` renders a mini app's `component` inside the host's own Solid tree, so it
shares the host's owner, context and renderer:

```tsx
import { Errored, Loading } from "solid-js";
import { MiniApp } from "@js-stack/micro/solid";

<Errored fallback={(err) => <p>{String(err())}</p>}>
  <Loading fallback={<p>Loading…</p>}>
    <MiniApp host={host} name={current()} props={{ city: "Hanoi" }} />
  </Loading>
</Errored>;
```

- `name` is reactive: a change loads and shows the other mini app.
- `props` is passed to the component as it is, when it is created: pass getters or signals in it
  for values that change.
- Loading is async: `<Loading>` shows its fallback until the code is in. A load that fails with no
  fallback entry throws to the nearest `<Errored>`.
- It works with any Solid renderer (the DOM, or a TV renderer such as `@solidtv/solid`) as long
  as the renderer package is a shared singleton too: the mini app's JSX must compile for the
  host's renderer.

## Mini app usage

On the docs site: https://vie-stack.github.io/micro/mini-app

A mini app exposes one module, `./entry`, whose default export is its entry:

```tsx
// src/entry.tsx
import { render } from "@solidjs/web";
import { defineMiniApp } from "@js-stack/micro/remote";
import { News } from "./News";

export default defineMiniApp<{ city?: string }>({
  meta: { name: "news", version: "1.4.0", title: "News" },
  // For a Solid host: rendered by MiniApp inside the host's tree.
  component: News,
  // For any host: draw into the target the host gives, return how to undo it.
  mount(target, { props }) {
    return render(() => <News city={props.city} />, target as HTMLElement);
  },
});
```

The entry needs `mount`, `component`, or both:

- `meta`: `name` (required), `version`, `title`, and any field of your own.
- `mount(target, { props, name })`: draws into `target` (a DOM element, a renderer node: whatever
  the host passes) and returns an `unmount` function, or a promise of one.
- `component`: a component of the host's framework.

`defineMiniApp` returns the entry as it is; its job is the type check. It costs about 130 bytes and
pulls in nothing of the host side.

Deploying a mini app:

- Build it with the preset (below) and upload `dist/` to any static host. Give the host the URL of
  `mf-manifest.json`.
- Set Vite's `base` to the absolute URL the files are served from (`https://cdn.example.com/news/1.4.0/`),
  so its chunks load from there and not from the host's origin.
- Serve it with CORS (`Access-Control-Allow-Origin`) when the host runs on another origin; a
  packaged host (a TV or desktop app) is often on `file://` or a custom scheme, so allow that
  origin too.
- One folder per version (`/news/1.4.0/`) lets the host switch versions with `update` and keeps
  old versions available to hosts that still use them.

## Build preset

On the docs site: https://vie-stack.github.io/micro/build-preset

`@js-stack/micro/vite` is `@module-federation/vite` with the js-stack defaults. Use it for the host
and for each mini app:

```js
// vite.config.js of the host
import { defineConfig } from "vite";
import { microFederation } from "@js-stack/micro/vite";

export default defineConfig({
  plugins: [microFederation({ name: "shell" })],
});
```

```js
// vite.config.js of a mini app
export default defineConfig({
  base: "https://cdn.example.com/news/1.4.0/",
  plugins: [microFederation({ name: "news", exposes: { "./entry": "./src/entry.tsx" } })],
});
```

`microFederation(options)` takes every option of `@module-federation/vite` and sets:

- `shared`: each dependency (or peer dependency) of the app's package.json that matches the
  singleton list, as a singleton with `requiredVersion` from package.json (for a `workspace:`
  range, `^` and the installed version). A framework the app does not depend on is not shared.
  Entries you put in `shared` win over these. The list is `DEFAULT_SINGLETONS`, framework
  runtimes only: `solid-js`, `@solidjs/*`, `react`, `react-dom`, `vue`. Change it with
  `singletons`.
- `manifest: true` (emit `mf-manifest.json`), `dts: false`, `filename: "remoteEntry.js"`.
- The scripts the federation plugin emits as plain files (the host's bootstrap) are lowered to
  Vite's `build.target`; Vite does not lower those by itself.

It leaves `build.target` to Vite (its default, or what the config sets) and adds no polyfills,
unless you ask for them:

| Option        | What it does                                                                                                                                                                                                                          | Default                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `preset`      | `"tv"`: the defaults for TVs and old engines (see [Running on TVs and old engines](#running-on-tvs-and-old-engines)); `"webos4"`: for Chrome 53, as plain scripts (see [webOS 4](#webos-4-chrome-53)). The options below win over it. | none                                                                                             |
| `singletons`  | Package names or `@scope/*` patterns to share as singletons. Replaces the whole list.                                                                                                                                                 | `DEFAULT_SINGLETONS` (with a preset: + `TV_SINGLETONS`)                                          |
| `buildTarget` | Vite's `build.target` when the Vite config sets none. `false` leaves Vite's default.                                                                                                                                                  | `false` (with `"tv"`: `"chrome68"`, `TV_TARGET`; with `"webos4"`: `"chrome53"`, `WEBOS4_TARGET`) |
| `polyfills`   | Put `LEGACY_POLYFILLS` first in `index.html`.                                                                                                                                                                                         | `false` (with a preset: `true`; `"webos4"` adds `WEBOS4_POLYFILLS`)                              |
| `classic`     | `vite build` writes plain scripts instead of ES modules: `remoteEntry.js` sets a global, a page loads one script.                                                                                                                     | `false` (with `"webos4"`: `true`)                                                                |
| `split`       | With `classic`, for a mini app: a small `remoteEntry.js` and a plain script for each chunk (see [Several files](#several-files)). `true`, or `{ libraries }`.                                                                         | `false`: one script                                                                              |
| `root`        | The folder of the app's package.json.                                                                                                                                                                                                 | the current directory                                                                            |

`sharedSingletons({ root, singletons, preset })` returns the `shared` config alone, for a config
that calls `federation()` itself.

A React or Vue mini app is built the same way; its entry's `mount` renders into the target:

```tsx
// src/entry.tsx of a React mini app
import { createRoot } from "react-dom/client";
import { defineMiniApp } from "@js-stack/micro/remote";
import { News } from "./News";

export default defineMiniApp<{ city?: string }>({
  meta: { name: "news", version: "1.4.0" },
  mount(target, { props }) {
    const root = createRoot(target as HTMLElement);
    root.render(<News city={props.city} />);
    return () => root.unmount();
  },
});
```

Solid JSX: compile it with your Solid plugin and set `oxc: { jsx: "preserve" }` in the Vite config,
so Vite's own JSX transform stays out (the examples in this repository do this).

## Plugin hooks

On the docs site: https://vie-stack.github.io/micro/plugin-hooks

A `MicroPlugin` is a federation runtime plugin with three more hooks. Pass plugins in `plugins` or
`host.use(plugin)`:

```ts
const logger: MicroPlugin = {
  name: "logger",
  // Host hooks: around a whole mini app load.
  beforeLoadApp(args) {
    console.log("loading", args.name, "from", args.manifest);
  },
  afterLoadApp({ name, entry }) {
    console.log("loaded", name, entry.meta?.version);
  },
  loadAppError({ name, error }) {
    console.warn(name, error.code);
  },
  // Any federation runtime hook, registered on the instance as it is.
  fetch(url) {
    console.log("fetch", url);
  },
};
```

Host hooks:

| Hook            | Runs                                                                        | May return                                                                              |
| --------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `beforeLoadApp` | before each load of a mini app (`{ name, manifest, expose }`)               | the args with another `manifest`: that version is loaded (the remote is re-registered). |
| `afterLoadApp`  | after a load, with the `entry`                                              | nothing                                                                                 |
| `loadAppError`  | after a failed or refused load, with the `MicroError`, before the fallbacks | an entry to use instead (a kept older build). The first plugin that returns one wins.   |

Federation runtime hooks most useful here (every hook of `@module-federation/runtime` works; see
its plugin docs for the full list and their arguments):

| Hook                                | Runs                                           | Use                                                                           |
| ----------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------- |
| `beforeRequest`                     | before a remote module id is resolved          | rewrite the id or the remote                                                  |
| `fetch`                             | for the manifest (any fetch the runtime makes) | return a `Response` from a local cache; verify the manifest before it is used |
| `loadRemoteSnapshot`                | after the manifest is parsed                   | read or change the manifest (the compat check runs here)                      |
| `loadEntry`                         | before the remote entry is loaded              | return the container yourself (from a cache, a verified blob)                 |
| `createScript`                      | for a classic-script remote entry only         | add attributes (`integrity`, `crossorigin`), replace the element              |
| `errorLoadRemote`                   | when a remote fails inside the runtime         | return a module to recover (an older version)                                 |
| `afterLoadEntry`, `afterLoadRemote` | after the entry, after the module              | record success, timing                                                        |

The order of one `host.load(name)`: `beforeLoadApp` → (register the remote) → `beforeRequest` →
`fetch` (manifest) → `loadRemoteSnapshot` (compat check) → `loadEntry` → (the entry's
`import()`) → `onLoad` → `afterLoadApp`. On a failure: `errorLoadRemote` (inside the runtime) →
`loadAppError` → the mini app's `fallback` → the host's `fallback`.

### Hot updates

[`@js-stack/hot-update`](../hot-update/README.md) is built on these hooks: `beforeLoadApp` picks
the stored or built-in version, `fetch` serves the mini app's manifest from verified local bytes,
`loadEntry` imports the remote entry from them, and `createScript`/`createLink` refuse a file of
the release asked for by URL.

Limit to know when you write such a plugin: with the Vite build, remote entries are ES modules.
The runtime loads them with `import()`, so `createScript` never runs for them, and the mini app's
other chunks are imported by the browser's module loader directly, without any federation hook.
A plugin sees and can replace the manifest (`fetch`) and the entry (`loadEntry`), not each chunk.
hot-update verifies every chunk anyway by loading all of them from verified `blob:` URLs (see its
README, "How every chunk is verified").

## Compat rules

On the docs site: https://vie-stack.github.io/micro/compat

When a mini app is loaded from its `mf-manifest.json`, the host compares the manifest's `shared`
list with its own shared versions (`host.shared()`), before any code of the mini app is fetched.
A dependency is an **issue** when all of these hold:

1. The host provides it (it is in the host's `shared`).
2. It is a singleton on either side (the mini app would run on the host's copy).
3. The mini app gives a `requiredVersion`, and the host's version is outside it
   (`^2.1.0` needs at least 2.1.0 and below 3; `~2.0.1`, `>=2 <3`, `2.x`, `a || b` work too).

Not issues: a dependency the host does not provide (the mini app loads its own copy), a
non-singleton on both sides (each side gets a version that fits), a missing or `false`
`requiredVersion`.

With `compat: "error"` (the default) the load fails with a `MicroCompatError`:

```text
Mini app "news" needs newer shared dependencies than this host has:
  - solid-js: needs ^2.1.0, the host has 2.0.5
Update the host app, or build the mini app against the host's versions.
```

Its `issues` lists `{ name, required, host }` for each. The fallbacks run as for any failed load.
`checkShared(host, remote)` and `satisfies(version, range)` are exported for your own checks (in a
deploy script, for example).

A mini app registered with a `remoteEntry.js` URL (no manifest) is not checked.

## Running on TVs and old engines

On the docs site: https://vie-stack.github.io/micro/old-engines

TV apps (webOS, Tizen and similar devices) run on old web engines: **Chromium 68** and newer for
the TVs of recent years. Turn on the TV preset in the host's and every mini app's Vite config:

```js
// vite.config.js of the host
plugins: [microFederation({ name: "shell", preset: "tv" })],
// vite.config.js of a mini app
plugins: [microFederation({ name: "news", preset: "tv", exposes: { "./entry": "./src/entry.tsx" } })],
```

`preset: "tv"` sets:

- `build.target: "chrome68"` (`TV_TARGET`), unless the Vite config sets one, and lowers the
  federation plugin's own scripts to it.
- `LEGACY_POLYFILLS` as the first script of `index.html`: what Solid 2 and the federation runtime
  call and Chromium 68 lacks: `globalThis` (Chromium 71), `queueMicrotask` (71),
  `Array.prototype.flat` and `flatMap` (69), `Object.fromEntries` (73). Each only when missing. A
  mini app runs on the host's page and needs nothing more (its own `index.html` gets them too, for
  running it alone).
- The TV singletons on top of the framework ones: `TV_SINGLETONS`, `@solidtv/solid`,
  `@solidtv/renderer`, `@tv-ui/*`.

Each part can be changed on its own: `buildTarget`, `polyfills` and `singletons` win over the
preset (`microFederation({ name: "shell", preset: "tv", buildTarget: "chrome79" })`), and without
the preset each of them turns its part on alone (`polyfills: true`).

The polyfills' source lives in its own subpath, `@js-stack/micro/polyfills` (`LEGACY_POLYFILLS`, a
string for a classic script). The Vite preset loads it only when the polyfills are on, and an app
that does not import it carries none of it. Import it to put the script on a page another way.

The package itself ships syntax Chromium 68 runs (built with `transform.target: "chrome68"`), with
or without the preset.

What is tested, in this repository's CI (the example host and mini app use `preset: "tv"`):

- `pnpm legacy` parses every built file of the package and of the example host and mini app
  (federation runtime and shared chunks included) as ES2020 without optional chaining and `??`
  (so no top-level await, class fields or logical assignment either), scans them for built-ins
  newer than Chromium 68 beyond the polyfilled ones, and checks that every built `index.html`
  starts with the polyfills.
- `pnpm example:check` runs the built example in headless Chrome (current version): load,
  render, mount, unmount, fallback, shared singletons loaded once, compat refusal.

What is **not** tested: running on a real Chromium 68 or on webOS or Tizen devices. The legacy
check is static: a built-in it does not list, or a call it cannot see in the text, would pass it.
Try a new release on the oldest device you support.

ES module remotes need `<script type="module">` and dynamic `import()`: Chromium 63 and newer. Older
engines need the preset below.

### webOS 4 (Chrome 53)

webOS 4 has no ES modules and no `import()`, and its packaged apps open from `file:`. Build the host and
every mini app with `preset: "webos4"`:

```js
// vite.config.js of a mini app; the host's is the same without `exposes`
base: "./",
plugins: [microFederation({ name: "news", preset: "webos4", exposes: { "./entry": "./src/entry.tsx" } })],
```

It is `preset: "tv"` with these differences:

- `build.target: "chrome53"` (`WEBOS4_TARGET`), so async functions and object spread are lowered too.
- `WEBOS4_POLYFILLS` after `LEGACY_POLYFILLS`: `Object.values`, `Object.entries`,
  `Object.getOwnPropertyDescriptors` (Chrome 54), `padStart` and `padEnd` (57), `Promise.prototype.finally` and
  `Symbol.asyncIterator` (63). What else your own code calls that Chrome 53 lacks is yours to polyfill
  (`Element.append`, `AbortController`, ...).
- `classic: true`: once Vite and the federation plugin have written their ES modules, they are bundled again
  into plain scripts. A mini app's `remoteEntry.js` is one script that sets the global `name`
  (`remoteEntry.type` is `"global"` in `mf-manifest.json`), and its own `index.html` holds its script. A host's
  `index.html` loads one script, and it keeps no `remoteEntry.js` nor manifest when it exposes nothing. Neither
  adds a `modulepreload` link, and the loop of them the federation plugin puts in `remoteEntry.js` is removed, also
  with [`split`](#several-files).

What it costs: nothing is loaded lazily (every `import()` of the app is in the one script, unless you
[split](#several-files) it), and an `import()` of
any other URL rejects, so such a host loads plain script mini apps only. `vite dev` still serves ES modules: use
a current browser there. No source maps are kept.

A host with plain `@js-stack/micro` loads such a mini app by its manifest URL, as any other;
[`@js-stack/hot-update`](../hot-update/README.md#webos-4-plain-scripts) updates it. `pnpm webos4:check` builds the example this
way and runs it from `file:`, and `test/classic.test.ts` runs both outputs where `import()` rejects.

#### Several files

On the docs site: https://vie-stack.github.io/micro/old-engines#split

`split: true` keeps the chunks of a mini app as files of their own, each a plain script:

```js
plugins: [
  microFederation({ name: "news", preset: "webos4", split: true, exposes: { "./entry": "./src/entry.tsx" } }),
],
```

- **`remoteEntry.js` is small** (about 30 KB, 9 KB gzip) and only starts the rest. An `import()` in your code
  loads its file when it is called, not at the start.
- **Libraries are apart from your code:** what `node_modules` holds is in `assets/libs-<hash>.js`, and what only
  lazy parts use of it in `assets/libs-lazy-<hash>.js`. An update of your own code leaves both files as they are, so
  a TV with hot updates does not download them again. They do change when your code starts to use another export
  of a library: unused exports are left out. `split: { libraries: ["/src/vendor/", /\/packages\/ui\//] }` adds code that is
  not in `node_modules`: a part of its path, or a pattern.
- **File names have the hash of what is in them**, and files name each other without it: a change in one file
  changes no other but `remoteEntry.js`.
- **Choose other files** with Vite's `build.rolldownOptions.output.codeSplitting.groups`, which go before the
  libraries'. Aim for 20 files or fewer; the build warns above that. A few of them are the federation plugin's, and
  the copies of shared packages (Solid) that run only when the host has none.
- **A plugin that lowers the output** (Babel, for syntax an old engine runs slowly) works with it and needs no code of
  yours. It may change the chunks or the written scripts, up to `writeBundle`: helpers it adds around a script are moved
  into the script's own call, and the file is named by what is in it then. A plugin that asks for one classic script
  (`output.format: "iife"`) fails the build: turn that part of it off, the scripts are made here.
- **A lazy part that does not load, or throws, rejects its `import()`** with an error that names the file. Show it;
  the next `import()` asks again.
- No `eval`, and no global but `name`: a page needs no `'unsafe-eval'`, and two versions do not mix.
- The host needs nothing: the loader is in `remoteEntry.js`. One host runs mini apps of either kind.

In a desktop Chromium 53, a stored mini app of 1.4 MB, 0.55 MB of it lazy, showed its first screen after 1296 ms in
several files and 1464 ms in one script; compiling took 46 ms in place of 125 ms (medians of 11 starts). A mini app
with little lazy code gains little: measure yours.

## Limits

On the docs site: https://vie-stack.github.io/micro/limits

- **Code is never unloaded.** `update` loads the new version's modules next to the old ones; the
  old ones stay in memory until the page reloads. Switching versions often in one session grows
  memory.
- **Singletons cannot be upgraded at runtime.** The host's copy of `solid-js` (and every shared
  singleton) is the one all mini apps use. A mini app that needs a newer one waits for a host
  (store) update; the compat check makes that explicit.
- **One host per page.** The federation instance is global to the page.
- **Versions.** Tested with `@module-federation/runtime` 2.9.7 and `@module-federation/vite`
  1.26.0 (pinned in package.json). The preset works around one issue of that plugin version: it
  shares a built-in list of Solid 1 subpaths of `solid-js` in dev (`solid-js/web`, `/store`,
  `/jsx-dev-runtime`, ...), which Solid 2 does not have; the preset sets an explicit `shareKey` on
  each singleton, which turns that list off.
- **CORS.** The host fetches each mini app's manifest and modules across origins.
- **No manifest, no compat check.** A `remoteEntry.js` URL skips it.
- **Hooks do not see every chunk** of an ES module remote (see [Plugin hooks](#plugin-hooks));
  `@js-stack/hot-update` works around it.

## License

Dual licensed: [AGPL-3.0-only](LICENSE) for everyone, or a commercial license for those who cannot
meet the AGPL-3.0's terms (for example in a closed-source app or service). See
[COMMERCIAL-LICENSE.md](https://github.com/vie-stack/stack/blob/main/COMMERCIAL-LICENSE.md).
