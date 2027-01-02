import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { createContext, runInContext } from "node:vm";
import { fileURLToPath } from "node:url";
import { parse } from "acorn";
import { build, type Plugin, type UserConfig } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { microFederation, type SplitOptions } from "@js-stack/micro/vite";

/*
 * The classic output in several files (`split`): a mini app with libraries and lazy parts, built by Vite and the
 * federation plugin, then run by script tags where there is no import().
 */

// In the package, so that the federation plugin finds its runtime from there.
const root = mkdtempSync(fileURLToPath(new URL("../node_modules/.split-", import.meta.url)));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const write = (files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
};

const APP: Record<string, string> = {
  "package.json": `{ "name": "news", "type": "module" }`,
  "index.html": `<!doctype html><html><head></head><body><script type="module" src="./main.js"></script></body></html>`,
  "main.js": `import("./lazy.js").then((m) => (self.alone = m.default()));`,
  "entry.js": `import { left } from "lib-a"; import { vendored } from "./vendor/kit.js"; import { label } from "./label.js";
    import logo from "./logo.png?no-inline";
    self.ran = (self.ran || []).concat("entry");
    export default { meta: { name: "news", version: "1", logo, label: label(left() + vendored()) },
      mount: async (el, { props }) => { el.text = (await import("./lazy.js")).default(props); },
      other: () => import("./other.js"), out: (url) => import(url) };`,
  "label.js": `export let count = 0; export const label = (s) => s + " " + ++count;`,
  "lazy.js": `import { right } from "lib-b"; import { heavy } from "lib-c"; import { label, count } from "./label.js";
    self.ran = (self.ran || []).concat("lazy", heavy);
    export default () => label(right()) + " of " + count + ({ ...{ a: 1 } }).a;`,
  "other.js": `import { right } from "lib-b"; import lazy from "./lazy.js"; export const other = [right(), typeof lazy];`,
  "vendor/kit.js": `export const vendored = () => "+kit";`,
  "logo.png": "png",
  // Two libraries that import each other.
  "node_modules/lib-a/package.json": `{ "name": "lib-a", "type": "module", "version": "1.0.0", "main": "index.js" }`,
  "node_modules/lib-a/index.js": `import { right } from "lib-b"; export const left = () => "a" + right(); export const a = "A";`,
  "node_modules/lib-b/package.json": `{ "name": "lib-b", "type": "module", "version": "1.0.0", "main": "index.js" }`,
  "node_modules/lib-b/index.js": `import { a } from "lib-a"; export const right = () => "lib b" + a;`,
  // One that only a lazy part uses.
  "node_modules/lib-c/package.json": `{ "name": "lib-c", "type": "module", "version": "1.0.0", "main": "index.js" }`,
  "node_modules/lib-c/index.js": `export const heavy = "heavy";`,
};

/** Builds the mini app in `dir`, with `changes` to its files. */
async function app(
  dir: string,
  changes: Record<string, string> = {},
  split: boolean | SplitOptions = true,
  config: UserConfig = {},
) {
  for (const [path, text] of Object.entries({ ...APP, ...changes })) write({ [`${dir}/${path}`]: text });
  process.env.MFE_VITE_NO_TEST_ENV_CHECK = "true";
  await build({
    ...config,
    root: join(root, dir),
    configFile: false,
    base: "./",
    logLevel: "error",
    plugins: [
      microFederation({
        name: "news",
        root: join(root, dir),
        preset: "webos4",
        exposes: { "./entry": "./entry.js" },
        split,
      }),
      ...((config.plugins as Plugin[]) || []),
    ],
  });
  delete process.env.MFE_VITE_NO_TEST_ENV_CHECK;
}
const read = (path: string) => readFileSync(join(root, path), "utf8");
/** Every script of a build, but the entry: its name with no hash, and its path. */
const scripts = (dir: string) =>
  Object.fromEntries(
    readdirSync(join(root, dir, "dist/assets"))
      .filter((f) => f.endsWith(".js"))
      .map((f) => [f.slice(0, -"-12345678.js".length), `assets/${f}`]),
  );

beforeAll(() => app("news"), 30_000);

