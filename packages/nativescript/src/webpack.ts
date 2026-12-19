// The webpack side of an Apple TV build, for Node only. In the NativeScript project's
// webpack.config.js:
// const { withVieStack } = require("@vie-stack/nativescript/webpack");
// webpack.chainWebpack((config) => withVieStack(config, { src: "../src", publicDir: "../public" }));
import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { JsxLoaderOptions } from "./webpack-loader";

/** Options of {@link withVieStack}. */
export interface VieStackWebpackOptions {
  /**
   * The app's source folders (the web build's `src/`), whose .tsx and .jsx files get the Solid JSX
   * loader. Relative paths are from the project folder. Default: every .tsx and .jsx file outside
   * `node_modules`.
   */
  src?: string | string[];
  /** The JSX the loader compiles: the renderer module the JSX imports (see `JsxLoaderOptions`). */
  jsx?: JsxLoaderOptions;
  /** Import names to paths, as `resolve.alias` in the web build's Vite config. */
  alias?: Record<string, string>;
  /**
   * Packages with no Apple TV build (a player on a `<video>` element, a TV vendor's SDK) that pages
   * the app does not open there still import: each resolves to an empty module.
   */
  stubs?: string[];
  /**
   * The web build's `public/` folder: its files are copied to the app folder, where the URLs the
   * app uses for them (`./img/a.png`, `/fonts/b.woff`) find them. Relative to the project folder.
   */
  publicDir?: string;
  /**
   * More `import.meta.env` members (`VITE_API_URL`, ...). `MODE`, `DEV`, `PROD`, `SSR` (`false`) and
   * `BASE_URL` (`"/"`, which the shims read from the app folder) are defined as Vite defines them; a member given here wins.
   */
  env?: Record<string, unknown>;
  /** Package export conditions to add before the defaults (`browser`, `import`, `module`, the mode's, `default`). */
  conditions?: string[];
  /**
   * Keeps the type check of the bundle that `@nativescript/webpack` runs. Default `false`: the web
   * build does not type-check either, and `src/` has its own tsconfig.
   */
  typeCheck?: boolean;
  /** The `webpack` module, for `DefinePlugin` and `IgnorePlugin`. Default: the project's own. */
  webpack?: WebpackModule;
}

/** The part of the `webpack` module the helper uses. */
export interface WebpackModule {
  DefinePlugin: new (definitions: Record<string, unknown>) => unknown;
  IgnorePlugin: new (options: { resourceRegExp: RegExp }) => unknown;
}

/** The part of a webpack-chain `Config` (what `chainWebpack` hands over) the helper uses. */
export interface ChainConfig {
  get(name: string): unknown;
  set(name: string, value: unknown): unknown;
  resolve: {
    modules: { add(path: string): unknown; values(): string[]; clear(): unknown };
    alias: { set(name: string, value: string | false): unknown };
    extensions: { add(ext: string): unknown; values(): string[] };
    get(name: string): unknown;
    set(name: string, value: unknown): unknown;
  };
  module: { rule(name: string): ChainRule };
  plugin(name: string): ChainPlugin;
  optimization: { get(name: string): unknown; set(name: string, value: unknown): unknown };
  plugins: { has(name: string): boolean; delete(name: string): unknown };
}

/** A webpack-chain rule. */
export interface ChainRule {
  test(test: RegExp): ChainRule;
  include: { add(path: string): unknown };
  exclude: { add(path: RegExp): unknown };
  use(name: string): { loader(path: string): { options(options: object): unknown } };
}

/** A webpack-chain plugin. */
export interface ChainPlugin {
  use(plugin: unknown, args?: unknown[]): unknown;
  tap(fn: (args: unknown[]) => unknown[]): unknown;
}

/** The loader `withVieStack` puts on .tsx and .jsx files. */
export const JSX_LOADER = loaderPath();

function loaderPath(): string {
  const js = fileURLToPath(new URL("./webpack-loader.js", import.meta.url));
  // From source (the tests), the loader is the .ts beside this file.
  return existsSync(js) ? js : js.replace(/\.js$/, ".ts");
}

/** The `import.meta.env` definitions for `mode`, as Vite makes them, with `env` over them. */
export function envDefinitions(mode: string, env: Record<string, unknown> = {}): Record<string, string> {
  const all: Record<string, unknown> = {
    MODE: mode,
    DEV: mode === "development",
    PROD: mode !== "development",
    SSR: false,
    BASE_URL: "/",
  };
  for (const k in env) all[k] = env[k];
  const out: Record<string, string> = { "import.meta.env": JSON.stringify(all) };
  for (const k in all) out["import.meta.env." + k] = JSON.stringify(all[k]);
  return out;
}

