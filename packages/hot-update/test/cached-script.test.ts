import { Script } from "node:vm";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveObjectURL } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHotUpdate, type HotUpdateOptions } from "@js-stack/hot-update";
import { cachedScripts, type CachedScriptsOptions } from "@js-stack/hot-update/cached-script";
import { contentSecurityPolicy } from "@js-stack/hot-update/node";
import { fakeScriptDist, fakeStorage, fakeTv, releaseSetup, until } from "./fixtures";

/*
 * A page whose script tags run `blob:` URLs, and http(s) ones out of a stand-in of the HTTP cache (what `fetch`
 * got, by URL), after the engine's check of `integrity`.
 */

type Tag = Record<string, unknown> & { src: string; integrity: string; onload(): void; onerror(): void };

let setup: ReturnType<typeof releaseSetup>;
let tags: Tag[];
let cached: Map<string, Uint8Array>;
let control: string;
let sri: boolean;
/** What the script tag of an http(s) URL does: run, or nothing (a slow network). */
let slow: boolean;
/** `fetch` has no `cache` option, and takes what the HTTP cache has. */
let old: boolean;

beforeEach(() => {
  setup = releaseSetup(undefined, fakeScriptDist);
  setup.publish("2.0.0");
  tags = [];
  cached = new Map();
  control = "public, max-age=31536000, immutable";
  sri = true;
  slow = false;
  old = false;
  const page = {
    currentScript: null as unknown,
    createElement: () => (sri ? { integrity: "" } : {}),
    head: {
      async appendChild(tag: Tag) {
        tags.push(tag);
        const http = tag.src.startsWith("http");
        if (http && slow) return;
        const data = http ? cached.get(tag.src) : new Uint8Array(await resolveObjectURL(tag.src)!.arrayBuffer());
        const hash = data && "sha256-" + createHash("sha256").update(data).digest("base64");
        if (!data || (tag.integrity && tag.integrity !== hash)) return tag.onerror();
        page.currentScript = tag;
        try {
          new Script(new TextDecoder().decode(data)).runInThisContext();
        } catch {
          // A browser reports it on the page, and still fires `load`.
        }
        page.currentScript = null;
        tag.onload();
      },
    },
  };
  vi.stubGlobal("self", globalThis);
  vi.stubGlobal("document", page);
  vi.stubGlobal("location", { href: "file:///app/index.html" });
  vi.stubGlobal("localStorage", fakeStorage().storage);
  vi.stubGlobal("fetch", async (url: string, init: { integrity?: string } = {}) => {
    const data = (old && cached.get(url)) || (await setup.read(url).catch(() => undefined));
    if (!data) return new Response(null, { status: 404 });
    if (!/no-store/.test(control)) cached.set(url, data);
    const hash = "sha256-" + createHash("sha256").update(data).digest("base64");
    if (init.integrity && init.integrity !== hash) throw new TypeError("Failed to fetch");
    return new Response(data as BodyInit, { headers: control ? { "cache-control": control } : {} });
  });
});
afterEach(async () => {
  // What is put in the cache after a launch ends in its own test.
  await new Promise((r) => setTimeout(r, 20));
  vi.unstubAllGlobals();
});

const options = (over: Partial<CachedScriptsOptions> = {}) => ({
  url: setup.cdnUrl,
  timeout: 50,
  warmAfter: 0,
  ...over,
});

async function launch(tv: ReturnType<typeof fakeTv>, over: Partial<HotUpdateOptions> = {}) {
  tags = [];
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
    ...cachedScripts(options()),
    ...over,
  });
  const at = await updates.plugin.beforeLoadApp!({
    name: "hello",
    manifest: "hot-update:hello",
    expose: "./entry",
  });
  type Meta = { default: { meta: { version: string; title: string } } };
  const container = (await updates.plugin.loadEntry!({
    remoteInfo: { entry: (at as { manifest: string }).manifest },
  } as never)) as unknown as { get(name: string): Promise<() => Meta> };
  const { meta } = (await container.get("./entry"))().default;
  await updates.markReady();
  return { updates, meta, ran: tags.map((t) => t.src.split(":")[0]) };
}

/** The remote entry of a version, on the CDN. */
function entry(version: string) {
  const { files } = JSON.parse(readFileSync(join(setup.cdnDir, `versions/${version}.json`), "utf8"));
  const { sha256 } = files.find((f: { path: string }) => f.path === "remoteEntry.js");
  return { sha256, url: `${setup.cdnUrl}files/${sha256}.js` };
}

