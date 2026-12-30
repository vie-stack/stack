// @js-stack/hot-update/app-indexeddb: IndexedDB as the second store of verified app bundles, for
// `createAppUpdate` (`@js-stack/hot-update/tauri`). Import it only where it is used:
//
//   import { appIndexedDb } from "@js-stack/hot-update/app-indexeddb";
//   createAppUpdate({ ..., native: appIndexedDb({ app: "com.example.app", version: "1.0.0" }) });
//
// The app data folder (the native plugin) comes first. IndexedDB keeps a bundle when that folder
// cannot (the plugin is missing or fails, the disk is full), and is the store of an app without the
// native piece. Where IndexedDB has no room for a bundle (a packaged app on webOS 4: writes over some size,
// which changes from run to run, fail with QuotaExceededError), localStorage takes its place, for bundles of
// at most 4 MB. A stored bundle runs in the page
// the built-in bundle opened: its files become `blob:` URLs rewritten at the links the CLI recorded
// (as a mini app's do), and its entry page replaces the built-in one. The launch choice, the trial
// and the rollbacks follow the native side's rules.
import type { AppRollback, NativeState } from "./app-select";
import { HotUpdateError } from "./errors";
import { browserEnv, createModules, type ModuleEnv } from "./loader";
import type { AppChannelRelease } from "./signed-types";
import { tauriBridge, type AppLaunch, type NativeBridge } from "./tauri";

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
  /**
   * The storage that keeps bundles of at most 4 MB where IndexedDB has no room for them. Default: the
   * page's `localStorage`; `null` for none (no bundle is then kept in such a page).
   */
  localStorage?: Storage | null;
  /**
   * Milliseconds IndexedDB has to answer a call; the write of a file, and the trial write before a download,
   * have five times that. No answer counts as a refusal, so the app starts all the same. Default 2000: at
   * launch at most two calls can wait that long, so keep `bootTimeout` over twice this.
   */
  storageTimeout?: number;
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
  /** It came from IndexedDB, which may still hold an old copy: localStorage is not left again. */
  moved?: boolean;
}

interface Kept {
  release: AppChannelRelease;
  complete: boolean;
}

/** A complete bundle, read. */
interface Bundle {
  release: AppChannelRelease;
  files: Record<string, Uint8Array>;
}

/** One page's run: the launch choice is made once, also when a stored bundle then runs in it. */
interface PageRun {
  native?: string;
  /** The launch record as last read or written, and the complete bundles: `state()` waits for no storage once they are here. */
  boot?: Boot;
  stored?: string[];
  running: string | null;
  /** The bundle to run could not be read: the page went on with the built-in one. */
  skipped?: boolean;
  timer?: ReturnType<typeof setTimeout>;
  /**
   * The last call of any store of this page. In a slow launch there are two, the built-in page's and the
   * stored bundle's (each with its own copy of this code), and both may store the same new bundle.
   */
  turn?: Promise<unknown>;
}

const pageRun = (): PageRun => {
  const global = globalThis as unknown as Record<string, PageRun | undefined>;
  return (global[PAGE] = global[PAGE] || { running: null });
};

/** Runs `work` once every call before it, of any store of the page, has ended. */
function inTurn<T>(page: PageRun, work: () => Promise<T>): Promise<T> {
  const done = (page.turn || Promise.resolve()).then(work);
  page.turn = done.catch(() => undefined);
  return done;
}

/** Where the store keeps its records and files: IndexedDB, or localStorage. */
interface Disk {
  /** The most bytes of files a bundle may have here. Not set: as many as there is room for. */
  limit?: number;
  get<T>(store: string, key: string): Promise<T | undefined>;
  /** `long`: a write that may take its time (see `storageTimeout`). */
  put(store: string, key: string, value: unknown, long?: boolean): Promise<void>;
  putFile(version: string, path: string, bytes: Uint8Array): Promise<void>;
  /** Every bundle, complete or not. */
  releases(): Promise<Kept[]>;
  /** The paths of the files stored of `version`. */
  paths(version: string): Promise<string[]>;
  files(version: string): Promise<Record<string, Uint8Array>>;
  /** Deletes a bundle and its files. */
  drop(version: string): Promise<void>;
}

/** IndexedDB, which may also not answer. */
interface IdbDisk extends Disk {
  /** Whether a read got no answer: what it holds is not known. */
  silent(): boolean;
}

