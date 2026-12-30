import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it } from "vitest";
import { verifyAppManifest, webCrypto, type AppChannelRelease, type ModuleEnv } from "@js-stack/hot-update";
import { appIndexedDb, rewriteHtml } from "@js-stack/hot-update/app-indexeddb";
import { buildAppRelease } from "@js-stack/hot-update/node";
import { createAppUpdate, type NativeBridge, type NativeState } from "@js-stack/hot-update/tauri";
import { storedName } from "../src/signed";
import { tempDir, testKey, writeTree } from "./fixtures";

/*
 * The IndexedDB store of app bundles (`./app-indexeddb`): the fallback `createAppUpdate` switches to
 * when the native side is missing or cannot keep a bundle, and the stored bundle run in the page
 * from `blob:` URLs. Each "launch" is a new page: the page's run state is cleared, IndexedDB stays.
 */

const key = testKey("k1");
const crypto = webCrypto()!;
const APP = "dev.example.news";
const PAGE = "__jsStackHotUpdateApp";

afterEach(() => {
  delete (globalThis as Record<string, unknown>)[PAGE];
});

const newPage = () => delete (globalThis as Record<string, unknown>)[PAGE];
/** The stored bundle this page runs. */
const running = () =>
  ((globalThis as unknown as Record<string, { running: string | null } | undefined>)[PAGE] || { running: null })
    .running;

/** A built app with an entry page, a module that imports another and a style sheet with a picture. */
function release(
  version: string,
  options: { broken?: boolean; lazyCss?: boolean; files?: Record<string, Uint8Array> } = {},
) {
  const dist = tempDir();
  const out = tempDir();
  writeTree(dist, {
    "index.html": `<!doctype html><link rel="stylesheet" href="/assets/style.css"><script type="module" src="/assets/app.js"></script><img src="logo.png"><a href="https://example.com/">x</a>`,
    "assets/app.js": options.broken
      ? `import("https://cdn.example.com/x.js");`
      : `import { part } from "./part.js"; export const v = ${JSON.stringify(version)} + part; const lazy = () => import("./lazy.js");`,
    "assets/part.js": `export const part = "!";`,
    "assets/lazy.js": options.lazyCss ? `const deps = ["assets/lazy.css"]; export default deps;` : `export default 1;`,
    ...(options.lazyCss ? { "assets/lazy.css": `p { color: red }` } : {}),
    "assets/style.css": `body { background: url(./bg.png) }`,
    "assets/bg.png": new Uint8Array([1, 2, 3]),
    "logo.png": new Uint8Array([4, 5]),
    ...options.files,
  });
  const built = buildAppRelease({
    dir: dist,
    out,
    version,
    app: APP,
    channel: "production",
    privateKey: key.privateKey,
    keyId: "k1",
  });
  const read = async (url: string) =>
    new Uint8Array(readFileSync(join(out, url.replace("https://cdn.test/updates/", ""))));
  return { built, out, read };
}

/** `blob:` URLs as numbered names, with the text each holds. */
function fakeEnv() {
  const made: Record<string, string> = {};
  let n = 0;
  const env: ModuleEnv = {
    createUrl(data, _type) {
      const url = `blob:test/${++n}`;
      made[url] = typeof data === "string" ? data : new TextDecoder().decode(data);
      return url;
    },
    importModule: async () => ({}),
    global: {},
  };
  return { env, made };
}

const noPlugin: NativeBridge = {
  state: () => Promise.reject(new Error("Not in a Tauri app")),
  stage: () => Promise.reject(new Error("no plugin")),
  commit: () => Promise.reject(new Error("no plugin")),
  discard: () => Promise.resolve(),
  apply: () => Promise.reject(new Error("no plugin")),
  ready: () => Promise.reject(new Error("no plugin")),
};

/** A native side that answers but cannot write (a full disk). */
function fullDisk(): NativeBridge & { calls: string[] } {
  const calls: string[] = [];
  const state: NativeState = {
    app: APP,
    native: "1.0.0",
    active: null,
    trial: false,
    previous: null,
    pending: null,
    bad: [],
    stored: [],
  };
  return {
    calls,
    state: async () => ({ ...state }),
    stage: async () => {
      calls.push("stage");
      throw new Error("No space left on device");
    },
    commit: async () => void calls.push("commit"),
    discard: async () => void calls.push("discard"),
    apply: async () => void calls.push("apply"),
    ready: async () => void calls.push("ready"),
  };
}

function memoryStorage() {
  const map: Record<string, string> = {};
  return { getItem: (k: string) => (k in map ? map[k] : null), setItem: (k: string, v: string) => void (map[k] = v) };
}

/**
 * The IndexedDB of a packaged app on webOS 4 (Chrome 53, a `file:` page): it opens and reads, and refuses a
 * write with QuotaExceededError when `takes` (its key, its bytes) says so. By default every one, one
 * byte too; the TV also took 1 to 100 KB and refused 200, and that changes from run to run.
 */
