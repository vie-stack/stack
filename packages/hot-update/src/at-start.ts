// An update of a mini app taken during the start, before the mini app loads, with a time limit:
//
//   import { createHotUpdateAtStart } from "@js-stack/hot-update/at-start";
//   const updates = createHotUpdateAtStart({ ...the options of createHotUpdate, startTimeout: 5000 });
//
// It is made of two launches of `createHotUpdate` in one page: the first chooses what to run and checks the
// channel; when a new version is stored in time, a second one applies it, before any mini app code ran.
import {
  createHotUpdate,
  type HotUpdate,
  type HotUpdateOptions,
  type HotUpdateStatus,
  type Launch,
} from "./hot-update";
import type { AppState } from "./select";
import { indexedDbStore, type HotStore } from "./store";

/** Options of {@link createHotUpdateAtStart}: those of `createHotUpdate`, and the time limits. */
export interface HotUpdateAtStartOptions extends Omit<HotUpdateOptions, "checkOnStart"> {
  /**
   * Milliseconds `start()` waits, from its call, for the channel's manifest and a new version. One that is
   * stored by then runs in this launch; a later one is kept and runs at the next launch. Default `5000`.
   */
  startTimeout?: number;
  /**
   * Milliseconds of `startTimeout` the manifest itself has: when it has not come by then (a slow or missing
   * network) the mini app starts at once, and the check goes on in the background. Default `1500`.
   */
  checkTimeout?: number;
}

/**
 * `createHotUpdate` that takes an update during the start: `start()`, which the plugin calls at the mini
 * app's first load, waits for the check up to `startTimeout`. A version stored in time runs in this launch, with no
 * reload; else the version the device has runs. `launch().atStart` says how it went, and the status is
 * `applying` between the download and the start of the new version.
 *
 * ```ts
 * const updates = createHotUpdateAtStart({
 *   app: "news",
 *   url: "https://cdn.example.com/news/",
 *   builtin: "./builtin/news/",
 *   publicKeys: { "2026-01": { kty: "EC", crv: "P-256", x: "...", y: "..." } },
 *   shellVersion: "1.4.0",
 *   shared: () => host.shared(),
 *   startTimeout: 5000,
 *   onStatus: (s) => s.state === "downloading" && splash.progress(s.done / s.total),
 * });
 * ```
 */
export function createHotUpdateAtStart(options: HotUpdateAtStartOptions): HotUpdate {
  const startTimeout = options.startTimeout === undefined ? 5000 : options.startTimeout;
  const checkTimeout = options.checkTimeout === undefined ? 1500 : options.checkTimeout;
  const readyTimeout = options.readyTimeout === undefined ? 30000 : options.readyTimeout;
  const store = options.store || indexedDbStore();

  let current: HotUpdateStatus = { state: "idle" };
  let waiting = true;
  // What the check found in time asks for another choice of what runs.
  let changed = false;
  let earlier: Launch["rolledBack"];
  let atStart: Launch["atStart"];
  let saved: AppState | undefined;
  let starting: Promise<Launch> | undefined;
  let decided = false;

  const make = (over: Partial<HotUpdateOptions>) => {
    const made: HotUpdate = createHotUpdate({
      ...options,
      store,
      checkOnStart: false,
      ...over,
      onStatus(status) {
        // The first launch, once another took its place, has nothing more to say (its ready timer).
        if (made !== hot) return;
        if (waiting) {
          if (status.state === "ready") {
            changed = true;
            status = { state: "applying", version: status.version };
          } else if (status.state === "killed" && hot.launch()!.source === "stored") changed = true;
        }
        set(status);
      },
    });
    return made;
  };
  const set = (status: HotUpdateStatus) => {
    current = status;
    if (options.onStatus) options.onStatus(status);
  };

  // The store as the first launch sees it. While it waits no mini app code runs, so what it saves does not count
  // this start as a failed one: an app closed on its splash screen says nothing about the version.
  const first = new Proxy(store, {
    get(target, key: keyof HotStore) {
      if (key !== "setState") return (...args: unknown[]) => (target[key] as (...a: unknown[]) => unknown)(...args);
      return (app: string, state: AppState) => {
        if (changed && !waiting) return Promise.resolve();
        saved = state;
        const failedStarts = waiting && state.active ? state.failedStarts - 1 : state.failedStarts;
        return target.setState(app, { ...state, failedStarts });
      };
    },
  });
  // Its ready timer runs from the launch choice: the wait is added.
  let hot = make({ store: first, readyTimeout: readyTimeout && readyTimeout + startTimeout });

  async function start(): Promise<Launch> {
    const timeout = new Promise<void>((resolve) => {
      setTimeout(resolve, startTimeout);
      // The manifest is late: no wait for it (only a download keeps the app waiting).
      setTimeout(() => current.state !== "downloading" && resolve(), checkTimeout);
    });
    earlier = (await hot.start()).rolledBack;
    const result = await Promise.race([hot.check(), timeout]);
    waiting = false;
    atStart = changed ? "applied" : !result ? "late" : result.state === "error" ? "failed" : "no-update";
    if (changed) {
      hot = make({});
      const { version } = await hot.start();
      if (current.state === "applying") set({ state: "up-to-date", version });
    } else if (saved) await store.setState(options.app, saved).catch(() => undefined);
    decided = true;
    return launch()!;
  }

  // `hot.launch()` changes when a stored version cannot be loaded.
  function launch(): Launch | undefined {
    if (!decided) return undefined;
    const out: Launch = { ...hot.launch()!, atStart };
    if (earlier && !out.rolledBack) out.rolledBack = earlier;
    return out;
  }

  const updates: HotUpdate = {
    app: options.app,
    plugin: {
      name: hot.plugin.name,
      async beforeLoadApp(args) {
        if (args.name !== options.app) return;
        await updates.start();
        return hot.plugin.beforeLoadApp!(args);
      },
      fetch: (...args) => hot.plugin.fetch!(...args),
      loadEntry: (...args) => hot.plugin.loadEntry!(...args),
      createScript: (...args) => hot.plugin.createScript!(...args),
      createLink: (...args) => hot.plugin.createLink!(...args),
    },
    start: () => (starting ||= start()),
    edit: (change) => updates.start().then(() => hot.edit(change)),
    check: () => updates.start().then(() => hot.check()),
    markReady: () => updates.start().then(() => hot.markReady()),
    applyNow: () => updates.start().then(() => hot.applyNow()),
    status: () => current,
    launch,
  };
  return updates;
}