type Fail = (message: string, cause?: unknown) => HotUpdateError;

interface IndexedDbStore extends NativeBridge {
  state(native?: string): Promise<NativeState>;
  keep(release: AppChannelRelease): Promise<void>;
  start(): Promise<AppLaunch> | undefined;
  /** Leaves IndexedDB for localStorage after a failed write of `release`; `false` when it cannot. */
  leave(release: AppChannelRelease): Promise<boolean>;
  /**
   * Writes what is missing of a bundle being stored: another store of the page may have moved to
   * localStorage, or dropped it, since. `true` when the bundle is complete already.
   */
  fill(release: AppChannelRelease, files: Record<string, Uint8Array>): Promise<boolean>;
}

const PAGE = "__jsStackHotUpdateApp";
const BOOT = "boot";
const PROBE = "probe";
const SILENT = "silent";
const RELEASES = "releases";
const FILES = "files";
/**
 * The most bytes of files a bundle may have in localStorage. A browser gives an origin 10 MB of it
 * (UTF-16, 2 bytes a character); a file takes 16 bits for 15, and the running bundle and the next one
 * are there together, so this leaves the app over 1 MB of its own.
 */
const LOCAL_LIMIT = 4 * 1024 * 1024;

/**
 * The store of an app's bundles for the `native` option of `createAppUpdate`: the native side (the
 * app data folder) first, IndexedDB when it cannot be used. The native side is left when its state
 * cannot be read, or when a bundle cannot be written there (the bytes, already verified, go to
 * IndexedDB, if the bundle was built to run from `blob:` URLs); IndexedDB stays in use while it
 * holds the bundle that runs or the next one. The same choice, trial and rollback rules apply.
 * Where IndexedDB has no room for a bundle, or fails while one is written, localStorage is used in its
 * place, for bundles of at most 4 MB.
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

  // The next store after a failed write: IndexedDB after the native side, then localStorage.
  async function next(release: AppChannelRelease): Promise<boolean> {
    if (use === idb || !use) return idb.leave(release);
    await use.discard(release.version).catch(() => undefined);
    use = idb;
    await idb.state(nativeVersion);
    return true;
  }

  // Runs `work` on the store in use. When it fails while a bundle is stored, the bundle's files so far are
  // written to the next store, and `work` is done there.
  async function write(work: (store: NativeBridge) => Promise<void>): Promise<void> {
    for (;;) {
      try {
        if (store() === idb && staging && (await idb.fill(staging.release, staging.files))) return;
        return await work(store());
      } catch (error) {
        if (!staging || !staging.release.blob || !(await next(staging.release))) throw error;
      }
    }
  }

  const store = () => use || idb;
  // One call after another, over every store of the page: each reads the launch record, changes it and
  // writes it back, and a move to localStorage must not run beside another call.
  const page = pageRun();
  const turn = <T>(work: () => Promise<T>) => inTurn(page, work);
  return {
    // The stored bundle's own store starts from what the page knows: it does not wait for the other's writes.
    state: () => (page.boot ? state() : turn(state)),
    keep: (release) =>
      turn(async () => {
        staging = { release, files: {} };
        if (store() === idb) await idb.keep(release);
      }),
    stage: (version, path, bytes) =>
      turn(async () => {
        await write((s) => s.stage(version, path, bytes));
        if (staging && staging.release.blob) staging.files[path] = bytes;
      }),
    commit: (version, entry) => turn(() => write((s) => s.commit(version, entry))),
    discard: (version) =>
      turn(() => {
        staging = undefined;
        return store().discard(version);
      }),
    apply: (version, now) =>
      turn(async () => {
        // The other store of the page may have dropped it since its commit (`ready` does).
        const s = staging;
        if (s && s.release.version === version && store() === idb)
          await write((to) => to.commit(version, s.release.entry));
        staging = undefined;
        await store().apply(version, now);
      }),
    ready: () => turn(() => store().ready()),
    run: () => (store() === idb ? idb.start() : undefined),
  };
}

/**
 * An IndexedDB database with the launch state, the manifests kept and the files by version and path. Every
 * call ends: one with no answer in time fails, and those of its kind (reads, or writes) then fail at once
 * for the rest of the page.
 */
