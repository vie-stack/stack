---
name: stack-hot-update
description: Work on @js-stack/hot-update - createHotUpdate (launch choice, pending versions, an update during the start with ./at-start, rollback after a ready timeout or failed starts, markReady, applyNow), the signed channel manifest (ECDSA P-256, seq, rollout, kill switch, minShell and shared compat), loading every file of a release from verified bytes as blob: modules (the links the CLI records), the IndexedDB store, WebCrypto and the JavaScript crypto fallback, the hot-update CLI (keygen, build, build-app, publish, verify, csp, public-key) and keys, whole-bundle updates of desktop and phone apps (./tauri and the tauri-plugin-hot-update crate), the example releases and CDN, and the Tizen/webOS/Android templates. Use when changing packages/hot-update, examples/host/scripts, or when an update, a rollback or a release build misbehaves.
---

# @js-stack/hot-update

Read `AGENTS.md`, `packages/hot-update/README.md` (the user docs) and the `stack-micro` skill
first: hot-update is a `MicroPlugin`. The long form of the docs is
https://vie-stack.github.io/hot-update/; a change to an option, a status, an error code, the
CLI, the release format or a limit updates its pages too (the `stack-docs` skill).

## Where things are

| File                                       | What                                                                                                                                                              |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/hot-update/src/hot-update.ts`    | `createHotUpdate`: `start` (launch choice, ready timer), `check`, download, `collect`, the plugin.                                                                |
| `packages/hot-update/src/select.ts`        | `decideLaunch` (pure launch choice), `needsStoreUpdate` (minShell + micro's `checkShared`).                                                                       |
| `packages/hot-update/src/manifest.ts`      | `verifyManifest` (signature, shape, names, app, channel), `storedName` (a file's `name`, else `hashName`).                                                        |
| `packages/hot-update/src/signed.ts`        | The envelope (`openSigned`, `checkChannel`, `PATH`, `hashName`) and, in `signed-types.ts`, the types with no import of micro: `./tauri` must reach no `types.ts`. |
| `packages/hot-update/src/app-manifest.ts`  | `verifyAppManifest`: the app bundle's shape (`kind`, version, paths).                                                                                             |
| `packages/hot-update/src/loader.ts`        | `rewrite`, `loadOrder`, `createModules`: `blob:` URLs from verified bytes; the run-time registry.                                                                 |
| `packages/hot-update/src/store.ts`         | `indexedDbStore`: `state`, `releases`, `files` (by SHA-256).                                                                                                      |
| `packages/hot-update/src/at-start.ts`      | `./at-start`: `createHotUpdateAtStart`, an update taken during the start, with a time limit.                                                                      |
| `packages/hot-update/src/script.ts`        | `./script`: `scriptRemotes`, the `ModuleEnv` that runs a plain script remote by a script tag.                                                                     |
| `packages/hot-update/src/local-storage.ts` | `./local-storage`: `localStorageFallback`, the store that moves to localStorage.                                                                                  |
| `packages/hot-update/src/disk.ts`          | What `./local-storage` and `./app-indexeddb` share: `timedIdb`, `textArea`, `pack`/`unpack`, `LOCAL_LIMIT`.                                                       |
| `packages/hot-update/src/crypto.ts`        | `HotCrypto`, `webCrypto`, base64url and hex helpers.                                                                                                              |
| `packages/hot-update/src/js-crypto.ts`     | `./js-crypto`: SHA-256 and P-256 verification in plain numbers (24-bit limbs, Montgomery), no `BigInt`.                                                           |
| `packages/hot-update/src/node/links.ts`    | `findLinks`: acorn parse of JS, `url()` of CSS, specifier resolution.                                                                                             |
| `packages/hot-update/src/node/release.ts`  | `buildRelease`, `publishChannel`, `signPayload`, keys, `contentSecurityPolicy`.                                                                                   |
| `packages/hot-update/src/node/cli.ts`      | `main`: the CLI commands; `bin/hot-update.js` calls it.                                                                                                           |
| `packages/hot-update/templates/`           | Tizen `config.xml`, webOS `appinfo.json` and CSP meta tag, Android WebView and network config.                                                                    |
| `packages/hot-update/src/tauri.ts`         | `./tauri`: `createAppUpdate` (`boot`, `check`, `markReady`, `applyNow`) for desktop and phone apps.                                                               |
| `packages/hot-update/src/app-select.ts`    | `compareVersions`, `decideAppUpdate` (pure: kill, minShell, built-in, bad, rollout, stored).                                                                      |
| `packages/hot-update/tauri/`               | The Rust plugin crate `tauri-plugin-hot-update`: serves the active bundle, `boot.json`, watchdog.                                                                 |
| `examples/host/scripts/release.mjs`        | The example releases (keys, four hello builds, built-in copy, CDN channels).                                                                                      |
| `examples/host/scripts/cdn.mjs`            | The example CDN on :5182.                                                                                                                                         |

## How a launch runs

`host.load("hello")` → the plugin's `beforeLoadApp` → `start()` (once: read the state, the
built-in manifest's version, `decideLaunch`, save, start the ready timer and the background
`check`) → `prepare()` (stored: verify the stored manifest and every file's SHA-256; on failure
mark it bad and use the built-in copy; built-in: read `builtin.json` and `files/` by URL) → returns
the manifest URL on the virtual base `http://<app>-<version>-<n>.hot-update.invalid/` → the
runtime's `fetch` (the plugin serves `mf-manifest.json` with `publicPath` set to the virtual
base) → the micro compat check → `loadEntry` (the plugin makes all `blob:` URLs with
`createModules` and imports the remote entry's) → the browser imports the other `blob:` modules.

Rules when changing it:

- Never let a file of a release load by URL. A new kind of reference in built output (a new
  Vite helper, a new federation runtime pattern) needs a link kind in `findLinks` and `rewrite`,
  a unit test, and an example check. If the CLI cannot rewrite something, it must fail closed
  (the `.invalid` base) and the CLI should say so.
- The manifest's payload is signed as a string: never verify a re-serialized object. A field the
  client acts on goes in the payload; a change to its meaning changes `MANIFEST_FORMAT`.
- The built-in version is the floor: `isBuiltinNewer` drops stored versions that are not newer (`decideLaunch`),
  and `runCheck` takes a channel's version that is not newer as the built-in one. `open` wraps the container of a
  stored version: whatever throws in it while it loads goes to `fallBack`, which marks it bad and runs the
  built-in one behind the same container. Only a `BAD_*` error of `loadStored` or a script that throws marks a
  version bad: a store that does not answer counts in `failedReads` (3 in a row drop the version, to be downloaded
  again).
- A download writes its record first (`partial: true`, and `state.partial`): it keeps the files that came from being
  cleaned up, by any mini app of the page's store, until the channel names another version. Nothing runs a version
  that is only `partial`: `pending` is set once every file is stored.
- `HotUpdate.edit` is the one way for a subpath to change the state (`goBackToBuiltin` in `src/builtin.ts`): it runs
  after a running check, and gives the built-in version only while nothing was loaded.
- Chromium before 64 ignores the `cache` option of `fetch`: nothing may rely on it alone. Files go through `readChecked`
  (`src/signed.ts`: once more with `fresh` when refused), the channel with `ignoresCacheOption()`.
- `decideLaunch` stays pure (tests in `test/select.test.ts`); state changes outside it go through
  `save()` (serialized writes).
- Errors are `HotUpdateError` with a code from `HotUpdateErrorCode`; a new code goes into the
  README's table and the docs page of statuses and errors (`docs/{en,vi}/hot-update/statuses.md`
  in `vie-stack/vie-stack.github.io`; see the `stack-docs` skill).
