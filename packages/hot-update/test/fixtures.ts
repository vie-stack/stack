import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { IDBFactory } from "fake-indexeddb";
import { buildRelease, generateKeys, publishChannel } from "@js-stack/hot-update/node";
import { splitRemote } from "../../micro/src/node/split";
import { indexedDbStore, type ModuleEnv, type PublicKeyJwk } from "@js-stack/hot-update";

/** A temp folder for one test. */
export function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "hot-update-test-"));
}

/** Writes files (path -> text or bytes) under `dir`. */
export function writeTree(dir: string, files: Record<string, string | Uint8Array>) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
}

/**
 * A built mini app as `vite build` with the micro preset leaves it, small: an ES module remote
 * entry that imports a chunk statically, a lazy chunk dynamically, a CSS file by `new URL(...,
 * import.meta.url)`, and a CSS file with a `url()` to an image. `version` changes every file.
 */
export function fakeDist(dir: string, version: string, options: { solid?: string; cycle?: boolean } = {}) {
  writeTree(dir, {
    "mf-manifest.json": JSON.stringify({
      id: "hello",
      name: "hello",
      metaData: {
        name: "hello",
        type: "app",
        buildInfo: { buildVersion: "1.0.0", buildName: "hello" },
        remoteEntry: { name: "remoteEntry.js", path: "", type: "module" },
        types: { path: "", name: "" },
        globalName: "hello",
        pluginVersion: "1.26.0",
        publicPath: "auto",
      },
      shared: [
        {
          id: "hello:solid-js",
          name: "solid-js",
          version: "2.0.5",
          singleton: true,
          requiredVersion: options.solid || "^2.0.0",
        },
      ],
      remotes: [],
      exposes: [{ id: "hello:entry", name: "entry", path: "./entry" }],
    }),
    "remoteEntry.js": [
      `import { part } from "./assets/part.js";`,
      `export const css = new URL("assets/style.css", import.meta.url).href;`,
      `export const here = import.meta.url;`,
      `export const version = ${JSON.stringify(version)};`,
      `export async function init() {}`,
      `export async function get(name) { const m = await import("./assets/lazy.js"); return () => ({ default: { meta: { name: "hello", version }, mount() {} }, part, lazy: m.default }); }`,
      `// import "./not-a-real-import.js" in a comment is not a link`,
    ].join("\n"),
    "assets/part.js": options.cycle
      ? `import "../remoteEntry.js"; export const part = "part ${version}";`
      : `export const part = "part ${version}";`,
    "assets/lazy.js": `export default "lazy ${version}";`,
    "assets/style.css": `.hello { background: url(./img.png); } /* ${version} */`,
    "assets/img.png": new Uint8Array([137, 80, 78, 71, version.length]),
    "index.html": "<!doctype html>",
    "mf-stats.json": "{}",
  });
}

/**
 * The same mini app as one plain script, as `microFederation({ preset: "webos4" })` leaves it: it sets the
 * global `hello`, and names its style sheet from its own address, or asks its script tag for it. `links`: as an
 * older version of micro wrote it, for the CLI to find. `fault`: where it throws (`run`, `init`, `get`, `module`).
 */
export function fakeScriptDist(
  dir: string,
  version: string,
  o: { solid?: string; fault?: string; links?: boolean } = {},
) {
  fakeDist(dir, version);
  const manifest = JSON.parse(readFileSync(join(dir, "mf-manifest.json"), "utf8"));
  manifest.metaData.remoteEntry.type = "global";
  writeTree(dir, {
    "mf-manifest.json": JSON.stringify(manifest),
    "remoteEntry.js": [
      `self["hello"]=(function(__jsStackMeta){`,
      `function fault(at) { if (at === ${JSON.stringify(o.fault || "")}) throw new Error("fault: " + at); }`,
      `fault("run");`,
      o.links
        ? `var css = new URL("./assets/style.css",__jsStackMeta.url).href;`
        : `var m = __jsStackMeta, css = m.file ? m.file("assets/style.css") : new URL("./" + "assets/style.css",m.url).href;`,
      `return { init: function () { fault("init"); }, get: function () { fault("get"); return Promise.resolve(function () {`,
      `  fault("module");`,
      `  return { default: { meta: { name: "hello", version: ${JSON.stringify(version)}, title: css }, mount: function () {} } }; }); } };`,
      `})((function(s){return{url:s&&s.src||location.href,file:s&&s.__jsStackFile}})(document.currentScript));`,
    ].join("\n"),
  });
  for (const chunk of ["assets/part.js", "assets/lazy.js"]) rmSync(join(dir, chunk));
}

