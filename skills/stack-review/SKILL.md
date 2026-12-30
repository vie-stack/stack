---
name: stack-review
description: Review a vie-stack pull request or local change against the repo's rules - package shape and exports, opt-in subpaths and bundle size, Chromium 68 compatibility, Module Federation hook use, errors, tests, docs, AGENTS.md and skills kept current, and PR conventions. Use when asked to review a PR, a branch or uncommitted changes in this repo, or to check work before opening a PR.
---

# Review a change

Start from the diff (`gh pr diff <n>` or `git diff origin/main...`) and read the whole changed
files, not only the hunks.

Present the review in this order:

1. **Purpose**: what the change is for and what it touches.
2. **Is the approach right**: right package and entry point, fits how the code already does it,
   a simpler shape? Say so even when there is nothing to fix.
3. **Findings**: concrete problems with file and line, most severe first, each marked blocking or
   a nit.
4. **Checks run**: the commands and their results, and what could not be checked (a real TV).

## Checklist

### Packages

- [ ] New entry points are in `exports`; the root entry imports no subpath.
- [ ] Runtime imports are `dependencies` or peers (no `dist/node_modules/` after `pnpm build`).
- [ ] Every `package.json` is `"license": "AGPL-3.0-only"` and a new package has a copy of the
      root `LICENSE` and a License section in its README (`pnpm license:check` passes); no code
      copied in under a license that forbids commercial licensing.
- [ ] `@module-federation/runtime` stays pinned; a version change updates the README's "Versions".

### Old engines (see `stack-opt-in-and-legacy`)

- [ ] No built-in newer than Chromium 68 in browser code; no class fields in shipped classes.
- [ ] `pnpm legacy` passes; a new polyfill is listed everywhere the skill says.

### Size

- [ ] `pnpm size` passes. A changed `scripts/size-baseline.json` is explained in the PR body.
- [ ] A new opt-in subpath has a size app and is in `OPT_IN`.
- [ ] No web app or package root imports `@vie-stack/nativescript` (the size check's `NATIVESCRIPT`);
      its root entry imports nothing of NativeScript.

### Module Federation and the host

- [ ] Federation hooks are passed through as they are; host hooks have names the runtime does not
      use.
- [ ] Errors are the package's error class (`MicroError`, `HotUpdateError`; `ApiError` with its
      `kind`) with the right `code`;
      the fallback order (plugins, app, host) holds.
- [ ] Nothing is fetched or run for a mini app the compat check refuses.

### Hot updates (see `stack-hot-update`)

- [ ] No file of a release is loaded by URL; a new reference pattern has a link kind, a test and
      an example check; what is not rewritten fails closed.
- [ ] The signature is checked on the payload string; a field the client acts on is inside it.
- [ ] Launch choice changes are in `decideLaunch` with tests; rollback still reaches the last
      good or the built-in version.
- [ ] No private key or `.keys/` folder in the diff.
- [ ] Desktop and phone apps: a change to the launch choice or rollback is made in the crate and
      in `launch`/`rollBack` of `src/app-indexeddb.ts` alike; `plain-hot-update-tauri` does not grow
      for the IndexedDB fallback.

### Debug recordings (see `stack-debug`)

- [ ] No typed text is kept, in memory either; what leaves goes through `redactRecording`; nothing is sent
      but by `sendRecording`.
- [ ] Every patch and listener has its undo and is in the restoring test; nothing of the recorder can throw
      into the app.
- [ ] A changed field of the recording raises `version`; the receiver still refuses strangers before it
      reads a body.

### The tvs CLI (see `stack-cli`)

- [ ] SDK tools run only through the `ToolRunner`; a new tool is a `ToolSpec` with a hint, and
      appears in `tvs doctor`.
- [ ] No password or key is asked for, read or written; signing stays in the SDK's profile.
- [ ] A command's tool calls are asserted with the fake runner; what was run on a real TV or
      desktop is in the PR body.
- [ ] Desktop: no cross-building is promised; `tauri.conf.json` stays generated from
      `tvs.config.ts`; an example's `Cargo.toml` keeps `license = "AGPL-3.0-only"`.
- [ ] Phones: no keystore, password or team secret is committed or put on a command line
      (passwords only from `TVS_ANDROID_*` env, `env:` references to the signing tools); the
      generated files (`tauri.conf.json`, `Info.ios.plist`, `src/plugins.rs`,
      `capabilities/tvs.json`, the plugin lines of `Cargo.toml`) are not edited by hand; what ran
      on an emulator, a simulator or a phone is in the PR body.
- [ ] A plugin of `@vie-stack/native` is opt in twice (its subpath, and `plugins` in the config);
      each command it adds is in its `build.rs` and `permissions/default.toml`; its crate keeps
      `license = "AGPL-3.0-only"`.

### Tests (see `stack-testing`)

- [ ] Each new behavior has a test that names it; errors assert `code` and the message.
- [ ] `pnpm test`, `pnpm typecheck` pass; `pnpm example:check` passes when the example or the
      preset changed, `pnpm subpixel:check` and `pnpm backdrop:check` when the renderer did, `pnpm debug:check` when
      `@js-stack/debug` did.

### Docs and guidance

- [ ] The package README covers every new option, hook, error code, default and limit.
- [ ] The docs website pages say the same (a linked PR in `vie-stack/vie-stack.github.io`, English
      and Vietnamese), or the PR says why none is needed.
- [ ] `AGENTS.md` and the affected skills match the code; new commands were run.
- [ ] `pnpm format:check` passes.
- [ ] `pnpm lint` reports no errors; no rule disabled inline (turn a misfiring rule off in `.oxlintrc.json` with a reason).

### PR

- [ ] Title and commits are plain sentences without `feat:`/`fix:` prefixes.
- [ ] The body opens with what and why, lists what was tested and how, says whether the sizes
      changed, and names what only a real device can confirm.
