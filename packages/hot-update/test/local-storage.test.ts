import { createHash } from "node:crypto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it } from "vitest";
import { indexedDbStore, initialState, type AppState, type HotStore } from "@js-stack/hot-update";
import { localStorageFallback } from "@js-stack/hot-update/local-storage";
import { fakeStorage, limitedIdb } from "./fixtures";

/*
 * The store of mini apps that goes on in localStorage (`./local-storage`). Each "launch" is a new page: the
 * page's state is cleared, IndexedDB and localStorage stay.
 */

const newPage = () => delete (globalThis as Record<string, unknown>).__jsStackHotUpdateStore;
afterEach(newPage);

const MB = 1024 * 1024;
const bytes = (size: number, seed: number) => {
  const out = new Uint8Array(size);
  for (let i = 0, x = seed; i < size; i++) out[i] = (x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff) >> 16;
  return out;
};
const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const state = (over: Partial<AppState>): AppState => ({ ...initialState("tv-1"), ...over });

/** Stores a version as hot-update does: its files, then its record. */
async function keep(store: HotStore, app: string, version: string, files: Uint8Array[]) {
  for (const data of files) if (!(await store.hasFile(sha(data)))) await store.putFile(sha(data), data);
  const list = files.map((data, i) => ({ path: `${i}.js`, sha256: sha(data), size: data.length, type: "" }));
  await store.putRelease({ app, version, manifest: JSON.stringify({ payload: JSON.stringify({ files: list }) }) });
}

async function holds(store: HotStore, app: string, version: string, files: Uint8Array[]) {
  expect(await store.getRelease(app, version)).toMatchObject({ app, version });
  for (const data of files) expect(sha((await store.getFile(sha(data)))!)).toBe(sha(data));
}

/** A page's stores: `launch()` is a new page on the same TV. */
function tv(indexedDB: IDBFactory, localStorage: Storage | null = fakeStorage().storage) {
  return {
    indexedDB,
    area: localStorage!,
    launch() {
      newPage();
      return localStorageFallback({ indexedDB, localStorage, storageTimeout: 40 });
    },
  };
}

