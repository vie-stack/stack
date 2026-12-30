---
name: stack-docs
description: Change the docs website of the vie-stack packages (https://vie-stack.github.io/micro/, /hot-update/, /api/, /player/, /nativescript/, /cli/ and /debug/, built in the vie-stack/vie-stack.github.io repository from Markdown in docs/en/<package> and docs/vi/<package>) so it matches the code and the package READMEs, in English and Vietnamese, and check it (translations, links, no horizontal scroll). Use when a PR here changes an API, option, default, error code, status, CLI command or limit, when a package is added, or when asked to fix or extend the docs pages.
---

# The docs website

Read `AGENTS.md` (Docs) first. The package READMEs (`packages/<name>/README.md`) are the short
form of the docs and live here; the website is the long form and lives in another repository:

| What                    | Where                                                                                                                                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The site                | https://vie-stack.github.io/micro/, `/hot-update/`, `/api/`, `/player/`, `/nativescript/`, `/cli/`, `/debug/` (Vietnamese: `/vi/micro/`, `/vi/hot-update/`, `/vi/api/`, `/vi/player/`, `/vi/nativescript/`, `/vi/cli/`, `/vi/debug/`) |
| Its repository          | `vie-stack/vie-stack.github.io` (the org's homepage; Pages serves its `main` branch)                                                                                                                                                  |
| English pages           | `docs/en/micro/*.md`, `docs/en/hot-update/*.md`, `docs/en/api/*.md`, `docs/en/player/*.md`, `docs/en/nativescript/*.md`, `docs/en/cli/*.md`, `docs/en/debug/*.md`                                                                     |
| Vietnamese pages        | `docs/vi/micro/*.md`, `docs/vi/hot-update/*.md`, `docs/vi/api/*.md`, `docs/vi/player/*.md`, `docs/vi/nativescript/*.md`, `docs/vi/cli/*.md`, `docs/vi/debug/*.md`, the same files                                                     |
| Homepage card           | the `stack` entry of `data/stacks.json`: one button per package (`docs`)                                                                                                                                                              |
| Build, layout, renderer | `src/build.mjs`, `src/docs.mjs`, `src/markdown.mjs`, `src/docs.css`                                                                                                                                                                   |

`docs/<lang>/<path>.md` is the page `/<path>` (English) or `/vi/<path>`; `index.md` is its
folder's page. There is no `/stack/` section: each package is a folder at the root, and the
sidebar has one group per folder, ordered by the `order` of its `index.md` (which also sets the
`source` repository of its edit links). That repository's README says how pages are written (frontmatter, links, the
diagram blocks); read it before editing.

## Which page holds what

micro (`/micro/`): `index` (what it adds, when to use it, sizes, how it works with hot-update,
the example, requirements), `install`, `host`
(`createMicroHost` options, the host object, fallbacks, `MiniApp`), `mini-app`, `build-preset`,
`plugin-hooks`, `compat`, `errors`, `old-engines`, `limits`.

hot-update (`/hot-update/`): `index` (what it does, install, sizes), `how-it-works`,
`shell` (`createHotUpdate` options, the `HotUpdate` object), `mini-app-build`, `releases` (the
CLI, the release folder, `@js-stack/hot-update/node`), `keys`, `channels` (rollout, kill switch,
what needs a store update), `launch`, `verification`, `signatures`, `storage`, `platforms`,
`store-policies`, `old-engines`, `statuses` (statuses and error codes), `limits`.

api (`/api/`): `index` (what it is, any JavaScript project, install, sizes, a plain-JS and a
TypeScript example), `requests` (`fetchApi`, `ApiConfig`, `ApiOptions`, timeouts and
cancellation), `clients` (`createApiClient`, a custom `fetch`), `errors` (`ApiError` kinds and
fields), `auth` (`createAuth`, the shared refresh, options, other schemes), `solid`
(`useFetchData`, `useMutateData`, `createApiHooks`, query keys), `runtimes` (runtimes, old TV
engines, other frameworks), `limits`. It is on the homepage's stack card like the other two.

cli (`/cli/`): `index` (what `tvs` is, install, the config, every command, Tizen signing, webOS
packaging, Apple TV through NativeScript and what does not work there, a short desktop section,
the platform interface, errors, limits) and `desktop` (the desktop guide: the Tauri 2 project
beside `src/`, the generated `tauri.conf.json`, the `desktop` options, run and build, the packages
of each OS and no cross-building, the tools `tvs doctor` checks, signing, the example, limits) and
`mobile` (the phone guide: the Tauri 2 project beside `src/`, what the mobile shell does by
default, the `mobile`, `android` and `ios` options, the Android and iOS tools, debug and release
builds, Android signing from the environment, runs on emulators, simulators and phones, the
plugins of `@vie-stack/native` with their API and platforms, the example, limits).

player (`/player/`): `index` (what it is, install, a YouTube and a TikTok example, remote keys,
the capability table, old engines and limits), `streams` (mp4, hls, shaka with DRM) and `ads`
(IMA: options, breaks, ad errors, what IMA does on a TV), linking to the package README for the
full reference.

nativescript (`/nativescript/`): one page, `index`, the Apple TV guide (what it is, versions, the
`nativescript/` project beside `src/`, the boot file and the webpack config, the Siri Remote and
the Menu rule, background, the commands, what is tested and limits), linking to the package
README for the full reference.

debug (`/debug/`): one page, `index` (sizes, quick start, the recorder, canvas apps, privacy, the report,
the receiver, limits), linking to the package README for every option and error code.

## Change the docs with the code

1. Change the README here in the code's PR, as `AGENTS.md` asks.
2. In a clone of the site, on a branch named `<user>/<topic>` from the latest `origin/main`:

   ```bash
   gh repo clone vie-stack/vie-stack.github.io
   cd vie-stack.github.io
   ```

   Edit the English page and its Vietnamese twin (same path under `docs/vi/`, same `order`). Keep
   code, API names and option names in English; translate the prose.

3. Write links as English site paths (`/hot-update/shell#options`); a heading that other
   pages link to has a fixed id (`## Options {#options}`), so the link works in both languages.
4. Build and check, then commit the sources and the built pages together:

   ```bash
   node src/build.mjs          # writes the pages; fails on a missing translation or a broken link or #id
   node src/build.mjs --check  # what that repository's CI runs
   node src/serve.mjs          # http://localhost:4400/micro/
   ```

5. Open the pull request there and link it from the code's PR (and back).

## Rules for the pages

- Nothing scrolls sideways at any width: code blocks wrap, tables become stacked rows below 640px.
  Do not add wide fixed-width content (ASCII diagrams, wide images, `white-space: nowrap`); draw a
  diagram with the HTML blocks the existing pages use (`<div class="figure"><div class="lanes">`,
  `<ol class="steps">`).
- Every English page has its Vietnamese page; the build fails otherwise.
- Say only what the code does today; a command written on a page must be one that was run.
- Do not name other UI libraries or products to compare with them.
