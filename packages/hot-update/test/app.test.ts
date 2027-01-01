import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { APP_MANIFEST_FORMAT, verifyAppManifest, webCrypto, type AppChannelRelease } from "@js-stack/hot-update";
import { buildAppRelease, main, publicKeyOf, publishChannel, signPayload } from "@js-stack/hot-update/node";
import {
  compareVersions,
  createAppUpdate,
  decideAppUpdate,
  type AppUpdateStatus,
  type NativeBridge,
  type NativeState,
} from "@js-stack/hot-update/tauri";
import { oldFetch, tempDir, testKey, until, writeTree } from "./fixtures";

const key = testKey("k1");
const crypto = webCrypto()!;
const APP = "dev.example.news";

describe("compareVersions", () => {
  it("compares as semver, with tags' v, pre-releases and build metadata", () => {
    expect(compareVersions("1.4.2", "1.4.10")).toBeLessThan(0);
    expect(compareVersions("v2.0.0", "1.99.99")).toBeGreaterThan(0);
    expect(compareVersions("1.4.0", "1.4")).toBe(0);
    expect(compareVersions("1.4.0-beta.1", "1.4.0")).toBeLessThan(0);
    expect(compareVersions("1.4.0-beta.2", "1.4.0-beta.10")).toBeLessThan(0);
    expect(compareVersions("1.4.0-beta", "1.4.0-alpha")).toBeGreaterThan(0);
    expect(compareVersions("1.4.0+abc", "1.4.0")).toBe(0);
  });
});

function release(over: Partial<AppChannelRelease> = {}): AppChannelRelease {
  return {
    kind: "app",
    app: APP,
    version: "1.2.0",
    builtAt: "2026-12-01T00:00:00.000Z",
    entry: "index.html",
    files: [{ path: "index.html", sha256: "a".repeat(64), size: 3, type: "text/html" }],
    channel: "production",
    seq: 10,
    rollout: 100,
    killSwitch: false,
    ...over,
  };
}

function nativeState(over: Partial<NativeState> = {}): NativeState {
  return {
    app: APP,
    native: "1.0.0",
    active: null,
    trial: false,
    previous: null,
    pending: null,
    bad: [],
    stored: [],
    ...over,
  };
}

describe("decideAppUpdate", () => {
  it("downloads a newer bundle, applies a stored one, and does nothing when it runs", () => {
    expect(decideAppUpdate(release(), nativeState(), "d")).toEqual({ action: "download", version: "1.2.0" });
    expect(decideAppUpdate(release(), nativeState({ stored: ["1.2.0"] }), "d").action).toBe("apply");
    expect(decideAppUpdate(release(), nativeState({ active: "1.2.0", stored: ["1.2.0"] }), "d").action).toBe(
      "up-to-date",
    );
  });

  it("follows the channel back to an older tag, but never below the built-in bundle", () => {
    const older = release({ version: "1.1.0" });
    expect(decideAppUpdate(older, nativeState({ active: "1.2.0", stored: ["1.1.0", "1.2.0"] }), "d")).toEqual({
      action: "apply",
      version: "1.1.0",
    });
    expect(decideAppUpdate(release({ version: "1.0.0" }), nativeState({ active: "1.2.0" }), "d")).toEqual({
      action: "builtin",
      version: "1.0.0",
    });
    expect(decideAppUpdate(release({ version: "0.9.0" }), nativeState(), "d")).toEqual({
      action: "up-to-date",
      version: "1.0.0",
    });
  });

  it("never applies a bundle that needs a newer native app, failed here, or is outside the rollout", () => {
    expect(decideAppUpdate(release({ minShell: "1.1.0" }), nativeState(), "d")).toEqual({
      action: "needs-store-update",
      version: "1.2.0",
      minShell: "1.1.0",
    });
    expect(decideAppUpdate(release(), nativeState({ bad: ["1.2.0"] }), "d").action).toBe("rejected");
    expect(decideAppUpdate(release({ rollout: 0 }), nativeState(), "d").action).toBe("not-in-rollout");
    expect(decideAppUpdate(release({ killSwitch: true }), nativeState({ active: "1.2.0" }), "d").action).toBe("kill");
  });
});