function idbDisk(options: AppIndexedDbOptions, name: string, fail: Fail): IdbDisk {
  const limit = options.storageTimeout === undefined ? 2000 : options.storageTimeout;
  const mute = { readonly: false, readwrite: false };
  let db: Promise<IDBDatabase> | undefined;

  // Settles as `start` says, or fails after `ms`. Counted in ten steps: a page too busy to take the answer
  // is as late for the steps.
  function timed<T>(
    ms: number,
    start: (resolve: (value: T) => void, reject: (error: unknown) => void) => void,
    late: () => void,
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;
    const work = new Promise<T>((resolve, reject) => {
      let steps = 10;
      const step = () => {
        if (steps--) timer = setTimeout(step, ms / 10);
        else {
          reject(fail(`IndexedDB "${name}" does not answer.`));
          late();
        }
      };
      step();
      start(resolve, reject);
    });
    const end = () => clearTimeout(timer);
    work.then(end, end);
    return work;
  }

  function open(): Promise<IDBDatabase> {
    if (db) return db;
    let given = false;
    db = timed<IDBDatabase>(
      limit,
      (resolve, reject) => {
        const factory = options.indexedDB || (typeof indexedDB !== "undefined" ? indexedDB : undefined);
        if (!factory) throw fail("this page has no IndexedDB.");
        const req = factory.open(name, 1);
        req.onupgradeneeded = () => {
          for (const store of [BOOT, RELEASES, FILES]) req.result.createObjectStore(store);
        };
        req.onsuccess = () => (given ? req.result.close() : resolve(req.result));
        req.onerror = () => reject(fail(`IndexedDB "${name}" did not open.`, req.error));
      },
      () => (given = mute.readonly = mute.readwrite = true),
    );
    db.catch(() => (db = undefined));
    return db;
  }

  async function tx<T>(
    store: string,
    mode: "readonly" | "readwrite",
    work: (s: IDBObjectStore) => IDBRequest<T> | void,
    long?: boolean,
  ) {
    if (mute[mode]) throw fail(`IndexedDB "${name}" does not answer.`);
    const d = await open();
    let t: IDBTransaction;
    return timed<T>(
      long ? limit * 5 : limit,
      (resolve, reject) => {
        let result: T;
        t = d.transaction(store, mode);
        const req = work(t.objectStore(store));
        if (req) req.onsuccess = () => (result = req.result);
        t.oncomplete = () => resolve(result);
        t.onerror = t.onabort = () => reject(fail(`IndexedDB "${name}" failed.`, t.error || (req && req.error)));
      },
      () => {
        mute[mode] = true;
        // It must not be done later, nor keep other calls waiting.
        try {
          t.abort();
        } catch {}
      },
    );
  }

  const range = (version: string) => IDBKeyRange.bound(version + "\n", version + "\n\uffff");
  const put = (store: string, key: string, value: unknown, long?: boolean) =>
    tx<void>(store, "readwrite", (s) => void s.put(value, key), long);
  const paths = async (version: string) =>
    (await tx<IDBValidKey[]>(FILES, "readonly", (s) => s.getAllKeys(range(version)))).map((key) =>
      String(key).slice(version.length + 1),
    );
  return {
    silent: () => mute.readonly,
    get: <T>(store: string, key: string) => tx<T | undefined>(store, "readonly", (s) => s.get(key)),
    put,
    // Stored as an ArrayBuffer of its own: the bytes may be a part of a larger one.
    putFile: (version, path, bytes) =>
      put(
        FILES,
        version + "\n" + path,
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        true,
      ),
    releases: () => tx<Kept[]>(RELEASES, "readonly", (s) => s.getAll()),
    paths,
    async files(version) {
      const files: Record<string, Uint8Array> = {};
      const stored = await tx<ArrayBuffer[]>(FILES, "readonly", (s) => s.getAll(range(version)));
      (await paths(version)).forEach((path, i) => (files[path] = new Uint8Array(stored[i])));
      return files;
    },
    async drop(version) {
      await tx(FILES, "readwrite", (s) => void s.delete(range(version)));
      await tx(RELEASES, "readwrite", (s) => void s.delete(version));
    },
  };
}

/**
 * The same records and files in localStorage: the records as JSON, a file as text (`pack`). Without
 * an `area` (nothing in the page can be written) it holds nothing and takes no bundle, so the app
 * still starts, on its built-in bundle.
 */
