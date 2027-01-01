// A store of mini apps that goes on in localStorage where IndexedDB has no room (a packaged app on webOS 4:
// writes over some size, which changes from run to run, fail with QuotaExceededError):
//
//   import { localStorageFallback } from "@js-stack/hot-update/local-storage";
//   createHotUpdate({ ..., store: localStorageFallback() });
//
// It is the database of `indexedDbStore`, so an app may change from one to the other. The first write that
// fails moves what the mini apps still need to localStorage, for good.
import { LOCAL_LIMIT, pack, pageStorage, textArea, timedIdb, unpack } from "./disk";
import { HotUpdateError } from "./errors";
import type { AppState } from "./select";
import type { ReleaseFile } from "./signed-types";
import type { HotStore, StoredRelease } from "./store";

/** Options of {@link localStorageFallback}. */
export interface LocalStorageFallbackOptions {
  /**
   * The database name, and the start of the keys in localStorage. Default `"js-stack-hot-update"`. Packaged
   * apps on webOS 4 share one storage: give each app a name of its own there.
   */
  name?: string;
  /** The IndexedDB factory. Default: the page's `indexedDB`. */
  indexedDB?: IDBFactory;
  /** The storage used where IndexedDB has no room. Default: the page's `localStorage`; `null` for none. */
  localStorage?: Storage | null;
  /**
   * Milliseconds IndexedDB has to answer a call; the write of a file has five times that. No answer to a write
   * counts as no room. Default 2000.
   */
  storageTimeout?: number;
}

/** What the stores of one name share in a page (one for each `createHotUpdate`, perhaps). */
interface PageStore {
  /** The last call: they run one after another, so a move has no other call beside it. */
  turn: Promise<unknown>;
  /** The files written, or found, in this page: a download counts on them, though no release names them yet. */
  used: Record<string, true>;
  /** The size of each file in localStorage, once asked for. */
  sizes?: Record<string, number>;
  /** This page counted a launch in which IndexedDB did not answer. */
  counted?: boolean;
}

const PAGE = "__jsStackHotUpdateStore";
const STATE = "state";
const RELEASES = "releases";
const FILES = "files";
/** The most bytes of files in localStorage: the version that runs and the next one, 4 MB each. */
const LIMIT = 2 * LOCAL_LIMIT;

const filesOf = (r: StoredRelease): ReleaseFile[] => JSON.parse(JSON.parse(r.manifest).payload).files;

/**
 * A {@link HotStore} on IndexedDB that moves to localStorage when a write fails there: the versions the mini
 * apps point at and the files of a download on its way are copied and read back, and only then is IndexedDB
 * emptied, so the running version is never lost. localStorage takes 8 MB of files in all (the running
 * version and the next one, 4 MB each); an update with no room is refused (`STORE_FAILED`).
 */