describe("verifyAppManifest", () => {
  const signed = (r: AppChannelRelease) =>
    JSON.stringify(signPayload(JSON.stringify(r), key.privateKey, key.keyId, APP_MANIFEST_FORMAT));
  const opts = { publicKeys: key.publicKeys, crypto, app: APP, channel: "production" };
  const fails = async (text: string, code: string, message: RegExp) => {
    const e = await verifyAppManifest(text, opts).catch((x) => x);
    expect(e.code).toBe(code);
    expect(e.message).toMatch(message);
  };

  it("returns the bundle of a manifest signed with a trusted key", async () => {
    expect((await verifyAppManifest(signed(release()), opts)).version).toBe("1.2.0");
  });

  it("refuses a mini app manifest, another app, a changed payload and unsafe paths", async () => {
    await fails(
      JSON.stringify(signPayload(JSON.stringify(release()), key.privateKey, key.keyId)),
      "BAD_MANIFEST",
      /has format "js-stack-hot-update\/1"; this client reads "js-stack-hot-update\/app\/1"/,
    );
    await fails(signed(release({ app: "other" })), "BAD_MANIFEST", /is for app "other"/);
    const s = JSON.parse(signed(release()));
    s.payload = s.payload.replace('"1.2.0"', '"9.9.9"');
    await fails(JSON.stringify(s), "BAD_SIGNATURE", /does not match/);
    const f = release().files[0];
    await fails(signed(release({ files: [f, { ...f, path: "../x" }] })), "BAD_MANIFEST", /the path "..\/x"/);
    await fails(signed(release({ files: [f, { ...f, path: "a//b" }] })), "BAD_MANIFEST", /the path "a\/\/b"/);
    await fails(signed(release({ version: "1/2" })), "BAD_MANIFEST", /the version "1\/2"/);
    await fails(signed(release({ entry: "main.html" })), "BAD_MANIFEST", /entry "main.html" is not one of its files/);
  });
});

describe("buildAppRelease", () => {
  it("writes the release folder, signs a channel, and points it back at an older version", async () => {
    const dist = tempDir();
    const out = tempDir();
    writeTree(dist, {
      "index.html": "<!doctype html><script type=module src=/assets/a.js></script>",
      "assets/a.js": "console.log(1)",
      "assets/a.js.map": "{}",
      ".DS_Store": "x",
    });
    const one = buildAppRelease({ dir: dist, out, version: "1.1.0", app: APP, minShell: "1.0.0" });
    expect(one.release.files.map((f) => f.path)).toEqual(["assets/a.js", "index.html"]);
    expect(one.release).toMatchObject({ kind: "app", entry: "index.html", minShell: "1.0.0" });
    writeTree(dist, { "assets/a.js": "console.log(2)" });
    const two = buildAppRelease({
      dir: dist,
      out,
      version: "1.2.0",
      app: APP,
      channel: "production",
      privateKey: key.privateKey,
      keyId: "k1",
    });
    expect(two.written).toHaveLength(1); // index.html is the same file
    const opts = { publicKeys: key.publicKeys, crypto, app: APP, channel: "production" };
    const text = () => readFileSync(join(out, "production.json"), "utf8");
    const latest = await verifyAppManifest(text(), opts);
    expect(latest.version).toBe("1.2.0");
    // A rollback: the channel signed again for 1.1.0, with a higher seq.
    publishChannel({ out, channel: "production", version: "1.1.0", privateKey: key.privateKey, keyId: "k1" });
    const back = await verifyAppManifest(text(), opts);
    expect(back.version).toBe("1.1.0");
    expect(back.seq).toBeGreaterThan(latest.seq);
    // The CLI checks it with the public key file.
    const pub = join(out, "k1.public.json");
    writeFileSync(pub, JSON.stringify({ keyId: "k1", jwk: key.publicKey }));
    const lines: string[] = [];
    expect(
      await main(["verify", "--out", out, "--channel", "production", "--public-key", pub], (l) => lines.push(l)),
    ).toBe(0);
    expect(lines.join("\n")).toMatch(/production.json OK: dev.example.news 1.1.0/);
    expect(publicKeyOf(key.privateKey)).toEqual(key.publicKey);
  });
});

