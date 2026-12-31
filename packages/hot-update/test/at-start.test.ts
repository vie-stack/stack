import { createInstance } from "@module-federation/runtime";
import { describe, expect, it } from "vitest";
import { createMicroHost } from "@js-stack/micro";
import { createHotUpdate, type HotUpdateStatus } from "@js-stack/hot-update";
import { createHotUpdateAtStart, type HotUpdateAtStartOptions } from "@js-stack/hot-update/at-start";
import { goBackToBuiltin } from "@js-stack/hot-update/builtin";
import { fakeModules, fakeTv, releaseSetup, until } from "./fixtures";

let run = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One launch of the app: see hot-update.test.ts. `slow` delays what comes from the CDN. */
function launch(
  setup: ReturnType<typeof releaseSetup>,
  tv: ReturnType<typeof fakeTv>,
  over: Partial<HotUpdateAtStartOptions> & { slow?: { manifest?: number; files?: number } } = {},
) {
  const { slow = {}, ...options } = over;
  const statuses: HotUpdateStatus[] = [];
  const { env, made } = fakeModules();
  const reloads: number[] = [];
  const updates = createHotUpdateAtStart({
    app: "hello",
    url: setup.cdnUrl,
    builtin: setup.builtinUrl,
    publicKeys: setup.key.publicKeys,
    shellVersion: "1.0.0",
    shared: { "solid-js": { version: "2.0.5", singleton: true } },
    deviceId: "tv-1",
    store: tv.store(),
    async read(url) {
      if (url.startsWith(setup.cdnUrl)) await sleep((url.includes("/files/") ? slow.files : slow.manifest) || 0);
      return setup.read(url);
    },
    moduleEnv: env,
    reload: () => reloads.push(1),
    onStatus: (s) => statuses.push(s),
    ...options,
  });
  const host = createMicroHost({
    federation: createInstance({ name: `at-start-test-${++run}`, remotes: [], shared: {} }),
    apps: [{ name: "hello", manifest: "hot-update:hello" }],
    plugins: [updates.plugin],
  });
  const version = async () => (await host.load("hello")).meta!.version;
  const states = () => statuses.map((s) => s.state).filter((s, i, all) => s !== all[i - 1]);
  return { updates, host, statuses, states, made, reloads, version };
}