function localDisk(area: Storage | undefined, name: string, fail: Fail): Disk {
  const id = (store: string, key: string) => `${name}:${store}:${key}`;
  const keys = (start: string): string[] => {
    const out: string[] = [];
    const n = area ? area.length : 0;
    for (let i = 0; i < n; i++) {
      const key = area!.key(i)!;
      if (key.indexOf(start) === 0) out.push(key);
    }
    return out;
  };
  const read = (key: string) => {
    const text = area && area.getItem(key);
    return text ? JSON.parse(text) : undefined;
  };
  const write = async (key: string, text: string) => {
    try {
      if (area) area.setItem(key, text);
    } catch (error) {
      throw fail("localStorage, used where IndexedDB has no room, is full.", error);
    }
    if (area && area.getItem(key) !== text) throw fail("localStorage did not keep what was written.");
  };
  const paths = (version: string) => {
    const start = id(FILES, version + "\n");
    return keys(start).map((key) => key.slice(start.length));
  };
  return {
    limit: area ? LOCAL_LIMIT : 0,
    get: async (store, key) => read(id(store, key)),
    put: (store, key, value) => write(id(store, key), JSON.stringify(value)),
    putFile: (version, path, bytes) => write(id(FILES, version + "\n" + path), pack(bytes)),
    releases: async () => keys(id(RELEASES, "")).map(read),
    paths: async (version) => paths(version),
    async files(version) {
      const files: Record<string, Uint8Array> = {};
      for (const path of paths(version)) files[path] = unpack(area!.getItem(id(FILES, version + "\n" + path))!);
      return files;
    },
    async drop(version) {
      for (const key of keys(id(FILES, version + "\n"))) area!.removeItem(key);
      if (area) area.removeItem(id(RELEASES, version));
    },
  };
}

/** Where the text of 15 bits starts: from here, 2^15 characters with no surrogate among them. */
const PACK = 0x3400;

/** Bytes as text, 15 bits a character after their count: localStorage counts 2 bytes a character. */
function pack(bytes: Uint8Array): string {
  let out = bytes.length + ":";
  let codes: number[] = [];
  let value = 0;
  let bits = 0;
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    if (bits < 15) continue;
    bits -= 15;
    codes.push(PACK + (value >> bits));
    value &= (1 << bits) - 1;
    // In pieces: a call takes only so many arguments.
    if (codes.length === 8192) {
      out += String.fromCharCode.apply(null, codes);
      codes = [];
    }
  }
  if (bits) codes.push(PACK + (value << (15 - bits)));
  return out + String.fromCharCode.apply(null, codes);
}

/** The bytes of {@link pack}'s text. */
function unpack(text: string): Uint8Array {
  const start = text.indexOf(":");
  const out = new Uint8Array(Number(text.slice(0, start)));
  let value = 0;
  let bits = 0;
  let o = 0;
  for (let i = start + 1; i < text.length; i++) {
    value = (value << 15) | (text.charCodeAt(i) - PACK);
    bits += 15;
    while (bits >= 8 && o < out.length) {
      bits -= 8;
      out[o++] = value >> bits;
      value &= (1 << bits) - 1;
    }
  }
  return out;
}

/** The page's localStorage; `undefined` where it has none or refuses it. */
function pageStorage(): Storage | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

/** Whether a kept bundle is `release`, file for file. */
const same = (k: Kept | undefined, release: AppChannelRelease) =>
  !!k && k.release.entry === release.entry && JSON.stringify(k.release.files) === JSON.stringify(release.files);

/** The bytes of a bundle's files. */
const sizeOf = (release: AppChannelRelease) => release.files.reduce((n, f) => n + f.size, 0);

/**
 * Whether IndexedDB takes a write of `size` bytes (4 MB at most: past that there is no other store). A
 * packaged app on webOS 4 may take 100 KB and refuse 200, or refuse one byte, and that changes from
 * run to run: only a write as large as the bundle tells. No answer in time is a no.
 */
async function takes(idb: Disk, size: number): Promise<boolean> {
  const bytes = new Uint8Array(Math.min(size, LOCAL_LIMIT));
  // Not zeros, which the database would store compressed.
  for (let i = 0, x = 1; i < bytes.length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff;
    bytes[i] = x >> 16;
  }
  try {
    await idb.put(BOOT, PROBE, bytes, true);
    return true;
  } catch {
    return false;
  } finally {
    // Its room is given back.
    await idb.put(BOOT, PROBE, 1).catch(() => undefined);
  }
}

