import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createContext, runInContext } from "node:vm";
import { fileURLToPath } from "node:url";
import { parse } from "acorn";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { microFederation } from "@js-stack/micro/vite";
import { WEBOS4_POLYFILLS } from "@js-stack/micro/polyfills";
import { toClassic } from "../src/node/classic";
import { toSplit } from "../src/node/split";

/*
 * The classic output (`preset: "webos4"`): a mini app and a host built by Vite and the federation plugin,
 * then run where there is no import() (a node:vm context without a loader for it rejects every one).
 */

// In the package, so that the federation plugin finds its runtime from there.
const root = mkdtempSync(fileURLToPath(new URL("../node_modules/.classic-", import.meta.url)));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const write = (files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
};
const page = `<!doctype html><html><head></head><body><script type="module" src="./main.js"></script></body></html>`;

beforeAll(async () => {
  write({
    "news/package.json": `{ "name": "news", "type": "module" }`,
    "news/index.html": page,
    "news/main.js": `import("./lazy.js").then((m) => (self.alone = m.lazy));`,
    "news/entry.js": `import logo from "./logo.png?no-inline";
      export default { meta: { name: "news", version: "1", logo }, mount: async (el) => { el.text = (await import("./lazy.js")).lazy?.at; } };`,
    "news/lazy.js": `export const lazy = { at: "lazy", ...{ spread: 2 ** 3 } };`,
    "news/logo.png": "png",
    "shell/package.json": `{ "name": "shell", "type": "module" }`,
    "shell/index.html": page,
    "shell/main.js": `const load = async () => (await import("./lazy.js")).default;
      load().then((v) => (self.shell = v)); self.other = (url) => import(url);`,
    "shell/lazy.js": `export default "</script> shell";`,
  });
  // The federation plugin does nothing in a test run without it.
  process.env.MFE_VITE_NO_TEST_ENV_CHECK = "true";
  const app = (name: string, exposes?: Record<string, string>) =>
    build({
      root: join(root, name),
      configFile: false,
      base: "./",
      logLevel: "error",
      plugins: [microFederation({ name, root: join(root, name), preset: "webos4", exposes })],
    });
  await app("news", { "./entry": "./entry.js" });
  await app("shell");
  delete process.env.MFE_VITE_NO_TEST_ENV_CHECK;
}, 30_000);

/** Every `.js` file of a build. */
const scripts = (dir: string) =>
  readdirSync(join(root, dir), { recursive: true })
    .map((f) => String(f).replaceAll("\\", "/"))
    .filter((f) => f.endsWith(".js"));
const read = (path: string) => readFileSync(join(root, path), "utf8");