/** One signing key, made once per test file. */
export function testKey(keyId = "test") {
  const { privateKey, publicKey } = generateKeys();
  return { keyId, privateKey, publicKey, publicKeys: { [keyId]: publicKey } as Record<string, PublicKeyJwk> };
}

/**
 * An app's release folders: `builtin` (1.0.0, in the "store package") and `cdn` with versions
 * built on demand, their files in `filesDir`. `read` serves both as the client would see them.
 */
export function releaseSetup(
  key = testKey(),
  dist: (dir: string, version: string, o?: { solid?: string }) => void = fakeDist,
  builtin = "1.0.0",
  filesDir?: string,
  readableNames?: boolean,
) {
  const root = tempDir();
  const builtinDir = join(root, "app/builtin/hello");
  const cdnDir = join(root, "cdn/hello");
  const src = join(root, "src");
  const reads: string[] = [];
  let offline = false;
  const built: Record<string, true> = {};
  const sign = { privateKey: key.privateKey, keyId: key.keyId };

  /** Puts `version` in the "store package", as a store update does. */
  function pack(version: string) {
    rmSync(builtinDir, { recursive: true, force: true });
    dist(join(src, "builtin-" + version), version);
    const dir = join(src, "builtin-" + version);
    buildRelease({ dir, out: builtinDir, version, channel: "builtin", filesDir, readableNames, ...sign });
  }
  pack(builtin);

  const setup = {
    key,
    builtinUrl: "https://app.test/builtin/hello/",
    cdnUrl: "https://cdn.test/hello/",
    cdnDir,
    reads,
    pack,
    /** Builds `version` into the CDN folder (once) and publishes it on `channel`. */
    publish(
      version: string,
      channel = "production",
      opts: { rollout?: number; killSwitch?: boolean; minShell?: string; solid?: string } = {},
    ) {
      if (!built[version]) {
        dist(join(src, version), version, { solid: opts.solid });
        const more = { minShell: opts.minShell, filesDir, readableNames };
        buildRelease({ dir: join(src, version), out: cdnDir, version, ...more });
        built[version] = true;
      }
      return publishChannel({
        out: cdnDir,
        channel,
        version,
        rollout: opts.rollout,
        killSwitch: opts.killSwitch,
        ...sign,
      });
    },
    setOffline(v: boolean) {
      offline = v;
    },
    /** The `read` option: the two "servers" from the folders. */
    async read(url: string): Promise<Uint8Array> {
      reads.push(url);
      let path: string | undefined;
      url = url.split("?")[0];
      if (url.startsWith(setup.builtinUrl)) path = join(builtinDir, url.slice(setup.builtinUrl.length));
      else if (url.startsWith(setup.cdnUrl)) {
        if (offline) throw new Error("offline");
        path = join(cdnDir, url.slice(setup.cdnUrl.length));
      }
      if (!path) throw new Error(`unknown URL ${url}`);
      return new Uint8Array(readFileSync(path));
    },
    /** Rewrites a CDN file (to tamper with it). */
    tamper(rel: string, change: (text: string) => string) {
      const p = join(cdnDir, rel);
      writeFileSync(p, change(readFileSync(p, "utf8")));
    },
  };
  return setup;
}

/**
 * `fetch` of Chromium before 64: it knows no `cache` option, and its HTTP cache keeps every answer for good.
 * `server` answers what it does not have; `asked` lists those requests.
 */
export function oldFetch(server: (url: string) => Promise<Uint8Array>) {
  const cache = new Map<string, Uint8Array>();
  const asked: string[] = [];
  const fetch = async (url: string) => {
    if (!cache.has(url)) {
      asked.push(url);
      cache.set(url, await server(url));
    }
    return new Response(cache.get(url) as BodyInit);
  };
  return { fetch, asked, Request: class {} };
}

/** A fresh fake IndexedDB: one "TV". `store()` opens it again, as a new launch does. */
export function fakeTv() {
  const factory = new IDBFactory();
  return { store: () => indexedDbStore({ indexedDB: factory }) };
}

/**
 * A module env that records what would become `blob:` URLs and "imports" the remote entry by
 * returning a federation container whose `./entry` reports the version and the rewritten text.
 */