const DEFAULT_CONDITIONS = ["browser", "import", "module"];

/**
 * Teaches `@nativescript/webpack`'s config (a webpack-chain `Config`) to build an app's `src/` the
 * way its web Vite build does: Solid JSX compiled for `@js-stack/renderer/solid` (universal mode,
 * by `@solidjs/compiler`), `.tsx`/`.jsx` resolved and `./a.js` found as `./a.ts`, packages
 * resolved with the `browser` condition (the base config asks for `node`, which gives `solid-js`'s
 * server build), the web build's aliases, `import.meta.env`, the `public/` files copied into the
 * app, packages with no Apple TV build stubbed, and the bundle's type check off. Returns `config`.
 */
export function withVieStack<C extends ChainConfig>(config: C, options: VieStackWebpackOptions = {}): C {
  const project = process.cwd();
  const from = (p: string) => (isAbsolute(p) ? p : resolve(project, p));
  const mode = String(config.get("mode") || "production");
  const webpack = options.webpack || (createRequire(join(project, "package.json"))("webpack") as WebpackModule);

  for (const ext of [".tsx", ".jsx"])
    if (config.resolve.extensions.values().indexOf(ext) < 0) config.resolve.extensions.add(ext);
  config.resolve.set("extensionAlias", { ".js": [".ts", ".tsx", ".js"], ".jsx": [".tsx", ".jsx"] });
  const conditions = (options.conditions || []).concat(DEFAULT_CONDITIONS, [
    mode === "development" ? "development" : "production",
    "default",
  ]);
  config.resolve.set(
    "conditionNames",
    conditions.filter((c, i) => conditions.indexOf(c) === i),
  );

  // Packages from the project's own node_modules first: the app's src/ sits outside the project, and
  // a second copy of solid-js (the web build's, next to src/) would split the app's reactivity.
  const modules = config.resolve.modules.values();
  const own = join(project, "node_modules");
  config.resolve.modules.clear();
  config.resolve.modules.add(own);
  for (const m of modules.length > 0 ? modules : ["node_modules"]) if (m !== own) config.resolve.modules.add(m);

  const rule = config.module.rule("vie-stack-jsx").test(/\.[jt]sx$/);
  const src = options.src === undefined ? [] : Array.isArray(options.src) ? options.src : [options.src];
  // Webpack matches a file by its real path: a linked src/ is included by where it lives.
  if (src.length > 0) for (const s of src) rule.include.add(existsSync(from(s)) ? realpathSync(from(s)) : from(s));
  else rule.exclude.add(/[\\/]node_modules[\\/]/);
  rule
    .use("vie-stack-jsx")
    .loader(JSX_LOADER)
    .options(options.jsx || {});

  const alias = options.alias || {};
  for (const name in alias) config.resolve.alias.set(name, from(alias[name]!));
  for (const name of options.stubs || []) config.resolve.alias.set(name, false);

  // Webpack defines import.meta.env itself from `optimization.nodeEnv`, with the values of its
  // `node` target (`SSR` true, `BASE_URL` the bundle's public path); a second definition of a
  // member is a conflict whose winner is an accident. So its own are turned off and all made here,
  // with the `process.env.NODE_ENV` it also defined.
  const nodeEnv = config.optimization.get("nodeEnv");
  config.optimization.set("nodeEnv", false);
  const definitions: Record<string, string> = envDefinitions(mode, options.env);
  definitions["process.env.NODE_ENV"] = JSON.stringify(typeof nodeEnv === "string" ? nodeEnv : mode);
  config.plugin("vie-stack-env").use(webpack.DefinePlugin, [definitions]);
  // The canvas polyfill asks for optional packages (audio, gamepads) inside a try/catch.
  config
    .plugin("vie-stack-ignore-optional")
    .use(webpack.IgnorePlugin, [{ resourceRegExp: /^@nativescript\/(audio-context|canvas-gamepad)$/ }]);

  if (options.publicDir) {
    const dir = from(options.publicDir);
    config.plugin("CopyWebpackPlugin").tap((args) => {
      const first = (args[0] || {}) as { patterns?: object[] };
      first.patterns = (first.patterns || []).concat([{ from: dir, to: ".", noErrorOnMissing: true }]);
      args[0] = first;
      return args;
    });
  }

  if (!options.typeCheck && config.plugins.has("ForkTsCheckerWebpackPlugin"))
    config.plugins.delete("ForkTsCheckerWebpackPlugin");
  return config;
}
