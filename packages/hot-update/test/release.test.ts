import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { createModules, loadOrder, rewrite, SCRIPT_MANIFEST_FORMAT, type Release } from "@js-stack/hot-update";
import { buildRelease, findLinks, main, publishChannel } from "@js-stack/hot-update/node";
import { fakeDist, fakeModules, fakeScriptDist, fakeSplitDists, tempDir, testKey, writeTree } from "./fixtures";
import { enclose } from "../../micro/src/node/classic";

const ctx = (paths: string[], publicPath?: string) => ({ paths: new Set(paths), publicPath });

describe("findLinks", () => {
  it("finds static and dynamic imports, new URL(.., import.meta.url) and import.meta", () => {
    const code = [
      `import a from "./a.js";`,
      `export { b } from './sub/b.js';`,
      `export * from "./a.js";`,
      "const c = () => import(`./c.js`);",
      `const u = new URL("./img.png", import.meta.url);`,
      `const m = import.meta.url;`,
      `const s = "import x from './nope.js'";`,
      `// import("./nope.js")`,
    ].join("\n");
    const found = findLinks(
      "assets/x.js",
      code,
      ctx(["assets/a.js", "assets/sub/b.js", "assets/c.js", "assets/img.png"]),
    );
    expect(found.errors).toEqual([]);
    const kinds = found.links.map((l) => [l[0], l[0] === "m" || l[0] === "u" ? code.slice(l[1], l[2]) : l[3]]);
    expect(kinds).toEqual([
      ["s", "assets/a.js"],
      ["s", "assets/sub/b.js"],
      ["s", "assets/a.js"],
      ["d", "assets/c.js"],
      ["u", `new URL("./img.png", import.meta.url)`],
      ["m", "import.meta"],
    ]);
  });

  it("maps specifiers under an absolute public path into the release", () => {
    const found = findLinks(
      "remoteEntry.js",
      `import "http://cdn.test/app/assets/a.js";`,
      ctx(["assets/a.js"], "http://cdn.test/app/"),
    );
    expect(found.links).toEqual([["s", 7, 40, "assets/a.js"]]);
  });

  it("refuses imports outside the release, bare specifiers and missing files", () => {
    const code = `import "https://evil.test/x.js"; import "solid-js"; import "./gone.js"; import "../../up.js";`;
    const found = findLinks("assets/x.js", code, ctx([]));
    expect(found.errors).toEqual([
      `assets/x.js:1: import of "https://evil.test/x.js": an absolute URL outside the release: its code would not be verified`,
      `assets/x.js:1: import of "solid-js": a bare specifier: the release must be fully bundled`,
      `assets/x.js:1: import of "./gone.js": "assets/gone.js" is not a file of the release`,
      `assets/x.js:1: import of "../../up.js": a path outside the release folder`,
    ]);
  });

  it("warns about computed import() specifiers", () => {
    const found = findLinks("a.js", `export const f = (u) => import(u);`, ctx([]));
    expect(found.links).toEqual([]);
    expect(found.warnings[0]).toMatch(/a.js:1: import\(\) with a computed specifier is left as it is/);
  });

  it("finds CSS url()s and skips data: and absolute URLs", () => {
    const css = `a{background:url(./i.png)} b{background:url("i.png")} c{background:url(data:x)} d{background:url(https://x.test/y.png)}`;
    const found = findLinks("assets/s.css", css, ctx(["assets/i.png"]));
    expect(found.links.map((l) => [l[0], css.slice(l[1], l[2]), l[3]])).toEqual([
      ["c", "url(./i.png)", "assets/i.png"],
      ["c", `url("i.png")`, "assets/i.png"],
    ]);
  });
});

