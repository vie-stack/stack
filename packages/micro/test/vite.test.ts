import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, expect, test, vi } from "vitest";

// The options microFederation passes to @module-federation/vite, captured instead of building.
const passed: Array<Record<string, any>> = [];
vi.mock("@module-federation/vite", () => ({
  federation: (options: Record<string, any>) => {
    passed.push(options);
    return [];
  },
}));

const { DEFAULT_SINGLETONS, TV_SINGLETONS, TV_TARGET, microFederation, sharedSingletons } =
  await import("@js-stack/micro/vite");
const { LEGACY_POLYFILLS, WEBOS4_POLYFILLS } = await import("@js-stack/micro/polyfills");

// A fake app folder: only its package.json is read (every range is a plain one, so nothing is resolved).
const root = mkdtempSync(join(tmpdir(), "micro-vite-"));
writeFileSync(
  join(root, "package.json"),
  JSON.stringify({
    name: "app",
    dependencies: {
      react: "^19.1.0",
      "react-dom": "^19.1.0",
      "react-router": "^7.0.0",
      vue: "^3.5.0",
      "vue-router": "^4.5.0",
      "solid-js": "^2.0.5",
      "@solidjs/web": "^2.0.5",
      "@solidjs/router": "^1.0.0",
      "@solidtv/solid": "^3.0.0",
      "@tv-ui/core": "^0.3.0",
      lodash: "^4.17.21",
    },
    devDependencies: { "@solidjs/compiler": "^2.0.5" },
  }),
);
afterAll(() => rmSync(root, { recursive: true, force: true }));
beforeEach(() => void (passed.length = 0));

type Plugin = {
  name: string;
  config(config: object): { build: { target: string } } | undefined;
  transformIndexHtml(): Promise<Array<{ tag: string; children: string; injectTo: string }>>;
};
// The preset's own plugin (the federation plugins are mocked away) and the options federation got.
function preset(options: Parameters<typeof microFederation>[0]) {
  const plugins = microFederation({ root, ...options }) as Plugin[];
  return { plugin: plugins.find((p) => p.name === "js-stack-micro:build")!, mf: passed[passed.length - 1]! };
}

test("DEFAULT_SINGLETONS holds framework runtimes only; the TV packages are in TV_SINGLETONS", () => {
  expect(DEFAULT_SINGLETONS).toEqual(["solid-js", "@solidjs/*", "react", "react-dom", "vue"]);
  expect(TV_SINGLETONS).toEqual(["@solidtv/solid", "@solidtv/renderer", "@tv-ui/*"]);
  expect(TV_TARGET).toBe("chrome68");
});

test("singletons: react, react-dom, vue and Solid's runtimes match, by exact name or scope; dev dependencies do not", () => {
  expect(Object.keys(sharedSingletons({ root })).sort()).toEqual([
    "@solidjs/router",
    "@solidjs/web",
    "react",
    "react-dom",
    "solid-js",
    "vue",
  ]);
  expect(sharedSingletons({ root }).react).toEqual({ singleton: true, shareKey: "react", requiredVersion: "^19.1.0" });
  expect(sharedSingletons({ root }).vue).toEqual({ singleton: true, shareKey: "vue", requiredVersion: "^3.5.0" });
});

test("singletons: the TV preset adds @solidtv/* and @tv-ui/*; an explicit list replaces both", () => {
  expect(Object.keys(sharedSingletons({ root, preset: "tv" }))).toEqual(
    expect.arrayContaining(["@solidtv/solid", "@tv-ui/core", "react", "solid-js"]),
  );
  expect(Object.keys(sharedSingletons({ root, preset: "tv", singletons: ["vue"] }))).toEqual(["vue"]);
});

test("generic defaults: no build target, no polyfills, framework singletons, manifest on", async () => {
  const { plugin, mf } = preset({ name: "shell" });
  expect(plugin.config({})).toBeUndefined();
  expect(await plugin.transformIndexHtml()).toEqual([]);
  expect(Object.keys(mf.shared).sort()).toEqual([
    "@solidjs/router",
    "@solidjs/web",
    "react",
    "react-dom",
    "solid-js",
    "vue",
  ]);
  expect(mf).toMatchObject({ name: "shell", filename: "remoteEntry.js", manifest: true, dts: false });
});

test("preset tv: Chromium 68 target, the legacy polyfills first in index.html, the TV singletons", async () => {
  const { plugin, mf } = preset({ name: "shell", preset: "tv" });
  expect(plugin.config({})).toEqual({ build: { target: TV_TARGET } });
  expect(await plugin.transformIndexHtml()).toEqual([
    { tag: "script", children: LEGACY_POLYFILLS, injectTo: "head-prepend" },
  ]);
  expect(Object.keys(mf.shared)).toEqual(expect.arrayContaining(["@solidtv/solid", "@tv-ui/core", "solid-js"]));
  expect(mf).not.toHaveProperty("preset");
});

test("preset webos4: Chrome 53, both polyfill scripts, the TV singletons, and plain scripts", async () => {
  const { plugin, mf } = preset({ name: "shell", preset: "webos4" });
  expect(plugin.config({})).toEqual({ build: { target: "chrome53" } });
  expect((await plugin.transformIndexHtml())[0]!.children).toBe(LEGACY_POLYFILLS + "\n" + WEBOS4_POLYFILLS);
  expect(Object.keys(mf.shared)).toEqual(expect.arrayContaining(["@tv-ui/core", "solid-js"]));
  expect(mf).not.toHaveProperty("classic");
  const names = (options: object) => microFederation({ root, name: "shell", ...options }).map((p) => p.name);
  expect(names({ preset: "webos4" })).toContain("js-stack-micro:classic");
  expect(names({ preset: "webos4", classic: false })).not.toContain("js-stack-micro:classic");
  expect(names({ preset: "tv" })).not.toContain("js-stack-micro:classic");
  expect(names({ classic: true })).toContain("js-stack-micro:classic");
});

test("preset tv: a build.target in the Vite config wins", () => {
  const { plugin } = preset({ name: "shell", preset: "tv" });
  expect(plugin.config({ build: { target: "es2019" } })).toBeUndefined();
});

test("explicit options win over the preset", async () => {
  const { plugin, mf } = preset({
    name: "shell",
    preset: "tv",
    buildTarget: false,
    polyfills: false,
    singletons: ["react"],
  });
  expect(plugin.config({})).toBeUndefined();
  expect(await plugin.transformIndexHtml()).toEqual([]);
  expect(Object.keys(mf.shared)).toEqual(["react"]);

  const other = preset({ name: "shell", preset: "tv", buildTarget: "chrome79" });
  expect(other.plugin.config({})).toEqual({ build: { target: "chrome79" } });
});

test("without the preset, each TV option can be turned on alone", async () => {
  const { plugin } = preset({ name: "shell", buildTarget: TV_TARGET, polyfills: true });
  expect(plugin.config({})).toEqual({ build: { target: TV_TARGET } });
  expect((await plugin.transformIndexHtml())[0]!.children).toBe(LEGACY_POLYFILLS);
});

test("entries in shared win over the singletons", () => {
  const { mf } = preset({ name: "shell", shared: { react: { singleton: false } } });
  expect(mf.shared.react).toEqual({ singleton: false });
  expect(preset({ name: "shell", shared: ["lodash"] }).mf.shared.lodash).toEqual({});
});
