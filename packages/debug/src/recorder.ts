import { EventBuffer } from "./buffer";
import { recordInput } from "./input";
import { recordConsole, recordErrors } from "./logs";
import { recordNetwork } from "./network";
import { readEnvironment, recordNavigation, recordPage } from "./page";
import { redactRecording } from "./redact";
import { cut, MAX_TEXT, toPlain } from "./serialize";
import { sameTarget, type Session } from "./session";
import { recordFrames, recordLongTasks } from "./slow";
import { protect, resolveTarget } from "./target";
import type {
  AppInfo,
  BugRecord,
  DebugSource,
  Environment,
  FocusRecord,
  MarkRecord,
  Recorder,
  RecorderOptions,
  Recording,
  Screenshot,
  ScreenshotResult,
  StateRecord,
  Target,
} from "./types";

const MAX_DATA = 4000;
const MAX_STATE = 20000;
const MAX_SCREENSHOT = 4000000;
// The state after an error is read at most this often: an app that throws on every frame pays for it once.
const STATE_EVERY = 5000;

const clock = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());

/**
 * Makes a recorder. Nothing is touched until `start()`, and nothing is ever sent: `export()` only returns
 * the recording.
 *
 * ```ts
 * const recorder = createRecorder({ app: { name: "Shop", version: "2.1.0" }, keepLast: { seconds: 60 } });
 * recorder.start();
 * // later, when a person sees the bug:
 * recorder.bug("The price is missing");
 * const recording = await recorder.export();
 * ```
 */
