import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { IDBFactory } from "fake-indexeddb";
import { buildRelease, generateKeys, publishChannel } from "@js-stack/hot-update/node";
import { indexedDbStore, type ModuleEnv, type PublicKeyJwk } from "@js-stack/hot-update";

/** A temp folder for one test. */
export function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "hot-update-test-"));
}

/** Writes files (path -> text or bytes) under `dir`. */
export function writeTree(dir: string, files: Record<string, string | Uint8Array>) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
}

/**
 * A built mini app as `vite build` with the micro preset leaves it, small: an ES module remote
 * entry that imports a chunk statically, a lazy chunk dynamically, a CSS file by `new URL(...,
 * import.meta.url)`, and a CSS file with a `url()` to an image. `version` changes every file.
 */
export function fakeDist(dir: string, version: string, options: { solid?: string; cycle?: boolean } = {}) {
  writeTree(dir, {
    "mf-manifest.json": JSON.stringify({
      id: "hello",
      name: "hello",
      metaData: {
        name: "hello",
        type: "app",
        buildInfo: { buildVersion: "1.0.0", buildName: "hello" },
        remoteEntry: { name: "remoteEntry.js", path: "", type: "module" },
        types: { path: "", name: "" },
        globalName: "hello",
        pluginVersion: "1.26.0",
        publicPath: "auto",
      },
      shared: [
        {
          id: "hello:solid-js",
          name: "solid-js",
          version: "2.0.5",
          singleton: true,
          requiredVersion: options.solid || "^2.0.0",
        },
      ],
      remotes: [],
      exposes: [{ id: "hello:entry", name: "entry", path: "./entry" }],
    }),
    "remoteEntry.js": [
      `import { part } from "./assets/part.js";`,
      `export const css = new URL("assets/style.css", import.meta.url).href;`,
      `export const here = import.meta.url;`,
      `export const version = ${JSON.stringify(version)};`,
      `export async function init() {}`,
      `export async function get(name) { const m = await import("./assets/lazy.js"); return () => ({ default: { meta: { name: "hello", version }, mount() {} }, part, lazy: m.default }); }`,
      `// import "./not-a-real-import.js" in a comment is not a link`,
    ].join("\n"),
    "assets/part.js": options.cycle
      ? `import "../remoteEntry.js"; export const part = "part ${version}";`
      : `export const part = "part ${version}";`,
    "assets/lazy.js": `export default "lazy ${version}";`,
    "assets/style.css": `.hello { background: url(./img.png); } /* ${version} */`,
    "assets/img.png": new Uint8Array([137, 80, 78, 71, version.length]),
    "index.html": "<!doctype html>",
    "mf-stats.json": "{}",
  });
}

/** One signing key, made once per test file. */
export function testKey(keyId = "test") {
  const { privateKey, publicKey } = generateKeys();
  return { keyId, privateKey, publicKey, publicKeys: { [keyId]: publicKey } as Record<string, PublicKeyJwk> };
}

/**
 * An app's release folders: `builtin` (1.0.0, in the "store package") and `cdn` with versions
 * built on demand. `read` serves both as the client would see them.
 */
export function releaseSetup(key = testKey()) {
  const root = tempDir();
  const builtinDir = join(root, "app/builtin/hello");
  const cdnDir = join(root, "cdn/hello");
  const src = join(root, "src");
  const reads: string[] = [];
  let offline = false;
  const built: Record<string, true> = {};
  const sign = { privateKey: key.privateKey, keyId: key.keyId };

  fakeDist(join(src, "1.0.0"), "1.0.0");
  buildRelease({ dir: join(src, "1.0.0"), out: builtinDir, version: "1.0.0", channel: "builtin", ...sign });

  const setup = {
    key,
    builtinUrl: "https://app.test/builtin/hello/",
    cdnUrl: "https://cdn.test/hello/",
    cdnDir,
    reads,
    /** Builds `version` into the CDN folder (once) and publishes it on `channel`. */
    publish(
      version: string,
      channel = "production",
      opts: { rollout?: number; killSwitch?: boolean; minShell?: string; solid?: string } = {},
    ) {
      if (!built[version]) {
        fakeDist(join(src, version), version, { solid: opts.solid });
        buildRelease({ dir: join(src, version), out: cdnDir, version, minShell: opts.minShell });
        built[version] = true;
      }
      return publishChannel({
        out: cdnDir,
        channel,
        version,
        rollout: opts.rollout,
        killSwitch: opts.killSwitch,
        ...sign,
      });
    },
    setOffline(v: boolean) {
      offline = v;
    },
    /** The `read` option: the two "servers" from the folders. */
    async read(url: string): Promise<Uint8Array> {
      reads.push(url);
      let path: string | undefined;
      if (url.startsWith(setup.builtinUrl)) path = join(builtinDir, url.slice(setup.builtinUrl.length));
      else if (url.startsWith(setup.cdnUrl)) {
        if (offline) throw new Error("offline");
        path = join(cdnDir, url.slice(setup.cdnUrl.length));
      }
      if (!path) throw new Error(`unknown URL ${url}`);
      return new Uint8Array(readFileSync(path));
    },
    /** Rewrites a CDN file (to tamper with it). */
    tamper(rel: string, change: (text: string) => string) {
      const p = join(cdnDir, rel);
      writeFileSync(p, change(readFileSync(p, "utf8")));
    },
  };
  return setup;
}

/** A fresh fake IndexedDB: one "TV". `store()` opens it again, as a new launch does. */
export function fakeTv() {
  const factory = new IDBFactory();
  return { store: () => indexedDbStore({ indexedDB: factory }) };
}

/**
 * A module env that records what would become `blob:` URLs and "imports" the remote entry by
 * returning a federation container whose `./entry` reports the version and the rewritten text.
 */
export function fakeModules() {
  const made: { url: string; text: string; type: string }[] = [];
  const env: ModuleEnv = {
    createUrl(data, type) {
      const url = `blob:test/${made.length}`;
      made.push({ url, type, text: typeof data === "string" ? data : new TextDecoder().decode(data) });
      return url;
    },
    async importModule(url) {
      const entry = made.find((m) => m.url === url)!;
      const version = /export const version = "([^"]+)"/.exec(entry.text)![1];
      return {
        init: async () => undefined,
        get: async () => () => ({ default: { meta: { name: "hello", version }, mount: () => undefined } }),
        __text: entry.text,
      };
    },
    global: {},
  };
  return { env, made };
}

/** Waits until `ok()` holds (polling), for background work. */
export async function until(ok: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
}
