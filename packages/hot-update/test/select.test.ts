import { describe, expect, it } from "vitest";
import {
  decideLaunch,
  inRollout,
  initialState,
  needsStoreUpdate,
  rolloutBucket,
  type AppState,
} from "@js-stack/hot-update";
import { isBuiltinNewer } from "../src/select";

const state = (over: Partial<AppState> = {}): AppState => ({ ...initialState("tv-1"), ...over });
const all = () => true;

describe("decideLaunch (version selection)", () => {
  it("runs the built-in version on a new device", () => {
    const d = decideLaunch(state(), 2, all);
    expect(d.version).toBeNull();
    expect(d.state.failedStarts).toBe(0);
  });

  it("applies a pending version at launch and counts the start", () => {
    const d = decideLaunch(state({ active: "1.1.0", lastGood: "1.1.0", pending: "2.0.0" }), 2, all);
    expect(d).toMatchObject({ version: "2.0.0", applied: "2.0.0" });
    expect(d.state).toMatchObject({ active: "2.0.0", pending: null, lastGood: "1.1.0", failedStarts: 1 });
  });

  it("keeps running a version that is ready", () => {
    const d = decideLaunch(state({ active: "2.0.0", lastGood: "2.0.0" }), 2, all);
    expect(d.version).toBe("2.0.0");
    expect(d.rolledBack).toBeUndefined();
  });

  it("drops the stored versions a newer built-in one replaces", () => {
    const s = state({ active: "2.0.0", lastGood: "1.1.0", pending: "3.0.0", failedStarts: 1, timedOut: true });
    const d = decideLaunch(s, 2, all, "2.5.0");
    expect(d).toMatchObject({ version: "3.0.0", state: { lastGood: null } });
    expect(decideLaunch(s, 2, all, "3.0.0")).toMatchObject({
      version: null,
      state: { active: null, lastGood: null, pending: null, failedStarts: 0, timedOut: false },
    });
    expect(decideLaunch(s, 2, all, "3.0.0").rolledBack).toBeUndefined();
  });

  it("knows which built-in version takes the place of a stored one", () => {
    const pairs = [
      ["3", "2", true],
      ["2.0.0", "2.0.0", true],
      ["2.10.0", "2.9.0", true],
      ["2.0.0", "2.0.0-rc.1", true],
      ["2.0.0-rc.1", "2.0.0", false],
      ["1.0.0", "2.0.0", false],
      // No order: a commit's hash, and the built-in version of an app whose manifest cannot be read.
      ["9f8e7d6", "1a2b3c4", false],
      ["9f8e7d6", "9f8e7d6", true],
      ["builtin", "2.0.0", false],
    ] as const;
    for (const [builtin, version, newer] of pairs)
      expect([builtin, version, isBuiltinNewer(builtin, version)]).toEqual([builtin, version, newer]);
  });

  it("rolls back after maxFailedStarts launches without markReady, to the last good version", () => {
    let s = state({ active: "2.0.0", lastGood: "1.1.0" });
    s = decideLaunch(s, 2, all).state; // 1st start, never ready
    expect(s.failedStarts).toBe(1);
    s = decideLaunch(s, 2, all).state; // 2nd start, never ready
    expect(s.failedStarts).toBe(2);
    const d = decideLaunch(s, 2, all);
    expect(d.version).toBe("1.1.0");
    expect(d.rolledBack).toEqual({ from: "2.0.0", to: "1.1.0", reason: "failed-starts" });
    expect(d.state.bad).toEqual(["2.0.0"]);
  });

  it("rolls back after a ready timeout, to the built-in version when there is no last good one", () => {
    const d = decideLaunch(state({ active: "2.0.0", failedStarts: 1, timedOut: true }), 2, all);
    expect(d.version).toBeNull();
    expect(d.rolledBack).toEqual({ from: "2.0.0", to: null, reason: "not-ready" });
  });

  it("falls back to the built-in version when the last good one is no longer stored", () => {
    const d = decideLaunch(state({ active: "2.0.0", lastGood: "1.1.0", timedOut: true }), 2, (v) => v === "2.0.0");
    expect(d.version).toBeNull();
  });

  it("never applies a pending version marked bad", () => {
    const d = decideLaunch(state({ active: "1.1.0", pending: "2.0.0", bad: ["2.0.0"] }), 2, all);
    expect(d.version).toBe("1.1.0");
    expect(d.state.pending).toBeNull();
  });

  it("runs the built-in version while the kill switch is on", () => {
    const d = decideLaunch(state({ active: "2.0.0", pending: "2.1.0", killed: true }), 2, all);
    expect(d.version).toBeNull();
    expect(d.rolledBack).toEqual({ from: "2.0.0", to: null, reason: "killed" });
    expect(d.state.pending).toBeNull();
  });

  it("does not change the state it was given", () => {
    const s = state({ active: "2.0.0", timedOut: true });
    decideLaunch(s, 2, all);
    expect(s).toEqual(state({ active: "2.0.0", timedOut: true }));
  });
});

