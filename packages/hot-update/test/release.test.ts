import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createModules, loadOrder, rewrite, type Release } from "@js-stack/hot-update";
import { buildRelease, findLinks, main } from "@js-stack/hot-update/node";
import { fakeDist, fakeModules, tempDir, testKey, writeTree } from "./fixtures";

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

  it("refuses a static import cycle and a classic-script remote entry", () => {
    const dir = tempDir();
    fakeDist(dir, "1.0.0", { cycle: true });
    expect(() => buildRelease({ dir, out: join(dir, "out"), version: "1" })).toThrow(
      /static import cycle: assets\/part.js -> remoteEntry.js -> assets\/part.js/,
    );
    const classic = tempDir();
    writeTree(classic, {
      "mf-manifest.json": JSON.stringify({
        name: "hello",
        metaData: { remoteEntry: { name: "remoteEntry.js", type: "global" } },
      }),
      "remoteEntry.js": "var hello = {};",
    });
    expect(() => buildRelease({ dir: classic, out: join(classic, "out"), version: "1" })).toThrow(
      /remote entry of "hello" is of type "global": hot-update loads ES module remote entries only/,
    );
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
