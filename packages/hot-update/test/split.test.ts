import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Script } from "node:vm";
import { resolveObjectURL } from "node:buffer";
import { createInstance } from "@module-federation/runtime";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createMicroHost } from "@js-stack/micro";
import { createHotUpdate, type HotUpdateOptions } from "@js-stack/hot-update";
import { main } from "@js-stack/hot-update/node";
import { scriptRemotes } from "@js-stack/hot-update/script";
import { fakeScriptDist, fakeSplitDists, fakeTv, releaseSetup, tempDir, writeTree } from "./fixtures";

/*
 * A mini app built as several plain scripts (`split` of @js-stack/micro/vite), on an engine with no import(): a page whose script tags run `blob:`
 * URLs as classic scripts (node:vm, where import() rejects), a real federation instance and a micro host.
 */

let ran: string[] = [];

beforeEach(() => {
  ran = [];
  const page = {
    currentScript: null as unknown,
    createElement: () => ({}),
    head: {
      appendChild(script: { src: string; onload(): void; onerror(): void }) {
        const blob = resolveObjectURL(script.src);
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
  delete page().lazyPart;
  vi.unstubAllGlobals();
  newPage();
});

const page = () => globalThis as unknown as { lazyPart?: () => Promise<{ lazy: string }> };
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
    federation: createInstance({ name: `split-test-${++run}`, remotes: [], shared: {} }),
    apps: [{ name: "hello", manifest: "hot-update:hello" }],
    plugins: [updates.plugin],
  });
  return { updates, meta: async () => (await host.load("hello")).meta! };
}

type Files = { path: string; sha256: string }[];
/** The files of a version on the CDN, by the name of the chunk (`libs`, `lazy`, ...). */
function filesOf(setup: ReturnType<typeof releaseSetup>, version: string): Record<string, string> {
  const { files } = JSON.parse(readFileSync(join(setup.cdnDir, `versions/${version}.json`), "utf8")) as {
    files: Files;
  };
  return Object.fromEntries(files.map((f) => [f.path.replace(/^assets\/|(-.{8})?\.js$/g, ""), f.sha256]));
}

