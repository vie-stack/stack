// @js-stack/hot-update/app-indexeddb: IndexedDB as the second store of verified app bundles, for
// `createAppUpdate` (`@js-stack/hot-update/tauri`). Import it only where it is used:
//
//   import { appIndexedDb } from "@js-stack/hot-update/app-indexeddb";
//   createAppUpdate({ ..., native: appIndexedDb({ app: "com.example.app", version: "1.0.0" }) });
//
// The app data folder (the native plugin) comes first. IndexedDB keeps a bundle when that folder
// cannot (the plugin is missing or fails, the disk is full), and is the store of an app without the
// native piece. A stored bundle runs in the page
// the built-in bundle opened: its files become `blob:` URLs rewritten at the links the CLI recorded
// (as a mini app's do), and its entry page replaces the built-in one. The launch choice, the trial
// and the rollbacks follow the native side's rules.
import type { AppRollback, NativeState } from "./app-select";
import { HotUpdateError } from "./errors";
import { browserEnv, createModules, type ModuleEnv } from "./loader";
import type { AppChannelRelease } from "./signed-types";
import { tauriBridge, type NativeBridge } from "./tauri";

/** Options of {@link appIndexedDb}. */
export interface AppIndexedDbOptions {
  /** The app id the bundles are signed for (`tvs.config.ts`'s `id`). */
  app: string;
  /**
   * The version of the bundle built into the app (the app's own version). When the native plugin
   * answers, its version is used instead.
   */
  version: string;
  /** Milliseconds a new bundle has to call `markReady()` before it is rolled back. Default 15000. */
  readyTimeout?: number;
  /** Launches of a new bundle without `markReady()` before the next one rolls it back. Default 2. */
  maxStarts?: number;
  /** The database name. Default `"js-stack-hot-update-app"`. */
  name?: string;
  /** The IndexedDB factory. Default: the page's `indexedDB`. */
  indexedDB?: IDBFactory;
  /** How `blob:` URLs are made (tests pass a fake). Default: `URL.createObjectURL`. */
  env?: ModuleEnv;
  /** The page's address the bundle's own paths resolve against. Default: the page's origin, `/`. */
  base?: string;
  /** Puts the stored entry page, its files' URLs rewritten, in place of the built-in one. Default: the document. */
  show?: (html: string) => void;
  /** Reloads the page after a rollback. Default `location.reload()`. */
  reload?: () => void;
  /**
   * The native side tried first. Default `tauriBridge()`; `null` for an app without the native
   * piece (IndexedDB only).
   */
  native?: NativeBridge | null;
}

/** What is kept between launches (the native side's `boot.json`). */
interface Boot {
  native: string;
  active: string | null;
  trial: boolean;
  starts: number;
  previous: string | null;
  pending: string | null;
  pendingBuiltin: boolean;
  bad: string[];
  rolledBack: AppRollback | null;
}

interface Kept {
  release: AppChannelRelease;
  complete: boolean;
}

/** One page's run: the launch choice is made once, also when a stored bundle then runs in it. */
interface PageRun {
  native?: string;
  chosen?: boolean;
  running: string | null;
  timer?: ReturnType<typeof setTimeout>;
}

interface IndexedDbStore extends NativeBridge {
  state(native?: string): Promise<NativeState>;
  keep(release: AppChannelRelease): Promise<void>;
  start(): Promise<never> | undefined;
  runVersion(version: string): Promise<never>;
}

const PAGE = "__jsStackHotUpdateApp";
const BOOT = "boot";
const RELEASES = "releases";
const FILES = "files";

/**
 * The store of an app's bundles for the `native` option of `createAppUpdate`: the native side (the
 * app data folder) first, IndexedDB when it cannot be used. The native side is left when its state
 * cannot be read, or when a bundle cannot be written there (the bytes, already verified, go to
 * IndexedDB, if the bundle was built to run from `blob:` URLs); IndexedDB stays in use while it
 * holds the bundle that runs or the next one. The same choice, trial and rollback rules apply.
 */
