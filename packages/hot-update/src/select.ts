import { checkShared, satisfies, type CompatIssue, type HostShared } from "@js-stack/micro";
import { compareVersions } from "./app-select";
import type { Release } from "./types";

/** What hot-update keeps per mini app between launches (in the store). */
export interface AppState {
  /** The stored version that runs at launch, `null` for the built-in one. */
  active: string | null;
  /** A downloaded version that becomes active at the next launch. */
  pending: string | null;
  /** A version whose download did not end: what is there of it is kept, for the next check to go on with. */
  partial?: string | null;
  /** The last stored version that called `markReady`. */
  lastGood: string | null;
  /** Versions that failed to start: never activated or downloaded again. */
  bad: string[];
  /** Launches of `active` since its last `markReady` (this one included once it started). */
  failedStarts: number;
  /** The last launch of `active` did not call `markReady` in time. */
  timedOut: boolean;
  /** Launches in a row in which `active` could not be read from the store. It is not a bad version for that. */
  failedReads?: number;
  /** The kill switch was on in the last manifest: run the built-in version. */
  killed: boolean;
  /** The highest `seq` accepted per channel. */
  seq: Record<string, number>;
  /** The id used for staged rollouts. */
  deviceId: string;
}

/** An empty state for a device that never ran hot-update. */
export function initialState(deviceId: string): AppState {
  return {
    active: null,
    pending: null,
    lastGood: null,
    bad: [],
    failedStarts: 0,
    timedOut: false,
    killed: false,
    seq: {},
    deviceId,
  };
}

/** Why a launch went back from a stored version. */
export type RollbackReason = "not-ready" | "failed-starts" | "load-failed" | "store-failed" | "killed";

/** What {@link decideLaunch} chose. */
export interface LaunchDecision {
  /** The state to save before running. */
  state: AppState;
  /** The stored version to run, `null` for the built-in one. */
  version: string | null;
  /** Set when a stored version was dropped: which one and why. */
  rolledBack?: { from: string; to: string | null; reason: RollbackReason };
  /** Set when a pending version became active at this launch. */
  applied?: string;
}

const VERSION = /^v?\d+(\.\d+)*([-+].*)?$/;

/**
 * Whether the built-in version takes the place of `version`: it is the same or a newer one (see
 * {@link compareVersions}). Versions that are not numbers (a commit's hash) have no order: only the same one is.
 */
export function isBuiltinNewer(builtin: string, version: string): boolean {
  return (
    version === builtin || (VERSION.test(version) && VERSION.test(builtin) && compareVersions(version, builtin) <= 0)
  );
}

/**
 * Chooses the version to run at launch (pure: no storage). In order:
 *
 * 0. Stored versions that are not newer than the built-in one (`builtin`: a store update brought it) are dropped.
 * 1. The kill switch is on: the built-in version.
 * 2. A pending version becomes active (its failed starts start at 0).
 * 3. The active version timed out last time (no `markReady` within the timeout) or has
 *    `maxFailedStarts` launches without `markReady`: it is marked bad, and the last good version
 *    runs if it is still stored (`has`), else the built-in one.
 * 4. The chosen stored version's launch is counted (`failedStarts + 1`) until `markReady`.
 */
export function decideLaunch(
  previous: AppState,
  maxFailedStarts: number,
  has: (version: string) => boolean,
  builtin?: string,
): LaunchDecision {
  const state: AppState = { ...previous, bad: previous.bad.slice(), seq: { ...previous.seq } };
  const out: LaunchDecision = { state, version: null };
  const drop = (version: string | null) => (version && builtin && isBuiltinNewer(builtin, version) ? null : version);
  state.pending = drop(state.pending);
  state.lastGood = drop(state.lastGood);
  state.partial = drop(state.partial || null);
  if (state.active && !drop(state.active)) {
    state.active = null;
    state.failedStarts = 0;
    state.timedOut = false;
  }
  if (state.killed) {
    if (state.active) out.rolledBack = { from: state.active, to: null, reason: "killed" };
    state.active = null;
    state.pending = null;
    state.failedStarts = 0;
    state.timedOut = false;
    return out;
  }
  if (state.pending && state.bad.indexOf(state.pending) < 0) {
    state.active = state.pending;
    state.failedStarts = 0;
    state.timedOut = false;
    out.applied = state.pending;
  }
  state.pending = null;
  if (state.active && !has(state.active)) {
    state.active = state.lastGood && has(state.lastGood) ? state.lastGood : null;
    state.failedStarts = 0;
    state.timedOut = false;
  }
  if (state.active && (state.timedOut || state.failedStarts >= maxFailedStarts)) {
    const from = state.active;
    const reason: RollbackReason = state.timedOut ? "not-ready" : "failed-starts";
    if (state.bad.indexOf(from) < 0) state.bad.push(from);
    if (state.lastGood === from) state.lastGood = null;
    state.active = state.lastGood && has(state.lastGood) ? state.lastGood : null;
    state.failedStarts = 0;
    state.timedOut = false;
    out.rolledBack = { from, to: state.active, reason };
  }
  if (state.active) state.failedStarts += 1;
  out.version = state.active;
  return out;
}

/** The shell's side of the compat check of a release. */
export interface ShellInfo {
  /** The shell's (store package's) version. */
  version: string;
  /** The shared dependencies the shell provides (`host.shared()` of @js-stack/micro). */
  shared: Record<string, HostShared>;
}

/** Why a release cannot run on this shell: a newer shell, newer shared dependencies, or both. */
export interface StoreUpdateReason {
  /** The release's `minShell`, when the shell is older. */
  minShell?: string;
  /** Shared dependencies the release needs newer than the shell has. */
  issues: CompatIssue[];
}

/**
 * Checks a release against the shell: its `minShell` and its shared dependencies (the same rules
 * as the compat check of @js-stack/micro). Returns `undefined` when it can run, else what needs a
 * store update.
 */
export function needsStoreUpdate(release: Release, shell: ShellInfo): StoreUpdateReason | undefined {
  const tooOld = !!release.minShell && !satisfies(shell.version, ">=" + release.minShell);
  const issues = checkShared(shell.shared, release.shared);
  if (!tooOld && issues.length === 0) return undefined;
  return tooOld ? { minShell: release.minShell, issues } : { issues };
}
