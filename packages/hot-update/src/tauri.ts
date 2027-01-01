// @js-stack/hot-update/tauri: updates of a whole app's web bundle in the desktop and phone apps
// `tvs` builds (Tauri 2), without a store release. Import it in the app's entry:
// import { createAppUpdate } from "@js-stack/hot-update/tauri". It needs the hot-update plugin in
// the app (tvs.config.ts: `hotUpdate`), which serves the verified bundle at the app's own origin.
import { compareVersions, decideAppUpdate, type AppRollback, type NativeState } from "./app-select";
import { webCrypto, type HotCrypto } from "./crypto";
import { HotUpdateError } from "./errors";
import { verifyAppManifest } from "./app-manifest";
import { freshUrl, ignoresCacheOption, readChecked, storedName, type ReadUrl } from "./signed";
import type { AppChannelRelease, PublicKeyJwk } from "./signed-types";

export { compareVersions, decideAppUpdate } from "./app-select";
export type { AppRollback, AppUpdateAction, NativeState } from "./app-select";
export type { HotCrypto } from "./crypto";
export { HotUpdateError } from "./errors";
export type { HotUpdateErrorCode } from "./errors";
export type { AppChannelRelease, AppRelease, PublicKeyJwk } from "./signed-types";

/**
 * The calls to the native side (the `hot-update` Tauri plugin). {@link tauriBridge} makes them
 * through Tauri's IPC; tests pass a fake.
 */
export interface NativeBridge {
  /** The bundles and versions (see {@link NativeState}). */
  state(): Promise<NativeState>;
  /** Writes one verified file of `version` into its staging folder. */
  stage(version: string, path: string, bytes: Uint8Array): Promise<void>;
  /** Makes a staged bundle complete (it must hold `entry`). */
  commit(version: string, entry: string): Promise<void>;
  /** Drops a staged bundle. */
  discard(version: string): Promise<void>;
  /** Serves `version` (`null`: the built-in bundle) now, on trial under the watchdog, or from the next launch. */
  apply(version: string | null, now: boolean): Promise<void>;
  /** The running bundle works: its trial ends. */
  ready(): Promise<void>;
  /**
   * Called with the verified manifest of a bundle before its files are staged. Optional: a store
   * that runs bundles itself (`appIndexedDb()` of `@js-stack/hot-update/app-indexeddb`) keeps it.
   */
  keep?(release: AppChannelRelease): Promise<void>;
  /**
   * Called when `boot()` is about to resolve on this page's bundle: a store that runs its bundle in
   * the page (in place of the built-in one) returns a promise that never resolves, or resolves with this
   * launch when that bundle could not be read and the page goes on with the built-in one. Optional.
   */
  run?(): Promise<AppLaunch> | undefined;
}

interface TauriInternals {
  invoke(command: string, args?: unknown, options?: { headers?: Record<string, string> }): Promise<unknown>;
}