describe("createHotUpdateAtStart", () => {
  it("runs a version that is stored in time in this launch, without a reload", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    const app = launch(setup, tv);
    expect(app.updates.launch()).toBeUndefined();
    expect(await app.version()).toBe("2.0.0");
    expect(app.updates.launch()).toEqual({
      version: "2.0.0",
      source: "stored",
      applied: "2.0.0",
      atStart: "applied",
    });
    expect(app.states()).toEqual(["checking", "downloading", "applying", "up-to-date"]);
    expect(app.updates.status()).toEqual({ state: "up-to-date", version: "2.0.0" });
    expect(app.reloads).toEqual([]);
    // Only 2.0.0 was made into modules: no code of the built-in copy ran.
    expect(app.made.some((m) => m.text.includes(`version = "1.0.0"`))).toBe(false);
    await app.updates.markReady();
    expect(await tv.store().getState("hello")).toMatchObject({ active: "2.0.0", lastGood: "2.0.0", failedStarts: 0 });

    const next = launch(setup, tv);
    expect(await next.version()).toBe("2.0.0");
    expect(next.updates.launch()).toEqual({ version: "2.0.0", source: "stored", atStart: "no-update" });
  });

  it("a download past startTimeout does not hold the start: it goes on, and runs at the next launch", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    const app = launch(setup, tv, { startTimeout: 60, slow: { files: 100 } });
    const began = Date.now();
    expect(await app.updates.start()).toEqual({ version: "1.0.0", source: "builtin", atStart: "late" });
    expect(Date.now() - began).toBeLessThan(140);
    expect(await app.version()).toBe("1.0.0");
    await until(() => app.updates.status().state === "ready");
    expect(app.states()).toEqual(["checking", "downloading", "ready"]);
    expect(app.updates.launch()).toMatchObject({ version: "1.0.0", atStart: "late" });
    expect(await app.updates.applyNow()).toBe(true);
    expect(app.reloads).toEqual([1]);

    const next = launch(setup, tv);
    expect(await next.version()).toBe("2.0.0");
    expect(next.updates.launch()).toMatchObject({ applied: "2.0.0", atStart: "no-update" });
  });

  it("a manifest past checkTimeout does not hold the start; one that came in time leaves time to download", async () => {
    const setup = releaseSetup();
    setup.publish("2.0.0");
    const late = launch(setup, fakeTv(), { checkTimeout: 40, slow: { manifest: 200 } });
    const began = Date.now();
    expect(await late.updates.start()).toMatchObject({ version: "1.0.0", atStart: "late" });
    expect(Date.now() - began).toBeLessThan(180);
    await until(() => late.updates.status().state === "ready");

    const inTime = launch(setup, fakeTv(), { checkTimeout: 40, slow: { files: 60 } });
    expect(await inTime.updates.start()).toMatchObject({ version: "2.0.0", atStart: "applied" });
  });

  it("offline, or with a changed file, the version the device has runs", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, tv).updates.markReady();
    setup.setOffline(true);
    const offline = launch(setup, tv);
    expect(await offline.version()).toBe("2.0.0");
    expect(offline.updates.launch()!.atStart).toBe("failed");
    expect(offline.updates.status()).toMatchObject({ state: "error", error: { code: "DOWNLOAD_FAILED" } });
    setup.setOffline(false);

    setup.publish("2.1.0");
    const changed = launch(setup, tv, {
      read: async (url) => {
        const data = await setup.read(url);
        return url.includes("/hello/files/") && url.startsWith(setup.cdnUrl) ? data.map((b) => b ^ 1) : data;
      },
    });
    expect(await changed.version()).toBe("2.0.0");
    expect(changed.updates.status()).toMatchObject({ state: "error", error: { code: "BAD_FILE" } });
  });

  it("the kill switch and a rollback to the built-in version act in this launch", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, tv).updates.start();
    setup.publish("2.0.0", "production", { killSwitch: true });
    const killed = launch(setup, tv);
    expect(await killed.version()).toBe("1.0.0");
    expect(killed.updates.launch()).toEqual({
      version: "1.0.0",
      source: "builtin",
      rolledBack: { from: "2.0.0", to: null, reason: "killed" },
      atStart: "applied",
    });
    expect(killed.updates.status()).toEqual({ state: "killed" });
    // Nothing to change in the next one.
    const next = launch(setup, tv);
    expect(await next.updates.start()).toEqual({ version: "1.0.0", source: "builtin", atStart: "no-update" });
  });

  it("a version that does not report ready is rolled back, and not taken again at the start", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    const good = launch(setup, tv);
    await good.version();
    await good.updates.markReady();
    setup.publish("3.0.0");
    const bad = launch(setup, tv, { readyTimeout: 30 });
    expect(await bad.version()).toBe("3.0.0");
    await until(() => bad.updates.status().state === "not-ready");
    const back = launch(setup, tv);
    expect(await back.version()).toBe("2.0.0");
    expect(back.updates.launch()).toEqual({
      version: "2.0.0",
      source: "stored",
      rolledBack: { from: "3.0.0", to: "2.0.0", reason: "not-ready" },
      atStart: "no-update",
    });
    expect(back.updates.status()).toEqual({ state: "rejected", version: "3.0.0" });

    // A rollback and a new version in one launch: both are told.
    setup.publish("3.1.0");
    const both = launch(setup, tv, { maxFailedStarts: 1 });
    expect(await both.updates.start()).toMatchObject({
      version: "3.1.0",
      applied: "3.1.0",
      rolledBack: { from: "2.0.0", reason: "failed-starts" },
    });
  });

  it("the ready timer of the version that was replaced changes nothing", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    const first = launch(setup, tv);
    await first.version();
    await first.updates.markReady();
    setup.publish("2.1.0");
    const app = launch(setup, tv, { readyTimeout: 300, startTimeout: 500 });
    expect(await app.version()).toBe("2.1.0");
    await app.updates.markReady();
    await sleep(900);
    expect(app.updates.status()).toEqual({ state: "up-to-date", version: "2.1.0" });
    expect(await tv.store().getState("hello")).toMatchObject({ active: "2.1.0", lastGood: "2.1.0", timedOut: false });
  });

  it("an app closed while it waits does not count as a failed start; one that starts does", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    const good = launch(setup, tv);
    await good.version();
    await good.updates.markReady();
    for (let i = 0; i < 4; i++) {
      // Closed on the splash screen: the manifest never comes.
      void launch(setup, tv, {
        read: (url) => (url.startsWith(setup.cdnUrl) ? new Promise(() => {}) : setup.read(url)),
      }).updates.start();
      await sleep(20);
    }
    expect((await tv.store().getState("hello"))!.failedStarts).toBe(0);
    const app = launch(setup, tv);
    expect(await app.updates.start()).toEqual({ version: "2.0.0", source: "stored", atStart: "no-update" });
    expect((await tv.store().getState("hello"))!.failedStarts).toBe(1);
  });

  it("goes back to the built-in version: in this launch before the mini app loads, else from the next one", async () => {
    for (const loaded of [false, true]) {
      const setup = releaseSetup();
      const tv = fakeTv();
      setup.publish("2.0.0");
      const app = launch(setup, tv);
      expect(await app.updates.start()).toMatchObject({ version: "2.0.0", atStart: "applied" });
      if (loaded) await app.version();
      expect(await goBackToBuiltin(app.updates)).toBe(!loaded);
      expect(await app.version()).toBe(loaded ? "2.0.0" : "1.0.0");
      expect(app.updates.launch()!.source).toBe(loaded ? "stored" : "builtin");
      setup.setOffline(true);
      expect(await launch(setup, tv).version()).toBe("1.0.0");
    }
  });

  it("a store that fails once keeps the version for the next launch", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    const kept = launch(setup, tv);
    expect(await kept.version()).toBe("2.0.0");
    await kept.updates.markReady();
    let fails = 1;
    const store = tv.store();
    const { getRelease } = store;
    store.getRelease = (...args) => (fails-- > 0 ? Promise.reject(new Error("no answer")) : getRelease(...args));
    const app = launch(setup, tv, { store });
    expect(await app.version()).toBe("1.0.0");
    expect(app.updates.launch()!.rolledBack!.reason).toBe("store-failed");
    expect(await tv.store().getState("hello")).toMatchObject({ active: "2.0.0", bad: [], failedStarts: 0 });
    expect(await launch(setup, tv).version()).toBe("2.0.0");
  });

  it("a newer built-in version runs in place of the kept one", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    expect(await launch(setup, tv).version()).toBe("2.0.0");
    setup.pack("3.0.0");
    for (const offline of [true, false]) {
      setup.setOffline(offline);
      const app = launch(setup, tv);
      expect(await app.version()).toBe("3.0.0");
      expect(app.updates.launch()).toMatchObject({ version: "3.0.0", source: "builtin" });
    }
  });

  it("keeps the same state on the device as createHotUpdate, and starts once", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    const app = launch(setup, tv);
    expect(app.updates.start()).toBe(app.updates.start());
    expect(await app.updates.check()).toEqual({ state: "up-to-date", version: "2.0.0" });
    const plain = createHotUpdate({
      app: "hello",
      url: setup.cdnUrl,
      builtin: setup.builtinUrl,
      publicKeys: setup.key.publicKeys,
      shellVersion: "1.0.0",
      checkOnStart: false,
      readyTimeout: 0,
      store: tv.store(),
      read: setup.read,
    });
    expect(await plain.start()).toEqual({ version: "2.0.0", source: "stored" });
  });
});
