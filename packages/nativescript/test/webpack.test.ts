import { mkdtempSync, mkdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { envDefinitions, JSX_LOADER, withVieStack, type ChainConfig } from "@vie-stack/nativescript/webpack";
import loader, { compileJsx, moduleNameFor } from "@vie-stack/nativescript/webpack-loader";

class FakePlugin {
  declare args: unknown;
  constructor(args: unknown) {
    this.args = args;
  }
}
const webpack = {
  DefinePlugin: class extends FakePlugin {},
  IgnorePlugin: class extends FakePlugin {},
};

/** The part of webpack-chain the helper uses, recording what it is told, with the base config's values. */
function fakeChain(mode = "production") {
  const set = (list: string[]) => ({
    add: (v: string) => list.push(v),
    values: () => list.slice(),
    clear: () => (list.length = 0),
  });
  const resolveValues: Record<string, unknown> = {};
  const alias: Record<string, string | false> = {};
  const extensions = [".tvos.ts", ".ios.ts", ".ts", ".js"];
  const modules: string[] = [];
  const rules: Record<
    string,
    { test?: RegExp; include: string[]; exclude: RegExp[]; loader?: string; options?: object }
  > = {};
  const plugins: Record<string, { plugin?: unknown; args?: unknown[]; taps: ((a: unknown[]) => unknown[])[] }> = {
    ForkTsCheckerWebpackPlugin: { taps: [] },
    CopyWebpackPlugin: { args: [{ patterns: [{ from: "assets/**" }] }], taps: [] },
  };
  const optimization: Record<string, unknown> = { nodeEnv: undefined };
  const values: Record<string, unknown> = { mode };
  const config: ChainConfig = {
    get: (k) => values[k],
    set: (k, v) => (values[k] = v),
    resolve: {
      alias: { set: (k, v) => (alias[k] = v) },
      extensions: set(extensions),
      modules: set(modules),
      get: (k) => resolveValues[k],
      set: (k, v) => (resolveValues[k] = v),
    },
    module: {
      rule(name) {
        const r = (rules[name] = rules[name] || { include: [], exclude: [] });
        const rule = {
          test: (t: RegExp) => ((r.test = t), rule),
          include: { add: (p: string) => r.include.push(p) },
          exclude: { add: (p: RegExp) => r.exclude.push(p) },
          use: () => ({ loader: (l: string) => ((r.loader = l), { options: (o: object) => (r.options = o) }) }),
        };
        return rule;
      },
    },
    plugin(name) {
      const p = (plugins[name] = plugins[name] || { taps: [] });
      return {
        use: (plugin: unknown, args?: unknown[]) => ((p.plugin = plugin), (p.args = args)),
        tap: (fn: (a: unknown[]) => unknown[]) => {
          p.taps.push(fn);
          p.args = fn(p.args || []);
        },
      };
    },
    plugins: { has: (n) => n in plugins, delete: (n) => delete plugins[n] },
    optimization: { get: (k) => optimization[k], set: (k, v) => (optimization[k] = v) },
  };
  return { config, resolveValues, alias, extensions, modules, rules, plugins, optimization };
}

describe("withVieStack", () => {
  it("compiles the app's .tsx and .jsx with the Solid JSX loader, only in src", () => {
    const c = fakeChain();
    withVieStack(c.config, { webpack, src: "../src", jsx: { moduleName: "@js-stack/renderer/solid" } });
    const rule = c.rules["vie-stack-jsx"]!;
    expect(rule.test!.test("App.tsx") && rule.test!.test("a.jsx") && !rule.test!.test("a.ts")).toBe(true);
    expect(rule.include).toEqual([resolve(process.cwd(), "../src")]);
    expect(rule.loader).toBe(JSX_LOADER);
    expect(rule.options).toEqual({ moduleName: "@js-stack/renderer/solid" });
    expect(c.extensions).toEqual([".tvos.ts", ".ios.ts", ".ts", ".js", ".tsx", ".jsx"]);
    expect(c.resolveValues.extensionAlias).toEqual({ ".js": [".ts", ".tsx", ".js"], ".jsx": [".tsx", ".jsx"] });
  });

  it("includes a linked src by its real path, and every .tsx outside node_modules without src", () => {
    const dir = mkdtempSync(join(tmpdir(), "tvs-wp-"));
    mkdirSync(join(dir, "real"));
    symlinkSync(join(dir, "real"), join(dir, "link"));
    const linked = fakeChain();
    withVieStack(linked.config, { webpack, src: join(dir, "link") });
    expect(linked.rules["vie-stack-jsx"]!.include[0]).toMatch(/real$/);
    const all = fakeChain();
    withVieStack(all.config, { webpack });
    expect(all.rules["vie-stack-jsx"]!.include).toEqual([]);
    expect(all.rules["vie-stack-jsx"]!.exclude[0]!.test("/a/node_modules/b.jsx")).toBe(true);
  });

  it("resolves packages for the browser, from the project's own node_modules first", () => {
    const dev = fakeChain("development");
    withVieStack(dev.config, { webpack, conditions: ["solid"] });
    expect(dev.resolveValues.conditionNames).toEqual([
      "solid",
      "browser",
      "import",
      "module",
      "development",
      "default",
    ]);
    expect(dev.modules).toEqual([join(process.cwd(), "node_modules"), "node_modules"]);
    const prod = fakeChain();
    withVieStack(prod.config, { webpack });
    expect(prod.resolveValues.conditionNames).toContain("production");
  });

  it("sets the aliases and stubs the packages with no Apple TV build", () => {
    const c = fakeChain();
    withVieStack(c.config, { webpack, alias: { theme: "../src/theme.ts", abs: "/x/y.ts" }, stubs: ["shaka-player"] });
    expect(c.alias).toEqual({
      theme: resolve(process.cwd(), "../src/theme.ts"),
      abs: "/x/y.ts",
      "shaka-player": false,
    });
  });

  it("defines import.meta.env as Vite does, in place of webpack's own", () => {
    const c = fakeChain("development");
    withVieStack(c.config, { webpack, env: { VITE_API: "https://api.tv", BASE_URL: "./" } });
    const env = c.plugins["vie-stack-env"]!;
    expect(env.plugin).toBe(webpack.DefinePlugin);
    const defs = env.args![0] as Record<string, string>;
    expect(defs["import.meta.env.MODE"]).toBe('"development"');
    expect(defs["import.meta.env.DEV"]).toBe("true");
    expect(defs["import.meta.env.PROD"]).toBe("false");
    expect(defs["import.meta.env.SSR"]).toBe("false");
    expect(defs["import.meta.env.BASE_URL"]).toBe('"./"');
    expect(defs["import.meta.env.VITE_API"]).toBe('"https://api.tv"');
    expect(JSON.parse(defs["import.meta.env"]!)).toMatchObject({ MODE: "development", VITE_API: "https://api.tv" });
    expect(defs["process.env.NODE_ENV"]).toBe('"development"');
    expect(c.optimization.nodeEnv).toBe(false);
    expect(envDefinitions("production")["import.meta.env.BASE_URL"]).toBe('"/"');
  });

  it("copies public/ into the app folder, keeps the base copy rules, and drops the bundle's type check", () => {
    const c = fakeChain();
    withVieStack(c.config, { webpack, publicDir: "../public" });
    const patterns = (c.plugins.CopyWebpackPlugin!.args![0] as { patterns: object[] }).patterns;
    expect(patterns).toEqual([
      { from: "assets/**" },
      { from: resolve(process.cwd(), "../public"), to: ".", noErrorOnMissing: true },
    ]);
    expect(c.plugins.ForkTsCheckerWebpackPlugin).toBeUndefined();
    const checked = fakeChain();
    withVieStack(checked.config, { webpack, typeCheck: true });
    expect(checked.plugins.ForkTsCheckerWebpackPlugin).toBeDefined();
  });

  it("ignores the polyfill's optional packages", () => {
    const c = fakeChain();
    withVieStack(c.config, { webpack });
    const ignore = c.plugins["vie-stack-ignore-optional"]!;
    expect(ignore.plugin).toBe(webpack.IgnorePlugin);
    expect((ignore.args![0] as { resourceRegExp: RegExp }).resourceRegExp.test("@nativescript/audio-context")).toBe(
      true,
    );
  });
});

const APP = `/** @jsxImportSource @js-stack/renderer/solid */
import { createSignal } from "solid-js";
import type { Node } from "@js-stack/renderer";
interface Props { label: string; node?: Node }
export function Button(props: Props) {
  const [focused, setFocused] = createSignal<boolean>(false);
  return <view w={200} focusable onFocusChange={(f: boolean) => setFocused(f)} color={focused() ? "#fff" : "#000"}>
    <text>{props.label}</text>
  </view>;
}
`;

describe("the JSX loader", () => {
  it("compiles Solid JSX for @js-stack/renderer/solid and strips the types", async () => {
    const out = await compileJsx(APP, "/app/src/Button.tsx", process.cwd());
    expect(out.code).toMatch(/from "@js-stack\/renderer\/solid"/);
    expect(out.code).toMatch(/createElement\("view"/);
    expect(out.code).not.toMatch(/interface Props|: boolean|<view|import type/);
    // The type-only import is gone; solid-js stays.
    expect(out.code).not.toMatch(/"@js-stack\/renderer"/);
    expect(out.code).toMatch(/from "solid-js"/);
  });

  it("compiles .jsx with a source map, and per file to another renderer", async () => {
    const jsx = "export const A = () => <view w={1} />;";
    const out = await compileJsx(
      jsx,
      "/app/src/other/A.jsx",
      process.cwd(),
      { moduleNames: [{ test: "/other/", moduleName: "other-renderer" }] },
      true,
    );
    expect(out.code).toMatch(/from "other-renderer"/);
    expect(out.map).toBeTruthy();
    expect(moduleNameFor("C:\\app\\src\\x.tsx")).toBe("@js-stack/renderer/solid");
  });

  it("runs as a webpack loader, and passes a compile error on", async () => {
    const run = (source: string) =>
      new Promise<{ error: Error | null; code?: string }>((done) =>
        loader.call(
          {
            resourcePath: "/app/src/x.tsx",
            rootContext: process.cwd(),
            getOptions: () => ({}),
            async: () => (error, code) => done({ error, code }),
          },
          source,
        ),
      );
    const ok = await run(APP);
    expect(ok.error).toBe(null);
    expect(ok.code).toMatch(/createElement/);
    const bad = await run("export const A = () => <view>;");
    expect(bad.error).toBeInstanceOf(Error);
  });
});
