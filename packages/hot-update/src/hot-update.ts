import type { HostShared, MicroPlugin } from "@js-stack/micro";
import { webCrypto, type HotCrypto } from "./crypto";
import { HotUpdateError } from "./errors";
import { browserEnv, createModules, type ModuleEnv, type ReleaseModules } from "./loader";
import { storedName, verifyManifest } from "./manifest";
import { filesFolder, freshUrl, ignoresCacheOption, readChecked, type ReadUrl } from "./signed";
import { inRollout } from "./rollout";
import {
  decideLaunch,
  isBuiltinNewer,
  initialState,
  needsStoreUpdate,
  type AppState,
  type RollbackReason,
  type StoreUpdateReason,
} from "./select";
import { indexedDbStore, type HotStore } from "./store";
import type { ChannelRelease, PublicKeyJwk } from "./types";

/** Options of {@link createHotUpdate}. */
export interface HotUpdateOptions {
  /** The mini app's federation name (as registered in the micro host). */
  app: string;
  /** URL of the mini app's release folder on the CDN (the CLI's `--out`): `<url><channel>.json`, `<url>files/...`. */
  url: string;
  /** The channel to follow. Default `"production"`. */
  channel?: string;
  /**
   * URL of the built-in release folder in the store package (relative to the page, or absolute):
   * `<builtin>builtin.json` and `<builtin>files/...`. It runs when no stored version can.
   */
  builtin: string;
  /**
   * The name of the folder the releases' files are in, on the CDN and in the built-in copy: the `--files-dir`
   * they were built with. One plain folder name. Default `"files"`.
   */
  filesDir?: string;
  /** The public keys releases may be signed with, by key id (several during a key rotation). */
  publicKeys: Record<string, PublicKeyJwk>;
  /** The shell's (store package's) version, compared with a release's `minShell`. */
  shellVersion: string;
  /**
   * The shared dependencies the shell provides, for the compat check of a new release. Pass
   * `() => host.shared()` of the micro host. Default: none (only `minShell` is checked).
   */
  shared?: Record<string, HostShared> | (() => Record<string, HostShared>);
  /** The id for staged rollouts. Default: a random id made once and stored. */
  deviceId?: string | (() => string | Promise<string>);
  /**
   * Milliseconds a stored version has, from launch, to call `markReady()`. If it does not, the
   * next launch rolls back. Default `30000`; `0` turns the timer off (failed starts still count).
   */
  readyTimeout?: number;
  /** Launches in a row without `markReady()` after which a stored version is rolled back. Default `2`. */
  maxFailedStarts?: number;
  /**
   * When to look for an update: `true` right after `start()`, a number of milliseconds after it,
   * `false` only when you call `check()`. Default `true`.
   */
  checkOnStart?: boolean | number;
  /** The crypto to verify with. Default: `crypto.subtle` when the engine has it. */
  crypto?: HotCrypto;
  /** Where versions are kept. Default {@link indexedDbStore}. */
  store?: HotStore;
  /**
   * Reads a URL's bytes. Default {@link readUrl}: `fetch`, or `XMLHttpRequest` for `file:` URLs. With `fresh`
   * the answer must come from the server, not from a cache (a file that was refused is asked for again so).
   */
  read?: ReadUrl;
  /** Hash every file again at each launch before it runs (catches a corrupted store). Default `true`. */
  verifyOnLaunch?: boolean;
  /** Reloads the app (for `applyNow()`). Default `location.reload()`. */
  reload?: () => void;
  /** Called with every status change. */
  onStatus?: (status: HotUpdateStatus) => void;
  /**
   * How a release runs from verified bytes. Default: ES modules, by `blob:` URLs and `import()`. Pass
   * `scriptRemotes()` of `@js-stack/hot-update/script` for mini apps built as plain scripts.
   */
  moduleEnv?: ModuleEnv;
}