export function appIndexedDb(options: AppIndexedDbOptions): NativeBridge {
  const idb = indexedDbStore(options);
  const native = options.native === undefined ? tauriBridge() : options.native;
  let use: NativeBridge | undefined = native || undefined;
  let decided = !native;
  let nativeVersion: string | undefined;
  // The bundle being stored, its verified bytes kept until it is committed.
  let staging: { release: AppChannelRelease; files: Record<string, Uint8Array> } | undefined;

  async function state(): Promise<NativeState> {
    if (decided) return use === native ? native!.state() : idb.state(nativeVersion);
    decided = true;
    let theirs: NativeState | undefined;
    try {
      theirs = await native!.state();
      nativeVersion = theirs.native;
    } catch {
      // The plugin is missing or fails: IndexedDB only.
    }
    const ours = await idb.state(nativeVersion);
    if (theirs && !ours.active && !ours.pending) return theirs;
    use = idb;
    return ours;
  }

  // Runs `work` on the store in use; a native failure while a bundle is stored moves it to IndexedDB.
  async function write(work: (store: NativeBridge) => Promise<void>): Promise<void> {
    if (use === idb || !use) return work(idb);
    try {
      await work(use);
    } catch (error) {
      if (!staging || !staging.release.blob) throw error;
      const version = staging.release.version;
      await use.discard(version).catch(() => undefined);
      use = idb;
      await idb.state(nativeVersion);
      await idb.keep(staging.release);
      for (const path in staging.files) await idb.stage(version, path, staging.files[path]);
      await work(idb);
    }
  }

  const store = () => use || idb;
  return {
    state,
    async keep(release) {
      staging = { release, files: {} };
      if (store() === idb) await idb.keep(release);
    },
    async stage(version, path, bytes) {
      if (staging && staging.release.blob) staging.files[path] = bytes;
      await write((s) => s.stage(version, path, bytes));
    },
    async commit(version, entry) {
      await write((s) => s.commit(version, entry));
      staging = undefined;
    },
    async discard(version) {
      staging = undefined;
      await store().discard(version);
    },
    apply: (version, now) => store().apply(version, now),
    ready: () => store().ready(),
    run: () => (store() === idb ? idb.start() : undefined),
  };
}