function limitedIdb(takes: (key: string, bytes: number) => boolean = () => false): IDBFactory {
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

/** The keys of the bundles' files and records in the store's IndexedDB. */
async function idbKeys(idb: IDBFactory): Promise<string[]> {
  const db = await new Promise<IDBDatabase>((resolve) => {
    const req = idb.open("js-stack-hot-update-app", 1);
    req.onsuccess = () => resolve(req.result);
  });
  const keys: string[] = [];
  for (const store of ["releases", "files"]) {
    const req = db.transaction(store, "readonly").objectStore(store).getAllKeys();
    await new Promise((resolve) => (req.onsuccess = resolve));
    keys.push(...req.result.map(String));
  }
  return keys;
}

/** A browser's localStorage: `quota` bytes, 2 for each character of a key or a value. */
function fakeStorage(quota = 10 * 1024 * 1024) {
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

/** One launch of the app: a new page with the same IndexedDB and storage. */
function launcher(
  r: ReturnType<typeof release>,
  native: NativeBridge | null,
  extra: { readyTimeout?: number; idb?: IDBFactory; localStorage?: Storage | null } = {},
) {
  const idb = extra.idb || new IDBFactory();
  const storage = memoryStorage();
  const shown: string[] = [];
  let reloads = 0;
  let fake = fakeEnv();
  const open = (read = r.read) => {
    newPage();
    fake = fakeEnv();
    const options = {
      app: APP,
      version: "1.0.0",
      indexedDB: idb,
      localStorage: extra.localStorage,
      env: fake.env,
      base: "https://app.test/",
      show: (html: string) => void shown.push(html),
      reload: () => void reloads++,
      readyTimeout: extra.readyTimeout,
    };
    const store = appIndexedDb({ ...options, native });
    // IndexedDB alone, to look at what it holds.
    const idbOnly = () => appIndexedDb({ ...options, native: null }).state();
    const updates = createAppUpdate({
      url: "https://cdn.test/updates/",
      publicKeys: key.publicKeys,
      crypto,
      read,
      native: store,
      storage,
      deviceId: "d",
      app: APP,
      reload: () => reloads++,
    });
    // The store as the stored bundle's own code makes it, in the same page, with its own version.
    const inside = (version: string) => appIndexedDb({ ...options, version, native });
    return { updates, store, idbOnly, inside };
  };
  return { open, shown, reloads: () => reloads, made: () => fake.made };
}

/** Lets the page's work go on: 30 ms, and turns enough for its IndexedDB calls on a busy machine too. */
const settle = async () => {
  await new Promise((r) => setTimeout(r, 30));
  for (let i = 0; i < 500; i++) await new Promise((r) => setImmediate(r));
};

describe("app bundles that can run from IndexedDB", () => {
  it("records the links of the bundle's JavaScript and CSS, and says when one cannot be resolved", async () => {
    const ok = release("1.1.0");
    expect(ok.built.release.blob).toBe(true);
    expect(ok.built.warnings).toEqual([]);
    const app = ok.built.release.files.find((f) => f.path === "assets/app.js")!;
    expect(app.links!.map((l) => [l[0], l[3]])).toEqual([
      ["s", "assets/part.js"],
      ["d", "assets/lazy.js"],
    ]);
    const signed = readFileSync(join(ok.out, "production.json"), "utf8");
    expect((await verifyAppManifest(signed, { publicKeys: key.publicKeys, crypto, app: APP })).blob).toBe(true);

    const bad = release("1.1.0", { broken: true });
    expect(bad.built.release.blob).toBeUndefined();
    expect(bad.built.warnings.join("\n")).toMatch(/an absolute URL outside the release/);

    // Vite's preload helper adds a lazy chunk's CSS by its path: that one would not come from the bundle.
    const css = release("1.1.0", { lazyCss: true });
    expect(css.built.release.blob).toBeUndefined();
    expect(css.built.warnings).toEqual([
      "assets/lazy.js names assets/lazy.css by its path (a lazy chunk's CSS?): set build.cssCodeSplit to false.",
    ]);
  });

  it("keeps no bundle whose links leave it", async () => {
    const r = release("1.1.0").built.release as unknown as AppChannelRelease;
    const store = appIndexedDb({ app: APP, version: "1.0.0", indexedDB: new IDBFactory(), native: null });
    await store.state();
    const js = r.files.find((f) => f.path === "assets/app.js")!;
    const bad = { ...r, files: r.files.map((f) => (f === js ? { ...f, links: [["s", 0, 1, "../other.js"]] } : f)) };
    await expect(store.keep!(bad as typeof r)).rejects.toThrow(/assets\/app.js of 1.1.0 has a link outside the bundle/);
    await expect(store.keep!({ ...r, blob: undefined })).rejects.toThrow(/cannot run from IndexedDB/);
    await expect(store.keep!(r)).resolves.toBeUndefined();
  });

  it("points the entry page's own files at their blob: URLs and leaves other addresses", () => {
    const html = `<script src="/a.js"></script><link href='b.css'><img src="https://x.test/c.png"><a href="#top">`;
    expect(rewriteHtml(html, "index.html", { "a.js": "blob:1", "b.css": "blob:2" })).toBe(
      `<script src="blob:1"></script><link href="blob:2"><img src="https://x.test/c.png"><a href="#top">`,
    );
    expect(rewriteHtml(`<script src="../x.js?v=1">`, "app/index.html", { "x.js": "blob:3" })).toBe(
      `<script src="blob:3">`,
    );
  });
});

describe("createAppUpdate with the IndexedDB fallback", () => {
  it("without the native plugin: stores the bundle in IndexedDB, then runs it from blob: URLs", async () => {
    const r = release("1.1.0");
    const app = launcher(r, noPlugin);
    // Launch 1: the built-in bundle; the new one is verified, stored and applied (the page reloads).
    const first = app.open();
    void first.updates.boot();
    await settle();
    expect(first.updates.status()).toEqual({ state: "applying", version: "1.1.0" });
    expect(app.reloads()).toBe(1);
    // The reload: the built-in page opens, and runs the stored bundle in its place.
    const second = app.open();
    const booted = second.updates.boot();
    await settle();
    expect(await Promise.race([booted.then(() => "resolved"), Promise.resolve("pending")])).toBe("pending");
    expect(running()).toBe("1.1.0");
    const html = app.shown[0];
    expect(html).toMatch(/<script type="module" src="blob:test\/\d+">/);
    expect(html).toMatch(/<img src="blob:test\/\d+">/);
    expect(html).toContain(`href="https://example.com/"`);
    const texts = Object.values(app.made());
    expect(texts.some((t) => /import \{ part \} from "blob:test\/\d+"/.test(t))).toBe(true);
    expect(texts.some((t) => /url\("blob:test\/\d+"\)/.test(t))).toBe(true);
    // The stored bundle's own code boots in the same page: it is not run again, and markReady ends its trial.
    const inside = createAppUpdate({
      url: "https://cdn.test/updates/",
      publicKeys: key.publicKeys,
      crypto,
      read: r.read,
      native: second.inside("1.1.0"),
      storage: memoryStorage(),
      app: APP,
      bootTimeout: 0,
    });
    const launch = await inside.boot();
    expect(launch).toMatchObject({ version: "1.1.0", source: "stored", native: "1.0.0" });
    await inside.markReady();
    expect((await second.idbOnly()).trial).toBe(false);
  });

  it("when the app data folder cannot be written: switches to IndexedDB for that bundle", async () => {
    const r = release("1.1.0");
    const native = fullDisk();
    const app = launcher(r, native);
    const first = app.open();
    void first.updates.boot();
    await settle();
    expect(native.calls[0]).toBe("stage");
    expect(native.calls).toContain("discard");
    expect(first.updates.status()).toEqual({ state: "applying", version: "1.1.0" });
    expect((await first.idbOnly()).stored).toEqual(["1.1.0"]);
    // Next page: the native side has nothing, IndexedDB has the bundle: it runs from there.
    const second = app.open();
    void second.updates.boot();
    await settle();
    expect(running()).toBe("1.1.0");
  });

  it("keeps a bundle in the app data folder when it can be written there, and IndexedDB stays empty", async () => {
    const r = release("1.1.0");
    const native = fullDisk();
    native.stage = async () => void native.calls.push("stage");
    const app = launcher(r, native);
    const first = app.open();
    void first.updates.boot();
    await settle();
    expect(native.calls.filter((c) => c !== "stage")).toEqual(["commit", "apply"]);
    expect((await first.idbOnly()).stored).toEqual([]);
    expect(app.shown).toEqual([]);
  });

  it("without the native piece (native: null): IndexedDB only", async () => {
    const r = release("1.1.0");
    const app = launcher(r, null);
    void app.open().updates.boot();
    await settle();
    const second = app.open();
    void second.updates.boot();
    await settle();
    expect(running()).toBe("1.1.0");
  });

  it("rolls back a stored bundle that does not call markReady in time, and never takes it again", async () => {
    const r = release("1.1.0");
    const app = launcher(r, noPlugin, { readyTimeout: 20 });
    void app.open().updates.boot();
    await settle();
    const second = app.open();
    void second.updates.boot();
    await settle();
    await new Promise((res) => setTimeout(res, 60));
    // The watchdog marked it bad and reloaded the page on the built-in bundle.
    expect(app.reloads()).toBe(2);
    const third = app.open();
    const launch = await third.updates.boot();
    expect(launch).toMatchObject({
      version: "1.0.0",
      source: "builtin",
      rolledBack: { from: "1.1.0", to: null, reason: "not-ready" },
    });
    expect(third.updates.status()).toEqual({ state: "rejected", version: "1.1.0" });
    expect(running()).toBeNull();
  });

  it("rolls back a bundle launched maxStarts times without markReady", async () => {
    const r = release("1.1.0");
    const app = launcher(r, noPlugin, { readyTimeout: 0 });
    void app.open().updates.boot();
    await settle();
    for (let i = 0; i < 2; i++) {
      const page = app.open();
      void page.updates.boot();
      await settle();
      expect(running()).toBe("1.1.0");
    }
    const last = app.open();
    const launch = await last.updates.boot();
    expect(launch.rolledBack).toEqual({ from: "1.1.0", to: null, reason: "failed-starts" });
    expect(running()).toBeNull();
  });

  it("keeps no bundle whose links were not all recorded", async () => {
    const r = release("1.1.0", { broken: true });
    const app = launcher(r, noPlugin);
    const first = app.open();
    await first.updates.boot();
    expect(first.updates.status()).toMatchObject({ state: "error", error: { code: "STORE_FAILED" } });
    expect((await first.idbOnly()).stored).toEqual([]);
  });
});

describe("where IndexedDB cannot be written (a packaged app on webOS 4)", () => {
  /** Launches the app once and lets it settle; what boot() gave, when it did. */
  async function start(app: ReturnType<typeof launcher>, read?: ReturnType<typeof release>["read"]) {
    const page = app.open(read);
    let launch: unknown;
    void page.updates.boot().then((l) => (launch = l));
    await settle();
    return { ...page, launch };
  }

  it("the fake fails as the TV does: reads work, a write of one byte does not", async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const req = limitedIdb().open("x", 1);
      req.onupgradeneeded = () => void req.result.createObjectStore("s");
      req.onsuccess = () => resolve(req.result);
    });
    const read = db.transaction("s", "readonly");
    const get = read.objectStore("s").get("k");
    await new Promise((resolve) => (read.oncomplete = resolve));
    expect(get.result).toBeUndefined();
    const write = db.transaction("s", "readwrite");
    write.objectStore("s").put(1, "k");
    await new Promise((resolve) => (write.onabort = resolve));
    expect(write.error!.name).toBe("QuotaExceededError");
  });

  it("keeps the bundle in localStorage and runs it from there, byte for byte", async () => {
    // Every length around the 15 bits a character holds, and one longer than a piece of text.
    const files: Record<string, Uint8Array> = {};
    for (let n = 0; n <= 16; n++) files[`bin/${n}.bin`] = new Uint8Array(n).fill(255);
    files["bin/large.bin"] = Uint8Array.from({ length: 70_001 }, (_, i) => (i * 31 + (i >> 8)) & 255);
    const r = release("1.1.0", { files });
    const { storage, map } = fakeStorage();
    const app = launcher(r, null, { idb: limitedIdb(), localStorage: storage });
    const first = await start(app);
    expect(first.updates.status()).toEqual({ state: "applying", version: "1.1.0" });
    expect(app.reloads()).toBe(1);

    const stored = r.built.release.files.map((f) => f.path);
    const made: Record<string, Uint8Array> = {};
    const second = app.open();
    // The bytes each blob: URL is made of, for the files that are not rewritten.
    newPage();
    const env = fakeEnv().env;
    const store = appIndexedDb({
      app: APP,
      version: "1.0.0",
      native: null,
      indexedDB: limitedIdb(),
      localStorage: storage,
      base: "https://app.test/",
      show: () => undefined,
      env: {
        ...env,
        createUrl(data, type) {
          const url = env.createUrl(data, type);
          if (typeof data !== "string") made[url] = data;
          return url;
        },
      },
    });
    expect(await store.state()).toMatchObject({ active: "1.1.0", trial: true, stored: ["1.1.0"] });
    void store.run!();
    await settle();
    expect(running()).toBe("1.1.0");
    const bytes = Object.values(made).map((b) => Buffer.from(b).toString("hex"));
    for (const path in files) expect(bytes, path).toContain(Buffer.from(files[path]).toString("hex"));
    expect(stored.every((path) => map.has(`js-stack-hot-update-app:files:1.1.0\n${path}`))).toBe(true);
    // markReady ends the trial, as in IndexedDB.
    await second.inside("1.1.0").state();
    await second.inside("1.1.0").ready();
    expect((await second.idbOnly()).trial).toBe(false);
  });

  it("rolls back a bundle that never calls markReady, and does not take it again", async () => {
    const r = release("1.1.0");
    const { storage } = fakeStorage();
    const app = launcher(r, null, { idb: limitedIdb(), localStorage: storage, readyTimeout: 20 });
    await start(app);
    await start(app);
    await new Promise((res) => setTimeout(res, 60));
    expect(app.reloads()).toBe(2);
    const third = await start(app);
    expect(third.launch).toMatchObject({
      version: "1.0.0",
      source: "builtin",
      rolledBack: { from: "1.1.0", to: null, reason: "not-ready" },
    });
    expect(third.updates.status()).toEqual({ state: "rejected", version: "1.1.0" });
  });

  it("holds the running bundle and the next one at the 4 MB limit, and drops what is left of others", async () => {
    // Files that make each bundle just under the limit.
    const big = (seed: number) => ({ "big.bin": new Uint8Array(4 * 1024 * 1024 - 2000).fill(seed) });
    const one = release("1.1.0", { files: big(1) });
    const { storage, map, used } = fakeStorage();
    const app = launcher(one, null, { idb: limitedIdb(), localStorage: storage });
    const settled = async (page: { updates: { status(): { state: string } } }) => {
      for (let i = 0; i < 100 && page.updates.status().state !== "applying"; i++) await settle();
      expect(page.updates.status().state).toBe("applying");
    };
    await settled(await start(app));
    // A download the page's end cut short: a bundle never completed.
    map.set("js-stack-hot-update-app:releases:1.1.5", JSON.stringify({ release: { version: "1.1.5" } }));
    map.set("js-stack-hot-update-app:files:1.1.5\na.js", "1:x");
    const two = release("1.2.0", { files: big(2) });
    const next = app.open(two.read);
    await next.store.state();
    await next.store.ready();
    void next.updates.check();
    for (let i = 0; i < 100 && next.updates.status().state !== "ready"; i++) await settle();
    expect(next.updates.status()).toEqual({ state: "ready", version: "1.2.0" });
    expect((await next.idbOnly()).stored.sort()).toEqual(["1.1.0", "1.2.0"]);
    expect(Array.from(map.keys()).filter((k) => k.indexOf("1.1.5") >= 0)).toEqual([]);
    // Over 1 MB of the 10 is left to the app.
    expect(10 * 1024 * 1024 - used()).toBeGreaterThan(1024 * 1024);
  });

  it("refuses a bundle over the limit before it downloads it, and the app starts", async () => {
    const r = release("1.1.0", { files: { "big.bin": new Uint8Array(4 * 1024 * 1024) } });
    const { storage } = fakeStorage();
    const reads: string[] = [];
    const app = launcher(r, null, { idb: limitedIdb(), localStorage: storage });
    const page = await start(app, (url) => {
      reads.push(url);
      return r.read(url);
    });
    expect(page.launch).toMatchObject({ version: "1.0.0", source: "builtin" });
    expect(page.updates.status()).toMatchObject({
      state: "error",
      error: { code: "STORE_FAILED", message: expect.stringMatching(/localStorage keeps a bundle of at most 4194304/) },
    });
    expect(reads).toEqual(["https://cdn.test/updates/production.json"]);
  });

  it("when the app filled localStorage: the bundle is dropped, and the app starts", async () => {
    const r = release("1.1.0", { files: { "big.bin": new Uint8Array(100_000) } });
    const { storage, map } = fakeStorage(50_000);
    const app = launcher(r, null, { idb: limitedIdb(), localStorage: storage });
    const page = app.open();
    expect(await page.updates.boot()).toMatchObject({ version: "1.0.0", source: "builtin" });
    expect(page.updates.status()).toMatchObject({ state: "error", error: { code: "STORE_FAILED" } });
    expect(Array.from(map.keys()).filter((k) => k.indexOf("1.1.0") >= 0)).toEqual([]);
  });

  it.each([
    ["none", null],
    ["a full one", fakeStorage(0).storage],
  ])("with no localStorage to write either (%s): the app starts and keeps no bundle", async (_name, localStorage) => {
    const app = launcher(release("1.1.0"), null, { idb: limitedIdb(), localStorage });
    const page = await start(app);
    expect(page.launch).toMatchObject({ version: "1.0.0", source: "builtin" });
    expect(page.updates.status()).toMatchObject({
      state: "error",
      error: { code: "STORE_FAILED", message: expect.stringMatching(/neither IndexedDB nor localStorage/) },
    });
    expect(app.reloads()).toBe(0);
  });

  it("uses IndexedDB, and leaves localStorage alone, where it can be written", async () => {
    const { storage, map } = fakeStorage();
    const app = launcher(release("1.1.0"), null, { localStorage: storage });
    await start(app);
    await start(app);
    expect(running()).toBe("1.1.0");
    expect(map.size).toBe(0);
  });

  /** A bundle of about 1 MB, as a real app's. */
  const megabyte = (version: string) => release(version, { files: { "big.bin": new Uint8Array(1_000_000).fill(7) } });
  const bundleKeys = (map: Map<string, string>, version: string) =>
    Array.from(map.keys()).filter((k) => k.indexOf(version) >= 0);
  /** Waits for the check to end. */
  async function ended(updates: { status(): { state: string } }) {
    for (let i = 0; i < 100 && /checking|downloading|idle/.test(updates.status().state); i++) await settle();
    return updates.status();
  }

  it("takes localStorage for a bundle larger than the writes IndexedDB takes (100 KB yes, 200 KB no)", async () => {
    const r = megabyte("1.1.0");
    const idb = limitedIdb((_key, bytes) => bytes <= 100_000);
    const { storage, map } = fakeStorage();
    const app = launcher(r, null, { idb, localStorage: storage });
    const first = app.open();
    void first.updates.boot();
    expect(await ended(first.updates)).toEqual({ state: "applying", version: "1.1.0" });
    expect(await idbKeys(idb)).toEqual([]);
    expect(bundleKeys(map, "1.1.0")).toHaveLength(r.built.release.files.length + 1);
    await start(app);
    expect(running()).toBe("1.1.0");
  });

  it.each([
    ["a file", (key: string, seen: number) => !(key.indexOf("1.1.0\n") === 0 && seen > 2)],
    ["the record that the bundle is complete", (key: string, seen: number) => !(key === "1.1.0" && seen > 0)],
    ["the choice to run it", (key: string, seen: number) => !(key === "boot" && seen > 0)],
  ])("moves to localStorage when IndexedDB took the trial write, then refuses %s", async (_what, takes) => {
    const r = megabyte("1.1.0");
    // How many writes of the same kind it took before.
    const seen: Record<string, number> = {};
    const idb = limitedIdb((key) => {
      const kind = key.split("\n")[0] + (key.indexOf("\n") >= 0 ? " file" : "");
      const n = seen[kind] || 0;
      seen[kind] = n + 1;
      return takes(key, n);
    });
    const { storage } = fakeStorage();
    const app = launcher(r, null, { idb, localStorage: storage });
    const first = app.open();
    void first.updates.boot();
    expect(await ended(first.updates)).toEqual({ state: "applying", version: "1.1.0" });
    expect(await idbKeys(idb)).toEqual([]);
    await start(app);
    expect(running()).toBe("1.1.0");
  });

  it("moves the running bundle too: it stays the current one, and the one a failed update goes back to", async () => {
    let room = Infinity;
    const idb = limitedIdb((_key, bytes) => bytes <= room);
    const { storage, map } = fakeStorage();
    const app = launcher(release("1.1.0"), null, { idb, localStorage: storage, readyTimeout: 40 });
    await start(app);
    let page = app.open();
    await page.store.state();
    await page.store.ready();
    expect(map.size).toBe(0);
    // IndexedDB has the running bundle, and no room for the next one.
    room = 100_000;
    const two = megabyte("1.2.0");
    page = app.open(two.read);
    await page.store.state();
    void page.updates.check();
    expect(await ended(page.updates)).toEqual({ state: "ready", version: "1.2.0" });
    expect(await page.idbOnly()).toMatchObject({ active: "1.1.0", pending: "1.2.0" });
    expect(await idbKeys(idb)).toEqual([]);
    // 1.2.0 never calls markReady.
    page = app.open(two.read);
    void page.updates.boot();
    for (let i = 0; i < 50 && running() !== "1.2.0"; i++) await settle();
    expect(running()).toBe("1.2.0");
    await new Promise((res) => setTimeout(res, 80));
    await settle();
    page = app.open(two.read);
    expect(await page.store.state()).toMatchObject({
      active: "1.1.0",
      bad: ["1.2.0"],
      rolledBack: { from: "1.2.0", to: "1.1.0", reason: "not-ready" },
    });
  });

  it("goes on with a bundle kept in IndexedDB at a launch where one byte is refused", async () => {
    let room = Infinity;
    const idb = limitedIdb((_key, bytes) => bytes <= room);
    const { storage } = fakeStorage();
    const r = megabyte("1.1.0");
    const app = launcher(r, null, { idb, localStorage: storage });
    const first = app.open();
    void first.updates.boot();
    expect((await ended(first.updates)).state).toBe("applying");
    expect(await idbKeys(idb)).not.toEqual([]);
    room = 0;
    const offline = () => Promise.reject(new Error("offline"));
    void app.open(offline).updates.boot();
    for (let i = 0; i < 50 && running() !== "1.1.0"; i++) await settle();
    expect(running()).toBe("1.1.0");
  });

  it("keeps the current bundle when neither has room, or the bundle is over 4 MB, and downloads nothing", async () => {
    const small = limitedIdb((_key, bytes) => bytes <= 100_000);
    const large = release("1.1.0", { files: { "big.bin": new Uint8Array(4 * 1024 * 1024) } });
    for (const [r, storage, message] of [
      [large, fakeStorage().storage, /IndexedDB has no room for it.*at most 4194304 bytes/],
      [megabyte("1.1.0"), null, /can write neither|no room for 1.1.0/],
    ] as const) {
      const reads: string[] = [];
      const app = launcher(r, null, { idb: small, localStorage: storage });
      const page = app.open((url) => {
        reads.push(url);
        return r.read(url);
      });
      expect(await page.updates.boot()).toMatchObject({ version: "1.0.0", source: "builtin" });
      expect(page.updates.status()).toMatchObject({
        state: "error",
        error: { code: "STORE_FAILED", message: expect.stringMatching(message) },
      });
      expect(reads).toHaveLength(1);
    }
  });

  it.each(["IndexedDB", "localStorage"])("leaves no file of a bundle with a changed file in %s", async (where) => {
    const r = release("1.1.0");
    const idb = limitedIdb(() => where === "IndexedDB");
    const { storage, map } = fakeStorage();
    const bad = r.built.release.files[0];
    const app = launcher(r, null, { idb, localStorage: storage });
    // The changed file comes first; the others are on their way, and come later one by one.
    let late = 0;
    const page = app.open(async (url) => {
      const bytes = await r.read(url);
      if (url.indexOf(bad.sha256) >= 0) bytes[0] ^= 1;
      else if (url.indexOf("/files/") >= 0) await new Promise((res) => setTimeout(res, 10 * ++late));
      return bytes;
    });
    await page.updates.boot();
    expect(page.updates.status()).toMatchObject({ state: "error", error: { code: "BAD_FILE" } });
    await new Promise((res) => setTimeout(res, 80));
    await settle();
    expect(late).toBeGreaterThan(1);
    expect(await idbKeys(idb)).toEqual([]);
    expect(bundleKeys(map, "1.1.0")).toEqual([]);
  });
});

