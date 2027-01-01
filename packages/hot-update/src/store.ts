import { HotUpdateError } from "./errors";
import type { AppState } from "./select";

/** A release as stored: the signed manifest it came in (checked again at each launch). */
export interface StoredRelease {
  app: string;
  version: string;
  /** The signed channel manifest's text. */
  manifest: string;
  /** Its files are still on their way: some are not stored yet. */
  partial?: true;
}

/**
 * Where hot-update keeps versions between launches. {@link indexedDbStore} is the default; give
 * your own to keep them elsewhere (a native bridge, for example). Files are keyed by SHA-256, so
 * versions share the files they have in common.
 */
export interface HotStore {
  getState(app: string): Promise<AppState | undefined>;
  setState(app: string, state: AppState): Promise<void>;
  getRelease(app: string, version: string): Promise<StoredRelease | undefined>;
  putRelease(release: StoredRelease): Promise<void>;
  deleteRelease(app: string, version: string): Promise<void>;
  /** Every stored release (of every mini app). */
  releases(): Promise<{ app: string; version: string }[]>;
  getFile(sha256: string): Promise<Uint8Array | undefined>;
  hasFile(sha256: string): Promise<boolean>;
  putFile(sha256: string, data: Uint8Array): Promise<void>;
  deleteFile(sha256: string): Promise<void>;
  /** Every stored file's SHA-256. */
  files(): Promise<string[]>;
}

/** Options of {@link indexedDbStore}. */
export interface IndexedDbStoreOptions {
  /** The database name. Default `"js-stack-hot-update"`. */
  name?: string;
  /** The IndexedDB factory. Default: the page's `indexedDB`. */
  indexedDB?: IDBFactory;
}

const STATE = "state";
const RELEASES = "releases";
const FILES = "files";

/**
 * A {@link HotStore} on IndexedDB: one database with a `state`, a `releases` and a `files` object
 * store. IndexedDB is kept when a webOS app is closed (Cache Storage and service workers are not)
 * and works in packaged Tizen apps (`file:` pages cannot register service workers).
 */
export function indexedDbStore(options: IndexedDbStoreOptions = {}): HotStore {
  const name = options.name || "js-stack-hot-update";
  let db: Promise<IDBDatabase> | undefined;

  function open(): Promise<IDBDatabase> {
    if (db) return db;
    db = new Promise<IDBDatabase>((resolve, reject) => {
      const factory = options.indexedDB || (typeof indexedDB !== "undefined" ? indexedDB : undefined);
      if (!factory) throw new HotUpdateError("STORE_FAILED", "This engine has no IndexedDB.");
      const req = factory.open(name, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains(STATE)) d.createObjectStore(STATE);
        if (!d.objectStoreNames.contains(RELEASES)) d.createObjectStore(RELEASES);
        if (!d.objectStoreNames.contains(FILES)) d.createObjectStore(FILES);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch((error) => {
      db = undefined;
      throw error instanceof HotUpdateError
        ? error
        : new HotUpdateError("STORE_FAILED", `IndexedDB "${name}" did not open: ${message(error)}`, undefined, error);
    });
    return db;
  }

  async function run<T>(store: string, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>) {
    const d = await open();
    return new Promise<T>((resolve, reject) => {
      let result: T;
      const tx = d.transaction(store, mode);
      const req = work(tx.objectStore(store));
      req.onsuccess = () => (result = req.result);
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () => {
        const error = tx.error || req.error;
        reject(new HotUpdateError("STORE_FAILED", `IndexedDB "${name}" failed: ${message(error)}`, undefined, error));
      };
    });
  }

  const releaseKey = (app: string, version: string) => app + "\n" + version;

  return {
    getState: (app) => run<AppState | undefined>(STATE, "readonly", (s) => s.get(app)),
    setState: (app, state) => run(STATE, "readwrite", (s) => s.put(state, app)).then(() => undefined),
    getRelease: (app, version) =>
      run<StoredRelease | undefined>(RELEASES, "readonly", (s) => s.get(releaseKey(app, version))),
    putRelease: (r) => run(RELEASES, "readwrite", (s) => s.put(r, releaseKey(r.app, r.version))).then(() => undefined),
    deleteRelease: (app, version) =>
      run(RELEASES, "readwrite", (s) => s.delete(releaseKey(app, version))).then(() => undefined),
    async releases() {
      const keys = await run<IDBValidKey[]>(RELEASES, "readonly", (s) => s.getAllKeys());
      return keys.map((k) => {
        const [app, version] = String(k).split("\n");
        return { app, version };
      });
    },
    async getFile(sha256) {
      const v = await run<ArrayBuffer | undefined>(FILES, "readonly", (s) => s.get(sha256));
      return v ? new Uint8Array(v) : undefined;
    },
    async hasFile(sha256) {
      return (await run<number>(FILES, "readonly", (s) => s.count(sha256))) > 0;
    },
    // Stored as an ArrayBuffer: Blob values in IndexedDB are less reliable on older engines.
    putFile: (sha256, data) => run(FILES, "readwrite", (s) => s.put(copy(data), sha256)).then(() => undefined),
    deleteFile: (sha256) => run(FILES, "readwrite", (s) => s.delete(sha256)).then(() => undefined),
    async files() {
      return (await run<IDBValidKey[]>(FILES, "readonly", (s) => s.getAllKeys())).map(String);
    },
  };
}

function copy(data: Uint8Array): ArrayBuffer {
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
