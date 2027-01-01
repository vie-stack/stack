// The build preset, for Node (vite.config): import { microFederation } from "@js-stack/micro/vite".
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { federation, type ModuleFederationOptions } from "@module-federation/vite";
import { transformWithOxc } from "vite";
import { settleClassic, writeClassic } from "./node/classic";
import { librariesGroup, type SplitOptions } from "./node/split";

/** The JavaScript target of the TV preset: Chromium 68, the engine of older webOS and Tizen TVs. */
export const TV_TARGET = "chrome68";

/** The JavaScript target of the webOS 4 preset: Chrome 53, which has no ES modules and no `import()`. */
export const WEBOS4_TARGET = "chrome53";

/**
 * Packages shared as singletons by default, when the app depends on them: one copy for the host
 * and every mini app. Framework runtimes only. A trailing `*` matches a scope.
 */
export const DEFAULT_SINGLETONS = ["solid-js", "@solidjs/*", "react", "react-dom", "vue"];

/** Singletons the TV preset adds to {@link DEFAULT_SINGLETONS}: the Solid TV renderer and its UI kit. */
export const TV_SINGLETONS = ["@solidtv/solid", "@solidtv/renderer", "@tv-ui/*"];

/**
 * A preset of defaults for a kind of app. `"tv"`: build for Chromium 68 ({@link TV_TARGET}), put
 * the legacy polyfills (`@js-stack/micro/polyfills`) first in index.html, and share
 * {@link TV_SINGLETONS} too. `"webos4"`: the same for Chrome 53 ({@link WEBOS4_TARGET}), with the
 * polyfills it needs too (`WEBOS4_POLYFILLS`), and each output one classic script (`classic`).
 */
export type MicroPreset = "tv" | "webos4";

export type { SplitOptions } from "./node/split";

type SharedConfig = Exclude<NonNullable<ModuleFederationOptions["shared"]>, string[]>;

/** Options of {@link sharedSingletons}. */
export interface SharedSingletonsOptions {
  /** The folder of the app's package.json. Default: the current directory. */
  root?: string;
  /**
   * Package names or `@scope/*` patterns to share as singletons. Default {@link DEFAULT_SINGLETONS},
   * and {@link TV_SINGLETONS} with a `preset`.
   */
  singletons?: string[];
  /** A preset of defaults ({@link MicroPreset}); only its singletons matter here. Default none. */
  preset?: MicroPreset;
}

function singletonList(preset: MicroPreset | undefined, singletons: string[] | undefined): string[] {
  if (singletons) return singletons;
  return preset ? DEFAULT_SINGLETONS.concat(TV_SINGLETONS) : DEFAULT_SINGLETONS;
}

/**
 * The `shared` config for the app's dependencies that match the singleton list: each one a
 * singleton whose `requiredVersion` is the range in package.json (for a `workspace:` range, `^`
 * and the installed version). The host's versions and the mini apps' ranges end up in each
 * `mf-manifest.json`, where the host's compat check reads them.
 */
export function sharedSingletons(options: SharedSingletonsOptions = {}): SharedConfig {
  const root = options.root ?? process.cwd();
  const patterns = singletonList(options.preset, options.singletons);
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const deps: Record<string, string> = { ...pkg.peerDependencies, ...pkg.dependencies };
  const require = createRequire(join(root, "package.json"));
  const out: SharedConfig = {};
  for (const name of Object.keys(deps).sort()) {
    if (!patterns.some((p) => (p.endsWith("*") ? name.startsWith(p.slice(0, -1)) : name === p))) continue;
    let range: string | undefined = deps[name];
    if (!/^[\^~><=\d*x]/.test(range)) range = installed(require, name);
    // An explicit shareKey (the name itself) stops @module-federation/vite from also sharing its
    // built-in list of the package's subpaths in dev, which for solid-js are Solid 1 subpaths that
    // Solid 2 no longer has (solid-js/web, solid-js/jsx-dev-runtime, ...).
    out[name] = { singleton: true, shareKey: name, ...(range ? { requiredVersion: range } : {}) };
  }
  return out;
}

function installed(require: NodeJS.Require, name: string): string | undefined {
  try {
    return "^" + JSON.parse(readFileSync(require.resolve(name + "/package.json"), "utf8")).version;
  } catch {
    return undefined;
  }
}

