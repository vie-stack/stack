import { createInstance } from "@module-federation/runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMicroHost } from "@js-stack/micro";
import { createHotUpdate, type HotUpdateOptions, type HotUpdateStatus } from "@js-stack/hot-update";
import { goBackToBuiltin } from "@js-stack/hot-update/builtin";
import { jsCrypto } from "@js-stack/hot-update/js-crypto";
import { fakeModules, fakeTv, oldFetch, releaseSetup, until } from "./fixtures";

let run = 0;

/**
 * One launch of the app on a TV: a micro host on a real federation instance, hot-update as its
 * plugin, the TV's IndexedDB (fake-indexeddb), and the release folders as the network.
 */
function launch(
  setup: ReturnType<typeof releaseSetup>,
  tv: ReturnType<typeof fakeTv>,
  over: Partial<HotUpdateOptions> = {},
) {
  const statuses: HotUpdateStatus[] = [];
  const { env, made } = fakeModules();
  const reloads: number[] = [];
  const updates = createHotUpdate({
    app: "hello",
    url: setup.cdnUrl,
    builtin: setup.builtinUrl,
    publicKeys: setup.key.publicKeys,
    shellVersion: "1.0.0",
    shared: { "solid-js": { version: "2.0.5", singleton: true } },
    deviceId: "tv-1",
    readyTimeout: 0,
    checkOnStart: false,
    store: tv.store(),
    read: setup.read,
    moduleEnv: env,
    reload: () => reloads.push(1),
    onStatus: (s) => statuses.push(s),
    ...over,
  });
  const host = createMicroHost({
    federation: createInstance({ name: `hot-update-test-${++run}`, remotes: [], shared: {} }),
    apps: [{ name: "hello", manifest: "hot-update:hello" }],
    plugins: [updates.plugin],
  });
  const version = async () => (await host.load("hello")).meta!.version;
  return { updates, host, statuses, made, reloads, version };
}