export function fakeModules() {
  const made: { url: string; text: string; type: string }[] = [];
  const env: ModuleEnv = {
    createUrl(data, type) {
      const url = `blob:test/${made.length}`;
      made.push({ url, type, text: typeof data === "string" ? data : new TextDecoder().decode(data) });
      return url;
    },
    async importModule(url) {
      const entry = made.find((m) => m.url === url)!;
      const version = /export const version = "([^"]+)"/.exec(entry.text)![1];
      return {
        init: async () => undefined,
        get: async () => () => ({ default: { meta: { name: "hello", version }, mount: () => undefined } }),
        __text: entry.text,
      };
    },
    global: {},
  };
  return { env, made };
}

/** Waits until `ok()` holds (polling), for background work. */
export async function until(ok: () => boolean | Promise<boolean>, ms = 3000) {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
}

/**
 * The IndexedDB of a packaged app on webOS 4 (Chrome 53, a `file:` page): it opens and reads, and refuses a
 * write with QuotaExceededError when `takes` (its key, its bytes) says so. By default every one, one
 * byte too; the TV also took 1 to 100 KB and refused 200, and that changes from run to run.
 */
export function limitedIdb(takes: (key: string, bytes: number) => boolean = () => false): IDBFactory {
  const idb = new IDBFactory();
  const open = idb.open.bind(idb);
  idb.open = (name, version) => {
    const req = open(name, version);
    req.addEventListener("success", () => {
      const db = req.result;
      const transaction = db.transaction.bind(db);
      db.transaction = (stores, mode) => {
        const t = transaction(stores, mode);
        const objectStore = t.objectStore.bind(t);
        t.objectStore = (s) => {
          const o = objectStore(s);
          const put = o.put.bind(o);
          o.put = (value, key) => {
            const size = value && value.byteLength !== undefined ? value.byteLength : JSON.stringify(value).length;
            if (!takes(String(key), size)) {
              const quota = new DOMException("Encountered full disk while committing.", "QuotaExceededError");
              Object.defineProperty(t, "error", { value: quota });
              queueMicrotask(() => t.abort());
            }
            return put(value, key);
          };
          return o;
        };
        return t;
      };
    });
    return req;
  };
  return idb;
}

/** A browser's localStorage: `quota` bytes, 2 for each character of a key or a value. */
export function fakeStorage(quota = 10 * 1024 * 1024) {
  const map = new Map<string, string>();
  const used = () => {
    let n = 0;
    map.forEach((v, k) => (n += 2 * (k.length + v.length)));
    return n;
  };
  const storage: Storage = {
    get length() {
      return map.size;
    },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem(k, v) {
      const had = map.get(k);
      if (used() - (had === undefined ? 0 : 2 * (k.length + had.length)) + 2 * (k.length + v.length) > quota)
        throw new DOMException("exceeded the quota", "QuotaExceededError");
      map.set(k, v);
    },
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
  };
  return { storage, map, used };
}

/**
 * Builds the mini app as several plain scripts, with the code of `microFederation({ split: true })`: what the first
 * screen needs (`entry`, `libs`) and a lazy part, reached by the global `lazyPart()`. `faults`: the version whose
 * chunk of that name throws. Gives the `dist` of {@link releaseSetup} for the versions built.
 */
export async function fakeSplitDists(versions: string[], faults: Record<string, string> = {}) {
  const built: Record<string, Record<string, string>> = {};
  for (const version of versions) {
    const dir = tempDir();
    const fault = (at: string) => (faults[version] === at ? `throw new Error("fault: ${at}");` : "");
    const chunks: Record<string, string> = {
      "remoteEntry.js": `import { lib } from "./assets/libs.js";
        export async function init() { ${fault("init")} return lib; }
        export async function get() { const m = await import("./assets/entry.js"); return () => m; }`,
      "assets/libs.js": `${fault("libs")} export const lib = "lib";`,
      "assets/entry.js": `import { lib } from "./libs.js"; ${fault("entry")}
        self.lazyPart = () => import("./lazy.js");
        export default { meta: { name: "hello", version: "${version}", title: new URL("style.css", import.meta.url).href }, mount() { return lib; } };`,
      "assets/lazy.js": `import { lib } from "./libs.js"; ${fault("lazy")} export const lazy = lib + " ${version}";`,
    };
    writeTree(dir, chunks);
    const remote = { file: "remoteEntry.js", global: "hello" };
    built[version] = await splitRemote({ dir, target: false, minify: false, chunks: Object.keys(chunks), remote });
  }
  return (dir: string, version: string) => {
    fakeScriptDist(dir, version);
    writeTree(dir, built[version]);
  };
}