export function localStorageFallback(options: LocalStorageFallbackOptions = {}): HotStore {
  const name = options.name || "js-stack-hot-update";
  const fail = (message: string, cause?: unknown) =>
    new HotUpdateError("STORE_FAILED", `The mini app store "${name}": ${message}`, undefined, cause);
  const area = options.localStorage === undefined ? pageStorage() : options.localStorage || undefined;
  const { keys, read, write } = textArea(area, fail);
  const idb = timedIdb(name, [STATE, RELEASES, FILES], options, fail);
  const pages = ((globalThis as unknown as Record<string, Record<string, PageStore>>)[PAGE] ||= {});
  const page = (pages[name] ||= { turn: Promise.resolve(), used: {} });
  const at = (store: string, key: string) => `${name}:${store}:${key}`;
  const MOVED = `${name}:moved`;
  const SILENT = `${name}:silent`;
  const releaseKey = (app: string, version: string) => app + "\n" + version;

  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const done = page.turn.then(work);
    page.turn = done.catch(() => undefined);
    return done;
  };

  const all = <T>(store: string) => idb.tx<T[]>(store, "readonly", (s) => s.getAll());
  const put = (store: string, key: string, value: unknown) =>
    idb.tx<void>(store, "readwrite", (s) => void s.put(value, key), store === FILES);
  const get = <T>(store: string, key: string) => idb.tx<T | undefined>(store, "readonly", (s) => s.get(key));

  // Reads where the store is. IndexedDB that fails holds nothing that can be used; one that does not answer
  // may hold a version, so that launch keeps nothing (it would take its place), until the third in a row.
  function reading<T>(fromIdb: () => Promise<T>, fromLocal: () => T): Promise<T> {
    return inTurn(async () => {
      if (read(MOVED)) return fromLocal();
      try {
        const value = await fromIdb();
        if (read(SILENT)) area!.removeItem(SILENT);
        return value;
      } catch (error) {
        if (!area) throw error;
        if (idb.silent()) {
          if (page.counted) throw error;
          page.counted = true;
          const launches = (read(SILENT) || 0) + 1;
          await write(SILENT, String(launches));
          if (launches < 3) throw error;
          clearLocal();
          await write(MOVED, "1");
        }
        return fromLocal();
      }
    });
  }

  function writing(toIdb: () => Promise<void>, toLocal: () => Promise<void>): Promise<void> {
    return inTurn(async () => {
      if (!read(MOVED)) {
        try {
          return await toIdb();
        } catch (error) {
          if (!(await move())) throw error;
        }
      }
      return toLocal();
    });
  }

  // What a delete leaves in IndexedDB is only room not given back.
  const deleting = (store: string, key: string) =>
    inTurn(async () => {
      if (read(MOVED)) dropLocal(store, key);
      else await idb.tx(store, "readwrite", (s) => void s.delete(key)).catch(() => undefined);
    });

  function dropLocal(store: string, key: string) {
    area!.removeItem(at(store, key));
    if (store === FILES && page.sizes) delete page.sizes[key];
  }

  function clearLocal() {
    for (const store of [STATE, RELEASES, FILES]) for (const key of keys(at(store, ""))) area!.removeItem(key);
    page.sizes = undefined;
  }

  async function putLocalFile(sha256: string, data: Uint8Array): Promise<void> {
    if (!page.sizes) {
      page.sizes = {};
      const start = at(FILES, "");
      for (const key of keys(start)) page.sizes[key.slice(start.length)] = parseInt(area!.getItem(key)!, 10);
    }
    const sizes = page.sizes;
    if (sizes[sha256] !== undefined) return;
    const total = () => Object.keys(sizes).reduce((n, sha) => n + sizes[sha], data.length);
    if (total() > LIMIT) {
      // What a download cut short left.
      const named: Record<string, true> = { ...page.used };
      for (const key of keys(at(RELEASES, ""))) for (const f of filesOf(read(key))) named[f.sha256] = true;
      for (const sha of Object.keys(sizes)) if (!named[sha]) dropLocal(FILES, sha);
    }
    if (total() > LIMIT)
      throw fail(`IndexedDB has no room in this page, and localStorage keeps at most ${LIMIT} bytes of files.`);
    await write(at(FILES, sha256), pack(data));
    sizes[sha256] = data.length;
  }

  /**
   * Moves to localStorage: every state, the versions they point at (with no room for all, only the running
   * ones) and the files this page counts on. `false`, and nothing changed, when it cannot.
   */
  async function move(): Promise<boolean> {
    if (!area) return false;
    let states: Record<string, AppState> = {};
    let releases: StoredRelease[] = [];
    try {
      const apps = await idb.tx<IDBValidKey[]>(STATE, "readonly", (s) => s.getAllKeys());
      const values = await all<AppState>(STATE);
      apps.forEach((app, i) => (states[String(app)] = values[i]));
      releases = await all<StoredRelease>(RELEASES);
    } catch {
      // Not known what is there: nothing takes its place. Else nothing there can be read.
      if (idb.silent()) return false;
      states = {};
      releases = [];
    }
    for (const pointers of [["active", "pending", "partial", "lastGood"], ["active"]] as (keyof AppState)[][]) {
      try {
        clearLocal();
        const copied: Record<string, true> = {};
        const copy = async (sha256: string, partial?: true) => {
          if (copied[sha256]) return;
          copied[sha256] = true;
          const data = await get<ArrayBuffer>(FILES, sha256);
          if (!data && partial) return;
          if (!data) throw fail(`the file ${sha256} is missing.`);
          await putLocalFile(sha256, new Uint8Array(data));
        };
        for (const r of releases) {
          const state = states[r.app];
          if (!state || !pointers.some((p) => state[p] === r.version)) continue;
          for (const f of filesOf(r)) await copy(f.sha256, r.partial);
          await write(at(RELEASES, releaseKey(r.app, r.version)), JSON.stringify(r));
        }
        for (const sha256 of Object.keys(page.used)) await copy(sha256);
        for (const app of Object.keys(states)) await write(at(STATE, app), JSON.stringify(states[app]));
        // From here on localStorage is the store.
        await write(MOVED, "1");
      } catch {
        clearLocal();
        continue;
      }
      for (const store of [FILES, RELEASES, STATE])
        await idb.tx(store, "readwrite", (s) => void s.clear()).catch(() => undefined);
      return true;
    }
    return false;
  }

  const names = (store: string) =>
    reading(
      async () => (await idb.tx<IDBValidKey[]>(store, "readonly", (s) => s.getAllKeys())).map(String),
      () => keys(at(store, "")).map((key) => key.slice(at(store, "").length)),
    );

  return {
    getState: (app) =>
      reading(
        () => get<AppState>(STATE, app),
        () => read(at(STATE, app)),
      ),
    setState: (app, state) =>
      writing(
        () => put(STATE, app, state),
        () => write(at(STATE, app), JSON.stringify(state)),
      ),
    getRelease: (app, version) =>
      reading(
        () => get<StoredRelease>(RELEASES, releaseKey(app, version)),
        () => read(at(RELEASES, releaseKey(app, version))),
      ),
    putRelease: (r) =>
      writing(
        () => put(RELEASES, releaseKey(r.app, r.version), r),
        async () => {
          for (const f of filesOf(r))
            if (!r.partial && area!.getItem(at(FILES, f.sha256)) === null)
              throw fail(`"${f.path}" of ${r.version} was not stored.`);
          await write(at(RELEASES, releaseKey(r.app, r.version)), JSON.stringify(r));
        },
      ),
    deleteRelease: (app, version) => deleting(RELEASES, releaseKey(app, version)),
    releases: async () =>
      (await names(RELEASES)).map((key) => {
        const [app, version] = key.split("\n");
        return { app, version };
      }),
    getFile: (sha256) =>
      reading(
        async () => {
          const data = await get<ArrayBuffer>(FILES, sha256);
          return data && new Uint8Array(data);
        },
        () => {
          const text = area!.getItem(at(FILES, sha256));
          return text === null ? undefined : unpack(text);
        },
      ),
    async hasFile(sha256) {
      const has = await reading(
        async () => (await idb.tx<number>(FILES, "readonly", (s) => s.count(sha256))) > 0,
        () => area!.getItem(at(FILES, sha256)) !== null,
      );
      if (has) page.used[sha256] = true;
      return has;
    },
    async putFile(sha256, data) {
      await writing(
        // An ArrayBuffer of its own: the bytes may be a part of a larger one.
        () => put(FILES, sha256, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)),
        () => putLocalFile(sha256, data),
      );
      page.used[sha256] = true;
    },
    async deleteFile(sha256) {
      delete page.used[sha256];
      await deleting(FILES, sha256);
    },
    files: () => names(FILES),
  };
}