describe("rewrite and loadOrder", () => {
  it("replaces each kind of link", () => {
    const code = `import a from "./a.js"; import("./c.js"); new URL(x, import.meta.url); import.meta;`;
    const found = findLinks("e.js", code, ctx(["a.js", "c.js"]));
    const out = rewrite(code, "e.js", found.links, (p) => `blob:${p}`, "G");
    expect(out).toBe(`import a from "blob:a.js"; import(G.u("c.js")); new URL(G.r("e.js",(x))); G.m("e.js");`);
  });

  it("orders files so static imports come first, and refuses a cycle", () => {
    const f = (path: string, deps: string[]) => ({
      path,
      sha256: "",
      size: 0,
      type: "text/javascript",
      links: deps.map((d) => ["s", 0, 0, d] as ["s", number, number, string]),
    });
    expect(loadOrder([f("e.js", ["a.js", "b.js"]), f("a.js", ["b.js"]), f("b.js", [])]).map((x) => x.path)).toEqual([
      "b.js",
      "a.js",
      "e.js",
    ]);
    expect(() => loadOrder([f("e.js", ["a.js"]), f("a.js", ["e.js"])])).toThrow(
      "static import cycle: e.js -> a.js -> e.js",
    );
  });
});

describe("buildRelease", () => {
  it("writes content-addressed files and the version, and skips what a release does not load", () => {
    const dir = tempDir();
    fakeDist(join(dir, "dist"), "2.0.0");
    const out = join(dir, "out");
    const built = buildRelease({ dir: join(dir, "dist"), out, version: "2.0.0" });
    const paths = built.release.files.map((f) => f.path).sort();
    expect(paths).toEqual([
      "assets/img.png",
      "assets/lazy.js",
      "assets/part.js",
      "assets/style.css",
      "mf-manifest.json",
      "remoteEntry.js",
    ]);
    expect(built.release.shared).toEqual([{ name: "solid-js", requiredVersion: "^2.0.0", singleton: true }]);
    for (const f of built.release.files)
      expect(existsSync(join(out, "files", f.sha256 + f.path.slice(f.path.lastIndexOf("."))))).toBe(true);
    expect(JSON.parse(readFileSync(join(out, "versions/2.0.0.json"), "utf8")).version).toBe("2.0.0");
    // Building again writes nothing new to files/.
    expect(buildRelease({ dir: join(dir, "dist"), out, version: "2.0.0" }).written).toEqual([]);
  });

  it("writes the files of either kind into the folder named by filesDir, a plain name only", () => {
    for (const dist of [fakeDist, fakeScriptDist]) {
      const dir = tempDir();
      dist(join(dir, "dist"), "2.0.0");
      const build = (filesDir?: string) =>
        buildRelease({ dir: join(dir, "dist"), out: join(dir, "out"), version: "2.0.0", filesDir });
      for (const bad of ["", ".", "..", "a/b", "../a", "a\\b"])
        expect(() => build(bad)).toThrow(/is not a plain folder name/);
      expect(existsSync(join(dir, "out"))).toBe(false);
      const { written } = build("bundle");
      expect(readdirSync(join(dir, "out/bundle")).sort()).toEqual(written.sort());
      expect(readdirSync(join(dir, "out")).sort()).toEqual(["bundle", "versions"]);
    }
  });

  it("names the files as the build did with readableNames, with a hash where the build put none", () => {
    const dir = tempDir();
    const dist = join(dir, "dist");
    fakeDist(dist, "2.0.0");
    const extra = [
      "hls-3aY0_cgp.js",
      "a/x.B1k2_-9z.css",
      "my-registry.js",
      "tv-1080p-hd.js",
      "a/logo.png",
      "b/logo.png",
    ];
    writeTree(dist, Object.fromEntries([...extra, "a/ă b.txt"].map((p) => [`assets/${p}`, `/* ${p} */`])));
    const build = (over = {}) =>
      buildRelease({ dir: dist, out: join(dir, "out"), version: "2.0.0", readableNames: true, ...over });
    const { release, written } = build();
    const of = (r: Release, path: string) => {
      const f = r.files.find((x) => x.path === path)!;
      return [f.name!.replace(f.sha256.slice(0, 8), "<hash>"), f.name!];
    };
    expect(of(release, "remoteEntry.js")[0]).toBe("remoteEntry-<hash>.js");
    expect(of(release, "mf-manifest.json")[0]).toBe("mf-manifest-<hash>.json");
    expect([...extra, "a/ă b.txt"].map((p) => of(release, `assets/${p}`)[0])).toEqual([
      "hls-3aY0_cgp.js",
      "x.B1k2_-9z.css",
      "my-registry-<hash>.js",
      "tv-1080p-hd-<hash>.js",
      "logo-<hash>.png",
      "logo-<hash>.png",
      "__b-<hash>.txt",
    ]);
    expect(readdirSync(join(dir, "out/files")).sort()).toEqual([...new Set(written)].sort());
    // The same build again: the same names, nothing written.
    const again = build();
    expect([again.release.files, again.written]).toEqual([release.files, []]);

    // Other content under a name that is taken, in the folder or in the release (also in other letters): a hash more.
    writeTree(dist, { "assets/hls-3aY0_cgp.js": "/* other */", "assets/b/X.b1K2_-9Z.css": "/* X */" });
    const next = build({ version: "3.0.0" }).release;
    expect(of(next, "assets/hls-3aY0_cgp.js")[0]).toBe("hls-3aY0_cgp-<hash>.js");
    expect(of(next, "assets/b/X.b1K2_-9Z.css")[0]).toBe("X.b1K2_-9Z-<hash>.css");
    expect(readFileSync(join(dir, "out/files/hls-3aY0_cgp.js"), "utf8")).toBe("/* hls-3aY0_cgp.js */");
    // Without the option nothing changes.
    expect(build({ readableNames: false }).release.files.some((f) => "name" in f)).toBe(false);
  });

  it("does not sign a version whose names a device would refuse", () => {
    const dir = tempDir();
    fakeScriptDist(join(dir, "dist"), "2.0.0");
    const key = testKey();
    const out = join(dir, "out");
    buildRelease({ dir: join(dir, "dist"), out, version: "2.0.0", readableNames: true });
    const file = join(out, "versions/2.0.0.json");
    const release = JSON.parse(readFileSync(file, "utf8"));
    release.files[0].name = "../x.js";
    writeTree(out, { "versions/2.0.0.json": JSON.stringify(release) });
    expect(() => publishChannel({ out, channel: "beta", version: "2.0.0", ...key })).toThrow(
      /has the name "\.\.\/x\.js"/,
    );
    expect(existsSync(join(out, "beta.json"))).toBe(false);
  });

  it("refuses a static import cycle", () => {
    const dir = tempDir();
    fakeDist(dir, "1.0.0", { cycle: true });
    expect(() => buildRelease({ dir, out: join(dir, "out"), version: "1" })).toThrow(
      /static import cycle: assets\/part.js -> remoteEntry.js -> assets\/part.js/,
    );
  });

  it("records a plain script remote, its global and its links, and signs it with a format of its own", () => {
    const dir = tempDir();
    const out = join(dir, "out");
    fakeScriptDist(join(dir, "dist"), "1.0.0", { links: true });
    const sign = { channel: "production", privateKey: testKey().privateKey };
    const built = buildRelease({ dir: join(dir, "dist"), out, version: "1.0.0", ...sign });
    expect(built.release).toMatchObject({ remoteEntry: "remoteEntry.js", remoteType: "script", globalName: "hello" });
    expect(built.warnings).toEqual([]);
    expect(built.signed!.format).toBe(SCRIPT_MANIFEST_FORMAT);
    expect(JSON.parse(built.signed!.payload)).toMatchObject({ remoteType: "script", globalName: "hello" });
    const entry = built.release.files.find((f) => f.path === "remoteEntry.js")!;
    expect(entry.links!.map((l) => l[0])).toEqual(["u"]);
    // One that asks its script tag for its files needs no link: its text stays as it is.
    fakeScriptDist(join(dir, "asks"), "1.0.0");
    const asks = buildRelease({ dir: join(dir, "asks"), out: join(dir, "out3"), version: "1.0.0" });
    expect(asks.release.files.find((f) => f.path === "remoteEntry.js")).not.toHaveProperty("links");
    expect(asks.warnings).toEqual([]);
    // An ES module release keeps its format and says nothing new.
    fakeDist(join(dir, "module"), "1.0.0");
    const module = buildRelease({ dir: join(dir, "module"), out: join(dir, "out2"), version: "1.0.0", ...sign });
    expect(module.signed!.format).toBe("js-stack-hot-update/1");
    expect(module.release).not.toHaveProperty("remoteType");
  });

  it("takes the smallest plain script remote, whose global is the mini app's name", () => {
    const dir = tempDir();
    const type = (type: string) =>
      writeTree(dir, {
        "remoteEntry.js": "var app = { init: function () {}, get: function () {} };",
        "mf-manifest.json": JSON.stringify({
          name: "app",
          metaData: { publicPath: "auto", remoteEntry: { path: "", name: "remoteEntry.js", type } },
          shared: [],
        }),
      });
    const build = () => buildRelease({ dir, out: join(tempDir(), "out"), version: "1.0.0" });
    for (const t of ["global", "var"]) {
      type(t);
      expect(build().release).toMatchObject({ remoteType: "script", globalName: "app" });
    }
    for (const t of ["system", "commonjs"]) {
      type(t);
      expect(build).toThrow(new RegExp(`remote entry of "app" is of type "${t}": hot-update loads ES modules`));
    }
  });

  it("refuses a plain script remote that could load code by URL: another chunk, or an import()", () => {
    const dir = tempDir();
    const build = () => buildRelease({ dir, out: join(tempDir(), "out"), version: "1.0.0" });
    fakeScriptDist(dir, "1.0.0", { links: true });
    writeTree(dir, { "assets/chunk.js": "self.chunk = 1;" });
    expect(build).toThrow(/assets\/chunk.js: "remoteEntry.js" is one plain script and would load this one by URL/);
    fakeScriptDist(tempDir(), "1.0.0");
    rmSync(join(dir, "assets/chunk.js"));
    writeTree(dir, { "remoteEntry.js": `var hello = {}; function f(u) { return import(u); }` });
    expect(build).toThrow(/remoteEntry.js:1: import\(\) in a plain script/);
    writeTree(dir, { "remoteEntry.js": `var hello = { at: document.currentScript.src };` });
    expect(build().warnings).toEqual([expect.stringMatching(/reads its own address/)]);
  });

  describe("a remote of several plain scripts", () => {
    let dist: Awaited<ReturnType<typeof fakeSplitDists>>;
    beforeAll(async () => {
      dist = await fakeSplitDists(["2.0.0"]);
    });
    /** Builds its release after `change` to a script, found by the name of its chunk. */
    const release = (
      chunk: string,
      change: (text: string) => string | undefined,
      more: Record<string, string> = {},
    ) => {
      const dir = tempDir();
      dist(join(dir, "dist"), "2.0.0");
      const file = readdirSync(join(dir, "dist"), { recursive: true })
        .map(String)
        .find((f) => f.replace(/^assets[\\/]/, "").startsWith(chunk) && f.endsWith(".js"))!;
      const text = change(readFileSync(join(dir, "dist", file), "utf8"));
      if (text === undefined) rmSync(join(dir, "dist", file));
      else writeTree(join(dir, "dist"), { [file]: text });
      writeTree(join(dir, "dist"), more);
      return () => buildRelease({ dir: join(dir, "dist"), out: join(dir, "out"), version: "2.0.0" }).release;
    };

    it("records every script with its size and SHA-256", () => {
      const built = release("libs", (t) => t)();
      expect(built.remoteType).toBe("script");
      const scripts = built.files.filter((f) => f.path.endsWith(".js"));
      expect(scripts.map((f) => f.path.replace(/-.{8}\.js$/, ""))).toEqual(
        expect.arrayContaining(["assets/entry", "assets/lazy", "assets/libs", "remoteEntry.js"]),
      );
      for (const f of scripts) expect(f).toMatchObject({ sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    });

    it("takes a chunk that another plugin lowered, its helpers put inside by the build", () => {
      const helper = "function _spread(a) { return Array.from(a); }\n";
      expect(release("libs", (t) => helper + t)).toThrow(/libs-.*: it is not a chunk/);
      expect(release("libs", (t) => enclose(helper + t))().remoteType).toBe("script");
      expect(release("remoteEntry", (t) => enclose(helper + t))().globalName).toBe("hello");
    });

    it("refuses a script that is not in its list, one that is missing, and links to what it does not have", () => {
      const same = (t: string) => t;
      expect(release("libs", same, { "assets/x.js": "self.x = 1;" })).toThrow(
        /x\.js: "remoteEntry\.js" has no such chunk/,
      );
      expect(release("lazy", () => undefined)).toThrow(
        /its chunk "lazy" is "assets\/lazy-.{8}\.js", which is not a file/,
      );
      expect(release("libs", (t) => "self.x = 1;" + t)).toThrow(/libs-.*: it is not a chunk/);
      expect(release("libs", () => "self.x = 1;")).toThrow(/libs-.*: it is not a chunk/);
      expect(release("lazy", (t) => t.replace(`Require("libs")`, `Require("other")`))).toThrow(
        /import of "other", which is no chunk/,
      );
      expect(release("entry", (t) => t.replace(`Import("lazy")`, `Import("https://x.test/a.js")`))).toThrow(
        /import of "https:\/\/x\.test\/a\.js"/,
      );
      expect(release("lazy", (t) => t.replace(`Require("libs")`, `Require("entry")`))).toThrow(
        /does not load "entry" before it/,
      );
      expect(release("lazy", (t) => t.replace(`"use strict";`, `"use strict";import("./a.js");`))).toThrow(
        /import\(\) in a plain script/,
      );
    });
  });

  it("gives files whose links all lead to other blobs", () => {
    const dir = tempDir();
    fakeDist(join(dir, "dist"), "2.0.0");
    const release: Release = buildRelease({ dir: join(dir, "dist"), out: join(dir, "out"), version: "2.0.0" }).release;
    const { env, made } = fakeModules();
    const files: Record<string, Uint8Array> = {};
    for (const f of release.files) files[f.path] = new Uint8Array(readFileSync(join(dir, "dist", f.path)));
    const modules = createModules(release, (p) => files[p], "http://hello.hot-update.invalid/", env);
    const entry = made.find((m) => m.url === modules.urls["remoteEntry.js"])!.text;
    expect(entry).toContain(`import { part } from "${modules.urls["assets/part.js"]}";`);
    expect(entry).toMatch(/import\(self\["__tvHotUpdate"\]\["hello@2\.0\.0#\d+"\]\.u\("assets\/lazy\.js"\)\)/);
    expect(entry).toContain(`// import "./not-a-real-import.js" in a comment is not a link`);
    const css = made.find((m) => m.url === modules.urls["assets/style.css"])!;
    expect(css.text).toContain(`url(${JSON.stringify(modules.urls["assets/img.png"])})`);
    expect(css.type).toBe("text/css");
    // At run time: the registry resolves files of the release to their blobs, anything else to its URL.
    const registry = Object.values(env.global.__tvHotUpdate as Record<string, any>)[0];
    expect(registry.r("remoteEntry.js", "assets/style.css")).toBe(modules.urls["assets/style.css"]);
    expect(registry.r("remoteEntry.js", "https://x.test/a.png")).toBe("https://x.test/a.png");
    expect(registry.m("assets/part.js").url).toBe("http://hello.hot-update.invalid/assets/part.js");
    expect(() => registry.u("assets/none.js")).toThrow(/"assets\/none.js" is not a file of the release/);
  });
});

describe("the hot-update CLI", () => {
  it("makes keys, builds and signs a release, verifies it, and notices a changed file", async () => {
    const dir = tempDir();
    const logs: string[] = [];
    const log = (s: string) => logs.push(s);
    expect(await main(["keygen", "--out", join(dir, "keys"), "--key-id", "k1"], log, log)).toBe(0);
    expect(statSync(join(dir, "keys/k1.private.pem")).mode & 0o777).toBe(0o600);
    fakeDist(join(dir, "dist"), "2.0.0");
    const env = { ...process.env };
    delete process.env.HOT_UPDATE_PRIVATE_KEY;
    try {
      const args = ["--out", join(dir, "rel"), "--key-file", join(dir, "keys/k1.private.pem"), "--key-id", "k1"];
      expect(
        await main(["build", "--dir", join(dir, "dist"), "--version", "2.0.0", "--channel", "beta", ...args], log, log),
      ).toBe(0);
      expect(
        await main(["publish", "--channel", "production", "--version", "2.0.0", "--rollout", "25", ...args], log, log),
      ).toBe(0);
    } finally {
      process.env = env;
    }
    const verify = [
      "verify",
      "--out",
      join(dir, "rel"),
      "--channel",
      "production",
      "--public-key",
      join(dir, "keys/k1.public.json"),
    ];
    expect(await main(verify, log, log)).toBe(0);
    expect(logs.join("\n")).toContain("production.json OK: hello 2.0.0, rollout 25%, 6 files verified.");
    const release = JSON.parse(readFileSync(join(dir, "rel/versions/2.0.0.json"), "utf8")) as Release;
    const css = release.files.find((f) => f.path === "assets/style.css")!;
    writeTree(join(dir, "rel/files"), { [`${css.sha256}.css`]: "body{}" });
    expect(await main(verify, log, log)).toBe(1);
    expect(logs.join("\n")).toContain(`(assets/style.css) does not match the manifest`);
  });

  it("verifies a plain script release too, and notices a changed one", async () => {
    const dir = tempDir();
    const logs: string[] = [];
    const log = (s: string) => logs.push(s);
    const key = testKey("k1");
    const out = join(dir, "rel");
    fakeScriptDist(join(dir, "dist"), "2.0.0");
    const sign = { channel: "production", privateKey: key.privateKey, keyId: "k1" };
    buildRelease({ dir: join(dir, "dist"), out, version: "2.0.0", ...sign });
    writeTree(dir, { "k1.json": JSON.stringify({ keyId: "k1", jwk: key.publicKey }) });
    const verify = ["verify", "--out", out, "--channel", "production", "--public-key", join(dir, "k1.json")];
    expect(await main(verify, log, log)).toBe(0);
    expect(logs.join("\n")).toMatch(/production\.json OK: hello 2\.0\.0, .*files verified/);
    const text = readFileSync(join(out, "production.json"), "utf8");
    writeTree(out, { "production.json": text.replace("2.0.0", "2.0.1") });
    await expect(main(verify, log, log)).rejects.toThrow(/signature .* does not match/);
  });

  it("builds and verifies with --files-dir; without it, or with another, the files are missing", async () => {
    const dir = tempDir();
    const logs: string[] = [];
    const log = (s: string) => logs.push(s);
    const key = testKey("k1");
    const out = join(dir, "rel");
    fakeDist(join(dir, "dist"), "2.0.0");
    writeTree(dir, { "k1.json": JSON.stringify({ keyId: "k1", jwk: key.publicKey }), "k1.pem": key.privateKey });
    const sign = ["--channel", "beta", "--key-id", "k1", "--key-file", join(dir, "k1.pem")];
    const build = ["build", "--dir", join(dir, "dist"), "--out", out, "--version", "2.0.0", ...sign];
    const env = { ...process.env };
    delete process.env.HOT_UPDATE_PRIVATE_KEY;
    try {
      expect(await main([...build, "--files-dir", "bundle"], log, log)).toBe(0);
      expect(logs.join("\n")).toContain("(6 new in bundle/)");
      expect(existsSync(join(out, "files"))).toBe(false);
      await expect(main([...build, "--files-dir", "../bundle"], log, log)).rejects.toThrow(
        /is not a plain folder name/,
      );
    } finally {
      process.env = env;
    }
    const verify = ["verify", "--out", out, "--channel", "beta", "--public-key", join(dir, "k1.json")];
    expect(await main([...verify, "--files-dir", "bundle"], log, log)).toBe(0);
    expect(await main(verify, log, log)).toBe(1);
    expect(logs.join("\n")).toMatch(/missing files\/[0-9a-f]{64}\.js \(remoteEntry\.js\)/);
    await expect(main([...verify, "--files-dir", ".."], log, log)).rejects.toThrow(/is not a plain folder name/);
    await expect(main(["build-app", "--files-dir", "bundle"], log, log)).rejects.toThrow(/is for build and verify/);
  });

  it("builds, publishes and verifies with --readable-names and --channel-in-files", async () => {
    const dir = tempDir();
    const logs: string[] = [];
    const log = (s: string) => logs.push(s);
    const key = testKey("k1");
    const out = join(dir, "rel");
    fakeDist(join(dir, "dist"), "2.0.0");
    writeTree(dir, { "k1.json": JSON.stringify({ keyId: "k1", jwk: key.publicKey }), "k1.pem": key.privateKey });
    const sign = ["--key-id", "k1", "--key-file", join(dir, "k1.pem")];
    const at = ["--out", out, "--files-dir", "static", "--channel-in-files"];
    const build = ["build", "--dir", join(dir, "dist"), ...at, "--version", "2.0.0", "--readable-names"];
    expect(await main([...build, "--channel", "beta", ...sign], log, log)).toBe(0);
    expect(await main(["publish", ...at, "--channel", "production", "--version", "2.0.0", ...sign], log, log)).toBe(0);
    expect(readdirSync(out).sort()).toEqual(["static", "versions"]);
    const files = readdirSync(join(out, "static"));
    expect(files).toEqual(expect.arrayContaining(["beta.json", "production.json"]));
    const entry = files.find((f) => /^remoteEntry-[0-9a-f]{8}\.js$/.test(f))!;
    const verify = ["verify", ...at, "--channel", "production", "--public-key", join(dir, "k1.json")];
    expect(await main(verify, log, log)).toBe(0);
    writeTree(out, { [`static/${entry}`]: "changed" });
    expect(await main(verify, log, log)).toBe(1);
    expect(logs.join("\n")).toContain(`static/${entry} (remoteEntry.js) does not match the manifest`);
    rmSync(join(out, "static", entry));
    expect(await main(verify, log, log)).toBe(1);
    expect(logs.join("\n")).toContain(`missing static/${entry} (remoteEntry.js)`);
    for (const [command, flag] of [
      ["publish", "--readable-names"],
      ["build-app", "--channel-in-files"],
    ])
      await expect(main([command, flag], log, log)).rejects.toThrow(`${flag} is for`);
  });

  it("refuses to sign without a private key", async () => {
    const dir = tempDir();
    fakeDist(join(dir, "dist"), "2.0.0");
    const env = { ...process.env };
    delete process.env.HOT_UPDATE_PRIVATE_KEY;
    delete process.env.HOT_UPDATE_PRIVATE_KEY_FILE;
    try {
      await expect(
        main(["build", "--dir", join(dir, "dist"), "--out", join(dir, "rel"), "--version", "1", "--channel", "beta"]),
      ).rejects.toThrow("No private key: set HOT_UPDATE_PRIVATE_KEY (PEM), or pass --key-file");
    } finally {
      process.env = env;
    }
  });

  it("takes the private key from HOT_UPDATE_PRIVATE_KEY", async () => {
    const dir = tempDir();
    fakeDist(join(dir, "dist"), "2.0.0");
    const key = testKey();
    const env = { ...process.env };
    process.env.HOT_UPDATE_PRIVATE_KEY = key.privateKey;
    try {
      const code = await main(
        ["build", "--dir", join(dir, "dist"), "--out", join(dir, "rel"), "--version", "1", "--channel", "beta"],
        () => {},
      );
      expect(code).toBe(0);
    } finally {
      process.env = env;
    }
    expect(JSON.parse(readFileSync(join(dir, "rel/beta.json"), "utf8")).keyId).toBe("default");
  });
});
