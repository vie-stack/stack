# @js-stack/hot-update

**Docs: https://vie-stack.github.io/hot-update/** (English) and
https://vie-stack.github.io/vi/hot-update/ (Vietnamese): this README in long form, one page
per topic, with diagrams.

Updates the **web part** of a TV app (its JavaScript, CSS and assets) without a store release. It is
a plugin of the [`@js-stack/micro`](../micro/README.md) host: each mini app (a Module Federation
remote) can get new versions from a static CDN, while the shell that the store installed stays the
same.

The desktop and phone apps that `tvs` builds (Tauri 2: macOS, Windows, Linux, Android, iOS) get
the **whole web bundle** updated instead, with `@js-stack/hot-update/tauri` and its Tauri plugin:
see [Desktop and phone apps](#desktop-and-phone-apps).

What it does:

- **Offline first.** The store package ships a full **built-in copy** of each mini app. A new
  version is downloaded in the background, verified, kept in IndexedDB, and runs from the **next
  launch** (or at once with `applyNow()`). With no network, or a broken CDN, the app starts on the
  stored or built-in version.
- **Signed releases.** A release is a manifest (version, channel, minimum shell version, shared
  dependencies, every file with its SHA-256 and size) signed with ECDSA P-256. The app holds the
  public keys; the private key stays with the release job.
- **Every chunk verified.** Not only the remote entry: every JavaScript module, CSS file and asset
  of the mini app runs from bytes whose hash was checked against the signed manifest (see
  [How every chunk is verified](#how-every-chunk-is-verified)).
- **Rollback.** A new version must call `markReady()` within a time limit. If it does not, or
  after 2 launches in a row without it, the next launch goes back to the last good version, else
  to the built-in one, and that version is never taken again.
- **Compat.** A release that needs a newer shell, or newer shared singletons than the shell has,
  is not downloaded: the app reports "needs a store update" and keeps its version.
- **Channels, staged rollout, kill switch**, all in the signed manifest.
- **A CLI** (`hot-update`) that builds, signs and checks releases into a folder you upload to any
  static host, and prints the CSP the store package needs.

What it does **not** update: the native shell (the store package's own code: the host page, its
federation runtime and shared singletons such as `solid-js`), the app's config (Tizen
`config.xml`, webOS `appinfo.json`, the Android manifest), its CSP and its permissions. Those
change only with a store update. Plan the shell's CSP and the CDN origin up front (see
[Platforms](#platforms)).

Each optional part is its own subpath, so an app pays only for what it imports:

| Import                               | For                                               | Size (min+gzip)                                   |
| ------------------------------------ | ------------------------------------------------- | ------------------------------------------------- |
| `@js-stack/hot-update`               | the shell (host)                                  | about 7.2 KB on top of the `@js-stack/micro` host |
| `@js-stack/hot-update/js-crypto`     | engines or pages without `crypto.subtle`          | about 2.4 KB more                                 |
| `@js-stack/hot-update/at-start`      | an update that runs in the launch that finds it   | about 0.5 KB more                                 |
| `@js-stack/hot-update/script`        | mini apps built as plain scripts (webOS 4)        | about 0.3 KB more                                 |
| `@js-stack/hot-update/cached-script` | the same, their compiled code kept by the engine  | about 1 KB more                                   |
| `@js-stack/hot-update/builtin`       | going back to the built-in version                | about 0.1 KB more                                 |
| `@js-stack/hot-update/local-storage` | mini apps where IndexedDB has no room (webOS 4)   | about 1.9 KB more                                 |
| `@js-stack/hot-update/tauri`         | a desktop or phone app's whole web bundle         | about 4.5 KB, alone (no micro host)               |
| `@js-stack/hot-update/app-indexeddb` | IndexedDB when the app data folder cannot be used | about 5.6 KB more                                 |
| `@js-stack/hot-update/node`          | release scripts and the `hot-update` CLI (Node)   | not shipped to the browser                        |

`pnpm size` in this repository measures the numbers above.

## Install

```bash
pnpm add @js-stack/hot-update @js-stack/micro
```

The `hot-update` CLI comes with the package (`pnpm exec hot-update --help`).

## How it fits together

On the docs site: https://vie-stack.github.io/hot-update/how-it-works

```text
 store package (installed by the TV's store)          static CDN (any host, CORS on)
 +-------------------------------------------+        +------------------------------------+
 | index.html, shell code (host + hot-update)|        | news/production.json  (signed)     |
 | builtin/news/builtin.json + files/        | <----- | news/beta.json        (signed)     |
 |   (the built-in copy, 1.0.0)              |  fetch | news/files/<sha256>.js|.css|.png ...|
 | config: CSP allows blob: and the CDN      |        | news/versions/<version>.json       |
 +-------------------------------------------+        +------------------------------------+
            |                                                        ^
            | IndexedDB: stored versions, files by SHA-256           | hot-update build / publish
            v                                                        |   (CI, with the private key)
 launch:  1. choose: pending -> active, roll back a failed one, else built-in
          2. load the chosen version's files, check SHA-256 (and the signature) again
          3. make blob: modules from them, the federation runtime imports the entry
 later:   4. fetch <channel>.json, verify, check rollout / kill switch / compat
          5. download missing files, verify each, store; "ready" for the next launch
          6. the mini app calls markReady() -> it becomes the last good version
```

## Usage

### The shell

On the docs site: https://vie-stack.github.io/hot-update/shell

```ts
import { createMicroHost } from "@js-stack/micro";
import { createHotUpdate, webCrypto } from "@js-stack/hot-update";
import { jsCrypto } from "@js-stack/hot-update/js-crypto";

const updates = createHotUpdate({
  app: "news", // the mini app's federation name
  url: "https://cdn.example.com/news/", // its release folder on the CDN
  channel: "production",
  builtin: "./builtin/news/", // its built-in copy in the store package
  publicKeys: { "2026-01": { kty: "EC", crv: "P-256", x: "…", y: "…" } },
  shellVersion: "1.4.0", // this store package's version
  shared: () => host.shared(), // the shell's shared singletons, for the compat check
  crypto: webCrypto() || jsCrypto, // only if some of your engines lack crypto.subtle
  onStatus: (status) => console.log("update:", status.state),
});

const host = createMicroHost({
  // The manifest URL is chosen by hot-update: any placeholder works here.
  apps: [{ name: "news", manifest: "hot-update:news" }],
  plugins: [updates.plugin],
});

const news = await host.mount("news", document.getElementById("slot"), {
  // The mini app calls this once it works (its first screen is drawn, its data loaded).
  onReady: () => updates.markReady(),
});
```

`markReady()` is the app's statement that the version works: call it when the mini app has drawn
its first real screen, from the shell (after `mount` and a first render) or from the mini app
through a prop as above. A version that never calls it is rolled back.

Apply a downloaded version at a calm moment instead of the next launch:

```ts
if (updates.status().state === "ready" && userIsOnTheHomeScreen) await updates.applyNow(); // reloads
```

### An update during the start

On the docs site: https://vie-stack.github.io/hot-update/launch#at-start

`createHotUpdate` never makes the user wait: a new version runs from the next launch. To run it in the launch that
finds it, use `createHotUpdateAtStart`, with a time limit:

```ts
import { createHotUpdateAtStart } from "@js-stack/hot-update/at-start";

const updates = createHotUpdateAtStart({
  // ...the options of createHotUpdate, but checkOnStart
  startTimeout: 5000, // how long the start may wait for an update
  onStatus(status) {
    if (status.state === "downloading") splash.progress(status.done / status.total);
  },
});
```

`start()`, which the plugin calls at the mini app's first load, then waits for the check. A version that is stored in
time runs in this launch, **with no reload**, before any code of the mini app ran. Else the version the device
has runs, and an update still on its way is kept for the next launch. The kill switch and a rollback on the channel
act in this launch too.

| Option         | Default | What it does                                                                                                                                    |
| -------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `startTimeout` | `5000`  | Milliseconds `start()` waits, from its call, for the manifest and the new version's files.                                                      |
| `checkTimeout` | `1500`  | Milliseconds of it the manifest has. When it is late (a slow or missing network) the mini app starts at once; only a download makes it wait on. |

- **Status:** `checking`, `downloading`, then `applying` and `up-to-date` when it runs in this launch, or `ready` when it
  came too late.
- **`launch().atStart`** says how it ended: `"applied"`, `"no-update"`, `"late"` (a limit passed) or `"failed"` (the
  check failed: `status().error` says why).
- **The checks and the rollback are the same.** The version is on trial until `markReady()`. `readyTimeout` counts
  after the wait: `startTimeout` is added to it when no new version was applied.
- An app closed while it waits does not count as a failed start of the version it has.
- Show something from the first moment (a splash screen): the mini app is not there yet. `start()` runs `shared`, so
  call it after `createMicroHost`.

### The mini app's build

On the docs site: https://vie-stack.github.io/hot-update/mini-app-build

Build the mini app with the micro preset as usual, with three settings that let every file be
loaded from verified bytes:

```js
// vite.config.js of the mini app, for releases
export default defineConfig({
  base: "./", // relative URLs: resolved against each module, which hot-update rewrites
  build: {
    modulePreload: false, // no <link rel="modulepreload"> to URLs outside the verified modules
    cssCodeSplit: false, // one CSS file, loaded by the remote entry through new URL(…, import.meta.url)
  },
  plugins: [microFederation({ name: "news", preset: "tv", exposes: { "./entry": "./src/entry.tsx" } })],
});
```

The remote entry is an ES module (the preset's default), or plain scripts for engines without
`import()` (see [webOS 4](#webos-4-plain-scripts)). The CLI refuses a build it cannot
verify (a static import cycle between chunks, an import of a URL outside the release, a bare
specifier) and says why.

### webOS 4: plain scripts

On the docs site: https://vie-stack.github.io/hot-update/old-engines#webos-4

webOS 4 is Chrome 53: no ES modules and no `import()`, and a packaged app there runs from `file:`. Build the
host and every mini app with `preset: "webos4"`, which writes plain scripts, and opt in to two parts:

```js
// vite.config.js of the mini app; the host's is the same without `exposes`
export default defineConfig({
  base: "./",
  plugins: [microFederation({ name: "news", preset: "webos4", exposes: { "./entry": "./src/entry.tsx" } })],
});
```

```ts
import { scriptRemotes } from "@js-stack/hot-update/script";
import { localStorageFallback } from "@js-stack/hot-update/local-storage";

const updates = createHotUpdate({
  // ...as above
  moduleEnv: scriptRemotes(),
  store: localStorageFallback({ name: "com.example.tv" }),
});
```

- **The CLI needs no option.** `hot-update build` reads the type of the remote entry from `mf-manifest.json`
  (`"global"`, `"var"`, `"window"` or `"self"`) and records it in the signed manifest: `remoteType: "script"`
  and `globalName`, the global the script sets. A SystemJS remote is refused: Vite does not build one.
- **The checks are the same.** The signature of the manifest, then the size and SHA-256 of every file, and only
  then a script tag runs the remote entry, from a `blob:` URL of the checked bytes. The page's CSP needs
  `script-src blob:`, as for ES modules.
- **The remote is one script, or several** with [`split: true`](../micro/README.md#several-files) of
  `@js-stack/micro/vite`. Every file is in the signed manifest, stored before the version is used, and checked
  before any code runs; a lazy part runs from its checked bytes, with no network. An update downloads only the
  files that changed, so not the libraries when only your code did. `scriptRemotes()` runs both kinds, and an app
  goes from one to the other by an update.
- **What the CLI refuses:** a `.js` file the remote entry does not list, a listed one that is missing or was not
  written by `split`, a link to a file the release does not have, and an `import()` left in a script, which would load
  code by URL, unverified.
- **A lazy part that throws** rejects its `import()`: the app shows it. The version is not marked bad for it. One that
  throws while the mini app loads counts as a load that failed, as in one script.
- **Give each kind of app a release folder of its own.** The manifest of a script release has a `format` of its
  own: an app without `scriptRemotes()` refuses it, and one with it refuses an ES module release
  (`BAD_MANIFEST`), before a file is downloaded. The version that runs stays.
- **`localStorageFallback()`** keeps versions in the database of `indexedDbStore()` until a write fails there (a
  packaged app on webOS 4 refuses writes over a size that changes from run to run) or gets no answer within
  `storageTimeout` (2 s; five times that for a file). It then goes on in localStorage, for good: the versions in
  use are copied and read back before IndexedDB is emptied, so the running one is not lost. **localStorage takes
  8 MB of files in all**, the running version and the next one at 4 MB each; an update with no room is refused
  (`STORE_FAILED`). When IndexedDB answers no read, that launch runs the built-in copy and stores nothing; from the
  third such launch in a row localStorage is used. Its options: `name`, `indexedDB`, `localStorage` (`null` for
  none), `storageTimeout`.
- **Give each app its own `name`:** packaged apps on webOS 4 share one storage.
- The signature check uses `crypto.subtle`, which Chrome 53 has in `file:` pages. Where a page has none, pass
  `crypto: webCrypto() || jsCrypto` ([Signatures and hashes](#signatures-and-hashes)).

#### Compiled code kept between launches

On the docs site: https://vie-stack.github.io/hot-update/old-engines#cached-scripts

Chromium stores the compiled code of a script beside its entry in the HTTP cache. A script from a `blob:` or
`file:` URL, `eval` or a script's own text has no such entry, so it is compiled at every launch.
`cachedScripts()` runs the remote entry from its URL on the CDN instead, out of the HTTP cache:

```ts
import { cachedScripts } from "@js-stack/hot-update/cached-script";

const url = "https://cdn.example.com/news/";
const updates = createHotUpdate({
  // ...as above, without `moduleEnv: scriptRemotes()`
  url,
  ...cachedScripts({ url }), // moduleEnv and read
});
```

In a desktop Chromium 53, with a remote entry of 1.27 MB, compiling it took 127 ms at each launch from `blob:`, and
10 ms from the third launch on with `cachedScripts()` (medians of 9 launches). The first screen came after 1406 ms
in place of 1456 ms: the rest of a launch does not change, so measure yours.

- **The checks stay.** The signature, and the stored copy of every file, are checked as before. The script tag has
  the signed SHA-256 as its `integrity`: the engine runs those bytes or none.
- **It needs no network at a launch.** The download puts the file in the HTTP cache. When the engine dropped it
  (or has other bytes, or the script does not come within `timeout`), the stored copy runs in that launch, and the
  file is put in the cache again `warmAfter` later. The built-in copy gains too when its version is on the CDN.
- **The CDN** must serve `files/` with `Access-Control-Allow-Origin` and a `max-age` of a day or more
  (`Cache-Control: public, max-age=31536000, immutable`). With less, the stored copy runs.
- **The CSP** needs the CDN in `script-src`: `hot-update csp --cdn <origin> --cached-scripts`.
- **It is for one script.** Of a mini app built with `split`, only the small `remoteEntry.js` runs from its URL, and the
  other files are compiled at every launch. Choose `split` when much of the app is lazy, `cachedScripts()` when
  little is and your TVs keep an HTTP cache.
- **Build the mini app with this version of `@js-stack/micro` or newer.** An older build has its files' addresses
  written into the script at launch, so it runs from the stored copy.
- The engine stores the compiled code at the second launch of a version, when it comes within three days of the
  first, and uses it from the next one on.

| Option      | Default    | What it does                                                                        |
| ----------- | ---------- | ----------------------------------------------------------------------------------- |
| `url`       | (required) | The release folder on the CDN: the `url` of `createHotUpdate`.                      |
| `filesDir`  | `"files"`  | The name of its folder of files: the `filesDir` of `createHotUpdate`.               |
| `timeout`   | `500`      | Milliseconds the script has to come from the HTTP cache; then the stored copy runs. |
| `warmAfter` | `10000`    | Milliseconds after a stored copy ran at which its file is put in the HTTP cache.    |

### A release

On the docs site: https://vie-stack.github.io/hot-update/releases

```bash
# Once: a key pair (keep the private key out of git; give it to CI as a secret).
pnpm exec hot-update keygen --out ~/keys --key-id 2026-01

# Each release, in CI: build the mini app, then build, sign and publish it on a channel.
vite build
HOT_UPDATE_PRIVATE_KEY="$(cat ~/keys/2026-01.private.pem)" HOT_UPDATE_KEY_ID=2026-01 \
  pnpm exec hot-update build --dir dist --out release/news --version 1.5.0 --channel beta
pnpm exec hot-update verify --out release/news --channel beta --public-key ~/keys/2026-01.public.json
# Upload release/news/ to the CDN (keep the files already there).

# Later: promote to production for 10% of devices, then everyone.
pnpm exec hot-update publish --out release/news --channel production --version 1.5.0 --rollout 10
pnpm exec hot-update publish --out release/news --channel production --version 1.5.0
```

The **built-in copy** is a release folder too, published on the channel `builtin` and shipped in
the store package (for example in Vite's `public/builtin/news/`):

```bash
pnpm exec hot-update build --dir dist --out public/builtin/news --version 1.4.0 --channel builtin
```

## `createHotUpdate(options)`

| Option            | Type                                   | What it does                                                                                                                                                                                                              |
| ----------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app`             | `string`                               | The mini app's federation name, as registered in the host. Required.                                                                                                                                                      |
| `url`             | `string`                               | Its release folder on the CDN: `<url><channel>.json` and `<url>files/…`. Required.                                                                                                                                        |
| `builtin`         | `string`                               | Its built-in release folder in the store package (relative to the page or absolute): `<builtin>builtin.json` and `<builtin>files/…`. Required.                                                                            |
| `filesDir`        | `string`                               | The name of the folder of files in both: the `--files-dir` of the CLI. One plain folder name. Default `"files"`.                                                                                                          |
| `publicKeys`      | `Record<string, PublicKeyJwk>`         | The keys releases may be signed with, by key id. Two during a [key rotation](#keys). Required.                                                                                                                            |
| `shellVersion`    | `string`                               | This store package's version, compared with a release's `minShell` (semver). Required.                                                                                                                                    |
| `channel`         | `string`                               | The channel to follow. Default `"production"`.                                                                                                                                                                            |
| `shared`          | record or `() => record`               | The shell's shared dependencies (`() => host.shared()`), for the compat check. Default: none (only `minShell` is checked).                                                                                                |
| `deviceId`        | `string` or `() => string \| Promise`  | The id staged rollouts hash. Default: a random id made once and stored.                                                                                                                                                   |
| `readyTimeout`    | `number`                               | Milliseconds a stored version has to call `markReady()`; if it does not, the next launch rolls back. Default `30000`; `0` turns the timer off.                                                                            |
| `maxFailedStarts` | `number`                               | Launches in a row without `markReady()` after which a stored version is rolled back. Default `2`.                                                                                                                         |
| `checkOnStart`    | `boolean \| number`                    | Check for an update right after `start()` (`true`), that many milliseconds after it, or only when you call `check()` (`false`). Default `true`.                                                                           |
| `crypto`          | `HotCrypto`                            | SHA-256 and signature checks. Default `webCrypto()` (the engine's `crypto.subtle`); `jsCrypto` from `@js-stack/hot-update/js-crypto` without it.                                                                          |
| `store`           | `HotStore`                             | Where versions are kept. Default `indexedDbStore()` (database `js-stack-hot-update`); `localStorageFallback()` of `@js-stack/hot-update/local-storage` where it has no room.                                              |
| `read`            | `(url, fresh?) => Promise<Uint8Array>` | Reads a URL. Default `readUrl`: `fetch` (`cache: "no-store"`), or `XMLHttpRequest` for `file:` URLs (packaged apps). With `fresh` no cache may answer: `readUrl` adds a query to the URL. One of your own must do so too. |
| `verifyOnLaunch`  | `boolean`                              | Hash every stored file again at each launch before it runs (catches a corrupted store). Default `true`.                                                                                                                   |
| `reload`          | `() => void`                           | How `applyNow()` restarts the app. Default `location.reload()`.                                                                                                                                                           |
| `onStatus`        | `(status: HotUpdateStatus) => void`    | Called at every status change.                                                                                                                                                                                            |
| `moduleEnv`       | `ModuleEnv`                            | How a release runs from verified bytes. Default `blob:` URLs and `import()`; `scriptRemotes()` of `@js-stack/hot-update/script` for plain scripts.                                                                        |

### The `HotUpdate` object

| Member         | What it does                                                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `plugin`       | The micro host plugin. Pass it in `plugins`.                                                                                                                 |
| `start()`      | Chooses the version of this launch and starts the update check. Runs once (the plugin calls it at the mini app's first load); resolves with the `Launch`.    |
| `check()`      | Fetches the channel's manifest, checks it, downloads a new version. Resolves with the resulting status. One check runs at a time.                            |
| `markReady()`  | The running version works: it becomes the last good version, its failed-start count is reset, and versions and files nothing points at any more are deleted. |
| `applyNow()`   | When a downloaded version is waiting, reloads the app (it runs at once) and resolves `true`; else resolves `false`.                                          |
| `status()`     | The current `HotUpdateStatus`.                                                                                                                               |
| `edit(change)` | Changes what is kept of the mini app, once no check is running. For parts that build on it, as `goBackToBuiltin` does.                                       |
| `launch()`     | What runs in this launch: `{ version, source: "builtin" \| "stored", rolledBack?: { from, to, reason }, applied?, atStart? }`.                               |

### Statuses

On the docs site: https://vie-stack.github.io/hot-update/statuses

`onStatus` and `status()` give `{ state, ... }`:

| `state`              | Meaning                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| `idle`               | No check yet.                                                                                                 |
| `checking`           | Fetching the channel's manifest.                                                                              |
| `downloading`        | Fetching files: `version`, `done` and `total` bytes.                                                          |
| `ready`              | `version` is stored and runs at the next launch (or at `applyNow()`).                                         |
| `applying`           | `version` is stored and runs in this launch ([`createHotUpdateAtStart`](#an-update-during-the-start) only).   |
| `up-to-date`         | The channel's `version` runs already.                                                                         |
| `needs-store-update` | The channel's `version` needs a newer shell (`reason.minShell`) or newer shared singletons (`reason.issues`). |
| `not-in-rollout`     | The device is outside the release's rollout percent.                                                          |
| `rejected`           | The channel's `version` failed to start on this device before: it is not taken again.                         |
| `killed`             | The kill switch is on: the built-in version runs from the next launch.                                        |
| `not-ready`          | The running stored `version` missed its `readyTimeout`: the next launch rolls back.                           |
| `error`              | The check failed (`error` is a `HotUpdateError`); nothing changed.                                            |

### Errors

`HotUpdateError` has a `code`, the `app` and the `cause`:

| Code              | When                                                                                                                                                                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BAD_MANIFEST`    | The manifest is not JSON, has another `format` (also: a plain script release in an app without `scriptRemotes()`, or the other way round), misses a field, has an unsafe path, or is for another app or channel.                                    |
| `BAD_SIGNATURE`   | The signature does not match, or its key id is not in `publicKeys`.                                                                                                                                                                                 |
| `STALE`           | The manifest's `seq` is lower than one the device accepted on that channel (an old manifest served again).                                                                                                                                          |
| `BAD_FILE`        | A file's size or SHA-256 differs from the manifest (on download, or at launch with `verifyOnLaunch`).                                                                                                                                               |
| `DOWNLOAD_FAILED` | The manifest or a file did not load (offline, HTTP error, CORS).                                                                                                                                                                                    |
| `NO_CRYPTO`       | No `crypto.subtle` and no `crypto` option. Updates are off; the built-in copy runs, its signature not checked.                                                                                                                                      |
| `STORE_FAILED`    | IndexedDB failed (missing, full, broken). Updates are off; the built-in copy runs. When only the running version cannot be read, that is for this launch. In `./app-indexeddb`: a bundle could not be kept (over 4 MB in localStorage, or no room). |
| `LOAD_FAILED`     | A stored version could not be made into modules, or its code threw while it loaded. It is marked bad; the built-in copy runs in the same launch.                                                                                                    |
| `UNVERIFIED_LOAD` | The federation runtime asked for a file of the release by URL (a script or a link) instead of from its verified bytes.                                                                                                                              |

When the mini app itself fails to load, the host's usual `MicroError` handling applies
(`LOAD_FAILED`, the fallbacks of `@js-stack/micro`).

## Choosing the version at launch

On the docs site: https://vie-stack.github.io/hot-update/launch

At each launch, before the mini app loads (`decideLaunch`, exported and pure):

1. **A stored version that is not newer than the built-in one is dropped**, with its files: a store
   update brought the newer copy. It needs no network. Versions are compared as numbers (`3` over
   `2.1.0`, a pre-release under its release); two that are not numbers (a commit's hash) have no
   order, so only the same one is dropped.
2. **Kill switch on** (seen in the last manifest): the built-in version.
3. **A pending version** (downloaded in an earlier launch) becomes the active one, with 0 failed
   starts.
4. **The active version failed**: it missed its `readyTimeout` in the last launch, or was launched
   `maxFailedStarts` times (2) in a row without `markReady()` (the app crashed, hung or was
   closed before it worked). It is marked bad, and the last good version runs if it is still
   stored, else the built-in one.
5. The launch of a stored version is counted until `markReady()`.

At load, the stored version's manifest signature and every file's SHA-256 are checked again; if
that fails (a changed or damaged copy), the version is marked bad and the built-in copy runs in the same
launch. The same when its code throws while it loads: when the remote entry runs, in its `init()`, or
when the `./entry` module does. `launch()` then gives the built-in version with `rolledBack.reason:
"load-failed"` (what `start()` gave is from before), and no reload is needed. A version that loads and
fails later (it never shows its first screen) is what `markReady()` is for.

A store that does not give the version (IndexedDB does not answer, a file is missing) says nothing about the
version. The built-in copy runs in that launch only (`rolledBack.reason: "store-failed"`), the version is not
marked bad, and the next launch tries it again. After 3 such launches in a row it is dropped, and the next
check downloads it again.

A version marked bad is never activated or downloaded again on that device. Publish a fixed
build under a new version.

### Going back to the built-in version

When your server says that there is no update any more, go back to the version in the store package:

```ts
import { goBackToBuiltin } from "@js-stack/hot-update/builtin";

if (!(await goBackToBuiltin(updates))) location.reload(); // or leave it to the next launch
```

It waits for a running check, forgets the stored versions of this mini app and deletes the files only they
use; other mini apps keep theirs. It resolves `true` when the built-in version is what runs in this launch:
it runs already, or nothing was loaded yet (call it before the mini app loads, and no reload is needed). It
resolves `false` when a stored version runs now: it goes on from memory, and the built-in one runs from the
next launch or after a reload. The versions are not marked bad, so a later check takes what the channel names:
stop checking (`checkOnStart: false`), or publish the built-in version on the channel.

## Channels, rollout and kill switch

On the docs site: https://vie-stack.github.io/hot-update/channels

Each channel is one signed file, `<url><channel>.json`. Its payload is the release plus:

| Field        | Meaning                                                                                                                                             |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `channel`    | The channel it is for. A device refuses a manifest of another channel (it cannot be copied from `beta.json` to `production.json`).                  |
| `seq`        | Grows with each publish (the CLI uses the time in ms). A device refuses one lower than it saw: an old signed manifest cannot be replayed.           |
| `rollout`    | Percent of devices (0 to 100, two decimals). A device's bucket is a hash of its id, the app and the version: raising the percent only adds devices. |
| `killSwitch` | `true`: devices stop updating and run the built-in version from their next launch, until a manifest without it is published.                        |

A device follows one channel (`channel` option): let your app pick it (a settings screen, a
list of beta device ids). Pointing a channel at the built-in version's number sends devices back to
the built-in copy without the kill switch. So does an older version than the built-in one: a device never
goes below the version in its store package.

## Compat: what needs a store update

Before downloading, a release is checked against the shell:

- `minShell` (the CLI's `--min-shell`): the shell's `shellVersion` must be at least this.
- `shared`: the shared dependencies the mini app was built against (from its `mf-manifest.json`),
  checked with the rules of `@js-stack/micro` (`checkShared`): a singleton the shell provides must
  be in the mini app's `requiredVersion`.

When either fails, the status is `needs-store-update` with the reason, nothing is downloaded,
and the current version stays. The micro host's own compat check still runs at load.

## How every chunk is verified

On the docs site: https://vie-stack.github.io/hot-update/verification

A Vite build of a mini app is many ES modules: the remote entry imports chunks, which import more
chunks, statically and with `import()`. The federation runtime has hooks for the manifest
(`fetch`) and the remote entry (`loadEntry`), and `createScript`/`createLink` for classic scripts
and links. But the browser imports the remote entry's chunks itself: **no federation hook sees
them**. A plugin that only checked the entry would let every other chunk load unverified from the
network. (Import maps or a service worker could redirect them, but import maps need Chromium 89
and service workers are not an option on these TVs: see [Storage](#storage).)

So hot-update does not let the browser fetch any file of the release:

1. **At build time** the CLI parses every JavaScript file (with acorn, not a text scan) and every
   CSS file, and records where each one points at another file of the release: static imports,
   `import("…")` with a constant specifier, `new URL("…", import.meta.url)`, other uses of
   `import.meta`, CSS `url()`. These **links** (kind, offsets, target) are part of the signed
   manifest. It refuses a release it cannot load this way (see below).
2. **At launch** hot-update has the bytes of every file, each checked against its SHA-256 in the
   signed manifest. It makes a `blob:` URL for each file, leaves first: each link is replaced in
   the text before the `blob:` URL is made: a static import gets the target's `blob:` URL, a
   dynamic import or `new URL(…, import.meta.url)` gets a call that looks the target's `blob:` URL
   up when it runs, a CSS `url()` gets the image's or font's `blob:` URL.
3. **The federation runtime** gets the mini app's `mf-manifest.json` from the plugin's `fetch`
   hook (from the verified bytes, with its `publicPath` set to a virtual URL on the `.invalid`
   domain), and the remote entry from the plugin's `loadEntry` hook: `import()` of its `blob:`
   URL. Every module it reaches is another verified `blob:`.
4. **Fail closed.** A URL the CLI could not rewrite resolves against the virtual `.invalid` base
   (or against a `blob:` URL, which cannot be a base): it fails to load instead of fetching an
   unverified copy. `createScript` and `createLink` refuse a URL of the release
   (`UNVERIFIED_LOAD`).

What each hook covers:

| What is loaded                           | Through                                     | Verified by                                         |
| ---------------------------------------- | ------------------------------------------- | --------------------------------------------------- |
| the mini app's `mf-manifest.json`        | federation `fetch` hook                     | served from the verified bytes                      |
| `remoteEntry.js`                         | federation `loadEntry` hook                 | `import()` of its verified `blob:`                  |
| chunks imported by other chunks          | no hook: the browser's module loader        | rewritten to verified `blob:` URLs (links)          |
| CSS of an expose, assets by `new URL(…)` | no hook                                     | rewritten (links)                                   |
| a plain script `remoteEntry.js`          | federation `loadEntry` hook                 | a script tag with its verified `blob:` (`./script`) |
| the other files of a `split` remote      | no hook: the loader in its `remoteEntry.js` | a script tag with its verified `blob:`              |
| a script or a preload by URL             | `createScript`, `createLink`                | refused (`UNVERIFIED_LOAD`)                         |

What a release must be (the CLI checks all of it):

- An ES module remote entry (`remoteEntry.type: "module"`, the preset's default), or one plain script
  that sets a global, with no other `.js` file but those of `split` and no `import()` ([webOS 4](#webos-4-plain-scripts)).
- **No static import cycle between chunks**: a module's `blob:` URL is made after the URLs of
  what it imports. Rolldown rarely makes one; if the CLI reports one, change the chunking
  (`build.rollupOptions.output.manualChunks` or `advancedChunks`). Dynamic imports may form
  cycles.
- No static or constant dynamic import of a URL outside the release, and no bare specifier.
- `base: "./"`, `build.modulePreload: false`, `build.cssCodeSplit: false` (see above). With an
  absolute `base` the CLI warns: imports under it are rewritten, but preload URLs Vite computes at
  run time would point at the network.

An `import()` with a computed specifier is left as it is (the federation runtime has some, for
other remotes); it cannot reach a file of the release unverified, for the reason in step 4. The CLI
lists them as warnings.

### A damaged answer in a cache

A CDN may once answer a file with damaged bytes and let it be kept for a year. A file that is refused, or does
not come, is therefore asked for once more with a query on its URL (`?fresh=<random>`), which no cache has seen.
A good file is asked for once, by its own URL. Chromium before 64 has no `cache` option for `fetch`, so there the
channel is asked for with such a query at every check: an old copy cannot hide a new version. The CDN must
answer a URL with a query it does not know as it answers the URL without it.

## Signatures and hashes

On the docs site: https://vie-stack.github.io/hot-update/signatures

- Releases are signed with **ECDSA P-256 / SHA-256**: the signature is `r` and `s` (64 bytes,
  base64url) over the UTF-8 bytes of the payload string.
- In the app, `webCrypto()` uses `crypto.subtle`. Chromium has it only in **secure contexts**:
  `https:`, `localhost`, and `file:` pages. Older engines, or pages served over plain `http:`
  from a LAN, may not have it: pass `crypto: jsCrypto` from `@js-stack/hot-update/js-crypto`
  (SHA-256 and P-256 verification in JavaScript, about 2.4 KB). `webCrypto() || jsCrypto` takes the
  engine's when there is one.
- `jsCrypto` needs no `BigInt`, so it runs on webOS 4 (Chrome 53) too. A signature check is work for the
  main thread: a few milliseconds on a laptop, 68 to 158 ms on a webOS 4.10 TV.
- Without any crypto that works, the built-in copy still runs (it comes with the store package), its
  signature unchecked, and updates are off (`NO_CRYPTO`).
- Every file's SHA-256 and size are checked when it is downloaded and, by default, at each launch.

## Keys

On the docs site: https://vie-stack.github.io/hot-update/keys

```bash
pnpm exec hot-update keygen --out ~/keys --key-id 2026-01
# ~/keys/2026-01.private.pem   (mode 600: the signing key)
# ~/keys/2026-01.public.json   ({ keyId, jwk }: put the jwk in publicKeys)
```

- **Never commit the private key.** Keep it in your CI's secret store and pass it as
  `HOT_UPDATE_PRIVATE_KEY` (the PEM text, or its base64), or as a file (`--key-file`,
  `HOT_UPDATE_PRIVATE_KEY_FILE`) that the job writes and deletes. The key id comes from
  `--key-id` or `HOT_UPDATE_KEY_ID`.
- The public key goes in the shell's code (`publicKeys`), so it ships with the store package.

**Rotation** (yearly, or when someone with access leaves):

1. `hot-update keygen --key-id 2027-01`.
2. Ship a store update whose `publicKeys` has both `2026-01` and `2027-01`.
3. Once most devices run it, sign new releases with `2027-01`. Devices on older shells keep the
   versions they have (they refuse the new key's manifests with `BAD_SIGNATURE`).
4. In a later store update, remove `2026-01`.

**If a private key leaks**: ship a store update without it as fast as the store allows, and
until then keep the channels signed with the old key pointing at known good versions (a leaked
key can sign anything those devices accept). Shells that trust only new keys are safe.

## The CLI

On the docs site: https://vie-stack.github.io/hot-update/releases#the-cli

```text
hot-update keygen  --out <dir> [--key-id <id>]
hot-update build   --dir <built mini app> --out <release folder> --version <v>
                   [--channel <name>] [--rollout <0-100>] [--kill-switch] [--min-shell <v>]
                   [--app <name>] [--files-dir <name>] [--readable-names] [--channel-in-files]
                   [--key-id <id>] [--key-file <file>]
hot-update publish --out <release folder> --channel <name> --version <v>
                   [--rollout <0-100>] [--kill-switch] [--key-id <id>] [--key-file <file>]
                   [--files-dir <name>] [--channel-in-files]
hot-update build-app --dir <web build> --out <release folder> --version <v> --app <app id>
                   [--entry <page>] [--min-shell <v>] [--channel <name>] [--rollout <0-100>]
                   [--kill-switch] [--key-id <id>] [--key-file <file>]
hot-update public-key [--key-id <id>] [--key-file <file>]
hot-update verify  --out <release folder> --channel <name> --public-key <file>
                   [--files-dir <name>] [--channel-in-files]
hot-update csp     --cdn <origin> [--html <built index.html>] [--cached-scripts]
```

The release folder (upload it as it is; keep old `files/`, devices may still need them):

```text
<out>/files/<sha256>.<ext>      every file by content: cache forever (immutable)
<out>/versions/<version>.json   each built version, unsigned (publish signs it for a channel)
<out>/<channel>.json            the signed channel manifests: short cache (no-cache)
```

**Another name for `files/`:** build with `--files-dir <name>` (`filesDir` of `buildRelease`), the CDN's releases and
the built-in copy alike, and give the same name to `createHotUpdate({ filesDir })`, to `cachedScripts({ filesDir })`
and to `hot-update verify --files-dir`. It is one folder name of letters, digits, `.`, `_` and `-`. The name is not in
the manifest: to an app with another one the files are missing (`DOWNLOAD_FAILED`), so the version it has runs on, and
the new one is not marked bad. Whole-bundle releases (`build-app`) always use `files/`.

**Readable file names:** build with `--readable-names` (`readableNames: true` of `buildRelease`), and each file keeps
the last part of the path the build gave it: `files/hls-3aY0_cgp.js`. A file with no content hash in its name gets the
first 8 characters of its SHA-256 (`remoteEntry-1f0c2a9b.js`); so does one whose hash could be a word or a number, and
one whose name another content has in the folder already. The name is in the signed manifest. The CLI does not build
or sign, and an app refuses (`BAD_MANIFEST`), a name that is not one plain file name (a slash, a backslash, `..`, a
query, a scheme, an empty one) and one that two contents share, upper and lower case taken as the same.

Every check still goes by the whole SHA-256, and so does the store of the device: the same content under another name
is not downloaded again. It works with one script and with `split`, with `filesDir`, with `cachedScripts` and for the
built-in copy, and `verify` needs no option for it. **An installed app reads the names only from the version of this
package that has them on**: an older one looks for `files/<sha256>.<ext>`, stays on the version it has
(`DOWNLOAD_FAILED`), and does not mark the new one bad. Ship the app first, then build with the option. Releases
without names work as before. Whole-bundle releases (`build-app`) have no such option.

**The channel manifest inside the files folder:** with `--channel-in-files` (`channelInFiles`), `build`, `publish` and
`verify` have it at `<out>/<files folder>/<channel>.json` (`static/production.json` with `--files-dir static`), for a
host that serves that folder alone. `createHotUpdate` still reads `<url><channel>.json`, beside that folder: the host
has to map that address to the file. Cache it for a short time only, unlike the files around it.

Serve it with **CORS** (`Access-Control-Allow-Origin`) for the shell's origin (`file://` and
packaged apps send `Origin: null`; `*` is simplest, the files are public). The same functions
are in `@js-stack/hot-update/node` for your own scripts: `buildRelease`, `buildAppRelease` (a
desktop or phone app's whole bundle), `publicKeyOf` (the public key of the signing key, so a build
takes it from the same secret), `publishChannel`,
`signPayload`, `generateKeys`, `writeKeys`, `loadPrivateKey`, `findLinks`,
`contentSecurityPolicy`, `main`.

## Desktop and phone apps

On the docs site: https://vie-stack.github.io/hot-update/apps

`@js-stack/hot-update/tauri` updates the whole web build of an app that `tvs` builds for macOS,
Windows, Linux, Android and iOS (Tauri 2), between store releases. It uses the same keys,
signatures, channels, rollout and kill switch as the mini apps, with its own manifest format
(`js-stack-hot-update/app/1`: `AppChannelRelease`, every file of the build with its SHA-256).

How a release goes out:

1. Push a git tag (`v1.4.2`). CI builds the web app at that commit and runs
   `tvs release --version v1.4.2 --channel production` (or `hot-update build-app`): the files go to
   `files/<sha256>.<ext>`, the bundle to `versions/1.4.2.json`, and `production.json`, the one
   JSON per channel the apps read, is signed with the private key from the CI secret and names
   1.4.2. Publish the folder on a static host next to the web build, keeping its old files.
2. **Rollback:** sign the channel again for an older published version:
   `hot-update publish --out <folder> --channel production --version 1.4.1`. Its `seq` is higher,
   so the apps take it and go back to 1.4.1 at their next launch.

What the app does, in its entry, before it starts:

```ts
import { createAppUpdate } from "@js-stack/hot-update/tauri";

const updates = createAppUpdate({
  url: "https://cdn.example.com/updates/",
  channel: "production",
  publicKeys: { default: { kty: "EC", crv: "P-256", x: "...", y: "..." } },
  bootTimeout: 5000,
});
await updates.boot(); // may reload the page on a new bundle: then it never resolves
startTheApp();
onFirstFrame(() => updates.markReady());
```

- **At launch, the check comes first.** `boot()` reads the signed channel manifest and, when it
  names another version than the one running, downloads its files, checks each one's size and
  SHA-256, writes them to the app's data folder and switches to it: the page reloads on the new
  bundle before the app has drawn anything, so this launch already runs it. The route is kept (the
  same address); in-memory state is not (nothing has started yet). All of it within `bootTimeout`
  (default 5 s): a check or download that takes longer goes on in the background, and its bundle
  runs from the next launch (or at `applyNow()`). The manifest itself has `checkTimeout` (default
  1.5 s) of that time: on a slow or missing network the app starts with the bundle it has at once,
  so a launch with nothing new waits only for the manifest, and never longer than `checkTimeout`.
- **Next launches** start on the stored bundle with no download; the check still runs first and
  finds the version already there. **Offline**, the check fails at once and the app starts on the
  newest stored bundle, else the one built into the app.
- **Which version:** the one the channel names, newer or older than the running one (a rollback),
  but never older than the bundle built into the app (a store update is never undone), never one
  that needs a newer native app (`minShell`: the status is `needs-store-update`), never one that
  failed to start on this device (`rejected`), and only within the rollout percent. The kill switch
  goes back to the built-in bundle. A manifest with a lower `seq` than one seen before is refused
  (`STALE`).
- **Rollback when a bundle does not start:** a new bundle is on trial until the page calls
  `markReady()`. The native side (it works even when the page's scripts do not) marks it bad and
  serves the previous bundle again, reloading the window, when `markReady()` does not come within
  `readyTimeout` (default 15 s), or at the next launch after `maxStarts` (default 2) launches
  without it (the app was closed or crashed first). `launch().rolledBack` says which and why.
- **A new native version** (a store update) drops every downloaded bundle: the one built into the
  new app runs, and the next check takes a newer bundle only if the channel has one.

The native piece is the `tauri-plugin-hot-update` crate in this package's `tauri/` folder. It
serves the files of the active bundle at the app's own origin (`tauri://localhost`,
`http://tauri.localhost`), in place of the ones built into the app, so the app's routes, storage,
IPC and workers work as before. It is added by `tvs` when tvs.config.ts has `hotUpdate` (see the
`@vie-stack/cli` README): the plugin, its settings in `tauri.conf.json`
(`plugins["hot-update"]`: `readyTimeout`, `maxStarts`), its capability (`hot-update:default`),
and the app's context passed through `plugins::context`. On Tauri the copy is a folder of the app's
data (`<app data>/hot-update/bundles/<version>`, the choice in `boot.json`), not IndexedDB: the
native side must serve it before any script runs.

| Option         | Default               | What                                                                                                   |
| -------------- | --------------------- | ------------------------------------------------------------------------------------------------------ |
| `url`          | (required)            | The release folder: `<url><channel>.json`, `<url>files/...`.                                           |
| `channel`      | `"production"`        | The channel to follow.                                                                                 |
| `publicKeys`   | (required)            | The public keys by key id.                                                                             |
| `bootTimeout`  | `5000`                | How long `boot()` waits for a new bundle before the app starts.                                        |
| `checkTimeout` | `1500`                | How long of that the manifest has; a later one lets the app start at once (the check goes on).         |
| `apply`        | `"next-launch"`       | What a later `check()` does with a new bundle: keep it, or `"now"` (reload).                           |
| `app`          | the native identifier | The app id the bundles are signed for; pass `tvs`'s `hotUpdate.app` (else its `id`) when they differ.  |
| `deviceId`     | random, kept          | The id for staged rollouts.                                                                            |
| `crypto`       | `crypto.subtle`       | The crypto to verify with.                                                                             |
| `read`         | `fetch`, `no-cache`   | Reads a URL's bytes: `(url, fresh?)`, where with `fresh` no cache may answer.                          |
| `native`       | Tauri's IPC           | The store: the native side, or `appIndexedDb()` (below) for IndexedDB when it fails; tests pass fakes. |
| `onStatus`     | none                  | Called with every status change.                                                                       |

Statuses: `idle`, `checking`, `downloading`, `up-to-date`, `ready` (stored, runs from the next
launch), `applying` (the page reloads on it), `needs-store-update`, `not-in-rollout`, `rejected`,
`killed`, `error` (codes as above: `BAD_MANIFEST`, `BAD_SIGNATURE`, `STALE`, `BAD_FILE`,
`DOWNLOAD_FAILED`, `NO_CRYPTO`, `STORE_FAILED`).

Host the release folder with CORS for the app's origin (`*` is simplest).
An app with a Content-Security-Policy needs the host in `connect-src`. Nothing of a bundle is
fetched by the webview from the host: every file is read by the page, checked, and served by the
native side.

### IndexedDB when the app data folder cannot be used

`@js-stack/hot-update/app-indexeddb` is a second store, opt in: the app data folder comes first,
IndexedDB keeps a bundle when that folder cannot (the native plugin is missing or fails, the disk
is full, a write fails), and it is the whole store of a target without the native piece.

```ts
import { createAppUpdate } from "@js-stack/hot-update/tauri";
import { appIndexedDb } from "@js-stack/hot-update/app-indexeddb";

const updates = createAppUpdate({
  url: "https://cdn.example.com/updates/",
  publicKeys: { default: { kty: "EC", crv: "P-256", x: "...", y: "..." } },
  native: appIndexedDb({ app: "com.example.app", version: "1.4.0" }), // version: the built-in bundle's
});
```

- **When it switches:** when the native side's state cannot be read (IndexedDB is then the only
  store for that launch), or when a bundle's files or commit fail there (the bytes, already
  verified, are written to IndexedDB instead). It stays in use while it holds the bundle that runs
  or the next one; the native side is tried again once it holds neither.
- **Where IndexedDB has no room for a bundle, localStorage takes its place.** In a packaged app on webOS 4
  (seen on an LG 55UM7300PTA, webOS 4.10, Chrome 53, a `file:` page) IndexedDB opens and reads, but a write
  over some size fails with `QuotaExceededError`, and that size changes from run to run: 200 KB refused
  and 100 KB taken in one, one byte refused in another. So before a bundle is downloaded the store tries a
  write as large as the bundle (4 MB at most), and when that one or any later write fails (or the page has no
  IndexedDB) it goes on in localStorage, with no setting. The bundle that runs moves there too: it stays the
  current one, and the one a failed update goes back to. Its copy in IndexedDB is deleted only once the one in
  localStorage reads back as written. **A bundle may then have at most 4 MB of files**
  (4,194,304 bytes, as they are, not compressed): a larger one is refused before it is downloaded
  (`STORE_FAILED`), and the app stays on the bundle it has. A browser gives a page 10 MB of localStorage; the
  running bundle and the next one are there together and take up to 9 MB of it, so keep what the app itself
  stores there under 1 MB. Only those two are kept: when a new bundle is downloaded the others are
  deleted. With no room there either, the app starts and no bundle is kept.
- **A slow launch has two stores in one page:** when the check answers after `boot()` stopped waiting for it,
  the built-in page and the stored bundle it opened both store the new bundle. Their calls run one after
  another, and the bundles move to localStorage once. The launch waits for the check once: the stored bundle's
  own `boot()` resolves at once, and its check goes on in the background.
- **IndexedDB that never answers does not hold the launch.** Every call has a time limit (`storageTimeout`),
  and the bundle to run is read before anything is written. A write with no answer counts as refused: the
  bundles move to localStorage. When a read has none, that launch runs the built-in bundle and stores nothing
  new, as a bundle may still be there; the next launch tries again, and from the third in a row with no answer
  localStorage is used. Such a launch does not count against a bundle on trial.
- **Give each app its own `name` on webOS 4:** packaged apps share one IndexedDB area there, so two apps with
  the same database name would read each other's bundles.
- **How a stored bundle runs:** the native side cannot serve it, so the built-in bundle's page
  opens first and `boot()` puts the stored one in its place: every file of the bundle becomes a
  `blob:` URL, rewritten at the links the CLI recorded (as a mini app's chunks are), and its entry
  page replaces the document, its `src` and `href` attributes pointing at those URLs. Its own
  `boot()` then resolves in the same page. Only a bundle built with every link recorded runs from
  IndexedDB: `hot-update build-app` and `tvs release` record them for `.js`, `.mjs` and `.css`
  files and set `blob: true` in the signed bundle; a computed `import()` or an absolute URL is a
  warning there, and such a bundle is only ever kept in the app data folder. So is a style sheet a
  script names by its path (Vite's preload helper adds a lazy chunk's CSS that way: set
  `build.cssCodeSplit: false`). Other files the code names by a path in a string (a `fetch`, an
  image's `src` set at run time, a module preload hint) load from the app as installed: keep such
  files' names stable, or import them so the bundler gives them a link.
- **The same rules:** the signature and every SHA-256 are checked before anything is kept; the
  launch choice, the trial, `markReady()`, `readyTimeout`, `maxStarts`, `minShell`, never below
  the built-in version, failed bundles marked bad, and a new native version dropping every stored
  bundle all work as on the native side (the page's own timer does what the native watchdog does).
- **CSP:** an app with a Content-Security-Policy needs `blob:` in `script-src`, and in `style-src`
  and `img-src` (or `default-src`) for the bundle's CSS and pictures; nothing more.
- **Size:** about 5.6 KB gzipped on top of `./tauri`, with the loader; an app that does not import
  it pays 0 bytes (the two optional hooks of `NativeBridge` it uses cost under 30 bytes).

| Option           | Default                     | What                                                                                                                                                      |
| ---------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app`            | (required)                  | The app id the bundles are signed for.                                                                                                                    |
| `version`        | (required)                  | The built-in bundle's version (the native one is used when it answers).                                                                                   |
| `native`         | `tauriBridge()`             | The native side tried first; `null` for IndexedDB only.                                                                                                   |
| `readyTimeout`   | `15000`                     | Milliseconds a new bundle has to call `markReady()`.                                                                                                      |
| `maxStarts`      | `2`                         | Launches without `markReady()` before a rollback.                                                                                                         |
| `name`           | `"js-stack-hot-update-app"` | The database name, and the start of the localStorage keys.                                                                                                |
| `indexedDB`      | the page's                  | The IndexedDB factory (tests pass `fake-indexeddb`).                                                                                                      |
| `storageTimeout` | `2000`                      | Milliseconds IndexedDB has to answer a call; five times that to write a file. At launch two calls can wait that long: keep `bootTimeout` over twice this. |
| `localStorage`   | the page's                  | Keeps bundles of at most 4 MB where IndexedDB has no room for them; `null` for none.                                                                      |
| `reload`         | `location.reload()`         | Reloads the page after a rollback.                                                                                                                        |

## Storage

On the docs site: https://vie-stack.github.io/hot-update/storage

Versions are kept in **IndexedDB** (one database, `js-stack-hot-update`; files by SHA-256, so
versions share their common files). Not in Cache Storage or a service worker:

- webOS clears Cache Storage and service worker registrations when an app is closed; IndexedDB
  stays.
- Packaged Tizen apps run from `file:` URLs, where service workers cannot be registered.

A download that is cut (no network, the app is closed) leaves the running version alone, and the next check fetches
only the files that did not come. What came is kept until the channel names another version.

After `markReady()` and after each download, versions that are not active, pending or last good
are deleted, then files no stored version uses. A TV usually has some tens of MB for an app's
storage; keep releases small (a mini app is often a few hundred KB).

## Platforms

On the docs site: https://vie-stack.github.io/hot-update/platforms

The store package must ship with settings that let it reach the CDN and run `blob:` modules. They
cannot be changed by a hot update. Templates are in this package's `templates/` folder.

`hot-update csp --cdn https://cdn.example.com --html dist/index.html` prints the policy, with a
hash for each inline script of the shell's page (the legacy polyfills that `microFederation({ preset: "tv" })` of `@js-stack/micro/vite` adds):

```text
default-src 'self'; script-src 'self' blob: 'sha256-…'; style-src 'self' 'unsafe-inline' blob:;
img-src 'self' blob: data:; font-src 'self' blob: data:; media-src 'self' blob:;
connect-src 'self' https://cdn.example.com
```

### Samsung Tizen

`templates/tizen/config.xml`: the `http://tizen.org/privilege/internet` privilege, `<access
origin="https://cdn.example.com">` for the CDN, and the policy above in
`<tizen:content-security-policy>`. The shell and the built-in copy are read from the package
over `file:` (hot-update reads `file:` URLs with `XMLHttpRequest`).

### LG webOS

`templates/webos/appinfo.json` (a `"type": "web"` app) and `templates/webos/csp-meta.html`: webOS
has no CSP setting in `appinfo.json`, so the policy is a `<meta http-equiv>` tag first in the
shell's `index.html`.

### Android TV (WebView)

`templates/android/HotUpdateWebView.kt`: serve the shell from the APK's assets with
`WebViewAssetLoader` (`https://appassets.androidplatform.net`: a secure context, so
`crypto.subtle` works), JavaScript and DOM storage on, file access off, mixed content never.
`templates/android/network_security_config.xml`: HTTPS only to the CDN. Add the `INTERNET`
permission. The CSP is the same `<meta>` tag in the shell's `index.html`.

### Store policies

On the docs site: https://vie-stack.github.io/hot-update/store-policies

Check the current rules of each store before you rely on hot updates; these are the points that
matter, as their policies read at the time of writing:

- **Samsung (Tizen)** generally does not accept **hosted apps** (apps that download their code at
  runtime) in its store, except in special cases agreed with the **Samsung Content Manager** for
  your account. Tizen device APIs are not available to hosted apps. Talk to Samsung before you
  plan on hot updates for a Tizen app; the built-in copy keeps the app working when they are off.
- **LG (webOS)** has an official **hosted web app** type, where the app's web content comes from
  a server; packaged apps with downloaded code fall under its review rules too.
- **Google Play (Android TV)** allows an app to download **JavaScript that runs in a WebView**;
  it does not allow downloading **native code** (dex, `.so`) or updating the APK itself outside
  Play. hot-update only ever runs JavaScript, CSS and assets in the WebView.

## Old TV engines

On the docs site: https://vie-stack.github.io/hot-update/old-engines

The target is Chromium 68 and newer, like `@js-stack/micro`; webOS 4 (Chrome 53) with
[plain scripts](#webos-4-plain-scripts):

- The package ships syntax Chromium 68 runs and calls no built-in newer than it (`pnpm legacy`).
- `blob:` module scripts, `import()` of a `blob:` URL, IndexedDB `getAllKeys`, `TextDecoder` and
  WebCrypto ECDSA are in Chromium 68. `jsCrypto` needs none of the last, nor `BigInt`.
- `./tauri` and `./app-indexeddb` also work in an app built down to Chrome 53 (webOS 4): localStorage in
  place of an IndexedDB with no room for a bundle, and `crypto.subtle`, or `jsCrypto` without it.

What is tested in this repository's CI: unit tests (Vitest, fake IndexedDB, one that refuses writes over a size,
an engine without `BigInt`) for manifest
verification, signatures (WebCrypto and the JavaScript fallback against Node's signatures),
version selection, rollout, rollback, compat refusal, the CLI and the link rewriting; and the
example in headless Chrome (current version): built-in copy, download, restart on the stored
version from `blob:` modules with no file fetched, offline start, tampered manifest and file
refused, rollback of a version that never calls `markReady()`, "needs store update", kill switch,
the JavaScript crypto, and both versions under the CSP of `hot-update csp`. For webOS 4 (`pnpm webos4:check`)
the example is built with `preset: "webos4"` and opened from `file:` in headless Chrome without the built-ins
Chrome 53 lacks: every script parses as ES2016 (so none has an `import()`), a stored version runs from
IndexedDB, and from localStorage where IndexedDB refuses the writes, and a changed file is refused; a version
whose script throws, a newer built-in version with no network, the way back to it, and a script from the HTTP
cache are checked too. An update taken during the start runs in that start, or in the next one when the CDN is
slow. hello in several files runs built in and stored, with its lazy part, under a CSP with no `'unsafe-eval'`; an
update of its code downloads no library; it goes to one script, and one script to it; a changed file is refused, and a lazy part that
throws is shown. `jsCrypto` verifies without `crypto.subtle`. The same check passes in a desktop Chromium 53. A packaged app on a webOS 4.10 TV ran the
download, an update during the start, the next start, no network, a wrong key, a changed byte, a remote that throws and one that never shows
its first screen. There, checking the signature with `crypto.subtle` took 13 ms, then 5 to 6 ms, and the SHA-256 of
989 KB 7 to 9 ms. With `jsCrypto` they took 158 ms, then 68 to 105 ms, and 313 to 368 ms. `cachedScripts()` has not run on a TV yet: whether its packaged apps keep an HTTP cache decides
the gain.

What only a real device can confirm: `blob:` module loading and `import()` of `blob:` URLs on
each platform's engine, `crypto.subtle` in `file:` pages (Tizen) and in webOS apps, IndexedDB
persistence across app closes and its quota, `XMLHttpRequest` of the built-in copy from the
package, the `config.xml`/`appinfo.json`/WebView settings above, and the time to hash and verify
a release on a slow TV.

## Limits

On the docs site: https://vie-stack.github.io/hot-update/limits

- **Mini apps only on TVs.** The shell (host page, federation runtime, shared singletons) is
  updated by the store; so are the app's config, CSP and permissions. On the desktop and phone
  apps the whole web bundle is updated, never the native app (Rust, plugins, `tauri.conf.json`,
  permissions): raise `minShell` when a bundle needs a newer native app.
- **Desktop and phone apps:** a bundle runs from the app's data folder, checked when it is
  downloaded, not at each launch. The check at launch waits for the network up to `bootTimeout`.
  `tvs run` (the dev server) shows the dev server, not the stored bundle.
- **ES module releases**, built with `base: "./"`, no module preload and one CSS file, with no
  static import cycle between chunks (the CLI checks), **or plain scripts** (`preset: "webos4"`): no
  SystemJS. An app runs one of the two kinds.
- **webOS 4**: a download goes on in the background and runs at the next launch; without `crypto.subtle` there
  are no updates.
- **Memory**: each launch keeps the release's files as `blob:` URLs for the page's life, and
  hashes them all before they run (`verifyOnLaunch`).
- **One version per launch**: a new version runs after a reload (`applyNow()` or the next
  launch), or before the mini app loads ([during the start](#an-update-during-the-start)), never next to the old one.
- **The built-in version is trusted**: it comes with the store package. It is still checked
  against its signed manifest when crypto is there.
- **Device-side clocks are not used**: rollout and replay protection rely on hashes and `seq`, not
  the TV's time.

## License

Dual licensed: [AGPL-3.0-only](LICENSE) for everyone, or a commercial license for those who cannot
meet the AGPL-3.0's terms (for example in a closed-source app or service). See
[COMMERCIAL-LICENSE.md](https://github.com/vie-stack/stack/blob/main/COMMERCIAL-LICENSE.md).