/** A page of an engine with no import(), whose scripts are run by hand. */
function fakePage(src: string) {
  const el = () => ({ relList: undefined, style: {}, setAttribute() {}, appendChild() {} });
  const added: unknown[] = [];
  const document = {
    added,
    currentScript: { src },
    baseURI: src,
    head: { ...el(), appendChild: (tag: unknown) => void added.push(tag) },
    createElement: el,
    querySelectorAll: () => [],
    querySelector: () => null,
    getElementsByTagName: () => [],
  };
  const window: Record<string, unknown> = {
    document,
    navigator: { userAgent: "Chrome/53" },
    location: { href: src },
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
  const page = createContext(window) as Record<string, any>;
  // The realm's own global: where a script's `self` is what `globalThis` is, as in a page.
  page.self = page.window = page.document.defaultView = runInContext("globalThis", page);
  return page;
}
const until = async (ok: () => unknown) => {
  for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
};

describe("the classic output", () => {
  it("a mini app is one script that Chrome 53 can parse, and its manifest says so", () => {
    expect(scripts("news/dist")).toEqual(["remoteEntry.js"]);
    const code = read("news/dist/remoteEntry.js");
    // ES2016: no import(), async function, object spread nor import.meta.
    expect(() => parse(code, { ecmaVersion: 2016, sourceType: "script" })).not.toThrow();
    const manifest = JSON.parse(read("news/dist/mf-manifest.json"));
    expect(manifest.metaData).toMatchObject({
      globalName: "news",
      remoteEntry: { name: "remoteEntry.js", type: "global" },
    });
    expect(manifest.exposes[0].assets.js).toEqual({ async: [], sync: [] });
  });

  it("the mini app's script sets its container, and its lazy parts and files work without import()", async () => {
    const window = fakePage("https://cdn.test/news/remoteEntry.js");
    await expect(runInContext(`import("https://cdn.test/x.js")`, window)).rejects.toThrow();
    runInContext(read("news/dist/remoteEntry.js"), window);
    await window.news.init({});
    const entry = (await window.news.get("./entry"))().default;
    expect(entry.meta.logo).toMatch(/^https:\/\/cdn\.test\/news\/assets\/logo-[\w-]+\.png$/);
    expect(existsSync(join(root, "news/dist", entry.meta.logo.slice("https://cdn.test/news/".length)))).toBe(true);
    const target = { text: "" };
    await entry.mount(target);
    expect(target.text).toBe("lazy");
    // No preload of a chunk that is no file any more.
    expect(window.document.added).toEqual([]);
  });

  it("a host is one script tag with no module, runs, and refuses import() of anything else", async () => {
    const html = read("shell/dist/index.html");
    const [file, ...more] = scripts("shell/dist");
    expect(more).toEqual([]);
    expect(html).not.toMatch(/type="module"|modulepreload|crossorigin/);
    expect(html).toContain(`<script src="${file}"></script>`);
    expect(html).toContain(WEBOS4_POLYFILLS);
    expect(existsSync(join(root, "shell/dist/mf-manifest.json"))).toBe(false);
    expect(() => parse(read(`shell/dist/${file}`), { ecmaVersion: 2016, sourceType: "script" })).not.toThrow();
    const window = fakePage("file:///app/" + file);
    runInContext(read(`shell/dist/${file}`), window);
    await until(() => window.shell);
    expect(window.shell).toBe("</script> shell");
    await expect(window.other("https://cdn.test/x.js")).rejects.toThrow(/no import\(\): https:\/\/cdn.test\/x.js/);
  });

  it("the mini app's own page holds its script, so no second one is in the release", async () => {
    const inline = [...read("news/dist/index.html").matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(inline).toHaveLength(2);
    const window = fakePage("");
    window.location.href = "file:///news/index.html";
    for (const code of inline) runInContext(code, window);
    await until(() => window.alone);
    expect(window.alone).toEqual({ at: "lazy", spread: 8 });
  });
});

describe("toClassic", () => {
  it("keeps addresses relative to the module they were written in", () => {
    const run = (code: string) =>
      new Function("__jsStackAddress", `return ${toClassic(code, "assets/a.js")}`)(
        (from: string, to: string) => new URL(to, "https://cdn.test/app/" + from).href,
      );
    expect(run(`new URL("b.png", import.meta.url).href`)).toBe("https://cdn.test/app/assets/b.png");
    expect(run("new URL(`../b.png`, import.meta.url).href")).toBe("https://cdn.test/app/b.png");
    expect(run(`import.meta.url`)).toBe("https://cdn.test/app/assets/a.js");
  });

  it("leaves imports of the build to the bundler, and finds the chunks a computed one names", () => {
    const chunks = ["assets/b.js"];
    expect(toClassic(`import("./b.js")`, "assets/a.js", chunks)).toBe(`import("./b.js")`);
    expect(toClassic(`const f = (s) => import(s); f("./b.js")`, "assets/a.js", chunks)).toContain(
      `__jsStackImport({"./b.js":()=>import("./b.js")})(s)`,
    );
    expect(toClassic(`import(u)`, "assets/a.js", chunks)).toBe(`__jsStackNoImport(u)`);
    expect(toClassic(`import("https://x.test/a.js")`, "a.js")).toBe(`__jsStackNoImport("https://x.test/a.js")`);
    expect(toClassic(`for (const f of ["b.js"]) preload(f); import.meta`, "assets/a.js", chunks)).toMatch(/of \[\]\)/);
  });
});

describe("the federation plugin's loop of preload links", () => {
  const files = `["static/localSharedImportMap.js","static/libs.js","static/solid.js","static/player.js"]`;
  // The end of a remoteEntry.js, as @module-federation/vite 1.26.0 writes it (`appendInitWarmup`).
  const written = `
if (typeof document !== 'undefined' && document.head) {
  try {
    for (const __mfWarmupPath of ${files}) {
      const __mfWarmupLink = document.createElement('link');
      __mfWarmupLink.rel = 'modulepreload';
      __mfWarmupLink.crossOrigin = '';
      __mfWarmupLink.href = new URL(__mfWarmupPath, import.meta.url).href;
      document.head.appendChild(__mfWarmupLink);
    }
  } catch (__mfWarmupError) {}
}
`;
  const LOOPS: Record<string, string> = {
    "as written": written,
    minified: `if(typeof document<"u"&&document.head)try{for(let e of ${files}){let t=document.createElement(\`link\`);t.rel=\`modulepreload\`,t.crossOrigin=\`\`,t.href=new URL(e,import.meta.url).href,document.head.appendChild(t)}}catch{}`,
    lowered: `if(typeof document!=="undefined"&&document.head){try{for(var _i=0,_a=${files};_i<_a.length;_i++){var p=_a[_i];var l=document.createElement("link");l.rel="modulepreload";l.href=new URL(p,import.meta.url).href;document.head.appendChild(l);}}catch(e){}}`,
  };
  const chunks = ["static/localSharedImportMap.js", "static/libs.js", "static/solid.js", "static/player.js"];
  const OUTPUTS: Record<string, (code: string) => string> = {
    "one script": (code) => toClassic(code, "remoteEntry.js", chunks),
    "several files": (code) => toSplit(code, "remoteEntry.js", chunks, (file) => file),
  };
  /** Runs a script's text on a page; gives the links it added, and what it set. */
  const run = (code: string) => {
    const links: unknown[] = [];
    const document = { head: { appendChild: (tag: unknown) => links.push(tag) }, createElement: () => ({}) };
    const self: Record<string, unknown> = {};
    const address = (_: string, to: string) => new URL(to, "http://app.hot-update.invalid/").href;
    new Function("document", "self", "__jsStackAddress", code)(document, self, address);
    return { links, self };
  };

  for (const [output, convert] of Object.entries(OUTPUTS))
    for (const [form, loop] of Object.entries(LOOPS))
      it(`is not in ${output} (${form}), and the code around it stays`, () => {
        const code = convert(`self.before = 1;${loop};self.after = 2;`);
        expect(code).not.toContain("modulepreload");
        expect(run(code)).toEqual({ links: [], self: { before: 1, after: 2 } });
      });

  it("is the only loop removed", () => {
    for (const convert of Object.values(OUTPUTS)) {
      // An outer loop stays, and so does one that adds other links.
      const around = convert(`self.n = 0; for (const x of [1, 2]) { self.n += x; ${written} }`);
      expect(run(around)).toEqual({ links: [], self: { n: 3 } });
      const other = written.replace("'modulepreload'", "'stylesheet'").replace(files, `["a.css"]`);
      expect(run(convert(other)).links).toMatchObject([
        { rel: "stylesheet", href: "http://app.hot-update.invalid/a.css" },
      ]);
    }
  });
});

describe("WEBOS4_POLYFILLS", () => {
  it("defines what is missing, and works as the built-ins do", async () => {
    const window = createContext({}) as Record<string, any>;
    runInContext(
      `delete Object.values; delete Object.entries; delete Object.getOwnPropertyDescriptors;
       delete String.prototype.padStart; delete String.prototype.padEnd; delete Promise.prototype.finally;`,
      window,
    );
    runInContext(WEBOS4_POLYFILLS, window);
    const run = (code: string) => runInContext(code, window);
    expect(run(`JSON.stringify([Object.values({ a: 1 }), Object.entries({ a: 1 })])`)).toBe(`[[1],[["a",1]]]`);
    expect(run(`["5".padStart(3, "ab"), "5".padEnd(3), "555".padStart(2)].join()`)).toBe("ab5,5  ,555");
    expect(run(`Object.getOwnPropertyDescriptors({ get a() { return 1; } }).a.get()`)).toBe(1);
    expect(await run(`Promise.resolve(1).finally(() => 2)`)).toBe(1);
    await expect(run(`Promise.reject(new Error("x")).finally(() => 2)`)).rejects.toThrow("x");
  });
});