/** What runs in this launch. */
export interface Launch {
  /** The version running. */
  version: string;
  /** `"builtin"`: the copy in the store package; `"stored"`: a downloaded version. */
  source: "builtin" | "stored";
  /** Set when this launch went back from a stored version: which one and why. */
  rolledBack?: { from: string; to: string | null; reason: RollbackReason };
  /** Set when a downloaded version became active at this launch. */
  applied?: string;
  /**
   * How the check during the start ended (`createHotUpdateAtStart` of `@js-stack/hot-update/at-start` only).
   * `"applied"`: what it found runs in this launch; `"no-update"`: there was nothing to take; `"late"`: a
   * time limit passed, and an update still on its way runs at the next launch; `"failed"`: the check failed.
   */
  atStart?: "applied" | "no-update" | "late" | "failed";
}

/**
 * Where updating stands. `state`:
 *
 * - `idle`: no check yet. `checking`: fetching the manifest. `downloading`: fetching files
 *   (`done` of `total` bytes).
 * - `up-to-date`: the channel's version runs already. `ready`: a new version is stored and runs at
 *   the next launch (or at `applyNow()`). `applying`: it is stored and runs in this launch
 *   (`@js-stack/hot-update/at-start` only).
 * - `needs-store-update`: the channel's version needs a newer shell or newer shared dependencies;
 *   the current version stays.
 * - `not-in-rollout`: the device is outside the release's rollout percent.
 * - `rejected`: the channel's version failed to start here before; it is not taken again.
 * - `killed`: the kill switch is on; the built-in version runs from the next launch.
 * - `not-ready`: the running stored version did not call `markReady()` in time; the next launch
 *   rolls back.
 * - `error`: the check failed (`error.code` says why); the current version stays.
 */
export type HotUpdateStatus =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "downloading"; version: string; done: number; total: number }
  | { state: "up-to-date"; version: string }
  | { state: "ready"; version: string }
  | { state: "applying"; version: string }
  | { state: "needs-store-update"; version: string; reason: StoreUpdateReason }
  | { state: "not-in-rollout"; version: string }
  | { state: "rejected"; version: string }
  | { state: "killed" }
  | { state: "not-ready"; version: string }
  | { state: "error"; error: HotUpdateError };

/** Hot updates of one mini app. Made by {@link createHotUpdate}. */
export interface HotUpdate {
  /** The mini app it updates. */
  readonly app: string;
  /** The micro host plugin that loads the chosen version from verified files. */
  readonly plugin: MicroPlugin;
  /**
   * Chooses the version for this launch (applies a pending one, rolls back a failed one) and
   * starts the update check (see `checkOnStart`). Runs once; later calls return the same launch.
   * The plugin calls it at the mini app's first load if you did not.
   */
  start(): Promise<Launch>;
  /** Fetches the channel's manifest and downloads a new version. Resolves with the resulting status. */
  check(): Promise<HotUpdateStatus>;
  /** Tells hot-update the running version works: it becomes the last good version. */
  markReady(): Promise<void>;
  /** Reloads the app now when a downloaded version is waiting. Resolves `false` (no reload) when none is. */
  applyNow(): Promise<boolean>;
  /**
   * Changes what is kept of this mini app, once no check is running, and saves it. For parts that build on
   * it (`goBackToBuiltin` of `@js-stack/hot-update/builtin`). `change` gets the state and this launch. While
   * no version was loaded, it also gets the built-in version, and may change `launch`: that version loads.
   */
  edit(change: (state: AppState, launch: Launch, builtin?: string) => void): Promise<void>;
  /** The current status. */
  status(): HotUpdateStatus;
  /** What runs in this launch, once `start()` resolved. */
  launch(): Launch | undefined;
}

/** Launches in a row a version may be unreadable in the store before it is downloaded again. */
const MAX_FAILED_READS = 3;

/** A federation container. */
interface Container {
  init(...args: unknown[]): unknown;
  get(name: string): Promise<() => unknown>;
}

interface Prepared {
  release: ChannelRelease;
  files: Record<string, Uint8Array>;
  base: string;
  source: "builtin" | "stored";
  modules?: ReleaseModules;
}

