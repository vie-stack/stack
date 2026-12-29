import { inRollout } from "./rollout";
import type { AppChannelRelease } from "./signed-types";

/**
 * Compares two versions as semver: `major.minor.patch`, numbers compared as numbers, a leading
 * `v` ignored (git tags), a pre-release (`1.4.0-beta.1`) lower than its release, build metadata
 * (`+...`) ignored. Returns a negative number, `0` or a positive number.
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const clean = v.trim().replace(/^v/i, "").split("+")[0];
    const dash = clean.indexOf("-");
    const main = (dash < 0 ? clean : clean.slice(0, dash)).split(".");
    const pre = dash < 0 ? [] : clean.slice(dash + 1).split(".");
    return { main, pre };
  };
  const part = (x: string | undefined, y: string | undefined): number => {
    const nx = x !== undefined && /^\d+$/.test(x);
    const ny = y !== undefined && /^\d+$/.test(y);
    if (nx && ny) return Number(x) - Number(y);
    if (nx !== ny) return nx ? -1 : 1;
    return (x || "") < (y || "") ? -1 : (x || "") > (y || "") ? 1 : 0;
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(3, pa.main.length, pb.main.length); i++) {
    const d = part(pa.main[i] || "0", pb.main[i] || "0");
    if (d) return d;
  }
  if (!pa.pre.length || !pb.pre.length) return pb.pre.length - pa.pre.length;
  for (let i = 0; i < Math.max(pa.pre.length, pb.pre.length); i++) {
    if (pa.pre[i] === undefined) return -1;
    if (pb.pre[i] === undefined) return 1;
    const d = part(pa.pre[i], pb.pre[i]);
    if (d) return d;
  }
  return 0;
}

/** What the native side of `@js-stack/hot-update/tauri` reports about the app's bundles. */
export interface NativeState {
  /** The app's identifier (`tvs.config.ts`'s `id`). */
  app: string;
  /** The native app's version (the store package's). Its built-in bundle has this version too. */
  native: string;
  /** The downloaded bundle served now; `null`: the built-in one. */
  active: string | null;
  /** `active` has not called `markReady()` yet: the watchdog rolls it back if it does not. */
  trial: boolean;
  /** The bundle a failed `active` goes back to; `null`: the built-in one. */
  previous: string | null;
  /** A bundle that becomes active at the next launch. */
  pending: string | null;
  /** Bundles that failed to start here: never applied again. */
  bad: string[];
  /** Complete bundles kept in the app's data folder. */
  stored: string[];
  /** Set once, at the first launch after a rollback: which bundle was dropped and why. */
  rolledBack?: AppRollback | null;
  /**
   * `boot()` starts the app at once and checks in the background. The app runs on the dev server (`tvs run`:
   * bundles are switched but the dev server is what shows), or the page waited for the check already, before
   * it opened the stored bundle that now boots (`./app-indexeddb`).
   */
  dev?: boolean;
}

/** A bundle the native side dropped: `from`, the one served instead (`to`, `null` for the built-in one), why. */
export interface AppRollback {
  from: string;
  to: string | null;
  /**
   * `not-ready`: no `markReady()` within the ready timeout. `failed-starts`: launched too many
   * times without it. `native-changed`: a new native version (store update) replaced the
   * downloaded bundles. `missing`: its files are gone.
   */
  reason: "not-ready" | "failed-starts" | "native-changed" | "missing";
}

/**
 * What {@link decideAppUpdate} chose for a verified channel manifest:
 *
 * - `kill`: the kill switch is on; go back to the built-in bundle (if a downloaded one runs).
 * - `builtin`: the channel points at the built-in version or an older one; go back to the built-in bundle.
 * - `up-to-date`: the channel's version runs already.
 * - `needs-store-update`: the bundle needs a newer native app (`minShell`).
 * - `not-in-rollout`: the device is outside the rollout percent.
 * - `rejected`: the bundle failed to start here before.
 * - `apply`: the bundle is stored already; switch to it.
 * - `download`: download, verify and store it, then switch to it.
 */
export type AppUpdateAction =
  | { action: "kill" }
  | { action: "builtin"; version: string }
  | { action: "up-to-date"; version: string }
  | { action: "needs-store-update"; version: string; minShell: string }
  | { action: "not-in-rollout"; version: string }
  | { action: "rejected"; version: string }
  | { action: "apply"; version: string }
  | { action: "download"; version: string };

/**
 * Chooses what to do with a verified channel manifest (pure). The channel names the version that
 * should run: newer or older than the running one (pointing the channel at an older tag rolls
 * every device back to it), never older than the built-in bundle (a store update is never undone),
 * never one needing a newer native app, never one that failed here.
 */
export function decideAppUpdate(release: AppChannelRelease, native: NativeState, deviceId: string): AppUpdateAction {
  const version = release.version;
  if (release.killSwitch) return { action: "kill" };
  const running = native.active || native.native;
  if (release.minShell && compareVersions(native.native, release.minShell) < 0)
    return { action: "needs-store-update", version, minShell: release.minShell };
  if (compareVersions(version, native.native) <= 0)
    return native.active ? { action: "builtin", version: native.native } : { action: "up-to-date", version: running };
  if (version === native.active) return { action: "up-to-date", version };
  if (native.bad.indexOf(version) >= 0) return { action: "rejected", version };
  if (!inRollout(deviceId, release.app, version, release.rollout)) return { action: "not-in-rollout", version };
  if (native.stored.indexOf(version) >= 0) return { action: "apply", version };
  return { action: "download", version };
}