describe("localStorageFallback", () => {
  it("stays on IndexedDB while it has room, on the database of indexedDbStore", async () => {
    const idb = new IDBFactory();
    const file = bytes(1000, 1);
    await keep(indexedDbStore({ indexedDB: idb }), "news", "1", [file]);
    const t = tv(idb);
    const store = t.launch();
    await holds(store, "news", "1", [file]);
    await store.setState("news", state({ active: "1" }));
    expect(await indexedDbStore({ indexedDB: idb }).getState("news")).toMatchObject({ active: "1" });
    expect(await store.releases()).toEqual([{ app: "news", version: "1" }]);
    expect(await store.files()).toEqual([sha(file)]);
    await store.deleteFile(sha(file));
    await store.deleteRelease("news", "1");
    expect([await store.files(), await store.releases()]).toEqual([[], []]);
    expect(t.area.length).toBe(0);
  });

  it("moves at the first refused write: every app's running version and the download on its way", async () => {
    let room = Infinity;
    const t = tv(limitedIdb((_key, size) => size <= room));
    const [a, b, half, big] = [bytes(5000, 1), bytes(7000, 2), bytes(3000, 3), bytes(200_000, 4)];
    const before = t.launch();
    await keep(before, "news", "1", [a]);
    await keep(before, "shop", "7", [b, a]);
    await keep(before, "news", "0", [bytes(10, 9)]);
    await before.setState("news", state({ active: "1", lastGood: "1" }));
    await before.setState("shop", state({ active: "7" }));

    room = 100_000;
    const store = t.launch();
    await keep(store, "news", "2", [a, half, big]);
    await store.setState("news", state({ active: "1", lastGood: "1", pending: "2" }));
    // IndexedDB is emptied; the version nothing points at is not taken along.
    expect(await indexedDbStore({ indexedDB: t.indexedDB }).files()).toEqual([]);

    room = Infinity;
    const next = t.launch();
    expect(await next.getState("news")).toMatchObject({ active: "1", pending: "2" });
    expect((await next.releases()).map((r) => `${r.app} ${r.version}`).sort()).toEqual(["news 1", "news 2", "shop 7"]);
    await holds(next, "news", "1", [a]);
    await holds(next, "news", "2", [a, half, big]);
    await holds(next, "shop", "7", [a, b]);
  });

  it("takes a version whose download was cut along, and keeps the record of one that starts there", async () => {
    let room = Infinity;
    const t = tv(limitedIdb((_key, size) => size <= room));
    const [a, b, c] = [bytes(5000, 1), bytes(6000, 2), bytes(7000, 3)];
    const before = t.launch();
    await keep(before, "news", "1", [a]);
    // Of version 2, `b` came and `c` did not.
    await keep(before, "news", "2", [b, c]);
    const record = { ...(await before.getRelease("news", "2"))!, partial: true as const };
    await before.putRelease(record);
    await before.deleteFile(sha(c));
    await before.setState("news", state({ active: "1", partial: "2" }));

    room = 1000;
    const store = t.launch();
    await store.putFile(sha(bytes(2000, 4)), bytes(2000, 4));
    expect(await store.getRelease("news", "2")).toEqual(record);
    expect(sha((await store.getFile(sha(b)))!)).toBe(sha(b));
    await holds(store, "news", "1", [a]);
    await store.putRelease({ ...record, version: "3" });
    expect(await store.getRelease("news", "3")).toMatchObject({ partial: true });
    // A whole version must have all its files.
    const whole = { ...record, partial: undefined };
    await expect(store.putRelease(whole)).rejects.toMatchObject({ code: "STORE_FAILED" });
  });

  it("keeps the running version in IndexedDB when localStorage has no room for what is needed", async () => {
    let room = Infinity;
    const t = tv(
      limitedIdb((_key, size) => size <= room),
      fakeStorage(100_000).storage,
    );
    const running = bytes(120_000, 1);
    const before = t.launch();
    await keep(before, "news", "1", [running]);
    await before.setState("news", state({ active: "1" }));
    room = 1000;
    const store = t.launch();
    await expect(store.putFile("x", bytes(2000, 2))).rejects.toMatchObject({ code: "STORE_FAILED" });
    expect(t.area.length).toBe(0);
    await holds(t.launch(), "news", "1", [running]);
  });

  it("takes two versions of 4 MB, drops what a cut download left, and refuses what does not fit", async () => {
    const t = tv(limitedIdb());
    const [one, two, three] = [bytes(4 * MB, 1), bytes(4 * MB, 2), bytes(4 * MB, 3)];
    const first = t.launch();
    await keep(first, "news", "1", [one]);
    await first.setState("news", state({ active: "1" }));
    await first.putFile(sha(three), three);
    // Its download was cut short there. The next launch takes another version.
    const second = t.launch();
    await keep(second, "news", "2", [two]);
    expect((await second.files()).sort()).toEqual([sha(one), sha(two)].sort());
    await expect(second.putFile(sha(three), three)).rejects.toMatchObject({ code: "STORE_FAILED" });
    await holds(second, "news", "1", [one]);
    await holds(second, "news", "2", [two]);
  });

  it("two stores of one page move once, whatever the order of their calls", async () => {
    let room = Infinity;
    const t = tv(limitedIdb((_key, size) => size <= room));
    const files = [1, 2, 3, 4, 5, 6].map((n) => bytes(3000, n));
    const before = t.launch();
    await keep(before, "news", "1", [files[0]]);
    await before.setState("news", state({ active: "1" }));
    room = 1000;
    const one = t.launch();
    const two = localStorageFallback({ indexedDB: t.indexedDB, localStorage: t.area });
    await Promise.all([
      keep(one, "news", "2", [files[1], files[2], files[3]]),
      keep(two, "shop", "1", [files[3], files[4], files[5]]),
    ]);
    const next = t.launch();
    await holds(next, "news", "1", [files[0]]);
    await holds(next, "news", "2", [files[1], files[2], files[3]]);
    await holds(next, "shop", "1", [files[3], files[4], files[5]]);
  });

  it("with nothing writable, reads still answer and a write says why", async () => {
    const store = tv(limitedIdb(), null).launch();
    expect(await store.getState("news")).toBeUndefined();
    await expect(store.setState("news", state({}))).rejects.toMatchObject({ code: "STORE_FAILED" });
  });

  it("IndexedDB that does not answer: nothing is stored over what it may hold, until the third launch", async () => {
    const silent = { open: () => ({}) } as unknown as IDBFactory;
    const t = tv(silent);
    for (let i = 0; i < 2; i++) await expect(t.launch().getState("news")).rejects.toThrow(/does not answer/);
    const third = t.launch();
    expect(await third.getState("news")).toBeUndefined();
    await keep(third, "news", "2", [bytes(100, 1)]);
    await holds(t.launch(), "news", "2", [bytes(100, 1)]);
  });
});
