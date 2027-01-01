import { createHash, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInstance } from "@module-federation/runtime";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createMicroHost } from "@js-stack/micro";
import { createHotUpdate } from "@js-stack/hot-update";
import { jsCrypto, verifyP256 } from "@js-stack/hot-update/js-crypto";
import { buildAppRelease } from "@js-stack/hot-update/node";
import { createAppUpdate, type NativeBridge } from "@js-stack/hot-update/tauri";
import { fakeModules, fakeTv, releaseSetup, tempDir, testKey, until, writeTree } from "./fixtures";

/*
 * An engine without BigInt (Chrome 53): it is gone before any module here is imported, so this file
 * also fails when `./js-crypto` needs it to be read. It has no crypto.subtle to use either: only `jsCrypto` is given.
 */
const { real } = vi.hoisted(() => {
  const g = globalThis as { BigInt?: BigIntConstructor };
  const real = g.BigInt;
  delete g.BigInt;
  return { real };
});
afterAll(() => {
  (globalThis as { BigInt?: BigIntConstructor }).BigInt = real;
});

const key = testKey("k1");
const signRaw = (data: Uint8Array) =>
  new Uint8Array(sign("sha256", data, { key: key.privateKey, dsaEncoding: "ieee-p1363" }));

describe("jsCrypto on an engine without BigInt", () => {
  it("hashes, takes a good signature and refuses every other", async () => {
    expect(typeof BigInt).toBe("undefined");
    const data = new Uint8Array([1, 2, 3]);
    expect(await jsCrypto.sha256(data)).toBe(createHash("sha256").update(data).digest("hex"));
    expect(await jsCrypto.verify(key.publicKey, signRaw(data), data)).toBe(true);
    expect(verifyP256(key.publicKey, signRaw(data), new Uint8Array([1, 2, 4]))).toBe(false);
    for (const signature of [new Uint8Array(64), new Uint8Array(1)])
      expect(await jsCrypto.verify(key.publicKey, signature, data)).toBe(false);
  });

  it("createAppUpdate: a new bundle is verified, stored and applied", async () => {
    const dist = tempDir();
    const out = tempDir();
    writeTree(dist, { "index.html": "<p>1.1.0</p>" });
    const app = "dev.example.news";
    buildAppRelease({
      dir: dist,
      out,
      version: "1.1.0",
      app,
      channel: "production",
      privateKey: key.privateKey,
      keyId: "k1",
    });
    const reads: string[] = [];
    const calls: string[] = [];
    const call = (name: string) => async () => void calls.push(name);
    const native: NativeBridge = {
      state: async () => ({
        app,
        native: "1.0.0",
        active: null,
        trial: false,
        previous: null,
        pending: null,
        bad: [],
        stored: [],
      }),
      stage: call("stage"),
      commit: call("commit"),
      discard: call("discard"),
      apply: call("apply"),
      ready: call("ready"),
    };
    const updates = createAppUpdate({
      url: "https://cdn.test/",
      publicKeys: key.publicKeys,
      crypto: jsCrypto,
      read: async (url) => {
        reads.push(url);
        return new Uint8Array(readFileSync(join(out, url.replace("https://cdn.test/", ""))));
      },
      native,
      deviceId: "d",
      storage: { getItem: () => null, setItem: () => undefined },
      reload: () => calls.push("reload"),
    });
    // It reloads on the new bundle: this page's boot() never ends.
    void updates.boot();
    await until(() => calls.includes("reload"));
    expect(updates.status()).toEqual({ state: "applying", version: "1.1.0" });
    expect(reads).toHaveLength(2);
    expect(calls).toEqual(["stage", "commit", "apply", "reload"]);
  });

  it("createHotUpdate: an update is taken and runs, and a changed file or signature is refused", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    let n = 0;
    const launch = (read = setup.read, device = tv) => {
      const updates = createHotUpdate({
        app: "hello",
        url: setup.cdnUrl,
        builtin: setup.builtinUrl,
        publicKeys: setup.key.publicKeys,
        crypto: jsCrypto,
        shellVersion: "1.0.0",
        deviceId: "tv-1",
        readyTimeout: 0,
        checkOnStart: false,
        store: device.store(),
        read,
        moduleEnv: fakeModules().env,
      });
      const host = createMicroHost({
        federation: createInstance({ name: `no-bigint-${++n}`, remotes: [], shared: {} }),
        apps: [{ name: "hello", manifest: "hot-update:hello" }],
        plugins: [updates.plugin],
      });
      return { updates, version: async () => (await host.load("hello")).meta!.version };
    };
    const first = launch();
    expect(await first.version()).toBe("1.0.0");
    expect(await first.updates.check()).toEqual({ state: "ready", version: "2.0.0" });
    expect(await launch().version()).toBe("2.0.0");
    setup.publish("2.1.0");
    setup.tamper("production.json", (t) => t.replace("2.1.0", "2.1.1"));
    expect(await launch().updates.check()).toMatchObject({ state: "error", error: { code: "BAD_SIGNATURE" } });
    const changed = async (url: string) => {
      const bytes = await setup.read(url);
      return url.endsWith(".css") ? bytes.map((b) => b ^ 1) : bytes;
    };
    await expect(launch(changed, fakeTv()).version()).rejects.toThrow(/does not match its SHA-256/);
  });
});