/** The IndexedDB side: one database with the launch state, the manifests kept and the files by version and path. */
function indexedDbStore(options: AppIndexedDbOptions): IndexedDbStore {
  const name = options.name || "js-stack-hot-update-app";
  const readyTimeout = options.readyTimeout === undefined ? 15000 : options.readyTimeout;
  const maxStarts = options.maxStarts === undefined ? 2 : options.maxStarts;
  const global = globalThis as unknown as Record<string, PageRun | undefined>;
  const page = (global[PAGE] = global[PAGE] || { running: null });
  const reload = options.reload || (() => location.reload());
  let db: Promise<IDBDatabase> | undefined;
  // The active bundle of the last state read.
  let active: string | null = null;

  const fail = (message: string, cause?: unknown) =>
    new HotUpdateError("STORE_FAILED", `App "${options.app}": ${message}`, options.app, cause);

  function open(): Promise<IDBDatabase> {
    if (db) return db;
    db = new Promise<IDBDatabase>((resolve, reject) => {
      const factory = options.indexedDB || (typeof indexedDB !== "undefined" ? indexedDB : undefined);
      if (!factory) throw fail("this page has no IndexedDB.");
      const req = factory.open(name, 1);
      req.onupgradeneeded = () => {
        for (const store of [BOOT, RELEASES, FILES]) req.result.createObjectStore(store);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(fail(`IndexedDB "${name}" did not open.`, req.error));
    });
    db.catch(() => (db = undefined));
    return db;
  }

  async function tx<T>(store: string, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void) {
    const d = await open();
    return new Promise<T>((resolve, reject) => {
      let result: T;
      const t = d.transaction(store, mode);
      const req = work(t.objectStore(store));
      if (req) req.onsuccess = () => (result = req.result);
      t.oncomplete = () => resolve(result);
      t.onerror = t.onabort = () => reject(fail(`IndexedDB "${name}" failed.`, t.error));
    });
  }

  const fileKey = (version: string, path: string) => version + "\n" + path;
  const range = (version: string) => IDBKeyRange.bound(version + "\n", version + "\n\uffff");
  const readBoot = async (): Promise<Boot> =>
    (await tx<Boot | undefined>(BOOT, "readonly", (s) => s.get(BOOT))) || fresh(native());
  const saveBoot = (boot: Boot) => tx(BOOT, "readwrite", (s) => void s.put(boot, BOOT));
  const kept = (version: string) => tx<Kept | undefined>(RELEASES, "readonly", (s) => s.get(version));
  const native = () => page.native || options.version;

  async function complete(): Promise<string[]> {
    const all = await tx<Kept[]>(RELEASES, "readonly", (s) => s.getAll());
    return all.filter((k) => k.complete).map((k) => k.release.version);
  }

  async function drop(version: string): Promise<void> {
    await tx(FILES, "readwrite", (s) => void s.delete(range(version)));
    await tx(RELEASES, "readwrite", (s) => void s.delete(version));
  }

  // The launch choice, once per page (the native side makes it before the webview loads).
  async function choose(): Promise<Boot> {
    const boot = await readBoot();
    if (page.chosen) return boot;
    page.chosen = true;
    // The built-in version is the one of the page's first choice: a stored bundle that then runs in
    // the page passes its own version.
    page.native = native();
    const has = await complete();
    // A new native version (a store update) drops every stored bundle.
    if (boot.native !== native()) for (const v of has) await drop(v);
    launch(boot, native(), maxStarts, (v) => has.indexOf(v) >= 0);
    await saveBoot(boot);
    return boot;
  }

  function watch(version: string): void {
    if (readyTimeout <= 0) return;
    if (page.timer) clearTimeout(page.timer);
    page.timer = setTimeout(async () => {
      const boot = await readBoot();
      if (!boot.trial || boot.active !== version) return;
      const has = await complete();
      rollBack(boot, "not-ready", (v) => has.indexOf(v) >= 0);
      await saveBoot(boot);
      reload();
    }, readyTimeout);
  }

  return {
    async state(nativeVersion?: string): Promise<NativeState> {
      if (nativeVersion && !page.chosen) page.native = nativeVersion;
      const boot = await choose();
      active = boot.active;
      const rolled = boot.rolledBack;
      if (rolled) {
        boot.rolledBack = null;
        await saveBoot(boot);
      }
      return {
        app: options.app,
        native: native(),
        active: boot.active,
        trial: boot.trial,
        previous: boot.previous,
        pending: boot.pending,
        bad: boot.bad.slice(),
        stored: await complete(),
        rolledBack: rolled,
      };
    },
    async keep(release) {
      if (release.blob !== true)
        throw fail(`${release.version} cannot run from IndexedDB: its links were not all recorded.`);
      // The links the loader follows name files of the bundle, nothing else.
      const paths: Record<string, true> = {};
      for (const f of release.files) paths[f.path] = true;
      for (const f of release.files)
        for (const link of Array.isArray(f.links) ? f.links : f.links === undefined ? [] : [null])
          if (!link || ((link[0] === "s" || link[0] === "d" || link[0] === "c") && !paths[link[3]]))
            throw fail(`${f.path} of ${release.version} has a link outside the bundle.`);
      await tx(RELEASES, "readwrite", (s) => void s.put({ release, complete: false }, release.version));
    },
    async stage(version, path, bytes) {
      const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      await tx(FILES, "readwrite", (s) => void s.put(copy, fileKey(version, path)));
    },
    async commit(version, entry) {
      const k = await kept(version);
      if (!k || k.release.entry !== entry) throw fail(`${version} was not kept before its files.`);
      const keys = await tx<IDBValidKey[]>(FILES, "readonly", (s) => s.getAllKeys(range(version)));
      const have: Record<string, true> = {};
      for (const key of keys) have[String(key).slice(version.length + 1)] = true;
      for (const f of k.release.files) if (!have[f.path]) throw fail(`${f.path} of ${version} was not stored.`);
      await tx(RELEASES, "readwrite", (s) => void s.put({ release: k.release, complete: true }, version));
    },
    async discard(version) {
      const k = await kept(version);
      if (!k || !k.complete) await drop(version);
    },
    async apply(version, now) {
      const boot = await readBoot();
      if (version === null) {
        boot.pending = null;
        if (now) Object.assign(boot, { active: null, previous: null, trial: false, starts: 0, pendingBuiltin: false });
        else boot.pendingBuiltin = true;
      } else {
        if ((await complete()).indexOf(version) < 0) throw fail(`bundle ${version} is not complete.`);
        if (boot.bad.indexOf(version) >= 0) throw fail(`bundle ${version} failed to start before.`);
        boot.pendingBuiltin = false;
        if (!now) boot.pending = version;
        else {
          boot.pending = null;
          if (boot.active !== version) {
            if (!boot.trial) boot.previous = boot.active;
            boot.active = version;
          }
          // The page reloads on it: that load counts as its first start.
          boot.trial = true;
          boot.starts = 0;
        }
      }
      await saveBoot(boot);
    },
    async ready() {
      if (page.timer) clearTimeout(page.timer);
      const boot = await readBoot();
      if (boot.trial) {
        boot.trial = false;
        boot.starts = 0;
        await saveBoot(boot);
      }
      for (const v of await complete())
        if (v !== boot.active && v !== boot.previous && v !== boot.pending) await drop(v);
    },
    // Runs the active bundle in this page, unless the page already runs it.
    start(): Promise<never> | undefined {
      return active && page.running !== active ? this.runVersion(active) : undefined;
    },
    async runVersion(version: string): Promise<never> {
      const k = await kept(version);
      const files: Record<string, Uint8Array> = {};
      const stored = await tx<ArrayBuffer[]>(FILES, "readonly", (s) => s.getAll(range(version)));
      const keys = await tx<IDBValidKey[]>(FILES, "readonly", (s) => s.getAllKeys(range(version)));
      keys.forEach((key, i) => (files[String(key).slice(version.length + 1)] = new Uint8Array(stored[i])));
      if (!k || !k.complete || k.release.files.some((f) => !files[f.path])) {
        const boot = await readBoot();
        if (boot.active === version) {
          const has = (await complete()).filter((v) => v !== version);
          rollBack(boot, "missing", (v) => has.indexOf(v) >= 0);
          await saveBoot(boot);
        }
        reload();
        return new Promise<never>(() => undefined);
      }
      const release = k.release;
      const base = options.base || new URL("/", location.href).href;
      const modules = createModules(
        { app: release.app, version, files: release.files, remoteEntry: release.entry },
        (path) => files[path],
        base,
        options.env || browserEnv(),
      );
      const html = rewriteHtml(new TextDecoder().decode(files[release.entry]), release.entry, modules.urls);
      page.running = version;
      if ((await readBoot()).trial) watch(version);
      (options.show || showDocument)(html);
      return new Promise<never>(() => undefined);
    },
  };
}

function fresh(native: string): Boot {
  return {
    native,
    active: null,
    trial: false,
    starts: 0,
    previous: null,
    pending: null,
    pendingBuiltin: false,
    bad: [],
    rolledBack: null,
  };
}

/** Marks `active` bad and goes back to `previous` (or the built-in bundle), as the native side does. */
function rollBack(boot: Boot, reason: string, has: (v: string) => boolean): void {
  const from = boot.active;
  if (!from) return;
  if (boot.bad.indexOf(from) < 0) boot.bad.push(from);
  const to = boot.previous && has(boot.previous) && boot.bad.indexOf(boot.previous) < 0 ? boot.previous : null;
  Object.assign(boot, { active: to, previous: null, trial: false, starts: 0, rolledBack: { from, to, reason } });
}

/** The launch choice of the native side (`launch` in its crate). Returns whether the bundle is on trial. */
function launch(boot: Boot, native: string, maxStarts: number, has: (v: string) => boolean): boolean {
  if (boot.native !== native) {
    const from = boot.active || boot.pending;
    Object.assign(boot, fresh(native));
    if (from) boot.rolledBack = { from, to: null, reason: "native-changed" };
    return false;
  }
  if (boot.pendingBuiltin)
    Object.assign(boot, {
      pendingBuiltin: false,
      pending: null,
      active: null,
      previous: null,
      trial: false,
      starts: 0,
    });
  const next = boot.pending;
  boot.pending = null;
  if (next && has(next) && boot.bad.indexOf(next) < 0 && boot.active !== next) {
    if (!boot.trial) boot.previous = boot.active;
    Object.assign(boot, { active: next, trial: true, starts: 0 });
  }
  const active = boot.active;
  if (active && !has(active)) {
    const to = boot.previous && has(boot.previous) ? boot.previous : null;
    Object.assign(boot, {
      active: to,
      previous: null,
      trial: false,
      starts: 0,
      rolledBack: { from: active, to, reason: "missing" },
    });
  }
  if (boot.active && boot.trial) {
    if (boot.starts >= maxStarts) {
      rollBack(boot, "failed-starts", has);
      return false;
    }
    boot.starts++;
    return true;
  }
  return false;
}

/**
 * The entry page with every `src` and `href` that names a file of the bundle pointing at its
 * `blob:` URL (pure). Other addresses are kept: they load from the app as it was installed.
 */
export function rewriteHtml(html: string, entry: string, urls: Record<string, string>): string {
  const dir = entry.indexOf("/") >= 0 ? entry.slice(0, entry.lastIndexOf("/") + 1) : "";
  return html.replace(
    /(\s(?:src|href)\s*=\s*)("([^"]*)"|'([^']*)')/gi,
    (all, attr: string, _q, d?: string, s?: string) => {
      const value = d !== undefined ? d : (s as string);
      if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(value)) return all;
      const clean = value.split(/[?#]/)[0];
      const parts: string[] = [];
      for (const part of (clean.charAt(0) === "/" ? clean.slice(1) : dir + clean).split("/")) {
        if (part === "..") parts.pop();
        else if (part && part !== ".") parts.push(part);
      }
      const url = urls[parts.join("/")];
      return url ? `${attr}"${url}"` : all;
    },
  );
}

/** Puts `html` in place of the page's document; its scripts run in order, as when a page loads. */
function showDocument(html: string): void {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const root = document.importNode(parsed.documentElement, true);
  // Scripts brought from another document do not run, so each is made again; but an old engine (Chrome 53) runs
  // them as they enter the page: they are taken out first, or the bundle would run twice there.
  const scripts: [Comment, HTMLScriptElement][] = [];
  const brought = root.querySelectorAll("script");
  for (let i = 0; i < brought.length; i++) {
    const old = brought[i];
    const script = document.createElement("script");
    for (let j = 0; j < old.attributes.length; j++)
      script.setAttribute(old.attributes[j].name, old.attributes[j].value);
    script.async = false;
    script.text = old.text;
    const place = document.createComment("");
    old.parentNode!.replaceChild(place, old);
    scripts.push([place, script]);
  }
  document.replaceChild(root, document.documentElement);
  for (const [place, script] of scripts) place.parentNode!.replaceChild(script, place);
}