/** A TV that downloaded 2.0.0 through `cachedScripts`. */
async function downloaded() {
  const tv = fakeTv();
  const first = await launch(tv);
  expect(first.meta.version).toBe("1.0.0");
  expect(await first.updates.check()).toEqual({ state: "ready", version: "2.0.0" });
  return tv;
}

describe("cachedScripts", () => {
  it("runs a downloaded version from its URL, out of the HTTP cache, with the signed hash as its integrity", async () => {
    const tv = await downloaded();
    setup.reads.length = 0;
    const { meta, ran } = await launch(tv);
    expect(meta.version).toBe("2.0.0");
    expect(ran).toEqual(["https"]);
    const { sha256, url } = entry("2.0.0");
    expect(tags[0]).toMatchObject({
      src: url,
      integrity: "sha256-" + Buffer.from(sha256, "hex").toString("base64"),
      crossOrigin: "anonymous",
      async: false,
    });
    // Its other files are the stored, verified ones.
    expect(await resolveObjectURL(meta.title)!.text()).toContain("2.0.0");
    expect(setup.reads.filter((u) => u.startsWith(setup.cdnUrl))).toEqual([]);
  });

  it("finds the script in the folder named by filesDir; with another name than createHotUpdate's the stored copy runs", async () => {
    setup = releaseSetup(undefined, fakeScriptDist, undefined, "bundle");
    setup.publish("2.0.0");
    const { sha256 } = entry("2.0.0");
    for (const [filesDir, ran] of [
      ["bundle", "https"],
      ["files", "blob"],
    ]) {
      const tv = fakeTv();
      const over = { filesDir: "bundle", ...cachedScripts(options({ filesDir, warmAfter: 1e6 })) };
      const first = await launch(tv, over);
      expect(await first.updates.check()).toEqual({ state: "ready", version: "2.0.0" });
      const second = await launch(tv, over);
      expect([second.meta.version, second.ran]).toEqual(["2.0.0", [ran]]);
      if (ran === "https") expect(tags[0].src).toBe(`${setup.cdnUrl}bundle/${sha256}.js`);
    }
    expect(() => cachedScripts(options({ filesDir: "../x" }))).toThrow(/is not a plain folder name/);
  });

  it("runs a file with a readable name from its URL; damaged bytes under it never run, and are asked for again", async () => {
    setup = releaseSetup(undefined, fakeScriptDist, undefined, undefined, true);
    setup.publish("2.0.0");
    const { files } = JSON.parse(readFileSync(join(setup.cdnDir, "versions/2.0.0.json"), "utf8"));
    const url = `${setup.cdnUrl}files/${files.find((f: { path: string }) => f.path === "remoteEntry.js").name}`;
    expect(url).toMatch(/\/remoteEntry-[0-9a-f]{8}\.js$/);
    const tv = await downloaded();
    expect((await launch(tv)).ran).toEqual(["https"]);
    expect(tags[0].src).toBe(url);

    localStorage.clear();
    cached.clear();
    const good = setup.read;
    const asked: string[] = [];
    setup.read = async (u) => {
      asked.push(u);
      return u === url ? new TextEncoder().encode("self.evil = 1;") : good(u);
    };
    const other = await downloaded();
    expect(asked.some((u) => u.startsWith(url + "?fresh"))).toBe(true);
    // Still damaged there: the stored copy runs, whatever the HTTP cache has.
    for (let n = 0; n < 2; n++) {
      expect((await launch(other)).ran).toEqual(["blob"]);
      await new Promise((r) => setTimeout(r, 20));
    }
    setup.read = good;
    expect((await launch(other)).ran).toEqual(["blob"]);
    await new Promise((r) => setTimeout(r, 20));
    expect((await launch(other)).ran).toEqual(["https"]);
    expect(globalThis).not.toHaveProperty("evil");
  });

  it("runs the stored copy when the HTTP cache has other bytes, nothing, or is slow, and asks for it again", async () => {
    const tv = await downloaded();
    const { url } = entry("2.0.0");
    const good = cached.get(url)!;
    for (const spoil of [
      () => cached.set(url, new TextEncoder().encode("self.hello = { init() {}, get() { self.evil = 1; } };")),
      () => cached.delete(url),
      () => (slow = true),
    ]) {
      spoil();
      const { meta, ran, updates } = await launch(tv);
      expect(meta.version).toBe("2.0.0");
      expect(ran).toEqual(["https", "blob"]);
      expect(updates.launch()!.rolledBack).toBeUndefined();
      expect(globalThis).not.toHaveProperty("evil");
      slow = false;
      await until(() => localStorage.length > 0 && cached.get(url)?.length === good.length);
      await until(() => JSON.parse(localStorage.getItem(localStorage.key(0)!)!).length > 0);
      expect((await launch(tv)).ran).toEqual(["https"]);
    }
  });

  it("puts a version that ran from the store, or the built-in one the CDN has too, in the cache for the next launch", async () => {
    const tv = fakeTv();
    setup.publish("1.0.0", "old");
    expect((await launch(tv)).ran).toEqual(["blob"]);
    await until(() => cached.has(entry("1.0.0").url) && localStorage.length > 0);
    const { meta, ran } = await launch(tv);
    expect([meta.version, ran]).toEqual(["1.0.0", ["https"]]);
  });

  it("runs the stored copy, and asks nothing more, when the server does not let the file be kept for long", async () => {
    for (control of ["", "no-store", "max-age=600", "no-cache, max-age=31536000"]) {
      localStorage.clear();
      const tv = await downloaded();
      setup.reads.length = 0;
      expect((await launch(tv)).ran).toEqual(["blob"]);
      await new Promise((r) => setTimeout(r, 20));
      expect(setup.reads.filter((u) => u === entry("2.0.0").url)).toEqual([]);
    }
  });

  it("runs the stored copy on an engine that does not check integrity, and one of an older build", async () => {
    const tv = await downloaded();
    sri = false;
    expect((await launch(tv)).ran).toEqual(["blob"]);
    sri = true;
    setup = releaseSetup(undefined, (dir, version) => fakeScriptDist(dir, version, { links: true }));
    setup.publish("2.0.0");
    const old = await launch(await downloaded());
    expect([old.meta.version, old.ran]).toEqual(["2.0.0", ["blob"]]);
  });

  it("does not run a script that threw a second time: the built-in copy runs in the same launch", async () => {
    setup = releaseSetup(undefined, (dir, version) =>
      fakeScriptDist(dir, version, { fault: version === "2.0.0" ? "run" : "" }),
    );
    setup.publish("2.0.0");
    const tv = await downloaded();
    const { meta, ran, updates } = await launch(tv);
    expect([meta.version, ran]).toEqual(["1.0.0", ["https", "blob"]]);
    expect(updates.launch()!.rolledBack).toEqual({ from: "2.0.0", to: null, reason: "load-failed" });
  });

  it("a damaged file in the HTTP cache: an engine that asks again uses it later, one that cannot runs the stored copy", async () => {
    for (old of [false, true]) {
      localStorage.clear();
      cached.clear();
      const tv = fakeTv();
      const { url } = entry("2.0.0");
      const damaged = new TextEncoder().encode("damaged");
      cached.set(url, damaged);
      const good = setup.read;
      if (!old) setup.read = async (u) => (u === url ? damaged : good(u));
      const first = await launch(tv);
      expect(await first.updates.check()).toEqual({ state: "ready", version: "2.0.0" });
      setup.read = good;
      const second = await launch(tv);
      expect([second.meta.version, second.ran]).toEqual(["2.0.0", ["blob"]]);
      await new Promise((r) => setTimeout(r, 20));
      expect((await launch(tv)).ran).toEqual([old ? "blob" : "https"]);
    }
  });

  it("works with no localStorage: the stored copy runs", async () => {
    vi.stubGlobal("localStorage", {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("denied");
      },
    });
    const tv = await downloaded();
    const { meta, ran } = await launch(tv);
    expect([meta.version, ran]).toEqual(["2.0.0", ["blob"]]);
  });

  it("the policy of the page allows the CDN's scripts only when asked", () => {
    const script = (csp: string) => csp.split("; ").find((d) => d.startsWith("script-src"));
    expect(script(contentSecurityPolicy("https://cdn.test/x"))).toBe("script-src 'self' blob:");
    expect(script(contentSecurityPolicy("https://cdn.test/x", undefined, true))).toBe(
      "script-src 'self' blob: https://cdn.test",
    );
  });
});
