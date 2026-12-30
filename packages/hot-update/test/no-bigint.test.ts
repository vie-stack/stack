import { createHash, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInstance } from "@module-federation/runtime";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createMicroHost } from "@js-stack/micro";
import { createHotUpdate, webCrypto } from "@js-stack/hot-update";
import { jsCrypto, verifyP256 } from "@js-stack/hot-update/js-crypto";
import { buildAppRelease } from "@js-stack/hot-update/node";
import { createAppUpdate, type NativeBridge } from "@js-stack/hot-update/tauri";
import { fakeModules, fakeTv, releaseSetup, tempDir, testKey, writeTree } from "./fixtures";

/*
 * An engine without BigInt (Chrome 53): it is gone before any module here is imported, so this file
 * also fails when `./js-crypto` needs it to be read.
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
  it("is imported, hashes, and never answers for a signature it cannot check", async () => {
    expect(typeof BigInt).toBe("undefined");
    const data = new Uint8Array([1, 2, 3]);
    expect(await jsCrypto.sha256(data)).toBe(createHash("sha256").update(data).digest("hex"));
    // A good signature, a wrong one, one of a wrong shape: neither true nor a plain false.
    for (const signature of [signRaw(data), new Uint8Array(64), new Uint8Array(1)]) {
      const e = await jsCrypto.verify(key.publicKey, signature, data).catch((x) => x);
      expect(e).toMatchObject({ name: "HotUpdateError", code: "NO_CRYPTO" });
      expect(e.message).toMatch(/this engine has no BigInt/);
    }
    expect(() => verifyP256(key.publicKey, signRaw(data), data)).toThrow(/no BigInt/);
    // crypto.subtle, where there is one, needs none of it.
    expect(await webCrypto()!.verify(key.publicKey, signRaw(data), data)).toBe(true);
  });

  it("createAppUpdate: the app starts on its current bundle, and nothing is downloaded or kept", async () => {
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
    expect(await updates.boot()).toMatchObject({ version: "1.0.0", source: "builtin" });
    expect(updates.status()).toMatchObject({ state: "error", error: { code: "NO_CRYPTO" } });
    expect(reads).toEqual(["https://cdn.test/production.json"]);
    expect(calls).toEqual([]);
  });

  it("createHotUpdate: the built-in copy runs, its files hashed, and no update is taken", async () => {
    const setup = releaseSetup();
    const tv = fakeTv();
    setup.publish("2.0.0");
    let n = 0;
    const launch = (read = setup.read) => {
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
        store: tv.store(),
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
    expect(await first.updates.check()).toMatchObject({ state: "error", error: { code: "NO_CRYPTO" } });
    expect(await launch().version()).toBe("1.0.0");
    // SHA-256 needs no BigInt: a file of the built-in copy that changed is still refused.
    const changed = async (url: string) => {
      const bytes = await setup.read(url);
      return url.endsWith(".css") ? bytes.map((b) => b ^ 1) : bytes;
    };
    await expect(launch(changed).version()).rejects.toThrow(/does not match its SHA-256/);
  });
});