describe("createHotUpdate", () => {
  it("runs the built-in copy first, downloads a new version, and runs it from the store at the next launch", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");

    const first = launch(setup, tv);
    expect(await first.version()).toBe("1.0.0");
    expect(first.updates.launch()).toEqual({ version: "1.0.0", source: "builtin" });
    expect(await first.updates.check()).toEqual({ state: "ready", version: "2.0.0" });
    expect(first.statuses.map((s) => s.state)).toEqual([
      "checking",
      "downloading",
      ...first.statuses.slice(2, -1).map(() => "downloading"),
      "ready",
    ]);

    setup.reads.length = 0;
    const second = launch(setup, tv);
    expect(await second.version()).toBe("2.0.0");
    expect(second.updates.launch()).toEqual({ version: "2.0.0", source: "stored", applied: "2.0.0" });
    expect(setup.reads.filter((u) => u.startsWith(setup.cdnUrl))).toEqual([]);
    expect(await second.updates.check()).toEqual({ state: "up-to-date", version: "2.0.0" });
  });

  it("a refused file is the last word: another one that ends later does not say it is downloading again", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    let files = 0;
    let bad = "";
    const app = launch(setup, tv, {
      read: async (url) => {
        const data = await setup.read(url);
        if (!url.startsWith(setup.cdnUrl + "files/")) return data;
        files++;
        if (url === (bad ||= url)) return data.slice(1);
        await new Promise((r) => setTimeout(r, 20));
        return data;
      },
    });
    expect(await app.updates.check()).toMatchObject({ state: "error", error: { code: "BAD_FILE" } });
    await new Promise((r) => setTimeout(r, 60));
    expect(app.updates.status()).toMatchObject({ state: "error", error: { code: "BAD_FILE" } });
    // The three on their way, the refused one once more, and none after the failure.
    expect(files).toBe(4);
  });

  it("a store update with a newer built-in version, or the same: it runs, offline too, and the kept one goes", async () => {
    for (const packed of ["3.0.0", "2.0.0", "2.0.0.1"]) {
      const setup = releaseSetup();
      const tv = fakeTv();
      setup.publish("2.0.0");
      await launch(setup, tv).updates.check();
      const kept = launch(setup, tv);
      expect(await kept.version()).toBe("2.0.0");
      await kept.updates.markReady();

      setup.setOffline(true);
      setup.pack(packed);
      const after = launch(setup, tv);
      expect(await after.updates.start()).toEqual({ version: packed, source: "builtin" });
      expect(await after.version()).toBe(packed);
      expect(await after.updates.check()).toMatchObject({ state: "error" });
      await until(async () => !(await tv.store().releases()).length && !(await tv.store().files()).length);

      // The channel still names the old version: it is not taken again.
      setup.setOffline(false);
      expect(await after.updates.check()).toEqual({ state: "up-to-date", version: packed });
      expect(await tv.store().releases()).toEqual([]);
      setup.publish("4.0.0");
      expect(await after.updates.check()).toEqual({ state: "ready", version: "4.0.0" });
    }
  });

  it("reads the files of both folders from the folder named by filesDir", async () => {
    const setup = releaseSetup(undefined, undefined, undefined, "bundle-1.x");
    const tv = fakeTv();
    setup.publish("2.0.0");
    const first = launch(setup, tv, { filesDir: "bundle-1.x" });
    expect(await first.version()).toBe("1.0.0");
    expect(await first.updates.check()).toEqual({ state: "ready", version: "2.0.0" });
    expect(await launch(setup, tv, { filesDir: "bundle-1.x" }).version()).toBe("2.0.0");
    const files = setup.reads.filter((u) => !u.endsWith("/builtin.json") && !u.endsWith("/production.json"));
    for (const from of [setup.builtinUrl, setup.cdnUrl])
      expect(files.filter((u) => u.startsWith(from + "bundle-1.x/"))).toHaveLength(6);
    expect(files).toHaveLength(12);
  });

  it("a release with another folder name is one whose files are missing: what the device has runs on, nothing is bad", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    const name = { filesDir: "bundle" };
    // The built-in version runs, and the CDN's folder has another name.
    const read = (url: string) => setup.read(url.replace(setup.builtinUrl + "bundle/", setup.builtinUrl + "files/"));
    const first = launch(setup, tv, { ...name, read });
    expect(await first.version()).toBe("1.0.0");
    const missing = { state: "error", error: { code: "DOWNLOAD_FAILED" } };
    expect(await first.updates.check()).toMatchObject(missing);
    expect(await tv.store().getState("hello")).toMatchObject({ bad: [], pending: null });
    expect(await tv.store().getRelease("hello", "2.0.0")).toMatchObject({ partial: true });

    // With the right name it is taken; a kept version then runs also when neither folder has the name.
    expect(await launch(setup, tv).updates.check()).toEqual({ state: "ready", version: "2.0.0" });
    setup.publish("3.0.0");
    const kept = launch(setup, tv, name);
    expect(await kept.version()).toBe("2.0.0");
    expect(await kept.updates.check()).toMatchObject(missing);
    await kept.updates.markReady();
    expect(await tv.store().getState("hello")).toMatchObject({ bad: [], active: "2.0.0", pending: null });
    expect(await launch(setup, tv).updates.check()).toEqual({ state: "ready", version: "3.0.0" });
  });

  it("refuses a filesDir that is not one plain folder name", () => {
    const setup = releaseSetup();
    for (const filesDir of ["", ".", "..", "a/b", "/a", "a/", "a\\b", "%2e%2e", "a?b", "a#b", "a b"])
      expect(() => launch(setup, fakeTv(), { filesDir })).toThrow(/is not a plain folder name/);
  });

  it("a store update with an older built-in version leaves the kept one", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, tv).updates.check();
    setup.pack("1.9.0");
    expect(await launch(setup, tv).version()).toBe("2.0.0");
  });

  it("loads every file of the version from verified bytes: the entry's imports lead to other blobs", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, tv).updates.check();
    const next = launch(setup, tv);
    await next.version();
    const entry = next.made.find((m) => m.text.includes("export async function init"))!;
    expect(entry.text).toMatch(/import \{ part \} from "blob:test\/\d+";/);
    expect(entry.text).toContain(`export const version = "2.0.0"`);
    expect(next.made.map((m) => m.type).sort()).toContain("text/css");
  });

  it("downloads only the files it does not have", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, tv).updates.check();
    // 2.0.1 changes its four code files; its image and mf-manifest.json are the same bytes as
    // 2.0.0's (same SHA-256), so they are not downloaded again.
    setup.publish("2.0.1");
    setup.reads.length = 0;
    const l = launch(setup, tv);
    await l.updates.check();
    const files = setup.reads.filter((u) => u.includes("/files/"));
    expect(files.length).toBe(4);
    expect(files.some((u) => u.endsWith(".png") || u.endsWith(".json"))).toBe(false);
  });

  it("starts offline on the stored version and reports the failed check", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, tv).updates.check();
    setup.setOffline(true);
    const l = launch(setup, tv);
    expect(await l.version()).toBe("2.0.0");
    const s = await l.updates.check();
    expect(s.state === "error" && s.error.code).toBe("DOWNLOAD_FAILED");
  });

  it("refuses a manifest changed after signing and a file that does not match", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    setup.tamper("production.json", (t) => t.replace('\\"rollout\\":100', '\\"rollout\\":50'));
    let s = await launch(setup, tv).updates.check();
    expect(s.state === "error" && s.error.code).toBe("BAD_SIGNATURE");

    const release = JSON.parse(setup.publish("2.0.0").payload);
    const css = release.files.find((f: { path: string }) => f.path === "assets/style.css");
    setup.tamper(`files/${css.sha256}.css`, (t) => t + "body{display:none}");
    s = await launch(setup, tv).updates.check();
    expect(s.state === "error" && s.error.code).toBe("BAD_FILE");
    expect(s.state === "error" && s.error.message).toBe(
      `Mini app "hello": "assets/style.css" has ${css.size + 18} bytes; the manifest says ${css.size}.`,
    );
    // Nothing became pending: the next launch still runs the built-in copy.
    expect(await launch(setup, tv).version()).toBe("1.0.0");
  });

  describe("an engine whose fetch has no cache option, and a CDN that lets everything be kept for a year", () => {
    /** A TV with its HTTP cache; `damage` changes a byte of every file while it is on. */
    function oldTv() {
      const setup = releaseSetup();
      const tv = fakeTv();
      const cdn = { damage: false };
      const old = oldFetch(async (url) => {
        const data = await setup.read(url);
        if (cdn.damage && url.includes("/files/")) data[0] ^= 1;
        return data;
      });
      vi.stubGlobal("fetch", old.fetch);
      vi.stubGlobal("Request", old.Request);
      const files = () => old.asked.filter((u) => u.startsWith(setup.cdnUrl + "files/"));
      return { setup, cdn, asked: old.asked, files, open: () => launch(setup, tv, { read: undefined }) };
    }
    afterEach(() => void vi.unstubAllGlobals());

    it("a damaged file kept in the HTTP cache is asked for again, past the cache, once the CDN is repaired", async () => {
      const { setup, cdn, asked, files, open } = oldTv();
      setup.publish("2.0.0");
      cdn.damage = true;
      expect(await open().updates.check()).toMatchObject({ state: "error", error: { code: "BAD_FILE" } });
      const damaged = files().filter((u) => !u.includes("?"));
      cdn.damage = false;
      asked.length = 0;
      expect(await open().updates.check()).toEqual({ state: "ready", version: "2.0.0" });
      // Each damaged one once, by a new URL; the others by their own.
      const again = files().filter((u) => u.includes("?"));
      expect(again.map((u) => u.split("?")[0]).sort()).toEqual(damaged.sort());
      expect(await open().version()).toBe("2.0.0");
    });

    it("a good file is asked for once, by its own URL", async () => {
      const { setup, files, open } = oldTv();
      setup.publish("2.0.0");
      expect(await open().updates.check()).toMatchObject({ state: "ready" });
      expect(files().length).toBeGreaterThan(1);
      expect(files().filter((u) => u.includes("?"))).toEqual([]);
    });

    it("an old channel in the HTTP cache does not hide a new version", async () => {
      const { setup, open } = oldTv();
      setup.publish("2.0.0");
      expect(await open().updates.check()).toEqual({ state: "ready", version: "2.0.0" });
      setup.publish("3.0.0");
      expect(await open().updates.check()).toEqual({ state: "ready", version: "3.0.0" });
    });
  });

  it("an engine with the cache option asks for the channel by its own URL", async () => {
    const setup = releaseSetup();
    setup.publish("2.0.0");
    await launch(setup, fakeTv()).updates.check();
    const url = setup.cdnUrl + "production.json";
    expect(setup.reads).toContain(url);
  });

  it("refuses an older signed manifest served again (seq)", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    const old = JSON.stringify(setup.publish("2.0.0"));
    setup.publish("2.0.1");
    await launch(setup, tv).updates.check();
    setup.tamper("production.json", () => old);
    const s = await launch(setup, tv).updates.check();
    expect(s.state === "error" && s.error.code).toBe("STALE");
  });

  it("rolls back when a version never calls markReady within the timeout", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, tv).updates.check();
    const good = launch(setup, tv);
    expect(await good.version()).toBe("2.0.0");
    await good.updates.markReady();

    setup.publish("3.0.0");
    await launch(setup, tv).updates.check();
    const broken = launch(setup, tv, { readyTimeout: 20 });
    expect(await broken.version()).toBe("3.0.0");
    await until(() => broken.statuses.some((s) => s.state === "not-ready"));

    const after = launch(setup, tv);
    expect(await after.version()).toBe("2.0.0");
    expect(after.updates.launch()!.rolledBack).toEqual({ from: "3.0.0", to: "2.0.0", reason: "not-ready" });
    expect(await after.updates.check()).toEqual({ state: "rejected", version: "3.0.0" });
  });

  it("rolls back after 2 launches in a row without markReady, to the built-in copy when there is no good one", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, tv).updates.check();
    expect(await launch(setup, tv).version()).toBe("2.0.0"); // crashes before markReady
    expect(await launch(setup, tv).version()).toBe("2.0.0"); // again
    const third = launch(setup, tv);
    expect(await third.version()).toBe("1.0.0");
    expect(third.updates.launch()).toMatchObject({
      source: "builtin",
      rolledBack: { from: "2.0.0", reason: "failed-starts" },
    });
  });

  it("falls back to the built-in copy in the same launch when a stored file is corrupted", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, tv).updates.check();
    const store = tv.store();
    const release = JSON.parse(JSON.parse((await store.getRelease("hello", "2.0.0"))!.manifest).payload);
    await store.putFile(release.files[0].sha256, new Uint8Array([1, 2, 3]));
    const l = launch(setup, tv);
    expect(await l.version()).toBe("1.0.0");
    expect(l.updates.launch()).toMatchObject({
      source: "builtin",
      rolledBack: { from: "2.0.0", reason: "load-failed" },
    });
    expect((await tv.store().getState("hello"))!.bad).toEqual(["2.0.0"]);
  });

  it("a store that does not give the version runs the built-in one in that launch only: it is not a bad one", async () => {
    for (const read of ["getRelease", "getFile"] as const) {
      const setup = releaseSetup();
      const tv = fakeTv();
      setup.publish("2.0.0");
      await launch(setup, tv).updates.check();
      const good = launch(setup, tv);
      expect(await good.version()).toBe("2.0.0");
      await good.updates.markReady();
      const broken = () => ({
        ...tv.store(),
        [read]: () => Promise.reject(new Error("IndexedDB does not answer")),
      });
      for (let i = 0; i < 2; i++) {
        const l = launch(setup, tv, { store: broken() });
        expect(await l.version()).toBe("1.0.0");
        expect(l.updates.launch()).toEqual({
          version: "1.0.0",
          source: "builtin",
          rolledBack: { from: "2.0.0", to: null, reason: "store-failed" },
        });
        expect(l.updates.status()).toMatchObject({ state: "error", error: { code: "STORE_FAILED" } });
        await l.updates.markReady();
        expect(await tv.store().getState("hello")).toMatchObject({ active: "2.0.0", bad: [], failedStarts: 0 });
      }
      // The store works again: the kept version runs, and what failed before does not count any more.
      const again = launch(setup, tv);
      expect(await again.version()).toBe("2.0.0");
      expect(again.updates.launch()).toEqual({ version: "2.0.0", source: "stored" });
      expect(await again.updates.check()).toEqual({ state: "up-to-date", version: "2.0.0" });
      expect(await tv.store().getState("hello")).toMatchObject({ failedReads: 0 });
    }
  });

  it("a check in a launch whose store did not give the version keeps that version for the next one", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, tv).updates.check();
    // Once at the launch, and once more when the check cleans up.
    let fails = 2;
    const once = tv.store();
    const { getRelease } = once;
    once.getRelease = (...args) => (fails-- > 0 ? Promise.reject(new Error("no answer")) : getRelease(...args));
    const l = launch(setup, tv, { store: once });
    expect(await l.version()).toBe("1.0.0");
    // The built-in copy is ready: that says nothing about 2.0.0.
    await l.updates.markReady();
    expect(await tv.store().getState("hello")).toMatchObject({ active: "2.0.0", lastGood: null });
    expect(await l.updates.check()).toEqual({ state: "ready", version: "2.0.0" });
    expect(await launch(setup, tv).version()).toBe("2.0.0");
  });

  it("a version the store does not give in 3 launches in a row is dropped, and downloaded again", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, tv).updates.check();
    const release = JSON.parse(JSON.parse((await tv.store().getRelease("hello", "2.0.0"))!.manifest).payload);
    const { sha256 } = release.files[0];
    const broken = () => {
      const store = tv.store();
      const { getFile } = store;
      return { ...store, getFile: (sha: string) => (sha === sha256 ? Promise.reject(new Error("I/O")) : getFile(sha)) };
    };
    for (let i = 0; i < 3; i++) expect(await launch(setup, tv, { store: broken() }).version()).toBe("1.0.0");
    await until(async () => !(await tv.store().files()).length);
    expect(await tv.store().getState("hello")).toMatchObject({ active: null, bad: [], failedReads: 0 });
    const next = launch(setup, tv);
    expect(await next.version()).toBe("1.0.0");
    expect(await next.updates.check()).toEqual({ state: "ready", version: "2.0.0" });
    expect(await launch(setup, tv).version()).toBe("2.0.0");
  });

  it("a launch without crypto does not mark the kept version bad", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, tv).updates.check();
    vi.stubGlobal("crypto", {});
    try {
      expect(await launch(setup, tv).version()).toBe("1.0.0");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(await launch(setup, tv).version()).toBe("2.0.0");
  });

  it("keeps the current version and reports a store update when the shell is too old", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.1.0", "production", { minShell: "9.0.0" });
    const s = await launch(setup, tv).updates.check();
    expect(s).toEqual({ state: "needs-store-update", version: "2.1.0", reason: { minShell: "9.0.0", issues: [] } });
    expect(setup.reads.filter((u) => u.includes("/files/") && u.startsWith(setup.cdnUrl))).toEqual([]);
  });

  it("keeps the current version when the release needs newer shared singletons", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.2.0", "production", { solid: "^2.9.0" });
    const s = await launch(setup, tv).updates.check();
    expect(s).toEqual({
      state: "needs-store-update",
      version: "2.2.0",
      reason: { issues: [{ name: "solid-js", required: "^2.9.0", host: "2.0.5" }] },
    });
  });

  it("follows the rollout percent and the kill switch", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0", "production", { rollout: 0 });
    expect(await launch(setup, tv).updates.check()).toEqual({ state: "not-in-rollout", version: "2.0.0" });
    setup.publish("2.0.0", "production", { rollout: 100 });
    expect(await launch(setup, tv).updates.check()).toEqual({ state: "ready", version: "2.0.0" });
    expect(await launch(setup, tv).version()).toBe("2.0.0");

    setup.publish("2.0.0", "production", { killSwitch: true });
    expect(await launch(setup, tv).updates.check()).toEqual({ state: "killed" });
    const killed = launch(setup, tv);
    expect(await killed.version()).toBe("1.0.0");
    expect(killed.updates.launch()!.rolledBack).toMatchObject({ from: "2.0.0", reason: "killed" });

    // Kill switch off again: the stored files are reused.
    setup.publish("2.0.0", "production");
    setup.reads.length = 0;
    expect(await launch(setup, tv).updates.check()).toEqual({ state: "ready", version: "2.0.0" });
    expect(setup.reads.filter((u) => u.includes("/files/"))).toEqual([]);
  });

  it("follows the channel it is given", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    setup.publish("3.0.0", "beta");
    expect(await launch(setup, tv, { channel: "beta" }).updates.check()).toEqual({ state: "ready", version: "3.0.0" });
  });

  it("applyNow reloads only when a version is waiting", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    const l = launch(setup, tv);
    expect(await l.updates.applyNow()).toBe(false);
    await l.updates.check();
    expect(await l.updates.applyNow()).toBe(true);
    expect(l.reloads).toEqual([1]);
  });

  it("checks in the background after start when checkOnStart is on", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    const l = launch(setup, tv, { checkOnStart: true });
    await l.updates.start();
    await until(() => l.updates.status().state === "ready");
  });

  it("keeps only the versions it may run, and their files", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    for (const v of ["2.0.0", "2.0.1", "2.0.2"]) {
      setup.publish(v);
      await launch(setup, tv).updates.check();
      const l = launch(setup, tv);
      await l.version();
      await l.updates.markReady();
    }
    const store = tv.store();
    expect((await store.releases()).map((r) => r.version)).toEqual(["2.0.2"]);
    const used = JSON.parse(JSON.parse((await store.getRelease("hello", "2.0.2"))!.manifest).payload).files.map(
      (f: { sha256: string }) => f.sha256,
    );
    expect((await store.files()).sort()).toEqual([...new Set<string>(used)].sort());
  });

  describe("a download that is cut", () => {
    const cut = (setup: ReturnType<typeof releaseSetup>) => ({
      read: async (url: string) => {
        if (url.startsWith(setup.cdnUrl) && url.endsWith(".css")) throw new Error("cut");
        return setup.read(url);
      },
    });
    const fetched = (setup: ReturnType<typeof releaseSetup>) =>
      setup.reads.filter((u) => u.startsWith(setup.cdnUrl + "files/")).map((u) => u.replace(/.*\//, ""));

    /** A TV that runs 2.0.0, and has all of 3.0.0 but its style sheet. */
    async function interrupted() {
      const setup = releaseSetup();
      const tv = fakeTv();
      setup.publish("2.0.0");
      await launch(setup, tv).updates.check();
      setup.publish("3.0.0");
      const l = launch(setup, tv, cut(setup));
      expect(await l.version()).toBe("2.0.0");
      expect(await l.updates.check()).toMatchObject({ state: "error", error: { code: "DOWNLOAD_FAILED" } });
      await l.updates.markReady();
      return { setup, tv };
    }

    it("goes on at the next check, also after the running version is ready and a launch without a network", async () => {
      const { setup, tv } = await interrupted();
      setup.setOffline(true);
      const offline = launch(setup, tv);
      expect(await offline.version()).toBe("2.0.0");
      expect(await offline.updates.check()).toMatchObject({ state: "error" });
      await offline.updates.markReady();
      setup.setOffline(false);

      const kept = await tv.store().files();
      setup.reads.length = 0;
      const next = launch(setup, tv);
      expect(await next.version()).toBe("2.0.0");
      expect(await next.updates.check()).toEqual({ state: "ready", version: "3.0.0" });
      // The style sheet, and what was not asked for yet when it failed.
      const files = fetched(setup);
      expect(files.some((f) => f.endsWith(".css"))).toBe(true);
      expect(files.length).toBeLessThan(4);
      expect(files.filter((f) => kept.includes(f.split(".")[0]))).toEqual([]);
      const last = launch(setup, tv);
      expect(await last.version()).toBe("3.0.0");
      await last.updates.markReady();
      expect(await tv.store().releases()).toEqual([{ app: "hello", version: "3.0.0" }]);
      expect(await tv.store().getState("hello")).toMatchObject({ partial: null, bad: [] });
    });

    it("is never run, and goes when the channel names another version or the app goes back to the built-in one", async () => {
      for (const how of ["other", "kill", "builtin", "store update"]) {
        const { setup, tv } = await interrupted();
        const l = launch(setup, tv);
        if (how === "store update") setup.pack("3.0.0");
        else expect(await l.version()).toBe("2.0.0");
        if (how === "other") {
          setup.publish("4.0.0");
          expect(await l.updates.check()).toEqual({ state: "ready", version: "4.0.0" });
        } else if (how === "kill") {
          setup.publish("3.0.0", "production", { killSwitch: true });
          expect(await l.updates.check()).toEqual({ state: "killed" });
          await l.updates.markReady();
        } else if (how === "builtin") await goBackToBuiltin(l.updates);
        else {
          expect(await l.version()).toBe("3.0.0");
          await until(async () => !(await tv.store().files()).length);
        }
        const versions = (await tv.store().releases()).map((r) => r.version);
        expect(versions).not.toContain("3.0.0");
        const used = new Set<string>();
        for (const v of versions)
          for (const f of JSON.parse(JSON.parse((await tv.store().getRelease("hello", v))!.manifest).payload).files)
            used.add(f.sha256);
        expect((await tv.store().files()).sort()).toEqual([...used].sort());
      }
    });

    it("is not cleaned up by another mini app", async () => {
      const { setup, tv } = await interrupted();
      const before = await tv.store().files();
      const other = createHotUpdate({
        app: "other",
        url: setup.cdnUrl,
        builtin: setup.builtinUrl,
        publicKeys: setup.key.publicKeys,
        shellVersion: "1.0.0",
        checkOnStart: false,
        store: tv.store(),
        read: setup.read,
      });
      await other.edit(() => {});
      expect((await tv.store().files()).sort()).toEqual(before.sort());
    });
  });

  it("reads the files of the stored version at the same time", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, tv).updates.check();
    const store = tv.store();
    let now = 0;
    let most = 0;
    const getFile = async (sha256: string) => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      return tv.store().getFile(sha256);
    };
    expect(await launch(setup, tv, { store: { ...store, getFile } }).version()).toBe("2.0.0");
    expect(most).toBe(6);
  });

  it("does not delete files a running check has just downloaded (markReady during a check)", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, tv).updates.check();
    const l = launch(setup, tv);
    expect(await l.version()).toBe("2.0.0");
    setup.publish("2.0.1");
    await Promise.all([l.updates.check(), l.updates.markReady()]);
    expect(await launch(setup, tv).version()).toBe("2.0.1");
  });

  it("works with the JavaScript crypto", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, tv, { crypto: jsCrypto }).updates.check();
    expect(await launch(setup, tv, { crypto: jsCrypto }).version()).toBe("2.0.0");
  });

  it("does not run a built-in copy whose signature it can check and is wrong", async () => {
    const setup = releaseSetup();
    const read = async (url: string) => {
      const bytes = await setup.read(url);
      if (!url.endsWith("/builtin.json")) return bytes;
      return new TextEncoder().encode(new TextDecoder().decode(bytes).replace("1.0.0", "1.0.9"));
    };
    for (const crypto of [undefined, jsCrypto])
      await expect(launch(setup, fakeTv(), { read, crypto }).version()).rejects.toThrow(/signature/);
  });

  it("refuses a load by URL of a file of the release (createScript)", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    const l = launch(setup, tv);
    await l.version();
    const base = (l.host.federation.options.remotes.find((r) => r.name === "hello") as { entry: string }).entry.replace(
      /mf-manifest\.json$/,
      "",
    );
    expect(base).toMatch(/^http:\/\/hello-1-0-0-\d+\.hot-update\.invalid\/$/);
    const createScript = l.updates.plugin.createScript as (a: { url: string }) => unknown;
    expect(() => createScript({ url: base + "assets/part.js" })).toThrow(/UNVERIFIED|asked for .* by URL/);
    expect(createScript({ url: "https://other.test/x.js" })).toBeUndefined();
  });
});