function internals(): TauriInternals | undefined {
  return typeof window !== "undefined"
    ? (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__
    : undefined;
}

/** Whether the page runs in a Tauri app (a desktop or phone app `tvs` builds). */
export function isTauri(): boolean {
  return !!internals();
}

/** The native side through Tauri's IPC: the commands of the `hot-update` plugin. */
export function tauriBridge(): NativeBridge {
  const call = async <T>(command: string, args?: unknown, headers?: Record<string, string>): Promise<T> => {
    const tauri = internals();
    if (!tauri) throw new Error("Not in a Tauri app: @js-stack/hot-update/tauri needs the desktop or phone app.");
    return (await tauri.invoke(`plugin:hot-update|${command}`, args, headers ? { headers } : undefined)) as T;
  };
  return {
    state: () => call<NativeState>("state"),
    stage: (version, path, bytes) =>
      call("stage", bytes, { "x-hot-version": encodeURIComponent(version), "x-hot-path": encodeURIComponent(path) }),
    commit: (version, entry) => call("commit", { version, entry }),
    discard: (version) => call("discard", { version }),
    apply: (version, now) => call("apply", { version, now }),
    ready: () => call("ready"),
  };
}

/** A key-value storage for what the page keeps (`localStorage` by default). */
export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Options of {@link createAppUpdate}. */
export interface AppUpdateOptions {
  /**
   * URL of the release folder (the CLI's `--out`, `tvs release`'s `hotUpdate.out` as published):
   * `<url><channel>.json` and `<url>files/...`.
   */
  url: string;
  /** The channel to follow. Default `"production"`. */
  channel?: string;
  /** The public keys bundles may be signed with, by key id (several during a key rotation). */
  publicKeys: Record<string, PublicKeyJwk>;
  /**
   * Milliseconds `boot()` waits at launch for the manifest and a new bundle before it lets the app
   * start with the bundle it has. A new bundle that is in within that time runs at once (the page
   * loads it before the app starts); one that comes later is kept and runs from the next launch.
   * Default `5000`; `0` never waits (the check runs in the background).
   */
  bootTimeout?: number;
  /**
   * Milliseconds of `bootTimeout` the channel manifest itself has: when it has not come by then (a
   * slow or missing network), the app starts with the bundle it has at once, and the check goes on
   * in the background (a new bundle runs from the next launch). Only a manifest that names a new
   * bundle makes the app wait longer, for its download. Default `1500`.
   */
  checkTimeout?: number;
  /**
   * What a check after `boot()` does with a new bundle: `"next-launch"` (default) keeps it for the
   * next launch, `"now"` switches to it and reloads the page at once (in-memory state is lost; the
   * route is kept).
   */
  apply?: "next-launch" | "now";
  /** The id for staged rollouts. Default: a random id made once and kept in `storage`. */
  deviceId?: string;
  /**
   * The app id the bundles are signed for. Default: the native app's identifier. Pass the one
   * `tvs release` signs with (`hotUpdate.app`, else the config's `id`) when they differ.
   */
  app?: string;
  /** The crypto to verify with. Default: `crypto.subtle`. */
  crypto?: HotCrypto;
  /**
   * Reads a URL's bytes. Default: `fetch` with `cache: "no-cache"`. With `fresh` the answer must come from the
   * server, not from a cache (a file that was refused is asked for again so).
   */
  read?: ReadUrl;
  /** The native side. Default {@link tauriBridge}. */
  native?: NativeBridge;
  /** Reloads the page on the bundle just applied. Default `location.reload()` (the route is kept). */
  reload?: () => void;
  /** Where the channel's last `seq` and the device id are kept. Default `localStorage`. */
  storage?: KeyValue;
  /** Called with every status change. */
  onStatus?: (status: AppUpdateStatus) => void;
}

/** What runs in this launch. */
export interface AppLaunch {
  /** The bundle's version. */
  version: string;
  /** `"builtin"`: the bundle in the app; `"stored"`: a downloaded one. */
  source: "builtin" | "stored";
  /** The native app's version. */
  native: string;
  /** Set at the first launch after the native side dropped a bundle. */
  rolledBack?: AppRollback;
}

/**
 * Where updating stands. `state`:
 *
 * - `idle`, `checking`, `downloading` (`done` of `total` bytes).
 * - `up-to-date`: the channel's version runs. `ready`: a new bundle is stored and runs from the
 *   next launch (or at `applyNow()`). `applying`: the page reloads on a new bundle now.
 * - `needs-store-update`: the bundle needs a newer native app (`minShell`); the current one stays.
 * - `not-in-rollout`, `rejected` (it failed to start here before), `killed` (the kill switch is
 *   on: the built-in bundle runs), `error` (`error.code` says why; the current bundle stays).
 */
export type AppUpdateStatus =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "downloading"; version: string; done: number; total: number }
  | { state: "up-to-date"; version: string }
  | { state: "ready"; version: string }
  | { state: "applying"; version: string }
  | { state: "needs-store-update"; version: string; minShell: string }
  | { state: "not-in-rollout"; version: string }
  | { state: "rejected"; version: string }
  | { state: "killed" }
  | { state: "error"; error: HotUpdateError };

/** Hot updates of an app's web bundle. Made by {@link createAppUpdate}. */
export interface AppUpdate {
  /**
   * Call it first in the app's entry, before the app starts: reads what runs, checks the channel
   * (waiting up to `bootTimeout`), and when a new bundle is verified and stored within that time
   * switches to it and reloads the page (the promise then never resolves). Otherwise resolves
   * with this launch, and a check still running stores its bundle for the next launch.
   */
  boot(): Promise<AppLaunch>;
  /** Fetches the channel's manifest and downloads a new bundle (see `apply`). Resolves with the resulting status. */
  check(): Promise<AppUpdateStatus>;
  /** Tells the native side the running bundle works: its trial ends and the watchdog stops. */
  markReady(): Promise<void>;
  /** Switches to a bundle kept for the next launch now (the page reloads). Resolves `false` when there is none. */
  applyNow(): Promise<boolean>;
  /** The current status. */
  status(): AppUpdateStatus;
  /** What runs in this launch, once `boot()` read it. */
  launch(): AppLaunch | undefined;
}

const RELOADED = "js-stack-hot-update:reloaded";

