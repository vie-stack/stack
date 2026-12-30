---
name: stack-new-package
description: Add a new package to the vie-stack monorepo - packages/<name> with package.json exports, the shared rolldown build, tsconfig files, Vitest from source, size-check apps, the Chromium 68 legacy check, a full README and the AGENTS.md entry. Use when asked to create a new @vie-stack/* or @js-stack/* package or to split code into one.
---

# Add a package

Read `AGENTS.md` first. `packages/micro` is the complete example: copy its shape.
`packages/hot-update` shows the rest: a package that depends on another workspace package, a
Node-only subpath with its own folder (`src/node/`), and a CLI (`bin/`). `packages/api` is a
`@js-stack` package: no dependency, a framework-free root entry, and a framework integration as an
opt-in subpath with optional peers. `packages/renderer` shows a nested subpath
(`./solid/jsx-runtime` from `src/solid/jsx-runtime.ts`) and an optional workspace peer
(`@vie-stack/focus`, imported only as a type). `packages/player` shows interchangeable parts
(providers) as sibling subpaths that never import each other, one plain size app per part, and
tests that need a DOM (`// @vitest-environment happy-dom`, `happy-dom` in its devDependencies).
`packages/debug` is a browser package with a Node-only receiver and CLI (`./node`, `bin/`) and a check of
its own in a real browser (`scripts/debug-check.mjs`).
`packages/cli` is a tool, not a library: a devDependency of apps with a tiny root entry (types and
`defineConfig`), everything else in `./node` with a `bin/`; it has no size app, and the size check
instead fails when any app holds a module of it.

The scope: `@vie-stack/<name>` for a package made for TV apps; `@js-stack/<name>` for one that works
in any JavaScript project (browsers, Node 18+, Deno, Bun, workers) and whose root entry imports no
framework. The folder is `packages/<name>` either way.

## Files

```text
packages/<name>/
  package.json          name @vie-stack/<name> (or @js-stack/<name>), "type": "module", "sideEffects": false, exports
  rolldown.config.js    export default packageConfig(import.meta.dirname)
  tsconfig.json         extends ../../tsconfig.base.json, include ["src", "test"]
  tsconfig.build.json   rootDir src, outDir dist, include ["src"], excludes tests
  README.md             the package's full docs, ending with a License section
  LICENSE               a copy of the root LICENSE (cp LICENSE packages/<name>/)
  bin/<cli>.js          only for a CLI: imports the built Node subpath (in "bin" and "files")
  src/index.ts          the root entry
  src/<sub>.ts          one file per opt-in subpath
  test/*.test.ts        tests (Vitest)
```

`package.json`:

- `"license": "AGPL-3.0-only"` (after `version`); `pnpm license:check` fails without it.
- `"files": ["dist"]` (npm adds the package's `LICENSE` and `README.md` on its own), `"main"`/`"types"` pointing at `dist/index.*`.
- `exports`: one entry per entry point, `"./<sub>": { "types": "./dist/<sub>.d.ts", "import":
"./dist/<sub>.js" }`. `packageConfig` builds each from `src/<sub>.ts`; nothing else to configure.
- `scripts`: `"build": "rolldown -c rolldown.config.js && tsc -p tsconfig.build.json --emitDeclarationOnly"`,
  `"typecheck": "tsc -p tsconfig.json --noEmit"`.
- Every package imported at runtime is in `dependencies` or `peerDependencies`; peers only an
  opt-in subpath needs are optional (`peerDependenciesMeta`). Otherwise the build bundles them into
  `dist` (you will see `dist/node_modules/...`).
- Workspace packages depend on each other with `"workspace:*"`.

Then:

1. Add the package to the root `package.json` `devDependencies` as `"@vie-stack/<name>": "workspace:*"` (or `@js-stack/<name>`)
   (the size check bundles from the root) and run `pnpm install`.
2. Vitest and the size check need no config: `vitest.config.js` maps `@vie-stack/<name>`,
   `@js-stack/<name>` and their `/<sub>` to `src` by name.
3. Add size apps in `scripts/size/` (a `plain-<name>.ts` for the root entry, one app per opt-in
   subpath) and extend `OPT_IN` (and `HOST_SIDE` for host-only code) in `scripts/size-check.mjs`;
   then `node scripts/size-check.mjs --write`. Every size app must contain a module of some
   package's `dist` (the check uses it to see that the packages are built). A package that has
   nothing to do with micro gets its own plain app and the rule that keeps the two apart (as
   `plain-api` and the TV plain apps).
   See the `stack-opt-in-and-legacy` skill.
4. If the package has Node-only modules (a Vite plugin, release tooling), name the subpath `vite`
   or `node` and put helper modules in `src/node/`: `NODE_ONLY` in `scripts/legacy-check.mjs`
   skips `dist/vite.js`, `dist/node.js`, `dist/node/`, `dist/webpack.js` and
   `dist/webpack-loader.js` (`@vie-stack/nativescript`'s webpack helper). Another name needs a
   change there. A Node subpath that a CommonJS config file `require()`s (as `webpack.config.js`
   does) needs a `default` condition next to `import` in its export.
5. Write `README.md` (what it is, install, usage of each entry point, options, rules, what is
   tested on old engines, limits, and last the License section, copied from another package's
   README) and add one row to the table in the root `README.md`. Give it
   docs pages on the website too: `docs/{en,vi}/<name>/` in `vie-stack/vie-stack.github.io` (the page
   `/<name>/`), linked from the README and from the homepage's stack card (its `docs` list in
   `data/stacks.json`); see the `stack-docs` skill.
6. Add the package to the table in `AGENTS.md` and to every skill it changes.

## Check

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm test
pnpm size
pnpm legacy
pnpm license:check
pnpm format:check
pnpm lint
```
