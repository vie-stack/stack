---
name: stack-hot-update
description: Work on @js-stack/hot-update - createHotUpdate (launch choice, pending versions, rollback after a ready timeout or failed starts, markReady, applyNow), the signed channel manifest (ECDSA P-256, seq, rollout, kill switch, minShell and shared compat), loading every file of a release from verified bytes as blob: modules (the links the CLI records), the IndexedDB store, WebCrypto and the JavaScript crypto fallback, the hot-update CLI (keygen, build, publish, verify, csp) and keys, the example releases and CDN, and the Tizen/webOS/Android templates. Use when changing packages/hot-update, examples/host/scripts, or when an update, a rollback or a release build misbehaves.
---

# @js-stack/hot-update

Read `AGENTS.md`, `packages/hot-update/README.md` (the user docs) and the `stack-micro` skill
first: hot-update is a `MicroPlugin`. The long form of the docs is
https://vie-stack.github.io/hot-update/; a change to an option, a status, an error code, the
CLI, the release format or a limit updates its pages too (the `stack-docs` skill).

## Where things are

| File                                      | What                                                                                               |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `packages/hot-update/src/hot-update.ts`   | `createHotUpdate`: `start` (launch choice, ready timer), `check`, download, `collect`, the plugin. |
| `packages/hot-update/src/select.ts`       | `decideLaunch` (pure launch choice), `needsStoreUpdate` (minShell + micro's `checkShared`).        |
| `packages/hot-update/src/manifest.ts`     | `verifyManifest` (signature, shape, app, channel), `storedName`.                                   |
| `packages/hot-update/src/loader.ts`       | `rewrite`, `loadOrder`, `createModules`: `blob:` URLs from verified bytes; the run-time registry.  |
| `packages/hot-update/src/store.ts`        | `indexedDbStore`: `state`, `releases`, `files` (by SHA-256).                                       |
| `packages/hot-update/src/crypto.ts`       | `HotCrypto`, `webCrypto`, base64url and hex helpers.                                               |
| `packages/hot-update/src/js-crypto.ts`    | `./js-crypto`: SHA-256 and P-256 verification with `BigInt`.                                       |
| `packages/hot-update/src/node/links.ts`   | `findLinks`: acorn parse of JS, `url()` of CSS, specifier resolution.                              |
| `packages/hot-update/src/node/release.ts` | `buildRelease`, `publishChannel`, `signPayload`, keys, `contentSecurityPolicy`.                    |
| `packages/hot-update/src/node/cli.ts`     | `main`: the CLI commands; `bin/hot-update.js` calls it.                                            |
| `packages/hot-update/templates/`          | Tizen `config.xml`, webOS `appinfo.json` and CSP meta tag, Android WebView and network config.     |
| `examples/host/scripts/release.mjs`       | The example releases (keys, four hello builds, built-in copy, CDN channels).                       |
| `examples/host/scripts/cdn.mjs`           | The example CDN on :5182.                                                                          |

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
- `decideLaunch` stays pure (tests in `test/select.test.ts`); state changes outside it go through
  `save()` (serialized writes).
- Errors are `HotUpdateError` with a code from `HotUpdateErrorCode`; a new code goes into the
  README's table and the docs page of statuses and errors (`docs/{en,vi}/hot-update/statuses.md`
  in `vie-stack/vie-stack.github.io`; see the `stack-docs` skill).
- Browser code runs on Chromium 68: no built-in newer than it; `BigInt` only in `js-crypto`.

## Release format

```text
<out>/files/<sha256>.<ext>      content-addressed files
<out>/versions/<version>.json   Release (unsigned)
<out>/<channel>.json            SignedManifest { format, keyId, signature, payload: JSON of ChannelRelease }
```

`Link` kinds (`src/types.ts`): `s` static import, `d` constant `import()`, `u`
`new URL(x, import.meta.url)`, `m` other `import.meta`, `c` CSS `url()`. Offsets are UTF-16 code
units of the file decoded as UTF-8 with the BOM kept (Node `Buffer.toString`, `TextDecoder` with
`ignoreBOM: true`). Static imports and CSS `url()` must not form a cycle (`loadOrder`).

## The example

```bash
pnpm build && pnpm example:check                 # checks 6 to 14 are hot-update
pnpm dev                                         # http://localhost:5180 (?channel=beta|next|kill, ?readyTimeout, ?jscrypto, ?direct)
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