/*
 * A slow launch: the installed page's check outlives the wait of `boot()`, the stored bundle starts in the
 * same page, and both check, download and store the new bundle, each with a store of its own.
 */
describe("two stores in one page, while the bundles move to localStorage", () => {
  const files = { "big.bin": new Uint8Array(150_000).fill(7) };
  const current = release("1.1.0", { files });
  const next = release("1.2.0", { files });
  const signed = (r: ReturnType<typeof release>) => r.built.release as unknown as AppChannelRelease;

  /** A page that runs 1.1.0 from IndexedDB, which has room for no other bundle, and its two stores. */
  async function page() {
    let room = Infinity;
    const idb = limitedIdb((_key, bytes) => bytes <= room);
    const { storage, map } = fakeStorage();
    const open = (version = "1.0.0") =>
      appIndexedDb({
        storageTimeout: 60_000,
        app: APP,
        version,
        native: null,
        indexedDB: idb,
        localStorage: storage,
        env: fakeEnv().env,
        base: "https://app.test/",
        show: () => undefined,
        reload: () => undefined,
        readyTimeout: 0,
      });
    newPage();
    const before = open();
    await before.state();
    await store(before, current);
    await before.apply("1.1.0", true);
    newPage();
    const installed = open();
    await installed.state();
    await installed.ready();
    void installed.run!();
    while (running() !== "1.1.0") await new Promise((r) => setImmediate(r));
    const stored = open("1.1.0");
    await stored.state();
    room = 100_000;
    /** The next launches: 1.1.0 is there with every byte, and so is what runs. */
    const check = async (what: string) => {
      newPage();
      const after = open();
      const state = await after.state();
      expect(state.stored, what).toContain("1.1.0");
      expect(["1.1.0", "1.2.0"], what).toContain(state.active);
      expect(state.rolledBack, what).toBeNull();
      if (state.active === "1.2.0") expect(state.previous, what).toBe("1.1.0");
      void after.run!();
      for (let i = 0; i < 200 && running() !== state.active; i++) await new Promise((r) => setImmediate(r));
      expect(running(), what).toBe(state.active);
      for (const f of current.built.release.files)
        expect(map.has(`js-stack-hot-update-app:files:1.1.0\n${f.path}`), `${what}: ${f.path}`).toBe(true);
      return state;
    };
    return { installed, stored, check, open, idb, map };
  }

  const bytesOf = (r: ReturnType<typeof release>, f: { sha256: string; path: string }) =>
    new Uint8Array(readFileSync(join(r.out, "files", storedName(f as Parameters<typeof storedName>[0]))));

  /** What `createAppUpdate` asks of the store for a new bundle, one call each; `fails`: a file does not come. */
  const steps = (s: NativeBridge, r: ReturnType<typeof release>, fails = false): (() => Promise<void>)[] => {
    const all = r.built.release.files;
    const half = Math.ceil(all.length / 2);
    const some = (list: typeof all) => () =>
      Promise.all(list.map((f) => s.stage(r.built.release.version, f.path, bytesOf(r, f)))).then(() => undefined);
    const start = [() => s.keep!(signed(r)), some(all.slice(0, half))];
    if (fails) return [...start, () => s.discard(r.built.release.version)];
    return [
      ...start,
      some(all.slice(half)),
      () => s.commit(r.built.release.version, r.built.release.entry),
      () => s.apply(r.built.release.version, false),
    ];
  };
  async function store(s: NativeBridge, r: ReturnType<typeof release>) {
    for (const step of steps(s, r).slice(0, -1)) await step();
  }

  /** Every order of the steps of two lists, each list in its own order: "a" or "b" at each place. */
  function orders(a: number, b: number): string[] {
    if (!a || !b) return ["a".repeat(a) + "b".repeat(b)];
    return [...orders(a - 1, b).map((o) => "a" + o), ...orders(a, b - 1).map((o) => "b" + o)];
  }

  it.each([
    ["both store the new bundle", false, false],
    ["the installed page's download fails", true, false],
    ["the stored bundle's download fails", false, true],
    ["both downloads fail", true, true],
  ])(
    "keeps the running bundle in every order of their calls: %s",
    async (_what, aFails, bFails) => {
      const lengths = [aFails ? 3 : 5, bFails ? 3 : 5];
      for (const order of orders(lengths[0], lengths[1]))
        // One call after another, and each started while the last is under way.
        for (const together of [false, true]) {
          const p = await page();
          const a = steps(p.installed, next, aFails);
          const b = steps(p.stored, next, bFails);
          const what = `${order}${together ? " together" : ""}`;
          let lastA: Promise<void> = Promise.resolve();
          let lastB: Promise<void> = Promise.resolve();
          for (const who of order) {
            const step = (who === "a" ? a : b).shift()!;
            const run = (who === "a" ? lastA : lastB).then(step);
            if (who === "a") lastA = run;
            else lastB = run;
            if (!together) await run;
          }
          await Promise.all([lastA, lastB]);
          const state = await p.check(what);
          // The new one is there too, and next, when a download of it came through.
          expect(state.active, what).toBe(aFails && bFails ? "1.1.0" : "1.2.0");
          expect(await idbKeys(p.idb), what).toEqual([]);
        }
    },
    60_000,
  );

  it("keeps the new bundle when markReady comes between its last write and the choice to run it", async () => {
    for (let at = 0; at <= 5; at++) {
      const p = await page();
      const a = steps(p.installed, next);
      for (let i = 0; i <= 5; i++) {
        if (i === at) await p.stored.ready();
        if (i < 5) await a[i]();
      }
      expect((await p.check(`ready before step ${at}`)).active).toBe("1.2.0");
    }
  });

  it("keeps a running bundle when the two are offered different versions", async () => {
    const other = release("1.3.0", { files });
    for (const order of orders(5, 5)) {
      const p = await page();
      const a = steps(p.installed, next);
      const b = steps(p.stored, other);
      for (const who of order) await (who === "a" ? a : b).shift()!();
      newPage();
      const state = await p.open().state();
      expect(["1.2.0", "1.3.0"], order).toContain(state.active);
      expect(state.previous, order).toBe("1.1.0");
      expect(state.stored, order).toContain("1.1.0");
    }
  }, 60_000);

  it("leaves IndexedDB as it is when a copy in localStorage does not read back", async () => {
    const idb = limitedIdb((_key, bytes) => bytes <= room);
    let room = Infinity;
    const { storage, map } = fakeStorage();
    const lossy: Storage = {
      ...storage,
      get length() {
        return map.size;
      },
      getItem: (k) => (k.indexOf("big.bin") >= 0 && map.has(k) ? map.get(k)!.slice(0, 100) : storage.getItem(k)),
    };
    const app = launcher(current, null, { idb, localStorage: lossy });
    void app.open().updates.boot();
    await settle();
    room = 100_000;
    const p = app.open(next.read);
    expect((await p.store.state()).active).toBe("1.1.0");
    await expect(p.store.keep!(signed(next))).rejects.toThrow(/no room for 1.2.0/);
    expect(await idbKeys(idb)).toContain("1.1.0");
    expect((await app.open().store.state()).active).toBe("1.1.0");
  });

  it("survives slow launches at random speeds", async () => {
    let seed = 1;
    const random = () => (seed = (Math.imul(seed, 48271) >>> 0) % 2147483647) / 2147483647;
    for (let round = 0; round < 60; round++) {
      const p = await page();
      const what = `round ${round}`;
      const slow = async (url: string) => {
        await new Promise((r) => setTimeout(r, random() * 6));
        return next.read(url);
      };
      const updates = (native: NativeBridge) =>
        createAppUpdate({
          url: "https://cdn.test/updates/",
          publicKeys: key.publicKeys,
          crypto,
          read: slow,
          native,
          storage: memoryStorage(),
          deviceId: "d",
          app: APP,
          reload: () => undefined,
        });
      const one = updates(p.installed);
      const two = updates(p.stored);
      const checks = [one.check(), new Promise((r) => setTimeout(r, random() * 8)).then(() => two.check())];
      const ready = new Promise((r) => setTimeout(r, random() * 20)).then(() => two.markReady());
      expect(await Promise.all(checks), what).toEqual([
        { state: "ready", version: "1.2.0" },
        { state: "ready", version: "1.2.0" },
      ]);
      await ready;
      expect((await p.check(what)).active, what).toBe("1.2.0");
    }
  }, 60_000);
});

