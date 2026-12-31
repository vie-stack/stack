import { Script } from "node:vm";
import { resolveObjectURL } from "node:buffer";
import { IDBFactory } from "fake-indexeddb";
import { createInstance } from "@module-federation/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMicroHost } from "@js-stack/micro";
import { createHotUpdate, type HotUpdateOptions } from "@js-stack/hot-update";
import { localStorageFallback } from "@js-stack/hot-update/local-storage";
import { scriptRemotes } from "@js-stack/hot-update/script";
import { fakeScriptDist, fakeStorage, limitedIdb, releaseSetup } from "./fixtures";

/*
 * Mini apps built as plain scripts, on an engine with no import(): a page whose script tags run `blob:`
 * URLs as classic scripts (node:vm, where import() rejects), a real federation instance and a micro host.
 */

let ran: string[] = [];
let blocked = false;

beforeEach(() => {
  ran = [];
  blocked = false;
  const page = {
    currentScript: null as unknown,
    createElement: () => ({}),
    head: {
      appendChild(script: { src: string; onload(): void; onerror(): void }) {
        const blob = !blocked && resolveObjectURL(script.src);
        if (!blob) return void queueMicrotask(() => script.onerror());
        blob.text().then((code) => {
          ran.push(script.src);
          page.currentScript = script;
          try {
            new Script(code).runInThisContext();
          } catch {
            // A browser reports it on the page, and still fires `load`.
          }
          page.currentScript = null;
          script.onload();
        });
      },
    },
  };
  vi.stubGlobal("self", globalThis);
  vi.stubGlobal("document", page);
});
afterEach(() => {
  vi.unstubAllGlobals();
  newPage();
});

const newPage = () => delete (globalThis as Record<string, unknown>).__jsStackHotUpdateStore;

let run = 0;
function launch(setup: ReturnType<typeof releaseSetup>, over: Partial<HotUpdateOptions>) {
  newPage();
  const updates = createHotUpdate({
    app: "hello",
    url: setup.cdnUrl,
    builtin: setup.builtinUrl,
    publicKeys: setup.key.publicKeys,
    shellVersion: "1.0.0",
    deviceId: "tv-1",
    readyTimeout: 0,
    checkOnStart: false,
    read: setup.read,
    moduleEnv: scriptRemotes(),
    ...over,
  });
  const host = createMicroHost({
    federation: createInstance({ name: `script-test-${++run}`, remotes: [], shared: {} }),
    apps: [{ name: "hello", manifest: "hot-update:hello" }],
    plugins: [updates.plugin],
  });
  return { updates, meta: async () => (await host.load("hello")).meta! };
}

