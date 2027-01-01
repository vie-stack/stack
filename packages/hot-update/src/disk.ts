// Where bundles and mini apps are kept, for the stores that go on in localStorage when IndexedDB has no
// room: `./app-indexeddb` (an app's whole bundle) and `./local-storage` (mini apps). IndexedDB whose
// every call ends, and localStorage that holds bytes as text.
import type { HotUpdateError } from "./errors";

/** Makes the error of a failed store. */
export type Fail = (message: string, cause?: unknown) => HotUpdateError;

/**
 * The most bytes of files a bundle may have in localStorage. A browser gives an origin 10 MB of it
 * (UTF-16, 2 bytes a character); a file takes 16 bits for 15, and the running bundle and the next one
 * are there together, so this leaves the app over 1 MB of its own.
 */
export const LOCAL_LIMIT = 4 * 1024 * 1024;

/** Options of {@link timedIdb}. */
export interface TimedIdbOptions {
  /** The IndexedDB factory. Default: the page's `indexedDB`. */
  indexedDB?: IDBFactory;
  /** Milliseconds a call has to answer; a long one has five times that. Default 2000. */
  storageTimeout?: number;
}

/** An IndexedDB database whose every call ends. */
export interface TimedIdb {
  /** Whether a read got no answer: what it holds is not known. */
  silent(): boolean;
  /** Runs one transaction on one store. `long`: a write that may take its time. */
  tx<T>(
    store: string,
    mode: "readonly" | "readwrite",
    work: (s: IDBObjectStore) => IDBRequest<T> | void,
    long?: boolean,
  ): Promise<T>;
}

/**
 * The IndexedDB database `name` with these object stores. Every call ends: one with no answer in time
 * fails, and those of its kind (reads, or writes) then fail at once for the rest of the page.
 */
export function timedIdb(name: string, stores: string[], options: TimedIdbOptions, fail: Fail): TimedIdb {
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
          for (const store of stores) req.result.createObjectStore(store);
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
  return { silent: () => mute.readonly, tx };
}

/** Records in localStorage, under keys the caller makes. Without an `area` it holds nothing. */
export function textArea(area: Storage | undefined, fail: Fail) {
  return {
    /** Every key that starts with `start`. */
    keys(start: string): string[] {
      const out: string[] = [];
      const n = area ? area.length : 0;
      for (let i = 0; i < n; i++) {
        const key = area!.key(i)!;
        if (key.indexOf(start) === 0) out.push(key);
      }
      return out;
    },
    /** A record kept as JSON. */
    read(key: string) {
      const text = area && area.getItem(key);
      return text ? JSON.parse(text) : undefined;
    },
    /** Writes a text and reads it back. */
    async write(key: string, text: string) {
      try {
        if (area) area.setItem(key, text);
      } catch (error) {
        throw fail("localStorage, used where IndexedDB has no room, is full.", error);
      }
      if (area && area.getItem(key) !== text) throw fail("localStorage did not keep what was written.");
    },
  };
}

/** Where the text of 15 bits starts: from here, 2^15 characters with no surrogate among them. */
const PACK = 0x3400;

/** Bytes as text, 15 bits a character after their count: localStorage counts 2 bytes a character. */
export function pack(bytes: Uint8Array): string {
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
export function unpack(text: string): Uint8Array {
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
export function pageStorage(): Storage | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}