let instances = 0;

/**
 * Hot updates for one mini app of a micro host. Pass `plugin` to the host; call `markReady()`
 * when the mini app works.
 *
 * ```ts
 * const updates = createHotUpdate({
 *   app: "news",
 *   url: "https://cdn.example.com/news/",
 *   builtin: "./builtin/news/",
 *   publicKeys: { "2026-01": { kty: "EC", crv: "P-256", x: "...", y: "..." } },
 *   shellVersion: "1.4.0",
 *   shared: () => host.shared(),
 * });
 * const host = createMicroHost({ apps: [{ name: "news", manifest: "hot-update:news" }], plugins: [updates.plugin] });
 * ```
 */
export function createHotUpdate(options: HotUpdateOptions): HotUpdate {
  const app = options.app;
  const id = ++instances;
  const channel = options.channel || "production";
  const url = absolute(slash(options.url));
  const builtin = absolute(slash(options.builtin));
  const folder = filesFolder(options.filesDir);
  const maxFailedStarts = options.maxFailedStarts === undefined ? 2 : options.maxFailedStarts;
  const readyTimeout = options.readyTimeout === undefined ? 30000 : options.readyTimeout;
  const verifyOnLaunch = options.verifyOnLaunch !== false;
  const read = options.read || readUrl;
  const crypto = options.crypto || webCrypto();
  const store = options.store || indexedDbStore();
  const env = options.moduleEnv || browserEnv();

  let current: HotUpdateStatus = { state: "idle" };
  let state: AppState | undefined;
  let launched: Launch | undefined;
  let starting: Promise<Launch> | undefined;
  let preparing: Promise<Prepared> | undefined;
  let prepared: Prepared | undefined;
  let checking: Promise<HotUpdateStatus> | undefined;
  // Checks (which download files) and collections (which delete them) run one at a time.
  let lock: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const run = lock.then(work);
    lock = run.catch(() => undefined);
    return run;
  };
  let saving: Promise<void> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let storeOk = true;
  let builtinText: Promise<string> | undefined;
  let builtinVersion = "builtin";

  const err = (code: HotUpdateError["code"], message: string, cause?: unknown) =>
    new HotUpdateError(code, `Mini app "${app}": ${message}`, app, cause);

  function set(status: HotUpdateStatus): HotUpdateStatus {
    current = status;
    if (options.onStatus) options.onStatus(status);
    return status;
  }

  function save(): Promise<void> {
    const snapshot = state && { ...state, bad: state.bad.slice(), seq: { ...state.seq } };
    saving = saving.then(() => (snapshot && storeOk ? store.setState(app, snapshot) : undefined)).catch(() => {});
    return saving;
  }

  function needCrypto(): HotCrypto {
    if (!crypto) {
      throw err(
        "NO_CRYPTO",
        "this engine has no crypto.subtle (not a secure context, or an old engine). " +
          `Pass crypto: jsCrypto from "@js-stack/hot-update/js-crypto".`,
      );
    }
    return crypto;
  }

  async function verify(text: string, ch?: string) {
    return verifyManifest(text, {
      publicKeys: options.publicKeys,
      crypto: needCrypto(),
      app,
      channel: ch,
      format: env.format,
    });
  }

  function readBuiltinText() {
    if (!builtinText) builtinText = read(builtin + "builtin.json").then(decode);
    return builtinText;
  }

  async function deviceId(given: string | undefined): Promise<string> {
    const d = options.deviceId;
    if (typeof d === "string") return d;
    if (typeof d === "function") return d();
    return given || randomId();
  }

  async function start(): Promise<Launch> {
    try {
      builtinVersion = JSON.parse(JSON.parse(await readBuiltinText()).payload).version;
    } catch {}
    let previous: AppState | undefined;
    let stored: string[] = [];
    try {
      previous = await store.getState(app);
      stored = (await store.releases()).filter((r) => r.app === app).map((r) => r.version);
    } catch (error) {
      storeOk = false;
      set({ state: "error", error: asError(error, "STORE_FAILED") });
    }
    const base = previous || initialState("");
    base.deviceId = await deviceId(base.deviceId);
    const decision = decideLaunch(base, maxFailedStarts, (v) => stored.indexOf(v) >= 0, builtinVersion);
    state = decision.state;
    await save();
    launched = decision.version
      ? { version: decision.version, source: "stored" }
      : { version: builtinVersion, source: "builtin" };
    // A store update brought a newer built-in version: what it replaces goes, also when no check follows.
    if (stored.some((v) => isBuiltinNewer(builtinVersion, v))) exclusive(collect).catch(() => undefined);
    if (decision.rolledBack) launched.rolledBack = decision.rolledBack;
    if (decision.applied && decision.version) launched.applied = decision.applied;
    if (launched.source === "stored" && readyTimeout > 0) {
      const version = launched.version;
      timer = setTimeout(() => {
        timer = undefined;
        if (!state || state.active !== version) return;
        state.timedOut = true;
        save();
        set({ state: "not-ready", version });
      }, readyTimeout);
    }
    const when = options.checkOnStart === undefined ? true : options.checkOnStart;
    if (when !== false && storeOk) {
      const run = () => hot.check().catch(() => undefined);
      if (when === true) run();
      else setTimeout(run, when);
    }
    return launched;
  }

  async function loadStored(version: string): Promise<Prepared> {
    const record = await store.getRelease(app, version);
    if (!record) throw err("LOAD_FAILED", `version ${version} is not stored.`);
    const release = await verify(record.manifest);
    const files: Record<string, Uint8Array> = {};
    await Promise.all(
      release.files.map(async (f) => {
        const data = await store.getFile(f.sha256);
        if (!data) throw err("LOAD_FAILED", `version ${version} misses "${f.path}" in the store.`);
        if (verifyOnLaunch) await checkFile(f, data);
        files[f.path] = data;
      }),
    );
    return { release, files, base: virtualBase(release.version), source: "stored" };
  }

  async function loadBuiltin(): Promise<Prepared> {
    const text = await readBuiltinText();
    // The built-in copy comes with the store package: without crypto (none, or one this engine cannot
    // run) its signature is not checked, and it runs. A downloaded version never runs so.
    const release = await verify(text).catch((error) => {
      if (error.code !== "NO_CRYPTO") throw error;
      return JSON.parse(JSON.parse(text).payload) as ChannelRelease;
    });
    const files: Record<string, Uint8Array> = {};
    await Promise.all(
      release.files.map(async (f) => {
        files[f.path] = await readChecked(read, builtin + folder + storedName(f), async (data) => {
          if (crypto) await checkFile(f, data);
        });
      }),
    );
    return { release, files, base: virtualBase(release.version), source: "builtin" };
  }

  async function checkFile(f: { path: string; sha256: string; size: number }, data: Uint8Array) {
    if (data.length !== f.size) {
      throw err("BAD_FILE", `"${f.path}" has ${data.length} bytes; the manifest says ${f.size}.`);
    }
    const sum = await needCrypto().sha256(data);
    if (sum !== f.sha256) throw err("BAD_FILE", `"${f.path}" does not match its SHA-256 in the manifest.`);
  }

  function virtualBase(version: string) {
    return `http://${slug(app)}-${slug(version)}-${id}.hot-update.invalid/`;
  }

  async function prepare(): Promise<Prepared> {
    const launch = await hot.start();
    if (launch.source === "stored") {
      try {
        const loaded = await loadStored(launch.version);
        if (state && state.failedReads) {
          state.failedReads = 0;
          save();
        }
        return loaded;
      } catch (error) {
        // Only what was read, and is wrong, says something about the version.
        return fallBack(launch.version, error, !asError(error, "STORE_FAILED").code.startsWith("BAD_"));
      }
    }
    return loadBuiltin();
  }

  // The stored version `from` cannot run: the built-in one runs in this launch. It is marked bad, but when the
  // store did not give it (`unread`): then the next launch tries again, and after a few it is dropped, to be
  // downloaded again.
  async function fallBack(from: string, error: unknown, unread?: boolean): Promise<Prepared> {
    let drop = !unread;
    if (state) {
      if (unread) {
        state.failedReads = (state.failedReads || 0) + 1;
        // It did not start, so it did not fail to.
        if (state.failedStarts) state.failedStarts--;
        drop = state.failedReads >= MAX_FAILED_READS;
      } else if (state.bad.indexOf(from) < 0) state.bad.push(from);
      if (drop) {
        if (state.lastGood === from) state.lastGood = null;
        if (state.active === from) {
          state.active = state.lastGood;
          state.failedStarts = state.failedReads = 0;
          state.timedOut = false;
        }
      }
      await save();
    }
    if (timer) clearTimeout(timer);
    timer = undefined;
    set({ state: "error", error: asError(error, unread ? "STORE_FAILED" : "LOAD_FAILED") });
    const next = await loadBuiltin();
    launched = {
      version: next.release.version,
      source: "builtin",
      rolledBack: { from, to: null, reason: unread ? "store-failed" : "load-failed" },
    };
    if (unread && drop) exclusive(collect).catch(() => undefined);
    return next;
  }

  // The container the federation runtime gets for `p`. A stored version whose code throws, when its remote
  // entry runs, is initialized or gives a module, is replaced by the built-in one behind it.
  async function open(p: Prepared): Promise<Container> {
    const run = (q: Prepared) =>
      (q.modules ||= createModules(
        q.release,
        (path) => q.files[path],
        q.base,
        env,
      )).importEntry() as Promise<Container>;
    if (p.source === "builtin") return run(p);
    let inner: Container | undefined;
    let scope: unknown[] | undefined;
    const attempt = async <T>(work: (c: Container) => T | Promise<T>): Promise<T> => {
      try {
        return await work((inner ||= await run(p)));
      } catch (error) {
        if (p.source === "builtin") throw error;
        p = prepared = await fallBack(p.release.version, error);
        inner = await run(p);
        if (scope) await inner.init(...scope);
        return work(inner);
      }
    };
    await attempt(() => undefined);
    return {
      init: async (...args) => {
        const out = await attempt((c) => c.init(...args));
        scope = args;
        return out;
      },
      get: (name) =>
        attempt(async (c) => {
          const module = await (await c.get(name))();
          return () => module;
        }),
    };
  }

  function owns(url: string | undefined): Prepared | undefined {
    return prepared && url && url.indexOf(prepared.base) === 0 ? prepared : undefined;
  }

  const plugin: MicroPlugin = {
    name: `js-stack-hot-update:${app}`,
    async beforeLoadApp(args) {
      if (args.name !== app) return;
      if (!preparing) preparing = prepare();
      try {
        prepared = await preparing;
      } catch (error) {
        preparing = undefined;
        throw error;
      }
      return { ...args, manifest: prepared.base + prepared.release.entry };
    },
    fetch(url) {
      const p = owns(url);
      if (!p) return;
      const path = url.slice(p.base.length).split(/[?#]/)[0];
      const data = p.files[path];
      if (!data) return Promise.resolve(new Response("not in the release", { status: 404 }));
      if (path !== p.release.entry) return Promise.resolve(new Response(data as BodyInit));
      // The mini app's mf-manifest.json, with its files under the release's virtual URL.
      const json = JSON.parse(decode(data));
      json.metaData = { ...json.metaData, publicPath: p.base };
      return Promise.resolve(new Response(JSON.stringify(json), { headers: { "content-type": "application/json" } }));
    },
    async loadEntry({ remoteInfo }) {
      const p = owns(remoteInfo.entry);
      return p && ((await open(p)) as never);
    },
    createScript({ url }) {
      if (owns(url)) throw unverified(url);
    },
    createLink({ url }) {
      if (owns(url)) throw unverified(url);
    },
  };

  function unverified(url: string) {
    return err("UNVERIFIED_LOAD", `the federation runtime asked for ${url} by URL, unverified.`);
  }

  async function runCheck(): Promise<HotUpdateStatus> {
    await hot.start();
    // Not what `start` gave: the built-in one may have taken its place since.
    const launch = launched!;
    if (!storeOk || !state) return current;
    set({ state: "checking" });
    let text: string;
    try {
      text = decode(await read(url + channel + ".json", ignoresCacheOption()));
    } catch (error) {
      return set({ state: "error", error: err("DOWNLOAD_FAILED", `the ${channel} manifest did not load.`, error) });
    }
    const release = await verify(text, channel);
    const last = state.seq[channel] || 0;
    if (release.seq < last) {
      throw err("STALE", `the ${channel} manifest (seq ${release.seq}) is older than one already seen (seq ${last}).`);
    }
    state.seq[channel] = release.seq;
    if (release.killSwitch || state.partial !== release.version) state.partial = null;
    if (release.killSwitch) {
      state.killed = true;
      state.pending = null;
      await save();
      return set({ state: "killed" });
    }
    const wasKilled = state.killed;
    state.killed = false;
    const target = release.version;
    const inPackage: string = JSON.parse(JSON.parse(await readBuiltinText()).payload).version;
    if (isBuiltinNewer(inPackage, target)) {
      // The channel points at the built-in version, or an older one: drop the stored one at the next launch.
      const running = launch.source === "builtin" && !wasKilled;
      state.active = null;
      state.pending = null;
      await save();
      return set({ state: running ? "up-to-date" : "ready", version: inPackage });
    }
    if (state.bad.indexOf(target) >= 0) {
      await save();
      return set({ state: "rejected", version: target });
    }
    if (launch.source === "stored" && launch.version === target && !wasKilled && state.active === target) {
      state.pending = null;
      await save();
      return set({ state: "up-to-date", version: target });
    }
    if (state.pending === target) {
      await save();
      return set({ state: "ready", version: target });
    }
    if (!inRollout(state.deviceId, app, target, release.rollout)) {
      await save();
      return set({ state: "not-in-rollout", version: target });
    }
    const shared = typeof options.shared === "function" ? options.shared() : options.shared || {};
    const reason = needsStoreUpdate(release, { version: options.shellVersion, shared });
    if (reason) {
      await save();
      return set({ state: "needs-store-update", version: target, reason });
    }
    const record = { app, version: target, manifest: text };
    // The record keeps the files that come from being cleaned up, by any mini app, when the download is cut.
    const known = await store.getRelease(app, target).catch(() => undefined);
    if (!known) await store.putRelease({ ...record, partial: true });
    if (!state.partial) {
      state.partial = target;
      await save();
      // What an earlier one left takes no room from this one.
      await collect().catch(() => undefined);
    }
    await download(release);
    await store.putRelease(record);
    state.pending = target;
    state.partial = null;
    await save();
    // What it could not clean up now goes another time: the version is stored.
    await collect().catch(() => undefined);
    return set({ state: "ready", version: target });
  }

  async function download(release: ChannelRelease) {
    const missing: typeof release.files = [];
    const seen: Record<string, true> = {};
    for (const f of release.files) {
      if (seen[f.sha256]) continue;
      seen[f.sha256] = true;
      if (!(await store.hasFile(f.sha256))) missing.push(f);
    }
    const total = missing.reduce((n, f) => n + f.size, 0);
    let done = 0;
    set({ state: "downloading", version: release.version, done, total });
    let next = 0;
    const worker = async () => {
      while (next < missing.length) {
        const f = missing[next++];
        let data: Uint8Array;
        try {
          data = await readChecked(read, url + folder + storedName(f), (data) => checkFile(f, data));
        } catch (error) {
          if (error instanceof HotUpdateError) throw error;
          throw err("DOWNLOAD_FAILED", `"${f.path}" of version ${release.version} did not download.`, error);
        }
        await store.putFile(f.sha256, data);
        done += f.size;
        set({ state: "downloading", version: release.version, done, total });
      }
    };
    // A failure waits for the files on their way: one that ends later would say "downloading" again.
    let failed: unknown;
    const work = () =>
      worker().catch((error) => {
        next = missing.length;
        failed = failed || error;
      });
    await Promise.all([work(), work(), work()]);
    if (failed) throw failed;
  }

  // Drops this mini app's stored versions nothing points at any more, then the files no stored
  // version (of any mini app: they share the store) uses.
  async function collect() {
    if (!state) return;
    const running = launched && launched.source === "stored" ? launched.version : null;
    const keep = [state.active, state.pending, state.partial, state.lastGood, running];
    const used: Record<string, true> = {};
    for (const r of await store.releases()) {
      const record = await store.getRelease(r.app, r.version);
      if (!record || (r.app === app && keep.indexOf(r.version) < 0)) {
        await store.deleteRelease(r.app, r.version);
        continue;
      }
      for (const f of JSON.parse(JSON.parse(record.manifest).payload).files) used[f.sha256] = true;
    }
    for (const sha of await store.files()) if (!used[sha]) await store.deleteFile(sha);
  }

  const hot: HotUpdate = {
    app,
    plugin,
    start() {
      if (!starting) starting = start();
      return starting;
    },
    check() {
      if (checking) return checking;
      checking = exclusive(runCheck)
        .catch((error) => set({ state: "error", error: asError(error, "DOWNLOAD_FAILED") }))
        .then((s) => {
          checking = undefined;
          return s;
        });
      return checking;
    },
    async markReady() {
      await hot.start();
      const launch = launched!;
      if (timer) clearTimeout(timer);
      timer = undefined;
      if (!state || launch.source !== "stored" || state.active !== launch.version) return;
      state.failedStarts = 0;
      state.timedOut = false;
      state.lastGood = launch.version;
      await save();
      await exclusive(collect).catch(() => undefined);
    },
    async edit(change) {
      await hot.start();
      const launch = launched!;
      await exclusive(async () => {
        if (state) change(state, launch, preparing ? undefined : builtinVersion);
        await save();
        await collect();
      });
    },
    async applyNow() {
      await hot.start();
      if (checking) await checking;
      if (!state || !state.pending) return false;
      await saving;
      (options.reload || (() => location.reload()))();
      return true;
    },
    status: () => current,
    launch: () => launched,
  };
  return hot;
}

function asError(error: unknown, code: HotUpdateError["code"]): HotUpdateError {
  if (error instanceof HotUpdateError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new HotUpdateError(code, message, undefined, error);
}

function decode(data: Uint8Array): string {
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(data);
}

function slash(u: string) {
  return u.charAt(u.length - 1) === "/" ? u : u + "/";
}

function absolute(u: string) {
  return typeof location !== "undefined" && location.href ? new URL(u, location.href).href : u;
}

function slug(s: string) {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "x"
  );
}

function randomId(): string {
  const bytes = new Uint8Array(16);
  const c = typeof crypto !== "undefined" ? (crypto as Crypto) : undefined;
  if (c && c.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
  return out;
}

/**
 * Reads a URL's bytes: `fetch`, or `XMLHttpRequest` for `file:` URLs (packaged apps), which `fetch` does not read.
 * `fresh` adds a query to the URL, so that no cache answers.
 */
export function readUrl(url: string, fresh?: boolean): Promise<Uint8Array> {
  if (url.indexOf("file:") === 0 || typeof fetch !== "function") {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("GET", url);
      xhr.responseType = "arraybuffer";
      xhr.onload = () =>
        xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300)
          ? resolve(new Uint8Array(xhr.response))
          : reject(new Error(`HTTP ${xhr.status} for ${url}`));
      xhr.onerror = () => reject(new Error(`Network error for ${url}`));
      xhr.send();
    });
  }
  return fetch(fresh ? freshUrl(url) : url, { cache: "no-store" }).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    return r.arrayBuffer().then((b) => new Uint8Array(b));
  });
}