/** Options of {@link microFederation}: Module Federation's own, plus the preset's. */
export interface MicroFederationOptions extends ModuleFederationOptions {
  /**
   * A preset of defaults ({@link MicroPreset}). `"tv"` sets `buildTarget`, `polyfills` and
   * `singletons` for TV engines, and `"webos4"` also `classic`; an option set here wins over the
   * preset. Default none.
   */
  preset?: MicroPreset;
  /**
   * Package names or `@scope/*` patterns to share as singletons. Default {@link DEFAULT_SINGLETONS},
   * plus {@link TV_SINGLETONS} with a `preset`.
   */
  singletons?: string[];
  /** The folder of the app's package.json. Default: the current directory. */
  root?: string;
  /**
   * Vite's `build.target` when the config sets none. `false` leaves Vite's default. Default `false`,
   * {@link TV_TARGET} with `preset: "tv"` and {@link WEBOS4_TARGET} with `preset: "webos4"`.
   */
  buildTarget?: string | false;
  /**
   * Put the legacy polyfills (`LEGACY_POLYFILLS` of `@js-stack/micro/polyfills`) first in
   * index.html (a mini app's index.html too, for running it alone). Default `false`, and `true`
   * with a `preset`; `preset: "webos4"` puts `WEBOS4_POLYFILLS` there too.
   */
  polyfills?: boolean;
  /**
   * Write plain scripts instead of ES modules, for engines without `import()` and for pages opened
   * from `file:`: `remoteEntry.js` is one script that sets a global (type `"global"` in
   * `mf-manifest.json`), and each page loads one script. Every lazy part is then in that script.
   * Only `vite build` does so. Default `false`, and `true` with `preset: "webos4"`.
   */
  classic?: boolean;
  /**
   * With `classic`, for a mini app: keep its chunks as files of their own, each a plain script, in place of one
   * script. `remoteEntry.js` is then a small one that loads them, `import()` loads what it names when it is called,
   * and the packages of `node_modules` are apart from the mini app's code, so an update of that code leaves
   * their file as it is. Vite's `build.rolldownOptions.output.codeSplitting.groups` choose other files.
   * `@js-stack/hot-update` updates either kind. Default `false`: one script.
   */
  split?: boolean | SplitOptions;
}

/**
 * `@module-federation/vite` with the js-stack defaults: the app's framework singletons shared (see
 * {@link sharedSingletons}; entries in `shared` win), `mf-manifest.json` emitted, type generation
 * off, and `remoteEntry.js` as the entry file name. Use it for the host and for every mini app.
 * `preset: "tv"` also builds for Chromium 68 and adds the legacy polyfills and the TV singletons;
 * `preset: "webos4"` does so for Chrome 53, as classic scripts.
 *
 * ```js
 * // vite.config.js of a mini app
 * plugins: [microFederation({ name: "news", exposes: { "./entry": "./src/entry.tsx" } })]
 * // vite.config.js of the host
 * plugins: [microFederation({ name: "shell" })]
 * // a host for TVs
 * plugins: [microFederation({ name: "shell", preset: "tv" })]
 * ```
 */