// --- The client against a fake native side and a fake CDN ---------------------------------------

/** A release folder in memory, a fake native side that keeps bundles like the plugin does. */
async function setup(options: { version?: string; minShell?: string; native?: Partial<NativeState> } = {}) {
  const dist = tempDir();
  const out = tempDir();
  const version = options.version || "1.2.0";
  writeTree(dist, { "index.html": `<p>${version}</p>`, "assets/app.js": `export const v = "${version}";` });
  buildAppRelease({
    dir: dist,
    out,
    version,
    app: APP,
    minShell: options.minShell,
    channel: "production",
    privateKey: key.privateKey,
    keyId: "k1",
  });
  const fetched: string[] = [];
  const read = async (url: string) => {
    fetched.push(url);
    const path = url.split("?")[0].replace("https://cdn.test/updates/", "");
    return new Uint8Array(readFileSync(join(out, path)));
  };
  const native = fakeNative(nativeState(options.native));
  return { out, read, fetched, native };
}

function fakeNative(initial: NativeState) {
  const state = { ...initial };
  const staged: Record<string, Record<string, Uint8Array>> = {};
  const calls: string[] = [];
  const bridge: NativeBridge = {
    async state() {
      return { ...state, stored: state.stored.slice(), bad: state.bad.slice() };
    },
    async stage(version, path, bytes) {
      (staged[version] = staged[version] || {})[path] = bytes;
    },
    async commit(version, entry) {
      calls.push(`commit ${version}`);
      if (!staged[version] || !staged[version][entry]) throw new Error("no entry");
      state.stored.push(version);
    },
    async discard(version) {
      calls.push(`discard ${version}`);
      delete staged[version];
    },
    async apply(version, now) {
      calls.push(`apply ${version} ${now ? "now" : "next"}`);
      if (now) {
        if (!state.trial) state.previous = state.active;
        state.active = version;
        state.trial = version !== null;
      } else state.pending = version;
    },
    async ready() {
      calls.push("ready");
      state.trial = false;
    },
  };
  return { bridge, state, staged, calls };
}

function memoryStorage() {
  const map: Record<string, string> = {};
  return { getItem: (k: string) => (k in map ? map[k] : null), setItem: (k: string, v: string) => void (map[k] = v) };
}

const common = (t: Awaited<ReturnType<typeof setup>>, statuses: AppUpdateStatus[] = []) => ({
  url: "https://cdn.test/updates",
  publicKeys: key.publicKeys,
  crypto,
  read: t.read,
  native: t.native.bridge,
  storage: memoryStorage(),
  deviceId: "device-1",
  onStatus: (s: AppUpdateStatus) => statuses.push(s),
});