/** A page that runs script tags out of `dist`, or what `serve` gives. */
function fakePage(dir: string, serve = (path: string): string | undefined => read(`${dir}/dist/${path}`)) {
  const base = "https://cdn.test/news/";
  const asked: string[] = [];
  const links: unknown[] = [];
  const el = () => ({ relList: undefined, style: {}, setAttribute() {}, appendChild() {} });
  const document: Record<string, any> = {
    currentScript: null,
    baseURI: base,
    createElement: el,
    querySelectorAll: () => [],
    querySelector: () => null,
    getElementsByTagName: () => [],
    head: {
      appendChild(tag: { src: string; onload(): void; onerror(): void }) {
        // Nothing but scripts is expected. Kept, not thrown: code that adds links may catch what they throw.
        if (!tag.src) return void links.push(tag);
        asked.push(tag.src);
        setTimeout(() => run(tag), 1);
      },
    },
  };
  const window: Record<string, unknown> = {
    document,
    navigator: { userAgent: "Chrome/53" },
    location: { href: "file:///app/index.html" },
    dispatchEvent() {},
    MutationObserver: class {
      observe() {}
    },
    Event,
    URL,
    console,
    setTimeout,
    clearTimeout,
  };
  // No eval, and no Function from a text.
  const page = createContext(window, { codeGeneration: { strings: false, wasm: false } }) as Record<string, any>;
  page.self = page.window = document.defaultView = runInContext("globalThis", page);
  function run(tag: { src: string; onload(): void; onerror(): void }) {
    const code = tag.src.startsWith(base) ? serve(tag.src.slice(base.length)) : undefined;
    if (code === undefined) return tag.onerror();
    document.currentScript = tag;
    try {
      runInContext(code, page);
    } catch {
      // A browser reports it on the page, and still fires `load`.
    }
    document.currentScript = null;
    tag.onload();
  }
  run({ src: base + "remoteEntry.js", onload() {}, onerror() {} });
  return { page, links, asked: () => asked.splice(0).map((u) => u.slice(base.length)) };
}