describe("scriptRemotes", () => {
  const storage = () => {
    const indexedDB = new IDBFactory();
    return () => localStorageFallback({ indexedDB, localStorage: null });
  };

  it("runs the built-in copy, then a downloaded version, by a script tag with verified bytes", async () => {
    const setup = releaseSetup(undefined, fakeScriptDist);
    setup.publish("2.0.0");
    const store = storage();
    const first = launch(setup, { store: store() });
    expect(await first.meta()).toMatchObject({ version: "1.0.0" });
    expect(await first.updates.check()).toEqual({ state: "ready", version: "2.0.0" });
    const second = launch(setup, { store: store() });
    const meta = await second.meta();
    expect(meta.version).toBe("2.0.0");
    // Its style sheet, named from the script's own address, is a verified blob: too.
    expect(meta.title).toMatch(/^blob:/);
    expect(await resolveObjectURL(meta.title!)!.text()).toContain("2.0.0");
    expect(ran).toHaveLength(2);
    expect(ran.every((url) => url.startsWith("blob:"))).toBe(true);
  });

  it("checks as an ES module release is checked: a changed manifest or file is refused, and never runs", async () => {
    const setup = releaseSetup(undefined, fakeScriptDist);
    setup.publish("2.0.0");
    const good = await setup.read(setup.cdnUrl + "production.json");
    const { files } = JSON.parse(JSON.parse(new TextDecoder().decode(good)).payload);
    const entry = files.find((f: { path: string }) => f.path === "remoteEntry.js");
    const store = storage();
    const evil = "self.hello = { init: function () {}, get: function () { self.evil = 1; } };";
    setup.tamper(`files/${entry.sha256}.js`, (t) => evil.padEnd(t.length));
    const app = launch(setup, { store: store() });
    expect(await app.updates.check()).toMatchObject({ state: "error", error: { code: "BAD_FILE" } });
    setup.tamper("production.json", (t) => t.replace("2.0.0", "2.0.1"));
    expect(await app.updates.check()).toMatchObject({ state: "error", error: { code: "BAD_SIGNATURE" } });
    expect((await launch(setup, { store: store() }).meta()).version).toBe("1.0.0");
    // And a stored file that changed since: the built-in copy runs in its place.
    const again = releaseSetup(undefined, fakeScriptDist);
    again.publish("2.0.0");
    const kept = store();
    expect(await launch(again, { store: kept }).updates.check()).toMatchObject({ state: "ready" });
    await kept.putFile(entry.sha256, new TextEncoder().encode(evil.padEnd(entry.size)));
    const last = launch(again, { store: store() });
    expect((await last.meta()).version).toBe("1.0.0");
    expect(last.updates.status()).toMatchObject({ state: "error", error: { code: "BAD_FILE" } });
    expect(globalThis).not.toHaveProperty("evil");
  });

  it("a kept version whose code throws: the built-in copy runs in the same launch, and the version is bad", async () => {
    for (const fault of ["run", "init", "get", "module"]) {
      const setup = releaseSetup(undefined, (dir, version) =>
        fakeScriptDist(dir, version, { fault: version === "2.0.0" ? fault : "" }),
      );
      setup.publish("2.0.0");
      const store = storage();
      await launch(setup, { store: store() }).updates.check();
      const app = launch(setup, { store: store() });
      expect(await app.updates.start()).toMatchObject({ version: "2.0.0", source: "stored" });
      expect(await app.meta()).toMatchObject({ version: "1.0.0" });
      expect(app.updates.launch()).toEqual({
        version: "1.0.0",
        source: "builtin",
        rolledBack: { from: "2.0.0", to: null, reason: "load-failed" },
      });
      expect(app.updates.status()).toMatchObject({ state: "error", error: { code: "LOAD_FAILED" } });
      await app.updates.markReady();
      // It is not taken again, and not run at the next launch.
      expect(await app.updates.check()).toEqual({ state: "rejected", version: "2.0.0" });
      const next = launch(setup, { store: store() });
      expect(await next.meta()).toMatchObject({ version: "1.0.0" });
      expect(next.updates.launch()).toEqual({ version: "1.0.0", source: "builtin" });
      setup.publish("2.0.1");
      expect(await next.updates.check()).toEqual({ state: "ready", version: "2.0.1" });
    }
  });

  it("a built-in copy whose code throws is the error of the load", async () => {
    const setup = releaseSetup(undefined, (dir, version) => fakeScriptDist(dir, version, { fault: "run" }));
    setup.publish("2.0.0");
    const store = storage();
    await launch(setup, { store: store() }).updates.check();
    const app = launch(setup, { store: store() });
    await expect(app.meta()).rejects.toThrow(/1\.0\.0.*set no federation container/);
  });

  it("runs a release whose links the CLI found (an older build of the mini app)", async () => {
    const setup = releaseSetup(undefined, (dir, version) => fakeScriptDist(dir, version, { links: true }));
    const { title } = await launch(setup, { store: storage()() }).meta();
    expect(await resolveObjectURL(title!)!.text()).toContain("1.0.0");
  });

  it("each kind of client refuses the other kind of release before it downloads a file", async () => {
    const modules = releaseSetup();
    const scripts = releaseSetup(undefined, fakeScriptDist);
    for (const [setup, over] of [
      [modules, {}],
      [scripts, { moduleEnv: undefined }],
    ] as const) {
      setup.publish("2.0.0");
      const app = launch(setup, { store: storage()(), ...over });
      expect(await app.updates.check()).toMatchObject({ state: "error", error: { code: "BAD_MANIFEST" } });
      expect(setup.reads.filter((u) => u.startsWith(setup.cdnUrl + "files/"))).toEqual([]);
    }
  });

  it("says why a script gave no container: it set none (not even an older one passes), or was not allowed", async () => {
    const env = scriptRemotes();
    const release = { app: "hello", version: "2.0.0", files: [], remoteEntry: "remoteEntry.js" };
    const url = (code: string) => env.createUrl(code, "text/javascript");
    const good = url("var hello = { init: function () {}, get: function () {} };");
    expect(await env.importModule(good, { ...release, globalName: "hello" }, String)).toHaveProperty("get");
    for (const code of ["1;", "var hello = {};", "throw new Error('x');"])
      await expect(env.importModule(url(code), { ...release, globalName: "hello" }, String)).rejects.toMatchObject({
        code: "LOAD_FAILED",
        message: expect.stringMatching(/set no federation container as "hello"/),
      });
    await expect(env.importModule(good, release, String)).rejects.toThrow(/names no global/);
    blocked = true;
    await expect(env.importModule(good, { ...release, globalName: "hello" }, String)).rejects.toThrow(/did not run/);
  });

  it("webOS 4: IndexedDB with no room, the version runs from localStorage at the next launch", async () => {
    const setup = releaseSetup(undefined, fakeScriptDist);
    setup.publish("2.0.0");
    const tv = { indexedDB: limitedIdb(), localStorage: fakeStorage().storage };
    const first = launch(setup, { store: localStorageFallback(tv) });
    expect((await first.meta()).version).toBe("1.0.0");
    expect(await first.updates.check()).toEqual({ state: "ready", version: "2.0.0" });
    const second = launch(setup, { store: localStorageFallback(tv) });
    expect((await second.meta()).version).toBe("2.0.0");
    expect(second.updates.launch()).toMatchObject({ source: "stored", applied: "2.0.0" });
    await second.updates.markReady();
    expect(await second.updates.check()).toEqual({ state: "up-to-date", version: "2.0.0" });
  });
});