describe("createAppUpdate", () => {
  it("at launch, waits for a new bundle, stores it verified and reloads on it before the app starts", async () => {
    const t = await setup();
    let reloads = 0;
    const statuses: AppUpdateStatus[] = [];
    const updates = createAppUpdate({ ...common(t, statuses), reload: () => reloads++ });
    const booted = updates.boot();
    await until(() => reloads > 0);
    expect(reloads).toBe(1);
    expect(t.native.calls).toEqual(["commit 1.2.0", "apply 1.2.0 now"]);
    expect(Object.keys(t.native.staged["1.2.0"]).sort()).toEqual(["assets/app.js", "index.html"]);
    expect(statuses.map((s) => s.state)).toContain("downloading");
    expect(updates.status()).toEqual({ state: "applying", version: "1.2.0" });
    // The page reloads: boot() never resolves, so the old app never starts.
    expect(await Promise.race([booted.then(() => "resolved"), Promise.resolve("pending")])).toBe("pending");
  });

  it("boots the stored bundle at once when the check is slower than bootTimeout, and keeps the new one for the next launch", async () => {
    const t = await setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow = async (url: string) => {
      await gate;
      return t.read(url);
    };
    let reloads = 0;
    const updates = createAppUpdate({ ...common(t), read: slow, bootTimeout: 20, reload: () => reloads++ });
    const launch = await updates.boot();
    expect(launch).toMatchObject({ version: "1.0.0", source: "builtin" });
    release();
    for (let i = 0; i < 200 && updates.status().state !== "ready"; i++) await new Promise((r) => setTimeout(r, 10));
    expect(reloads).toBe(0);
    expect(t.native.calls).toEqual(["commit 1.2.0", "apply 1.2.0 next"]);
    expect(updates.status()).toEqual({ state: "ready", version: "1.2.0" });
    expect(await updates.applyNow()).toBe(true);
    expect(reloads).toBe(1);
  });

  it("starts at checkTimeout when the manifest is late, but waits for the download of one that came in time", async () => {
    const t = await setup();
    // The manifest takes 80 ms: past checkTimeout (20), well within bootTimeout (5000).
    const lateManifest = async (url: string) => {
      if (url.endsWith(".json")) await new Promise((r) => setTimeout(r, 80));
      return t.read(url);
    };
    const started = Date.now();
    const late = createAppUpdate({
      ...common(t),
      read: lateManifest,
      checkTimeout: 20,
      bootTimeout: 5000,
      reload: () => undefined,
    });
    expect(await late.boot()).toMatchObject({ version: "1.0.0", source: "builtin" });
    expect(Date.now() - started).toBeLessThan(70);
    await new Promise((r) => setTimeout(r, 150));
    expect(late.status()).toEqual({ state: "ready", version: "1.2.0" });

    // The manifest in time, the files slow: the launch waits for them and runs the new bundle.
    const u = await setup();
    const slowFiles = async (url: string) => {
      if (url.includes("/files/")) await new Promise((r) => setTimeout(r, 60));
      return u.read(url);
    };
    const waits = createAppUpdate({
      ...common(u),
      read: slowFiles,
      checkTimeout: 20,
      bootTimeout: 5000,
      reload: () => undefined,
    });
    void waits.boot();
    await new Promise((r) => setTimeout(r, 300));
    expect(waits.status()).toEqual({ state: "applying", version: "1.2.0" });
  });

  it("refuses a file that does not match its SHA-256 and drops the staged bundle", async () => {
    const t = await setup();
    const tampered = async (url: string) => {
      const bytes = await t.read(url);
      if (url.includes("/files/") && url.endsWith(".js")) bytes[0] ^= 1;
      return bytes;
    };
    let reloads = 0;
    const updates = createAppUpdate({ ...common(t), read: tampered, reload: () => reloads++ });
    await updates.boot();
    const s = updates.status();
    expect(s.state).toBe("error");
    expect(s.state === "error" && s.error.code).toBe("BAD_FILE");
    expect(t.native.calls).toContain("discard 1.2.0");
    expect(t.native.calls).not.toContain("commit 1.2.0");
    expect(reloads).toBe(0);
  });

  it("asks past the cache for a file whose cached copy is damaged, and for the channel", async () => {
    const t = await setup();
    try {
      let damage = true;
      const cdn = oldFetch(async (url) => {
        const bytes = await t.read(url);
        if (damage && url.split("?")[0].endsWith(".js")) bytes[0] ^= 1;
        return bytes;
      });
      vi.stubGlobal("fetch", cdn.fetch);
      vi.stubGlobal("Request", cdn.Request);
      const open = () => createAppUpdate({ ...common(t), read: undefined, reload: () => undefined });
      const first = open();
      await first.boot();
      expect(first.status()).toMatchObject({ state: "error", error: { code: "BAD_FILE" } });
      damage = false;
      cdn.asked.length = 0;
      await open().check();
      expect(t.native.calls).toContain("commit 1.2.0");
      expect(cdn.asked.filter((u) => u.includes(".js?fresh="))).toHaveLength(1);
      expect(cdn.asked.filter((u) => u.includes("production.json?fresh="))).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("drops a bundle with a changed file only once the files on their way are in: none is left", async () => {
    const t = await setup();
    const read = async (url: string) => {
      const bytes = await t.read(url);
      if (url.endsWith(".js")) bytes[0] ^= 1;
      else if (url.includes("/files/")) await new Promise((r) => setTimeout(r, 40));
      return bytes;
    };
    const updates = createAppUpdate({ ...common(t), read, reload: () => undefined });
    await updates.boot();
    expect(updates.status()).toMatchObject({ state: "error", error: { code: "BAD_FILE" } });
    await new Promise((r) => setTimeout(r, 80));
    // The changed one twice: the second time past any cache.
    expect(t.fetched.filter((u) => u.includes("/files/"))).toHaveLength(3);
    expect(t.native.calls).toEqual(["discard 1.2.0"]);
    expect(t.native.staged).toEqual({});
  });

  it("does not take a bundle that needs a newer native app", async () => {
    const t = await setup({ minShell: "2.0.0" });
    const updates = createAppUpdate({ ...common(t), reload: () => undefined });
    await updates.boot();
    expect(updates.status()).toEqual({ state: "needs-store-update", version: "1.2.0", minShell: "2.0.0" });
    expect(t.native.calls).toEqual([]);
  });

  it("checks bundles against the app id given in place of the native identifier", async () => {
    const t = await setup();
    t.native.state.app = "dev.example.desktop";
    const refused = createAppUpdate({ ...common(t), reload: () => undefined });
    await refused.boot();
    expect(refused.status()).toMatchObject({ state: "error", error: { code: "BAD_MANIFEST" } });
    let reloads = 0;
    const taken = createAppUpdate({ ...common(t), app: APP, reload: () => reloads++ });
    void taken.boot();
    await new Promise((r) => setTimeout(r, 50));
    expect(reloads).toBe(1);
  });

  it("goes back to the built-in bundle when the channel points at it or the kill switch is on", async () => {
    const t = await setup({ version: "1.0.0", native: { active: "1.2.0", stored: ["1.2.0"] } });
    let reloads = 0;
    const updates = createAppUpdate({ ...common(t), reload: () => reloads++ });
    const launch = updates.boot();
    await new Promise((r) => setTimeout(r, 50));
    expect(t.native.calls).toEqual(["apply null now"]);
    expect(reloads).toBe(1);
    void launch;
  });

  it("refuses a manifest older than one seen before (a replayed one)", async () => {
    const t = await setup();
    const storage = memoryStorage();
    storage.setItem(`js-stack-hot-update:${APP}:production:seq`, String(Date.now() + 100000));
    const updates = createAppUpdate({ ...common(t), storage, reload: () => undefined });
    await updates.boot();
    const s = updates.status();
    expect(s.state === "error" && s.error.code).toBe("STALE");
  });

  it("reports a rollback the native side made, and markReady ends the trial", async () => {
    const t = await setup({
      native: { active: "1.1.0", stored: ["1.1.0"], rolledBack: { from: "1.2.0", to: "1.1.0", reason: "not-ready" } },
    });
    t.native.state.bad = ["1.2.0"];
    const updates = createAppUpdate({ ...common(t), reload: () => undefined });
    const launch = await updates.boot();
    expect(launch).toMatchObject({
      version: "1.1.0",
      source: "stored",
      rolledBack: { from: "1.2.0", reason: "not-ready" },
    });
    expect(updates.status()).toEqual({ state: "rejected", version: "1.2.0" });
    await updates.markReady();
    expect(t.native.calls).toEqual(["ready"]);
  });
});