describe("split", () => {
  it("writes a small entry and a script for each chunk, that Chrome 53 can parse, with no eval", () => {
    const files = scripts("news");
    expect(Object.keys(files)).toEqual(
      expect.arrayContaining(["entry", "label", "lazy", "libs", "libs-lazy", "other"]),
    );
    // Its own code, the libraries, and the federation plugin's.
    expect(Object.keys(files).length).toBeLessThan(12);
    expect(readdirSync(join(root, "news/dist")).filter((f) => f.endsWith(".js"))).toEqual(["remoteEntry.js"]);
    for (const file of ["remoteEntry.js", ...Object.values(files)]) {
      const code = read("news/dist/" + file);
      expect(() => parse(code, { ecmaVersion: 2016, sourceType: "script" })).not.toThrow();
      expect(code).not.toMatch(/\beval\(|new Function\(/);
    }
    for (const file of Object.values(files))
      expect(read("news/dist/" + file)).toMatch(/^document\.currentScript\.__jsStackChunk\(/);
    const inLibs = read("news/dist/" + files.libs);
    expect(inLibs).toContain("lib b");
    expect(inLibs).not.toContain("+kit");
    expect(inLibs).not.toContain("heavy");
    expect(read("news/dist/" + files["libs-lazy"])).toContain("heavy");
    const manifest = JSON.parse(read("news/dist/mf-manifest.json"));
    expect(manifest.metaData.remoteEntry.type).toBe("global");
    expect(manifest.exposes[0].assets.js).toEqual({ async: [], sync: [] });
  });

  it("loads what the first screen needs, a lazy part at its import(), each script once", async () => {
    const files = scripts("news");
    const { page, asked, links } = fakePage("news");
    expect(asked()).toEqual([]);
    await page.news.init({});
    const first = asked();
    expect(first).toContain(files.libs);
    const [a, b] = await Promise.all([page.news.get("./entry"), page.news.get("./entry")]);
    const entry = a().default;
    expect(b().default).toBe(entry);
    expect(entry.meta.label).toBe("alib bA+kit 1");
    expect(entry.meta.logo).toMatch(/^https:\/\/cdn\.test\/news\/assets\/logo-[\w-]+\.png$/);
    expect(asked().sort()).toEqual([files.entry, files.label].sort());
    expect(page.ran).toEqual(["entry"]);

    const target = { text: "" };
    await Promise.all([entry.mount(target, {}), entry.other(), entry.other()]);
    // A `let` of another chunk is read when it is used.
    expect(target.text).toBe("lib bA 2 of 21");
    expect((await entry.other()).other).toEqual(["lib bA", "function"]);
    expect(asked().sort()).toEqual([files.lazy, files["libs-lazy"], files.other].sort());
    expect(page.ran).toEqual(["entry", "lazy", "heavy"]);
    // No preload link: the remote entry's loader knows the files, and plain scripts are no modules.
    expect(links).toEqual([]);
    // No global but the container and what the federation runtime sets.
    expect(Object.keys(page).filter((k) => /jsStack/.test(k))).toEqual([]);
    for (const url of ["https://cdn.test/x.js", "./lazy.js", "constructor"])
      await expect(entry.out(url)).rejects.toThrow(`This build has no import(): ${url}`);
  });

  it("a lazy script that does not come, or throws, rejects its import(), and the next one asks again", async () => {
    const files = scripts("news");
    for (const broken of [
      undefined,
      "throw new Error('x')",
      "document.currentScript.__jsStackChunk(function(){throw new Error('x')})",
    ]) {
      let bad = true;
      const { page, asked } = fakePage("news", (path) =>
        bad && path === files.lazy ? broken : read("news/dist/" + path),
      );
      await page.news.init({});
      const entry = (await page.news.get("./entry"))().default;
      asked();
      const target = { text: "" };
      const throwsInside = !!broken && broken.startsWith("document");
      await expect(entry.mount(target, {})).rejects.toThrow(
        throwsInside ? "x" : `Mini app "news": its file ${files.lazy} did not load or run.`,
      );
      expect(asked().sort()).toEqual([files.lazy, files["libs-lazy"]].sort());
      bad = false;
      if (throwsInside) continue;
      await entry.mount(target, {});
      expect(target.text).toContain("lib bA");
      expect(asked()).toEqual([files.lazy]);
    }
  });

  it("a script of the first screen that is missing fails get(), and one of the entry's fails init()", async () => {
    const files = scripts("news");
    const without = (file: string) =>
      fakePage("news", (p) => (p === file ? undefined : read("news/dist/" + p))).page.news;
    await expect(without(files.libs).init({})).rejects.toThrow(`its file ${files.libs} did not load or run.`);
    const news = without(files.label);
    await news.init({});
    await expect(news.get("./entry")).rejects.toThrow(`its file ${files.label} did not load or run.`);
  });

  it("the mini app's own page still holds one script", () => {
    const inline = [...read("news/dist/index.html").matchAll(/<script>([\s\S]*?)<\/script>/g)];
    expect(inline).toHaveLength(2);
    expect(read("news/dist/index.html")).not.toMatch(/<script[^>]* src=/);
  });

  it("a change of the mini app's code leaves the libraries' file, one of a library the others", async () => {
    const before = scripts("news");
    await app("changed", {
      "label.js": APP["label.js"].replace(`" "`, `" #"`),
      "new.js": `export default 1;`,
      "other.js": `import n from "./new.js"; import { right } from "lib-b"; export const other = n + right();`,
    });
    const after = scripts("changed");
    expect(after.libs).toBe(before.libs);
    expect(after.entry).toBe(before.entry);
    expect(after.lazy).toBe(before.lazy);
    expect(after.label).not.toBe(before.label);
    expect(after.other).not.toBe(before.other);
    await app("library", {
      "node_modules/lib-b/index.js": APP["node_modules/lib-b/index.js"].replace("lib b", "lib B"),
    });
    const { libs, ...rest } = scripts("library");
    const { libs: old, ...others } = before;
    expect(libs).not.toBe(old);
    expect(rest).toEqual(others);
  }, 30_000);

  it("the libraries' file takes what `libraries` names, and Vite's groups choose others", async () => {
    await app("vendored", {}, { libraries: ["/vendor/"] });
    expect(read("vendored/dist/" + scripts("vendored").libs)).toContain("+kit");
    await app(
      "grouped",
      {},
      { libraries: [/vendor/] },
      {
        build: {
          rolldownOptions: { output: { codeSplitting: { groups: [{ name: "kit", test: /[\\/]vendor[\\/]/ }] } } },
        },
      },
    );
    const files = scripts("grouped");
    expect(read("grouped/dist/" + files.kit)).toContain("+kit");
    expect(read("grouped/dist/" + files.libs)).not.toContain("+kit");
    const { page } = fakePage("grouped");
    await page.news.init({});
    expect((await page.news.get("./entry"))().default.meta.label).toBe("alib bA+kit 1");
  }, 30_000);

  // As Babel does for an old engine: helpers at the top of the file, and calls of them. `e` is a name a minifier gives.
  const lowered = (code: string, e = "e") =>
    `function _spread(a){return Array.from(a).concat(${e})}var ${e}="helper";` +
    code.replace(/self\.ran\s*=\s*/, () => `self.helped=_spread([1]),self.ran=`);
  const inFiles = (dir: string) => {
    for (const f of ["remoteEntry.js", ...readdirSync(join(dir, "assets")).map((n) => "assets/" + n)])
      if (f.endsWith(".js")) writeFileSync(join(dir, f), lowered(readFileSync(join(dir, f), "utf8")));
  };
  const LOWERING: Record<string, Plugin> = {
    "the chunks": {
      name: "lower",
      enforce: "post",
      generateBundle(_, bundle) {
        for (const chunk of Object.values(bundle))
          if (chunk.type === "chunk") chunk.code = lowered(chunk.code, "_short");
      },
    },
    "the written scripts": {
      name: "lower",
      enforce: "post",
      writeBundle: { order: "post", sequential: true, handler: (output) => inFiles(output.dir!) },
    },
  };
  for (const [what, plugin] of Object.entries(LOWERING))
    it(`a plugin that lowers ${what} may add helpers: they are in the script's own call`, async () => {
      const dir = what.replace(/ /g, "-");
      await app(dir, {}, true, { plugins: [plugin] });
      const files = scripts(dir);
      for (const file of Object.values(files)) {
        const code = read(`${dir}/dist/${file}`);
        const { body } = parse(code, { ecmaVersion: 2016, sourceType: "script" });
        expect(body).toHaveLength(1);
        expect(code).toMatch(/^document\.currentScript\.__jsStackChunk\(function\(/);
        // The name is that of the text as it is now.
        expect(file).toContain(createHash("sha256").update(code).digest("base64url").slice(0, 8));
      }
      const { page } = fakePage(dir);
      await page.news.init({});
      const entry = (await page.news.get("./entry"))().default;
      expect(entry.meta.label).toBe("alib bA+kit 1");
      const target = { text: "" };
      await entry.mount(target, {});
      expect(target.text).toBe("lib bA 2 of 21");
      expect(page.helped).toEqual([1, "helper"]);
      for (const name of ["_spread", "e", "_short"]) expect(page[name]).toBeUndefined();
    }, 30_000);

  it("one script takes helpers in too, and a build that asks for an iife says what to do", async () => {
    await app("one", {}, false, { plugins: [LOWERING["the written scripts"]] });
    const code = read("one/dist/remoteEntry.js");
    expect(parse(code, { ecmaVersion: 2016, sourceType: "script" }).body).toHaveLength(1);
    const { page } = fakePage("one");
    await page.news.init({});
    expect((await page.news.get("./entry"))().default.meta.label).toBe("alib bA+kit 1");
    expect(page._spread).toBeUndefined();
    const iife: Plugin = {
      name: "old",
      config: () => ({ build: { rolldownOptions: { output: { format: "iife", codeSplitting: false } } } }),
    };
    await expect(app("iife", {}, true, { plugins: [iife] })).rejects.toThrow(/output\.format is "iife".*Turn that off/);
  }, 30_000);

  it("is only for a mini app of plain scripts", () => {
    const make = (over: object) => () => microFederation({ name: "x", root: join(root, "news"), split: true, ...over });
    expect(make({ preset: "webos4" })).toThrow(/split is for a mini app/);
    expect(make({ preset: "tv", exposes: { "./entry": "./entry.js" } })).toThrow(/split is for a mini app/);
  });
});