/**
 * Hot updates of the app's whole web bundle in a Tauri app. Call `boot()` before the app starts and
 * `markReady()` once it shows:
 *
 * ```ts
 * const updates = createAppUpdate({
 *   url: "https://cdn.example.com/updates/",
 *   publicKeys: { "2026-01": { kty: "EC", crv: "P-256", x: "...", y: "..." } },
 * });
 * await updates.boot();
 * await import("./app"); // the app
 * updates.markReady();
 * ```
 */
export function createAppUpdate(options: AppUpdateOptions): AppUpdate {
  const channel = options.channel || "production";
  const url = options.url.charAt(options.url.length - 1) === "/" ? options.url : options.url + "/";
  const bootTimeout = options.bootTimeout === undefined ? 5000 : options.bootTimeout;
  const checkTimeout = options.checkTimeout === undefined ? 1500 : options.checkTimeout;
  const native = options.native || tauriBridge();
  const read = options.read || readUrl;
  const storage = options.storage || safeStorage();
  const reload = options.reload || (() => location.reload());
  let crypto = options.crypto;

  let current: AppUpdateStatus = { state: "idle" };
  let launched: AppLaunch | undefined;
  let state: NativeState | undefined;
  let checking: Promise<AppUpdateStatus> | undefined;
  let booting = false;
  let waiting: string | null = null;

  const set = (status: AppUpdateStatus): AppUpdateStatus => {
    current = status;
    if (options.onStatus) options.onStatus(status);
    return status;
  };
  const app = () => options.app || (state ? state.app : "");
  const err = (code: HotUpdateError["code"], message: string, cause?: unknown) =>
    new HotUpdateError(code, `App "${app()}": ${message}`, app(), cause);

  function deviceId(): string {
    if (options.deviceId) return options.deviceId;
    const key = "js-stack-hot-update:device";
    let id = storage.getItem(key);
    if (!id) {
      id = Math.random().toString(36).slice(2) + Date.now().toString(36);
      storage.setItem(key, id);
    }
    return id;
  }

  async function readState(): Promise<NativeState> {
    state = await native.state();
    return state;
  }

  // Switches to `version` (null: built-in) now, or keeps it for the next launch.
  async function switchTo(version: string | null, now: boolean): Promise<AppUpdateStatus> {
    await native.apply(version, now);
    const shown = version || (state ? state.native : "");
    if (!now) {
      waiting = version;
      return set({ state: "ready", version: shown });
    }
    set({ state: "applying", version: shown });
    try {
      sessionStorage.setItem(RELOADED, "1");
    } catch {}
    reload();
    return current;
  }

  async function download(release: AppChannelRelease): Promise<void> {
    const total = release.files.reduce((n, f) => n + f.size, 0);
    const version = release.version;
    let done = 0;
    set({ state: "downloading", version, done, total });
    try {
      if (native.keep) await native.keep(release);
      // A few files at a time: fast on a phone's network, without hundreds of requests at once.
      const queue = release.files.slice();
      let failure: unknown;
      const worker = async () => {
        for (let f = queue.shift(); f; f = queue.shift()) {
          let bytes: Uint8Array;
          try {
            const file = f;
            bytes = await readChecked(read, url + "files/" + storedName(f), async (data) => {
              if (data.length !== file.size || (await crypto!.sha256(data)) !== file.sha256)
                throw err("BAD_FILE", `${file.path} of ${version} does not match its SHA-256 in the signed manifest.`);
            });
          } catch (error) {
            if (error instanceof HotUpdateError) throw error;
            throw err("DOWNLOAD_FAILED", `${f.path} of ${version} could not be fetched.`, error);
          }
          // Another file failed meanwhile: this one is not kept.
          if (failure) return;
          try {
            await native.stage(version, f.path, bytes);
          } catch (error) {
            throw err("STORE_FAILED", `${f.path} of ${version} could not be written.`, error);
          }
          done += f.size;
          set({ state: "downloading", version, done, total });
        }
      };
      const run = () => worker().catch((error) => (failure = failure || error));
      // Every one of them, also after a failure: a file written after the bundle is dropped would stay.
      await Promise.all([run(), run(), run(), run()]);
      if (failure) throw failure;
      try {
        await native.commit(version, release.entry);
      } catch (error) {
        throw err("STORE_FAILED", `${version} could not be stored.`, error);
      }
    } catch (error) {
      await native.discard(version).catch(() => undefined);
      throw error;
    }
  }

  async function run(now: () => boolean): Promise<AppUpdateStatus> {
    set({ state: "checking" });
    try {
      const s = state || (await readState());
      if (!crypto) crypto = webCrypto();
      if (!crypto) throw err("NO_CRYPTO", "this webview has no crypto.subtle to verify the update with.");
      let text: string;
      try {
        text = new TextDecoder().decode(await read(url + channel + ".json", ignoresCacheOption()));
      } catch (error) {
        throw err("DOWNLOAD_FAILED", `the manifest ${url}${channel}.json could not be fetched.`, error);
      }
      const release = await verifyAppManifest(text, { publicKeys: options.publicKeys, crypto, app: app(), channel });
      const seqKey = `js-stack-hot-update:${app()}:${channel}:seq`;
      const lastSeq = Number(storage.getItem(seqKey) || 0);
      if (release.seq < lastSeq) {
        throw err("STALE", `the manifest of channel "${channel}" is older (seq ${release.seq}) than one seen before.`);
      }
      storage.setItem(seqKey, String(release.seq));
      const decision = decideAppUpdate(release, s, deviceId());
      switch (decision.action) {
        case "kill":
          if (s.active || s.pending) await switchTo(null, now());
          return set({ state: "killed" });
        case "builtin":
          return await switchTo(null, now());
        case "up-to-date":
          if (s.pending) await native.apply(s.active, false).catch(() => undefined);
          return set({ state: "up-to-date", version: decision.version });
        case "needs-store-update":
          return set({ state: "needs-store-update", version: decision.version, minShell: decision.minShell });
        case "not-in-rollout":
          return set({ state: "not-in-rollout", version: decision.version });
        case "rejected":
          return set({ state: "rejected", version: decision.version });
        case "download":
          await download(release);
          s.stored = s.stored.concat(decision.version);
          return await switchTo(decision.version, now());
        case "apply":
          return await switchTo(decision.version, now());
      }
    } catch (error) {
      const e =
        error instanceof HotUpdateError ? error : err("DOWNLOAD_FAILED", (error as Error).message || "failed", error);
      return set({ state: "error", error: e });
    }
  }

  function check(now?: () => boolean): Promise<AppUpdateStatus> {
    if (!checking) {
      const mode = now || (() => booting || options.apply === "now");
      checking = run(mode).then(
        (s) => {
          checking = undefined;
          return s;
        },
        (e) => {
          checking = undefined;
          throw e;
        },
      );
    }
    return checking;
  }

  // The bundle this page runs, unless the store runs another in its place.
  const start = async () => (launched = (await (native.run && native.run())) || launched!);

  return {
    async boot() {
      if (launched) return launched;
      const began = Date.now();
      const s = await readState();
      launched = {
        version: s.active || s.native,
        source: s.active ? "stored" : "builtin",
        native: s.native,
        ...(s.rolledBack ? { rolledBack: s.rolledBack } : {}),
      };
      let reloaded = false;
      try {
        reloaded = sessionStorage.getItem(RELOADED) === "1";
        sessionStorage.removeItem(RELOADED);
      } catch {}
      // Right after a switch, the page does not wait for the manifest again.
      if (bootTimeout <= 0 || reloaded || s.dev) {
        check(() => options.apply === "now");
        return start();
      }
      booting = true;
      // A timer that fires later resolves a promise already settled: nothing to clear.
      const timeout = new Promise<void>((resolve) => {
        setTimeout(resolve, bootTimeout - Date.now() + began);
        // The manifest is late: no wait for it (only a download keeps the app waiting).
        setTimeout(() => current.state === "checking" && resolve(), checkTimeout);
      });
      const result = await Promise.race([check(() => booting), timeout]);
      booting = false;
      if (result && result.state === "applying") return new Promise<AppLaunch>(() => undefined);
      return start();
    },
    check: () => check(),
    async markReady() {
      await native.ready();
    },
    async applyNow() {
      if (waiting === null && !(state && state.pending)) return false;
      await switchTo(waiting !== null ? waiting : state!.pending, true);
      return true;
    },
    status: () => current,
    launch: () => launched,
  };
}

/**
 * Reads a URL's bytes with `fetch`, never from the HTTP cache without asking the server. `fresh` adds a query to
 * the URL, so that no cache answers.
 */
export async function readUrl(target: string, fresh?: boolean): Promise<Uint8Array> {
  const response = await fetch(fresh ? freshUrl(target) : target, { cache: "no-cache" });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${target}`);
  return new Uint8Array(await response.arrayBuffer());
}

function safeStorage(): KeyValue {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {}
  const map: Record<string, string> = {};
  return { getItem: (k) => (k in map ? map[k] : null), setItem: (k, v) => void (map[k] = v) };
}

/** Whether `version` is newer than `than` (semver; see {@link compareVersions}). */
export function isNewer(version: string, than: string): boolean {
  return compareVersions(version, than) > 0;
}