export function microFederation(options: MicroFederationOptions): any[] {
  const { preset, singletons, root, buildTarget, polyfills, classic, split, shared, ...mf } = options;
  const webos4 = preset === "webos4";
  const defaults = sharedSingletons({ root, singletons: singletonList(preset, singletons) });
  const own = Array.isArray(shared) ? Object.fromEntries(shared.map((name) => [name, {}])) : shared;
  const target = buildTarget !== undefined ? buildTarget : webos4 ? WEBOS4_TARGET : preset ? TV_TARGET : false;
  const withPolyfills = polyfills !== undefined ? polyfills : !!preset;
  const asClassic = classic !== undefined ? classic : webos4;
  const exposes = !!mf.exposes && Object.keys(mf.exposes).length > 0;
  if (split && !(asClassic && exposes))
    throw new Error(`split is for a mini app (with exposes) built as plain scripts (classic, or preset: "webos4").`);
  let resolvedTarget: unknown = target;
  const build = {
    name: "js-stack-micro:build",
    enforce: "post" as const,
    config(config: { build?: { target?: unknown } }) {
      if (target && !(config.build && config.build.target)) return { build: { target } };
    },
    configResolved(config: { build: { target: unknown } }) {
      resolvedTarget = config.build.target;
    },
    async transformIndexHtml() {
      if (!withPolyfills) return [];
      // Loaded only when asked for, so a config without the polyfills never reads them.
      const { LEGACY_POLYFILLS, WEBOS4_POLYFILLS } = await import("./polyfills");
      const children = webos4 ? LEGACY_POLYFILLS + "\n" + WEBOS4_POLYFILLS : LEGACY_POLYFILLS;
      return [{ tag: "script", children, injectTo: "head-prepend" as const }];
    },
    // The federation plugin emits some scripts (the host's bootstrap) as plain assets, which Vite
    // does not lower to build.target: lower them here.
    async generateBundle(
      _: unknown,
      bundle: Record<string, { type: string; fileName: string; source?: string | Uint8Array }>,
    ) {
      if (!resolvedTarget || resolvedTarget === "esnext") return;
      const targets = Array.isArray(resolvedTarget) ? resolvedTarget : [resolvedTarget as string];
      for (const file of Object.values(bundle)) {
        if (file.type !== "asset" || !/\.m?js$/.test(file.fileName) || file.source === undefined) continue;
        const code = typeof file.source === "string" ? file.source : new TextDecoder().decode(file.source);
        const out = await transformWithOxc(code, file.fileName, { lang: "js", target: targets });
        file.source = out.code;
      }
    },
  };
  // The chunks have no hash in their names yet: `splitRemote` gives each file the hash of what is in it.
  let libraries: ReturnType<typeof librariesGroup> | undefined;
  const splitOutput = (assets: string, root: string) => ({
    entryFileNames: `${assets}/[name].js`,
    chunkFileNames: `${assets}/[name].js`,
    minifyInternalExports: false,
    codeSplitting: {
      groups: [(libraries = librariesGroup(split === true ? {} : (split as SplitOptions), root)).group],
    },
  });
  let resolved: { build: { target: never; minify: never; write: boolean } } | undefined;
  let written: { dir: string; files: Record<string, string>; entry: string } | undefined;
  // After every other plugin has written its files: it bundles what is in the output folder.
  const scripts = {
    name: "js-stack-micro:classic",
    apply: "build" as const,
    enforce: "post" as const,
    config(config: { build?: { cssCodeSplit?: unknown; assetsDir?: string }; root?: string }) {
      const own = config.build || {};
      // There is no chunk left to preload, nor to load a style sheet with. The federation plugin has set its own
      // `modulePreload` before, which this one replaces.
      const modulePreload = {
        polyfill: false,
        resolveDependencies: (_: string, deps: string[]) => deps.filter((d) => !d.endsWith(".js")),
      };
      return {
        build: {
          modulePreload,
          ...(own.cssCodeSplit === undefined ? { cssCodeSplit: false } : {}),
          ...(split
            ? { rolldownOptions: { output: splitOutput(own.assetsDir || "assets", config.root || process.cwd()) } }
            : {}),
        },
      };
    },
    configResolved(config: NonNullable<typeof resolved> & { build: { rolldownOptions?: { output?: unknown } } }) {
      resolved = config;
      const { output } = config.build.rolldownOptions || {};
      for (const o of (Array.isArray(output) ? output : [output]) as ({ format?: string } | undefined)[])
        if (o && (o.format === "iife" || o.format === "umd"))
          throw new Error(
            `output.format is "${o.format}", set by the Vite config or by a plugin that builds for old browsers. Turn ` +
              `that off there (in a plugin, its option for one classic script): plain scripts are made of the ES modules.`,
          );
    },
    buildEnd(this: Parameters<NonNullable<typeof libraries>["read"]>[0], error?: Error) {
      if (libraries && !error) libraries.read(this);
    },
    writeBundle: {
      order: "post" as const,
      sequential: true,
      async handler(output: { dir?: string }, bundle: Record<string, { type: string }>) {
        const names = Object.keys(bundle);
        const file = mf.filename || "remoteEntry.js";
        const files = await writeClassic({
          dir: output.dir!,
          target: resolved!.build.target,
          minify: resolved!.build.minify,
          chunks: names.filter((n) => bundle[n].type === "chunk"),
          pages: names.filter((n) => n.endsWith(".html")),
          manifests: names.filter((n) => /(^|\/)mf-(manifest|stats)\.json$/.test(n)),
          split: !!split,
          ...(exposes ? { remote: { file, global: mf.name } } : {}),
        });
        written = exposes ? { dir: output.dir!, files, entry: file } : undefined;
      },
    },
    closeBundle: {
      order: "post" as const,
      sequential: true,
      handler() {
        if (written) settleClassic(written.dir, written.files, written.entry);
        written = undefined;
      },
    },
  };
  return [
    ...federation({
      filename: "remoteEntry.js",
      manifest: true,
      dts: false,
      ...mf,
      shared: { ...defaults, ...own },
    }),
    build,
    ...(asClassic ? [scripts] : []),
  ];
}