describe("staged rollout", () => {
  it("gives a device a stable bucket per release", () => {
    expect(rolloutBucket("tv-1", "hello", "2.0.0")).toBe(rolloutBucket("tv-1", "hello", "2.0.0"));
    const b = rolloutBucket("tv-1", "hello", "2.0.0");
    expect(b).toBeGreaterThanOrEqual(0);
    expect(b).toBeLessThan(100);
  });

  it("takes about the given percent of devices, and only adds devices as the percent grows", () => {
    const ids = Array.from({ length: 4000 }, (_, i) => `device-${i}`);
    const at = (p: number) => ids.filter((id) => inRollout(id, "hello", "2.0.0", p));
    expect(at(0)).toHaveLength(0);
    expect(at(100)).toHaveLength(ids.length);
    const ten = at(10);
    expect(ten.length).toBeGreaterThan(320);
    expect(ten.length).toBeLessThan(480);
    const fifty = at(50);
    expect(fifty.length).toBeGreaterThan(1850);
    expect(fifty.length).toBeLessThan(2150);
    expect(ten.every((id) => fifty.indexOf(id) >= 0)).toBe(true);
  });

  it("mixes devices again for another version", () => {
    const ids = Array.from({ length: 2000 }, (_, i) => `device-${i}`);
    const a = ids.filter((id) => inRollout(id, "hello", "2.0.0", 10));
    const b = ids.filter((id) => inRollout(id, "hello", "2.1.0", 10));
    expect(a.filter((id) => b.indexOf(id) >= 0).length).toBeLessThan(a.length / 2);
  });
});

describe("needsStoreUpdate (compat refusal)", () => {
  const shell = { version: "1.4.0", shared: { "solid-js": { version: "2.0.5", singleton: true } } };
  const release = (over = {}) => ({
    app: "hello",
    version: "2.0.0",
    builtAt: "",
    entry: "mf-manifest.json",
    remoteEntry: "remoteEntry.js",
    shared: [{ name: "solid-js", requiredVersion: "^2.0.0", singleton: true }],
    files: [],
    ...over,
  });

  it("lets a release run when the shell is new enough", () => {
    expect(needsStoreUpdate(release({ minShell: "1.4.0" }), shell)).toBeUndefined();
  });

  it("refuses a release that needs a newer shell", () => {
    expect(needsStoreUpdate(release({ minShell: "1.5.0" }), shell)).toEqual({ minShell: "1.5.0", issues: [] });
  });

  it("refuses a release that needs newer shared singletons than the shell has", () => {
    const r = release({ shared: [{ name: "solid-js", requiredVersion: "^2.1.0", singleton: true }] });
    expect(needsStoreUpdate(r, shell)).toEqual({ issues: [{ name: "solid-js", required: "^2.1.0", host: "2.0.5" }] });
  });
});
