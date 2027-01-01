import { describe, expect, it } from "vitest";
import { createHotUpdate, type HotUpdateOptions } from "@js-stack/hot-update";
import { goBackToBuiltin } from "@js-stack/hot-update/builtin";
import { fakeModules, fakeTv, releaseSetup } from "./fixtures";

type Setup = ReturnType<typeof releaseSetup>;

function launch(setup: Setup, tv: ReturnType<typeof fakeTv>, over: Partial<HotUpdateOptions> = {}) {
  const updates = createHotUpdate({
    app: "hello",
    url: setup.cdnUrl,
    builtin: setup.builtinUrl,
    publicKeys: setup.key.publicKeys,
    shellVersion: "1.0.0",
    deviceId: "tv-1",
    readyTimeout: 0,
    checkOnStart: false,
    store: tv.store(),
    read: setup.read,
    moduleEnv: fakeModules().env,
    ...over,
  });
  const load = () => updates.plugin.beforeLoadApp!({ name: "hello", manifest: "hot-update:hello", expose: "./entry" });
  return { updates, load };
}

/** A TV that keeps 2.0.0, ready, and runs it at the next launch. */
async function kept() {
  const setup = releaseSetup();
  const tv = fakeTv();
  setup.publish("2.0.0");
  await launch(setup, tv).updates.check();
  return { setup, tv };
}

describe("goBackToBuiltin", () => {
  it("before the mini app was loaded: the built-in version runs in this launch, and nothing is kept", async () => {
    const { setup, tv } = await kept();
    const app = launch(setup, tv);
    expect(await app.updates.start()).toMatchObject({ version: "2.0.0", source: "stored" });
    expect(await goBackToBuiltin(app.updates)).toBe(true);
    expect(app.updates.launch()).toEqual({ version: "1.0.0", source: "builtin" });
    await app.load();
    expect(app.updates.launch()).toEqual({ version: "1.0.0", source: "builtin" });
    expect(await tv.store().releases()).toEqual([]);
    expect(await tv.store().files()).toEqual([]);
    expect(await launch(setup, tv).updates.start()).toEqual({ version: "1.0.0", source: "builtin" });
    // The version is not a bad one: a later check may take it.
    expect(await app.updates.check()).toEqual({ state: "ready", version: "2.0.0" });
  });

  it("while a stored version runs: it goes on, and the built-in one runs from the next launch", async () => {
    const { setup, tv } = await kept();
    const app = launch(setup, tv);
    await app.load();
    expect(await goBackToBuiltin(app.updates)).toBe(false);
    expect(app.updates.launch()).toMatchObject({ version: "2.0.0", source: "stored" });
    // The mini app says it is ready after that: it is not kept for it.
    await app.updates.markReady();
    expect(await launch(setup, tv).updates.start()).toEqual({ version: "1.0.0", source: "builtin" });
  });

  it("waits for a running check, and drops what it stored", async () => {
    const { setup, tv } = await kept();
    setup.publish("3.0.0");
    const app = launch(setup, tv);
    const checked = app.updates.check();
    expect(await goBackToBuiltin(app.updates)).toBe(true);
    expect(await checked).toEqual({ state: "ready", version: "3.0.0" });
    expect(await tv.store().releases()).toEqual([]);
    expect(await launch(setup, tv).updates.start()).toEqual({ version: "1.0.0", source: "builtin" });
  });

  it("does nothing when the built-in version runs, and keeps the files of other mini apps", async () => {
    const { setup, tv } = await kept();
    const releases = await tv.store().releases();
    const { manifest } = (await tv.store().getRelease("hello", "2.0.0"))!;
    await tv.store().putRelease({ app: "other", version: "2.0.0", manifest });
    expect(await goBackToBuiltin(launch(setup, tv).updates)).toBe(true);
    expect(await goBackToBuiltin(launch(setup, tv).updates)).toBe(true);
    expect(releases).toHaveLength(1);
    expect(await tv.store().releases()).toEqual([{ app: "other", version: "2.0.0" }]);
    expect((await tv.store().files()).length).toBeGreaterThan(0);
  });
});