- Browser code runs on Chromium 68: no built-in newer than it. `js-crypto` runs on Chrome 53 too: no `BigInt`
  (`test/no-bigint.test.ts`); a change to its arithmetic is tested against Node's signatures and the curve's special
  cases (`test/crypto.test.ts`). Without any crypto `verify` throws `NO_CRYPTO`, and `loadBuiltin` still runs the
  built-in copy.

## An update during the start (`./at-start`)

`createHotUpdateAtStart` calls `createHotUpdate` up to twice in a page. The first launch chooses and checks. When its
status becomes `ready` (or `killed` with a stored version running) before a limit, a second launch on the same
store applies it, and the plugin sends every hook to it: the first never made a module. Otherwise the first one stays,
and its check goes on. It sees the store through a `Proxy`: while it waits, `setState` leaves this start out of
`failedStarts` (no mini app code runs), and once replaced its writes are dropped (its ready timer). The root entry holds
nothing of this but types: keep it so. Tests: `test/at-start.test.ts`, and `?atstart` in `pnpm webos4:check`.

## Plain script mini apps (webOS 4)

`microFederation({ preset: "webos4" })` builds a mini app as one script that sets a global. `buildRelease` sees
it by `remoteEntry.type` (`SCRIPT_TYPES`), records `remoteType: "script"` and `globalName`, and
`publishChannel` signs it as `SCRIPT_MANIFEST_FORMAT`; `ModuleEnv.format` tells `verifyManifest` which of the two
formats the app reads, so each kind of app refuses the other's releases at the check. `scriptRemotes()` gets the
same `blob:` URLs from `createModules` as ES modules do, after the same checks: never add a path that skips them.
The script asks its own tag for its files (`document.currentScript.__jsStackFile`, `SCRIPT_FILES` in `src/script.ts`,
read by what micro's `src/node/classic.ts` writes: change both), so its text is the same wherever it runs from. An
older build has `new URL(x, __jsStackMeta.url)` (`SCRIPT_META`), which `findLinks` (`script: true`) records as links.
`cachedScripts()` (`src/cached-script.ts`) runs an entry with no links from its CDN URL with `integrity`, `crossorigin`
and `async = false`: Chromium keeps compiled code only of a script with an http(s) URL, and Chromium 53 of none that
is async (measure with a trace: `V8.CompileCode`, `V8.CompileDeserialize`). Whatever fails there but the script's own
throw ends in the `blob:` copy.
A mini app built with micro's `split` is several such scripts, in the same signed format: the loader is in its
`remoteEntry.js` and asks `__jsStackFile` for each chunk, so nothing of it is in the client, and an installed app runs both
kinds. `chunkErrors` (`src/node/links.ts`) reads the list in the entry (`__jsStackChunks`) and refuses a script that is not
in it, one that is missing or not in the loader's wrapper, and a name it does not have. An `import()` is an error: it
would load by URL. SystemJS is not supported (rolldown writes
no such format).

`localStorageFallback()` is a `HotStore`: every call runs in one queue for all the stores of a page
(`globalThis.__jsStackHotUpdateStore`), a failed write calls `move`, and the key `<name>:moved`, written last, says
that localStorage is the store. `page.used` names the files a download counts on before a release names them: a
move must take them along. An IndexedDB that answers no read is not empty (see `silent` below).

Tests: `test/script.test.ts` (script tags on node:vm, where `import()` rejects), `test/split.test.ts` (several scripts,
made by micro's own `splitRemote`: `fakeSplitDists` in `test/fixtures.ts`), `test/local-storage.test.ts`,
and `pnpm webos4:check` (from `file:`; also with a Chromium 53 as `CHROME_PATH`).

## Release format

```text
<out>/files/<sha256>.<ext>      content-addressed files (`filesDir`, `--files-dir`: another folder name, mini apps only;
                                `readableNames`, `--readable-names`: the build's own names, in `ReleaseFile.name`, signed)
<out>/versions/<version>.json   Release (unsigned)
<out>/<channel>.json            SignedManifest { format, keyId, signature, payload: JSON of ChannelRelease }
```

`Link` kinds (`src/types.ts`): `s` static import, `d` constant `import()`, `u`
`new URL(x, import.meta.url)`, `m` other `import.meta`, `c` CSS `url()`. Offsets are UTF-16 code
units of the file decoded as UTF-8 with the BOM kept (Node `Buffer.toString`, `TextDecoder` with
`ignoreBOM: true`). Static imports and CSS `url()` must not form a cycle (`loadOrder`).

## Desktop and phone apps (`./tauri`)

The whole web bundle of a `tvs` app (Tauri 2) is the release: `buildAppRelease` (CLI `build-app`,
or `tvs release`) writes `files/<sha256>` and a channel signed with the format `APP_MANIFEST_FORMAT`
(`AppChannelRelease`: `kind: "app"`, `version`, `entry`, `minShell`, `files` by path). The Rust
crate swaps the app's asset provider (`HotAssets` through `plugins::context`): a stored bundle in
`<app data>/hot-update/bundles/<version>/` is served at the app's own origin, so CSP, IPC and
workers do not change; files of a release are not `blob:` here. The TypeScript side checks,
downloads, verifies (size, SHA-256) and calls the commands `stage`, `commit`, `discard`, `apply`,
`ready`, `state`; the Rust side only stores files and chooses what to serve at launch:

- `boot()` waits up to `bootTimeout` for the channel and a new bundle, but only `checkTimeout` (1.5 s)
  for the manifest itself (a slow network never holds the launch longer); one ready in time is applied
  and the page reloads into it (once per launch, a flag in `sessionStorage`); a later one waits for
  the next launch (or `applyNow`).
- A new bundle is a trial: no `markReady` within `readyTimeout` (a Rust watchdog) or `maxStarts`
  starts without it, and it is marked bad and the previous one (or the built-in) comes back
  (`rolledBack` in the state). A new native version drops stored bundles at or below the built-in.
- Rollback by the publisher: sign the channel again for an older version (`tvs release --version`);
  the higher `seq` wins and the stored older bundle is used without a download.

IndexedDB fallback (`./app-indexeddb`, `appIndexedDb()` passed as `native`): the app data folder
first; IndexedDB when the native state cannot be read or a stage or commit fails (the verified
bytes are kept in memory until the commit and written again there), and for targets without the
native piece (`native: null`). A bundle runs from IndexedDB only with `blob: true` in the signed
bundle (`buildAppRelease` sets it when every link of its `.js`, `.mjs` and `.css` files was
recorded; else `build-app` prints warnings). `boot()` then calls the store's `run` hook: the files
become `blob:` URLs (`createModules` of `src/loader.ts`), the entry page's `src`/`href` are
rewritten (`rewriteHtml`) and it replaces the document. `launch` and `rollBack` in
`src/app-indexeddb.ts` mirror the crate's choice: change both together. The page-wide state is
`globalThis.__jsStackHotUpdateApp` (the choice is made once per page, also when the stored bundle
then boots in it). The store's records and files go through a `Disk`: `idbDisk`, or
`localDisk` (localStorage; files as text of 15 bits a character, `pack`). A packaged app on webOS 4 refuses
IndexedDB writes over a size that changes from run to run, so no single check is enough: `pick` tries one byte
at launch, `keep` a write as large as the bundle (`takes`) before the download, and any write that fails
later (a file, the complete record, `boot`) goes to localStorage too (`leave`, `leaveIdb`, `toLocal`). `toLocal`
copies the running bundle, then the launch record, reads each back, and only then empties IndexedDB: the app never
loses its current version, and `moved` in the record keeps it there. In a slow launch the page has **two stores**, the
built-in page's and the stored bundle's (each its own copy of the code, so nothing at module level is shared), and
both may store the same new bundle. So every call runs in one queue on the page-wide state (`inTurn`); `disk()` asks
localStorage's record at every call (`held`) and never trusts what the store chose before; `keep` leaves the same bundle's
files alone; and `fill` writes again, from the verified bytes `appIndexedDb` holds until `apply`, what the other store
moved or dropped. A new call that reads and writes the launch record goes through `inTurn` too, and never calls it
from inside a turn (it would wait for itself). **IndexedDB may also never answer**, so nothing the launch needs waits
behind a write: `state` reads the bundle to run right after the launch choice (`loaded`), and the page's second store
takes its state from memory (`page.boot`, `page.stored`) and says `dev`, so its `boot()` does not wait again. Every call
goes through `timed` (`storageTimeout`, five times that for `long` writes), aborts its transaction when late, and
then fails the later calls of its kind at once. A silent write is a refusal; a silent read is not "nothing there" (`silent`,
`unanswered`): that launch stores nothing, until the third in a row. A new IndexedDB call goes through `tx`. localStorage takes bundles of at most `LOCAL_LIMIT` (4 MB of files), two
at a time. With nothing writable it has no area and the limit 0: the app starts and keeps nothing.
`download` in `src/tauri.ts` waits for all its workers before `discard`: a file written after it would stay.
On a real webOS 4 TV packaged apps share one IndexedDB area: delete only the databases of your own app's name. Apps with a CSP need `blob:` in `script-src`, `style-src` and `img-src`.

Tests: `packages/hot-update/test/app.test.ts` (a fake native side and CDN), `test/app-indexeddb.test.ts`
(`fake-indexeddb`, `limitedIdb(takes)` which refuses the writes `takes` says no to, a `fakeStorage()` with a quota, a fake `ModuleEnv`; "two stores in one page" runs every order of the two stores' calls and slow launches at random speeds, "when a call of IndexedDB never answers" makes each call of a launch silent in turn; each launch is a new page: delete the page-wide state); the Rust choice has
unit tests (`cargo test` in `packages/hot-update/tauri`, about 1 GB of output: point
`CARGO_TARGET_DIR` at a temp folder and delete it).

## The example

```bash
pnpm build && pnpm example:check                 # checks 6 to 14 are hot-update
pnpm dev                                         # http://localhost:5180 (?channel=beta|next|kill, ?readyTimeout, ?jscrypto, ?atstart, ?direct)
pnpm --filter example-host release               # publish the example releases again
```

A browser profile is one TV: clear the site's data (IndexedDB `js-stack-hot-update`) to start
over on the built-in copy. The private key of the example is made in `examples/host/.keys/` at
the first release and never committed.

## When something fails

- `BAD_SIGNATURE` in the example after making a new key: rebuild the host (`pnpm build`); its
  public key is read from `.keys/` at build time (`vite.config.js`, `__HOT_UPDATE_KEYS__`).
- The CLI reports a static import cycle: the build's chunking made one; see the README.
- A mini app loads in `?direct` but not through hot-update: look for requests to
  `*.hot-update.invalid` in the network panel: something referenced a file of the release by a
  URL the CLI did not rewrite.
