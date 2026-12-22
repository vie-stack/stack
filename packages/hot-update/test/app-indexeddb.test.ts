import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it } from "vitest";
import { verifyAppManifest, webCrypto, type AppChannelRelease, type ModuleEnv } from "@js-stack/hot-update";
import { appIndexedDb, rewriteHtml } from "@js-stack/hot-update/app-indexeddb";
import { buildAppRelease } from "@js-stack/hot-update/node";
import { createAppUpdate, type NativeBridge, type NativeState } from "@js-stack/hot-update/tauri";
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
function release(version: string, options: { broken?: boolean; lazyCss?: boolean } = {}) {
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

/** One launch of the app: a new page with the same IndexedDB and storage. */
function launcher(r: ReturnType<typeof release>, native: NativeBridge | null, extra: { readyTimeout?: number } = {}) {
  const idb = new IDBFactory();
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

const settle = () => new Promise((r) => setTimeout(r, 30));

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