/** The page's side: the launch choice, the bundles kept, and the active one run in the page. */
function indexedDbStore(options: AppIndexedDbOptions): IndexedDbStore {
  const readyTimeout = options.readyTimeout === undefined ? 15000 : options.readyTimeout;
  const maxStarts = options.maxStarts === undefined ? 2 : options.maxStarts;
  const page = pageRun();
  const reload = options.reload || (() => location.reload());
  let home: Promise<Disk> | undefined;
  // The bundle to run in this page, read right after the launch choice: before any write, which may take long.
  let loaded: { version: string; reading: Promise<Bundle | undefined> } | undefined;

  const fail: Fail = (message, cause) =>
    new HotUpdateError("STORE_FAILED", `App "${options.app}": ${message}`, options.app, cause);
  const name = options.name || "js-stack-hot-update-app";
  const area = options.localStorage === undefined ? pageStorage() : options.localStorage || undefined;
  const local = localDisk(area, name, fail);
  const idb = idbDisk(options, name, fail);
  const nowhere = localDisk(undefined, name, fail);
  /**
   * Whether localStorage is the store: it holds the bundle that runs, the next one, or one that failed to
   * start here, or a bundle had to leave IndexedDB for it.
   */
  const held = async () => {
    const boot = await local.get<Boot>(BOOT, BOOT);
    return !!boot && !!(boot.moved || boot.active || boot.pending || boot.bad.length);
  };
  // Asked at every call: the page's other store may have moved the bundles since the last one.
  const disk = async () => ((await held()) ? local : home || (home = pick()));

  /** IndexedDB, or localStorage where IndexedDB takes no write at all. */
  async function pick(): Promise<Disk> {
    const writable = await idb.put(BOOT, PROBE, 1).then(
      () => true,
      () => false,
    );
    const old = await idb.get<Boot>(BOOT, BOOT).catch(() => undefined);
    // Not writable now, though a launch before may have kept a bundle there: it goes on from localStorage.
    if (!writable && old && (old.active || old.pending || old.bad.length))
      if ((await toLocal(old, [old.active, old.pending])) || (await toLocal(old, [old.active]))) return local;
    if (idb.silent()) return unanswered();
    if (await local.get(BOOT, SILENT)) await local.put(BOOT, SILENT, 0).catch(() => undefined);
    if (writable) return idb;
    try {
      await local.put(BOOT, PROBE, 1);
      return local;
    } catch {
      return nowhere;
    }
  }

  /**
   * IndexedDB does not answer, so whether it holds a bundle is not known: this launch runs the built-in one
   * and stores nothing, which would take the place of a bundle still there. From the third launch in a row,
   * localStorage is used.
   */
  async function unanswered(): Promise<Disk> {
    try {
      const launches = ((await local.get<number>(BOOT, SILENT)) || 0) + 1;
      await local.put(BOOT, SILENT, launches);
      return launches > 2 ? local : nowhere;
    } catch {
      return nowhere;
    }
  }

  /**
   * Copies the launch record and these bundles from IndexedDB to localStorage and, once every file and then
   * the record read back as written, empties IndexedDB. With no room for all of it, or when localStorage is
   * the store already (its record is never replaced by one from IndexedDB), changes nothing and gives `false`.
   */
  async function toLocal(boot: Boot, versions: (string | null)[]): Promise<boolean> {
    if (!local.limit || (await held())) return false;
    const copied: string[] = [];
    try {
      // What an earlier use left there.
      for (const k of await local.releases()) await local.drop(k.release.version);
      for (const version of versions) {
        const k = version ? await idb.get<Kept>(RELEASES, version) : undefined;
        if (!version || !k || !k.complete) continue;
        copied.push(version);
        if (sizeOf(k.release) > local.limit) throw fail(`${version} is too large for localStorage.`);
        const files = await idb.files(version);
        for (const f of k.release.files) if (!files[f.path]) throw fail(`${f.path} of ${version} is missing.`);
        await local.put(RELEASES, version, { release: k.release, complete: false });
        for (const path in files) await local.putFile(version, path, files[path]);
        await local.put(RELEASES, version, k);
      }
      await local.put(BOOT, BOOT, { ...boot, moved: true });
    } catch {
      for (const version of copied) await local.drop(version);
      return false;
    }
    try {
      // The files first: a delete may work where even a small write is refused.
      for (const k of await idb.releases()) await idb.drop(k.release.version);
      await idb.put(BOOT, BOOT, fresh(native()));
    } catch {
      // Not even that: `moved` keeps the old copy from being used again.
    }
    return true;
  }

  // From IndexedDB to localStorage, for the rest of this page and after it.
  async function leaveIdb(boot: Boot, versions: (string | null)[]): Promise<boolean> {
    if ((await disk()) !== idb || !(await toLocal(boot, versions))) return false;
    home = Promise.resolve(local);
    return true;
  }

  const native = () => page.native || options.version;
  const readBoot = async (): Promise<Boot> => (await (await disk()).get<Boot>(BOOT, BOOT)) || fresh(native());
  async function saveBoot(boot: Boot): Promise<void> {
    try {
      await (await disk()).put(BOOT, BOOT, boot);
    } catch (error) {
      if (!(await leaveIdb(boot, [boot.active, boot.pending]))) throw error;
    }
    page.boot = boot;
  }
  const kept = async (version: string) => (await disk()).get<Kept>(RELEASES, version);
  const drop = async (version: string) => {
    page.stored = (page.stored || []).filter((v) => v !== version);
    await (await disk()).drop(version);
  };

  async function complete(): Promise<string[]> {
    const all = await (await disk()).releases();
    return all.filter((k) => k.complete).map((k) => k.release.version);
  }

  // The launch choice, once per page (the native side makes it before the webview loads). Gives the rollback
  // to tell the app of, once.
  async function choose(): Promise<AppRollback | null> {
    const boot = await readBoot();
    // The built-in version is the one of the page's first choice: a stored bundle that then runs in
    // the page passes its own version.
    page.native = native();
    let has = await complete();
    // A new native version (a store update) drops every stored bundle.
    if (boot.native !== native()) {
      for (const v of has) await drop(v).catch(() => undefined);
      has = [];
    }
    page.stored = has;
    launch(boot, native(), maxStarts, (v) => has.indexOf(v) >= 0);
    const rolled = boot.rolledBack;
    boot.rolledBack = null;
    await saveBoot(boot);
    return rolled;
  }

  /** The files of a complete bundle; `undefined` when some are missing. */
  async function load(version: string): Promise<Bundle | undefined> {
    const k = await kept(version);
    if (!k || !k.complete) return undefined;
    const files = await (await disk()).files(version);
    const whole = k.release.files.every((f) => files[f.path] && files[f.path].length === f.size);
    return whole ? { release: k.release, files } : undefined;
  }

  // Goes on with the built-in bundle, as the one to run could not be read. That was no start of its trial.
  function skip(version: string): AppLaunch {
    page.skipped = true;
    inTurn(page, async () => {
      // As the page knows it: IndexedDB may still take a write, though it answers no read.
      const boot = page.boot!;
      if (boot.active === version && boot.trial) await saveBoot({ ...boot, starts: Math.max(0, boot.starts - 1) });
    }).catch(() => undefined);
    return { version: native(), source: "builtin", native: native() };
  }

  // Runs a stored bundle in this page: the promise resolves only when it could not be read.
  async function run(version: string, reading: Promise<Bundle | undefined>): Promise<AppLaunch> {
    let bundle: Bundle | undefined;
    try {
      bundle = await reading;
      if (!bundle) {
        await inTurn(page, async () => {
          const boot = await readBoot();
          if (boot.active !== version) return;
          const has = (await complete()).filter((v) => v !== version);
          rollBack(boot, "missing", (v) => has.indexOf(v) >= 0);
          await saveBoot(boot);
        });
        reload();
        return new Promise<never>(() => undefined);
      }
    } catch {
      return skip(version);
    }
    const { release, files } = bundle;
    const base = options.base || new URL("/", location.href).href;
    const modules = createModules(
      { app: release.app, version, files: release.files, remoteEntry: release.entry },
      (path) => files[path],
      base,
      options.env || browserEnv(),
    );
    const html = rewriteHtml(new TextDecoder().decode(files[release.entry]), release.entry, modules.urls);
    page.running = version;
    if (page.boot!.trial) watch(version);
    (options.show || showDocument)(html);
    return new Promise<never>(() => undefined);
  }

  function watch(version: string): void {
    if (readyTimeout <= 0) return;
    if (page.timer) clearTimeout(page.timer);
    const late = async () => {
      const boot = await readBoot();
      if (!boot.trial || boot.active !== version) return;
      const has = await complete();
      rollBack(boot, "not-ready", (v) => has.indexOf(v) >= 0);
      await saveBoot(boot);
      reload();
    };
    page.timer = setTimeout(() => inTurn(page, late).catch(() => undefined), readyTimeout);
  }

  return {
    async state(nativeVersion?: string): Promise<NativeState> {
      let rolled: AppRollback | null = null;
      if (!page.boot) {
        if (nativeVersion) page.native = nativeVersion;
        try {
          rolled = await choose();
        } catch {
          // The app starts all the same, on its built-in bundle.
          home = idb.silent() ? unanswered() : Promise.resolve(nowhere);
          page.boot = fresh(native());
          page.stored = [];
        }
        const active = page.boot!.active;
        if (active) {
          loaded = { version: active, reading: inTurn(page, () => load(active)) };
          loaded.reading.catch(() => undefined);
        }
      }
      const boot = page.boot!;
      return {
        app: options.app,
        native: native(),
        active: boot.active,
        trial: boot.trial,
        previous: boot.previous,
        pending: boot.pending,
        bad: boot.bad.slice(),
        stored: page.stored!.slice(),
        rolledBack: rolled,
        // The stored bundle boots in this page: the launch waited for the check before it opened it.
        ...(page.running ? { dev: true } : {}),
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
      const version = release.version;
      const size = sizeOf(release);
      const boot = await readBoot();
      const old = await kept(version);
      // The page's other store has it already.
      if (old && old.complete && same(old, release)) return;
      if (boot.active === version) throw fail(`${version} is the bundle in use: its files are not replaced.`);
      let d = await disk();
      if (d === idb && !(await takes(idb, size))) {
        if (size <= local.limit! && !(await leaveIdb(boot, [boot.active])))
          throw fail(`there is no room for ${release.version}, in IndexedDB nor in localStorage.`);
        d = local;
      }
      if (d.limit !== undefined && size > d.limit)
        throw fail(
          d.limit
            ? `${release.version} has ${size} bytes: IndexedDB has no room for it in this page, and localStorage ` +
                `keeps a bundle of at most ${d.limit} bytes.`
            : idb.silent()
              ? `${release.version} cannot be kept: IndexedDB does not answer. The next launch tries again.`
              : `${release.version} cannot be kept: this page can write neither IndexedDB nor localStorage.`,
        );
      // What a download cut short left; in localStorage, with room for two bundles only (the one that runs
      // and this one), the others too.
      for (const k of await d.releases()) {
        const v = k.release.version;
        // Files of this very bundle stay: the page's other store may be writing them.
        if (v !== boot.active && (v === version ? !same(k, release) : d.limit !== undefined || !k.complete))
          await drop(v);
      }
      await d.put(RELEASES, version, { release, complete: false });
    },
    async fill(release, files) {
      const version = release.version;
      let k = await kept(version);
      if (!same(k, release)) {
        await this.keep(release);
        k = undefined;
      }
      if (k && k.complete) return true;
      const d = await disk();
      const have = await d.paths(version);
      for (const path in files) if (have.indexOf(path) < 0) await d.putFile(version, path, files[path]);
      return false;
    },
    leave: async (release) =>
      sizeOf(release) <= local.limit! && readBoot().then((boot) => leaveIdb(boot, [boot.active])),
    async stage(version, path, bytes) {
      await (await disk()).putFile(version, path, bytes);
    },
    async commit(version, entry) {
      const k = await kept(version);
      if (!k || k.release.entry !== entry) throw fail(`${version} was not kept before its files.`);
      const d = await disk();
      const have: Record<string, true> = {};
      for (const path of await d.paths(version)) have[path] = true;
      for (const f of k.release.files) if (!have[f.path]) throw fail(`${f.path} of ${version} was not stored.`);
      await d.put(RELEASES, version, { release: k.release, complete: true });
      if (page.stored!.indexOf(version) < 0) page.stored!.push(version);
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
      // The built-in bundle works, which says nothing of the one that could not be read.
      if (page.skipped) return;
      const boot = await readBoot();
      if (boot.trial) {
        boot.trial = false;
        boot.starts = 0;
        await saveBoot(boot);
      }
      for (const v of await complete())
        if (v !== boot.active && v !== boot.previous && v !== boot.pending) await drop(v);
    },
    // Runs the bundle of the launch choice in this page (the stored bundle's own store has none to run).
    start: () => (loaded && page.running !== loaded.version ? run(loaded.version, loaded.reading) : undefined),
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