describe("a mini app of several plain scripts", () => {
  let dist: Awaited<ReturnType<typeof fakeSplitDists>>;
  const FAULTS = { "2.1.0": "init", "2.2.0": "entry", "2.3.0": "libs", "2.4.0": "lazy" };
  beforeAll(async () => {
    dist = await fakeSplitDists(["1.0.0", "2.0.0", "3.0.0", ...Object.keys(FAULTS)], FAULTS);
  });
  const fetched = (setup: ReturnType<typeof releaseSetup>) =>
    setup.reads.filter((u) => u.startsWith(setup.cdnUrl + "files/")).map((u) => u.replace(/.*\/|\..*/g, ""));

  it("runs from verified bytes, built in and downloaded; a lazy part too, and no file it has is downloaded again", async () => {
    const setup = releaseSetup(undefined, dist);
    const tv = fakeTv();
    setup.publish("2.0.0");
    const first = launch(setup, { store: tv.store() });
    expect((await first.meta()).version).toBe("1.0.0");
    expect((await page().lazyPart!()).lazy).toBe("lib 1.0.0");
    expect(await first.updates.check()).toEqual({ state: "ready", version: "2.0.0" });

    ran = [];
    const second = launch(setup, { store: tv.store() });
    const meta = await second.meta();
    expect(meta.version).toBe("2.0.0");
    expect(await resolveObjectURL(meta.title!)!.text()).toContain("2.0.0");
    // The remote entry, the libraries, the entry module. The lazy part runs when it is asked for, once.
    expect(ran).toHaveLength(3);
    const [a, b] = await Promise.all([page().lazyPart!(), page().lazyPart!()]);
    expect([a.lazy, b.lazy]).toEqual(["lib 2.0.0", "lib 2.0.0"]);
    expect(ran).toHaveLength(4);
    expect(ran.every((url) => url.startsWith("blob:"))).toBe(true);
    await second.updates.markReady();

    setup.publish("3.0.0");
    setup.reads.length = 0;
    expect(await second.updates.check()).toEqual({ state: "ready", version: "3.0.0" });
    const [old, now] = [filesOf(setup, "2.0.0"), filesOf(setup, "3.0.0")];
    expect(now.libs).toBe(old.libs);
    expect(fetched(setup)).toEqual(expect.arrayContaining([now.entry, now.lazy]));
    expect(fetched(setup)).not.toContain(now.libs);
  });

  it("one installed app goes from one script to several and back", async () => {
    const setup = releaseSetup(undefined, (dir, version) =>
      (version === "2.0.0" || version === "3.0.0" ? dist : fakeScriptDist)(dir, version),
    );
    const tv = fakeTv();
    for (const version of ["2.0.0", "2.5.0", "3.0.0", "3.5.0"]) {
      setup.publish(version);
      expect(await launch(setup, { store: tv.store() }).updates.check()).toEqual({ state: "ready", version });
      const next = launch(setup, { store: tv.store() });
      expect((await next.meta()).version).toBe(version);
      await next.updates.markReady();
    }
    // A built-in copy of several scripts, after a store update.
    setup.setOffline(true);
    const split = releaseSetup(setup.key, dist, "3.0.0");
    split.publish("2.0.0");
    expect((await launch(split, { store: fakeTv().store() }).meta()).version).toBe("3.0.0");
  });

  it("a script of the first screen that throws: the built-in copy runs in the same launch, and the version is bad", async () => {
    for (const version of ["2.1.0", "2.2.0", "2.3.0"]) {
      const setup = releaseSetup(undefined, dist);
      const tv = fakeTv();
      setup.publish(version);
      await launch(setup, { store: tv.store() }).updates.check();
      const app = launch(setup, { store: tv.store() });
      expect((await app.meta()).version).toBe("1.0.0");
      expect(app.updates.launch()!.rolledBack).toEqual({ from: version, to: null, reason: "load-failed" });
      expect((await page().lazyPart!()).lazy).toBe("lib 1.0.0");
      expect(await app.updates.check()).toEqual({ state: "rejected", version });
    }
  });

  it("a lazy part that throws rejects its import() only: the version runs on, and is not bad", async () => {
    const setup = releaseSetup(undefined, dist);
    const tv = fakeTv();
    setup.publish("2.4.0");
    await launch(setup, { store: tv.store() }).updates.check();
    const app = launch(setup, { store: tv.store() });
    expect((await app.meta()).version).toBe("2.4.0");
    await app.updates.markReady();
    for (let i = 0; i < 2; i++) await expect(page().lazyPart!()).rejects.toThrow("fault: lazy");
    expect(app.updates.launch()).toMatchObject({ version: "2.4.0", source: "stored" });
    expect(app.updates.status()).toEqual({ state: "idle" });
    const next = launch(setup, { store: tv.store() });
    expect((await next.meta()).version).toBe("2.4.0");
    expect(await tv.store().getState("hello")).toMatchObject({ active: "2.4.0", bad: [] });
  });

  it("a changed lazy part is found before any script runs: at the download, and at a launch from the store", async () => {
    const setup = releaseSetup(undefined, dist);
    const tv = fakeTv();
    setup.publish("2.0.0");
    const { lazy } = filesOf(setup, "2.0.0");
    setup.tamper(`files/${lazy}.js`, (t) => t.replace("2.0.0", "6.6.6"));
    const app = launch(setup, { store: tv.store() });
    expect(await app.updates.check()).toMatchObject({ state: "error", error: { code: "BAD_FILE" } });
    setup.tamper(`files/${lazy}.js`, (t) => t.replace("6.6.6", "2.0.0"));
    expect(await app.updates.check()).toEqual({ state: "ready", version: "2.0.0" });

    const good = (await tv.store().getFile(lazy))!;
    await tv.store().putFile(
      lazy,
      good.map((b) => b ^ 1),
    );
    ran = [];
    const damaged = launch(setup, { store: tv.store() });
    expect((await damaged.meta()).version).toBe("1.0.0");
    expect(damaged.updates.status()).toMatchObject({ state: "error", error: { code: "BAD_FILE" } });
    expect(ran).toHaveLength(3);
  });

  it("a script the store does not give is not the version's fault", async () => {
    const setup = releaseSetup(undefined, dist);
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, { store: tv.store() }).updates.check();
    const { lazy } = filesOf(setup, "2.0.0");
    const store = tv.store();
    const getFile = async (sha256: string) => {
      if (sha256 === lazy) throw new Error("no answer");
      return store.getFile(sha256);
    };
    const app = launch(setup, { store: { ...store, getFile } });
    expect((await app.meta()).version).toBe("1.0.0");
    expect(app.updates.launch()!.rolledBack).toMatchObject({ reason: "store-failed" });
    expect((await launch(setup, { store: tv.store() }).meta()).version).toBe("2.0.0");
  });

  it("a download cut after some of the scripts goes on at the next check, and the running version stays", async () => {
    const setup = releaseSetup(undefined, dist);
    const tv = fakeTv();
    setup.publish("2.0.0");
    await launch(setup, { store: tv.store() }).updates.check();
    setup.publish("3.0.0");
    const files = filesOf(setup, "3.0.0");
    const cut = launch(setup, {
      store: tv.store(),
      read: async (url) => {
        if (url.includes(files.lazy)) throw new Error("cut");
        return setup.read(url);
      },
    });
    expect((await cut.meta()).version).toBe("2.0.0");
    expect(await cut.updates.check()).toMatchObject({ state: "error", error: { code: "DOWNLOAD_FAILED" } });
    await cut.updates.markReady();
    const had = await tv.store().files();
    setup.reads.length = 0;
    const next = launch(setup, { store: tv.store() });
    expect((await next.meta()).version).toBe("2.0.0");
    expect(await next.updates.check()).toEqual({ state: "ready", version: "3.0.0" });
    expect(fetched(setup)).toContain(files.lazy);
    expect(fetched(setup).filter((sha) => had.includes(sha))).toEqual([]);
    expect((await launch(setup, { store: tv.store() }).meta()).version).toBe("3.0.0");
  });

  it("downloads the files by the names in the manifest, and none again that it has under another name", async () => {
    const tv = fakeTv();
    const byHash = releaseSetup(undefined, dist);
    byHash.publish("2.0.0");
    expect(await launch(byHash, { store: tv.store() }).updates.check()).toEqual({ state: "ready", version: "2.0.0" });
    const setup = releaseSetup(byHash.key, dist, undefined, "static", true);
    const over = () => ({ store: tv.store(), filesDir: "static" });
    // A built-in copy with such names runs too.
    expect((await launch(setup, { ...over(), store: fakeTv().store() }).meta()).version).toBe("1.0.0");
    setup.publish("3.0.0");
    setup.reads.length = 0;
    const next = launch(setup, over());
    expect((await next.meta()).version).toBe("2.0.0");
    expect(await next.updates.check()).toEqual({ state: "ready", version: "3.0.0" });
    const got = setup.reads.filter((u) => u.startsWith(setup.cdnUrl + "static/")).map((u) => u.split("/static/")[1]);
    const names = (v: string) =>
      JSON.parse(readFileSync(join(setup.cdnDir, `versions/${v}.json`), "utf8")).files as Record<string, string>[];
    const had = JSON.parse(readFileSync(join(byHash.cdnDir, "versions/2.0.0.json"), "utf8")).files.map(
      (f: { sha256: string }) => f.sha256,
    );
    expect(got.sort()).toEqual(
      names("3.0.0")
        .flatMap((f) => (had.includes(f.sha256) ? [] : [f.name]))
        .sort(),
    );
    expect(got.some((n) => /^lazy-[\w-]{8}(-[0-9a-f]{8})?\.js$/.test(n))).toBe(true);
    expect(got.some((n) => n.startsWith("libs-"))).toBe(false);
    expect((await launch(setup, over()).meta()).version).toBe("3.0.0");
    expect((await page().lazyPart!()).lazy).toBe("lib 3.0.0");
  });

  it("works with another folder name, which verify checks too", async () => {
    const setup = releaseSetup(undefined, dist, undefined, "bundle");
    const tv = fakeTv();
    setup.publish("2.0.0");
    const over = () => ({ store: tv.store(), filesDir: "bundle" });
    expect(await launch(setup, over()).updates.check()).toEqual({ state: "ready", version: "2.0.0" });
    expect((await launch(setup, over()).meta()).version).toBe("2.0.0");
    const dir = tempDir();
    writeTree(dir, { "key.json": JSON.stringify({ keyId: setup.key.keyId, jwk: setup.key.publicKey }) });
    const verify = () =>
      main(
        [
          "verify",
          "--out",
          setup.cdnDir,
          "--channel",
          "production",
          "--files-dir",
          "bundle",
          "--public-key",
          join(dir, "key.json"),
        ],
        () => {},
        () => {},
      );
    expect(await verify()).toBe(0);
    setup.tamper(`bundle/${filesOf(setup, "2.0.0").lazy}.js`, (t) => t + " ");
    expect(await verify()).toBe(1);
  });
});