/*
 * IndexedDB may also never answer: no success, no error. The app must start all the same, in time, and the
 * bundles must be there at the next launch.
 */
describe("when a call of IndexedDB never answers", () => {
  const files = { "big.bin": new Uint8Array(150_000).fill(7) };
  const current = release("1.1.0", { files });
  const next = release("1.2.0", { files });
  const BOOT_TIMEOUT = 1500;

  /** `idb` with the calls `mute` names (an open, or a transaction: its store, mode and place among all) never answered. */
  function silence(idb: IDBFactory) {
    const control = { calls: [] as string[], mute: (_call: string, _n: number) => false };
    const silent = (call: string) => control.mute(call, control.calls.push(call));
    const open = idb.open.bind(idb);
    idb.open = (name, version) => {
      if (silent("open")) return {} as IDBOpenDBRequest;
      const req = open(name, version);
      req.addEventListener("success", () => {
        const db = req.result;
        const transaction = db.transaction.bind(db);
        db.transaction = (stores, mode) => {
          if (!silent(`${mode} ${String(stores)}`)) return transaction(stores, mode);
          const call = () => ({});
          const store = { get: call, getAll: call, getAllKeys: call, put: call, delete: call };
          return { objectStore: () => store, abort: () => undefined } as unknown as IDBTransaction;
        };
      });
      return req;
    };
    return control;
  }

  /** An app that runs 1.1.0 from IndexedDB, and is offered 1.2.0. */
  async function app(options: { room?: number; ready?: boolean } = {}) {
    const times = { storageTimeout: 10, bootTimeout: BOOT_TIMEOUT, checkTimeout: 1 };
    let room = Infinity;
    const idb = limitedIdb((_key, bytes) => bytes <= room);
    const control = silence(idb);
    const { storage, map } = fakeStorage();
    const seq = memoryStorage();
    const page = (r: ReturnType<typeof release>, version = "1.0.0") => {
      const native = appIndexedDb({
        app: APP,
        version,
        native: null,
        indexedDB: idb,
        localStorage: storage,
        storageTimeout: times.storageTimeout,
        env: fakeEnv().env,
        base: "https://app.test/",
        show: () => undefined,
        reload: () => undefined,
        readyTimeout: 0,
      });
      const updates = createAppUpdate({
        url: "https://cdn.test/updates/",
        publicKeys: key.publicKeys,
        crypto,
        read: async (url) => {
          await new Promise((done) => setTimeout(done, 5));
          return r.read(url);
        },
        native,
        storage: seq,
        deviceId: "d",
        app: APP,
        bootTimeout: times.bootTimeout,
        checkTimeout: times.checkTimeout,
        reload: () => undefined,
      });
      return { native, updates };
    };
    /** Opens the app: what runs, "1.0.0" for the built-in bundle, and how long that took. */
    const launch = async (r: ReturnType<typeof release>) => {
      newPage();
      const began = Date.now();
      const opened = page(r);
      const opens: { builtin?: string } = {};
      void opened.updates.boot().then((l) => (opens.builtin = `${l.version} ${l.source}`));
      while (!opens.builtin && !running() && Date.now() - began < BOOT_TIMEOUT * 2)
        await new Promise((d) => setTimeout(d, 1));
      return { ...opened, took: Date.now() - began, runs: running() || opens.builtin };
    };
    const ended = async (updates: { status(): { state: string } }) => {
      const began = Date.now();
      while (/idle|checking|downloading/.test(updates.status().state) && Date.now() - began < 5000)
        await new Promise((d) => setTimeout(d, 2));
      expect(updates.status().state).not.toMatch(/idle|checking|downloading/);
    };
    // The first launch may apply 1.1.0 at once, or keep it for the next.
    await ended((await launch(current)).updates);
    newPage();
    if (options.ready !== false) {
      const { native } = page(current);
      await native.state();
      await native.ready();
    }
    room = options.room === undefined ? Infinity : options.room;
    control.calls.length = 0;
    return { control, launch, page, ended, map, times };
  }

  /** A slow launch while 1.2.0 is offered: the page's two stores, and `markReady`. */
  async function slowLaunch(a: Awaited<ReturnType<typeof app>>, what: string) {
    const one = await a.launch(next);
    expect(one.took, what).toBeLessThan(BOOT_TIMEOUT);
    expect(["1.1.0", "1.0.0 builtin"], what).toContain(one.runs);
    if (one.runs === "1.1.0") {
      const began = Date.now();
      const two = a.page(next, "1.1.0");
      expect(await two.updates.boot(), what).toMatchObject({ version: "1.1.0", source: "stored" });
      expect(Date.now() - began, what).toBeLessThan(BOOT_TIMEOUT);
      await two.updates.markReady().catch(() => undefined);
      await a.ended(two.updates);
    }
    await a.ended(one.updates);
    return one;
  }

  /** The next launch, with IndexedDB well again: both what runs and 1.1.0 are there. */
  async function nothingLost(a: Awaited<ReturnType<typeof app>>, what: string) {
    a.control.mute = () => false;
    const after = await a.launch(next);
    expect(["1.1.0", "1.2.0"], what).toContain(after.runs);
    expect((await after.native.state()).stored, what).toContain("1.1.0");
    await a.ended(after.updates);
  }

  it.each([
    ["one call", "room for both bundles", Infinity, false],
    ["one call", "no room for the next bundle", 100_000, false],
    ["every call from one on", "room for both bundles", Infinity, true],
    ["every call from one on", "no room for the next bundle", 100_000, true],
  ])(
    "starts in time and loses no bundle, whichever is silent: %s, %s",
    async (_which, _where, room, on) => {
      const dry = await app({ room });
      await slowLaunch(dry, "all answered");
      const calls = dry.control.calls.slice();
      // Every kind of call is among them.
      for (const kind of ["open", "readonly boot", "readonly releases", "readonly files", "readwrite boot"])
        expect(calls).toContain(kind);
      expect(calls).toContain("readwrite releases");
      expect(calls).toContain("readwrite files");
      for (let n = 1; n <= calls.length; n++) {
        const a = await app({ room });
        a.control.mute = (_call, i) => (on ? i >= n : i === n);
        const what = `call ${n} of ${calls.length}, ${calls[n - 1]}`;
        await slowLaunch(a, what);
        await nothingLost(a, what);
      }
    },
    120_000,
  );

  it("starts the running bundle at once while the trial write of the next one is silent", async () => {
    const a = await app();
    let boots = 0;
    // The first write to the boot store is the launch's one byte, the second the launch record.
    a.control.mute = (call) => call === "readwrite boot" && ++boots === 3;
    const one = await slowLaunch(a, "trial write");
    expect(one.runs).toBe("1.1.0");
    // No answer counts as no room: both are in localStorage.
    expect(one.updates.status()).toEqual({ state: "ready", version: "1.2.0" });
    expect(a.map.has("js-stack-hot-update-app:releases:1.1.0")).toBe(true);
    await nothingLost(a, "trial write");
  });

  it("waits once, for `bootTimeout`, when the manifest is fast and the trial write outlasts it", async () => {
    const a = await app();
    Object.assign(a.times, { storageTimeout: 60_000, bootTimeout: 800, checkTimeout: 600 });
    let boots = 0;
    a.control.mute = (call) => call === "readwrite boot" && ++boots === 3;
    const began = Date.now();
    const one = await a.launch(next);
    expect(one.runs).toBe("1.1.0");
    expect(one.updates.status().state).toBe("downloading");
    // The stored bundle's own boot() does not wait a second time, nor behind the other store's writes.
    const two = a.page(next, "1.1.0");
    expect(await two.updates.boot()).toMatchObject({ version: "1.1.0", source: "stored" });
    expect(Date.now() - began).toBeLessThan(1500);
  });

  it("does not count launches where the files of a bundle on trial could not be read", async () => {
    const a = await app({ ready: false });
    for (let i = 0; i < 4; i++) {
      a.control.mute = (call) => call === "readonly files";
      const page = await a.launch(current);
      expect(page.runs).toBe("1.0.0 builtin");
      expect(page.updates.launch()).toEqual({ version: "1.0.0", source: "builtin", native: "1.0.0" });
      // The built-in bundle's markReady does not end the trial of the other one.
      await page.updates.markReady();
      await a.ended(page.updates);
    }
    a.control.mute = () => false;
    const page = await a.launch(current);
    expect(page.runs).toBe("1.1.0");
    expect((await page.native.state()).trial).toBe(true);
  });

  it("uses localStorage from the third launch in a row where nothing is answered", async () => {
    const a = await app();
    a.control.mute = () => true;
    for (const state of ["error", "error", "ready"]) {
      const page = await a.launch(next);
      expect(page.runs).toBe("1.0.0 builtin");
      expect(page.took).toBeLessThan(BOOT_TIMEOUT);
      await a.ended(page.updates);
      expect(page.updates.status()).toMatchObject(
        state === "ready"
          ? { state, version: "1.2.0" }
          : { state, error: { code: "STORE_FAILED", message: expect.stringMatching(/IndexedDB does not answer/) } },
      );
    }
    expect((await a.launch(next)).runs).toBe("1.2.0");
  });

  it("starts after a store update when the old bundles cannot be deleted", async () => {
    const a = await app();
    a.control.mute = (call) => call === "readwrite files" || call === "readwrite releases";
    newPage();
    const began = Date.now();
    const launch = await a.page(current, "3.0.0").updates.boot();
    expect(Date.now() - began).toBeLessThan(BOOT_TIMEOUT);
    expect(launch).toMatchObject({ version: "3.0.0", source: "builtin", rolledBack: { reason: "native-changed" } });
  });
});