export function createRecorder(options: RecorderOptions = {}): Recorder {
  const sources: DebugSource[] = (options.sources || []).slice();
  const skips: Array<(event: Event) => boolean> = [];
  let session: Session | undefined;
  let buffer: EventBuffer | undefined;
  let startedAt = "";
  let began = 0;
  let ended: number | undefined;
  let environment: Environment = {};
  let screenshot: Screenshot | undefined;
  let taking: Promise<void> | undefined;
  // Whether the picture is of a bug mark. One of an export is only good for that export.
  let pictured = false;
  let stateAt = -STATE_EVERY;
  let focused: Target | undefined;
  // When the picture was taken: that can keep the main thread busy, which is not the app's doing.
  let ownWork: [number, number] = [-1, -1];

  const fail = (error: unknown) => {
    try {
      if (options.onFailure) options.onFailure(error);
    } catch {
      // The app's own handler failed: there is nobody left to tell.
    }
  };
  const attempt = <T>(work: () => T): T | undefined => {
    try {
      return work();
    } catch (error) {
      fail(error);
      return undefined;
    }
  };
  const now = () => Math.round(ended !== undefined ? ended : clock() - began);

  const readState = (reason: StateRecord["reason"]): StateRecord | undefined => {
    const state: Record<string, unknown> = {};
    let any = false;
    for (const source of sources) {
      if (!source.getState) continue;
      attempt(() => {
        const value = source.getState!();
        if (value === undefined) return;
        state[source.name] = toPlain(value, MAX_STATE, options.sensitiveNames);
        any = true;
      });
    }
    return any ? { t: now(), type: "state", reason, state } : undefined;
  };
  const addState = (reason: StateRecord["reason"]) => {
    const record = readState(reason);
    if (record && buffer) buffer.add(record, now());
  };

  const takeScreenshot = () => {
    const take = options.screenshot;
    if (!take) return;
    const t = now();
    const of = buffer;
    const next = Promise.resolve()
      .then(() => {
        ownWork = [now(), Infinity];
        return take();
      })
      .then(toDataUrl)
      .then((data) => {
        ownWork[1] = now();
        // A recording started since: the picture belongs to the one before.
        if (of !== buffer || !data) return;
        if (data.length > MAX_SCREENSHOT) throw new Error(`The screenshot is too large (${data.length} characters).`);
        screenshot = { t, data };
      })
      .catch((error) => {
        ownWork[1] = now();
        fail(error);
      });
    // The export waits for it, but not for one that never comes.
    taking = Promise.race([next, new Promise<void>((resolve) => setTimeout(resolve, 5000))]).then(() => {
      if (ownWork[1] === Infinity) ownWork[1] = now();
    });
  };

  return {
    get recording() {
      return !!session;
    },
    start() {
      if (session) return;
      const win = typeof window === "undefined" || !window.addEventListener ? undefined : window;
      const last = options.keepLast || {};
      buffer = new EventBuffer({
        events: Math.max(2, Math.min(last.events || Infinity, options.maxEvents || 3000)),
        chars: options.maxChars || 2000000,
        age: (last.seconds || 0) * 1000,
      });
      startedAt = new Date().toISOString();
      began = clock();
      ended = undefined;
      screenshot = undefined;
      taking = undefined;
      pictured = false;
      stateAt = -STATE_EVERY;
      focused = undefined;
      ownWork = [-1, -1];
      environment = readEnvironment(win);
      const kept = buffer;
      const s: Session = {
        live: true,
        window: win,
        options,
        now,
        add(event) {
          if (event.type === "slow" && event.t + event.duration >= ownWork[0] && event.t <= ownWork[1]) return event;
          kept.add(event, event.t);
          return event;
        },
        run(work) {
          if (!s.live) return;
          attempt(work);
        },
        skipped: (event) => skips.some((skip) => skip(event)),
        target: (request) => resolveTarget(sources, request, !!options.characterKeys, fail),
        onError() {
          if (now() - stateAt < STATE_EVERY) return;
          stateAt = now();
          addState("error");
        },
        undo: [],
      };
      session = s;
      const parts = options.record || {};
      // One part that a platform refuses leaves the others working.
      if (parts.errors !== false) attempt(() => recordErrors(s));
      if (parts.console !== false) attempt(() => recordConsole(s));
      if (parts.network !== false) attempt(() => recordNetwork(s));
      if (parts.navigation !== false) attempt(() => recordNavigation(s));
      if (parts.page !== false) attempt(() => recordPage(s));
      if (parts.longTasks !== false) attempt(() => recordLongTasks(s));
      if (parts.frames) attempt(() => recordFrames(s));
      attempt(() => recordInput(s));
    },
    stop() {
      const s = session;
      if (!s) return;
      for (const undo of s.undo.reverse()) attempt(undo);
      ended = clock() - began;
      s.live = false;
      session = undefined;
    },
    mark(name, data) {
      if (!session) return;
      attempt(() => {
        const record: MarkRecord = { t: now(), type: "mark", name: cut(String(name), 200) };
        if (data !== undefined) record.data = toPlain(data, MAX_DATA, options.sensitiveNames);
        buffer!.add(record, record.t);
      });
    },
    bug(note) {
      if (!session) return;
      attempt(() => {
        const record: BugRecord = { t: now(), type: "bug" };
        if (note) record.note = cut(String(note), MAX_TEXT);
        buffer!.add(record, record.t);
        addState("bug");
        pictured = true;
        takeScreenshot();
      });
    },
    focus(target) {
      if (!session) return;
      attempt(() => {
        const kept = protect(target, !!options.characterKeys);
        if (sameTarget(kept, focused)) return;
        focused = kept;
        const record: FocusRecord = { t: now(), type: "focus", target: kept };
        buffer!.add(record, record.t);
      });
    },
    addSource(source) {
      sources.push(source);
      return () => {
        const i = sources.indexOf(source);
        if (i >= 0) sources.splice(i, 1);
      };
    },
    ignore(skip) {
      skips.push(skip);
      return () => {
        const i = skips.indexOf(skip);
        if (i >= 0) skips.splice(i, 1);
      };
    },
    async export() {
      if (session && !pictured) takeScreenshot();
      if (taking) await taking;
      const at = now();
      const events = buffer ? buffer.read(at) : [];
      const state = session && readState("export");
      if (state) events.push(state);
      const recording: Recording = {
        format: "js-stack-debug",
        version: 1,
        startedAt: startedAt || new Date().toISOString(),
        duration: startedAt ? at : 0,
        dropped: buffer ? buffer.dropped : 0,
        environment,
        events,
      };
      if (options.app) recording.app = toPlain(options.app, MAX_DATA, options.sensitiveNames) as AppInfo;
      if (screenshot) recording.screenshot = screenshot;
      return redactRecording(recording, options);
    },
  };
}

function toDataUrl(picture: ScreenshotResult): string | undefined | Promise<string> {
  if (!picture) return undefined;
  if (typeof picture === "string") return picture.startsWith("data:image/") ? picture : undefined;
  if ("toDataURL" in picture) return picture.toDataURL("image/png");
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(picture);
  });
}
