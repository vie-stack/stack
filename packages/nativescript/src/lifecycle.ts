// The app going to the background and back: no frame is drawn while it is away (tvOS ends an app
// that makes GL calls in the background), and the page hears it as a browser tab would.
import { createHostEvent } from "./events";
import type { KeyBridge } from "./keys";

/** Holds `requestAnimationFrame` callbacks while the app is in the background. */
export interface FrameGate {
  /** Whether frames are held. */
  readonly paused: boolean;
  /** Holds every frame callback from now on: none runs until {@link FrameGate.resume}. */
  pause(): void;
  /** Lets frames run again; the callbacks held meanwhile run on the next frame. */
  resume(): void;
  /** Gives `requestAnimationFrame` and `cancelAnimationFrame` back as they were. */
  uninstall(): void;
}

type Raf = (cb: (t: number) => void) => number;
type Host = Record<string, unknown> & { window?: Record<string, unknown> };

/**
 * Wraps the global `requestAnimationFrame` (and `window`'s) so that {@link FrameGate.pause} holds
 * every frame: the renderer's loop, animations and anything else on frames stop where they are,
 * and go on from there on {@link FrameGate.resume}. Install it before the app's code runs: code
 * that keeps the function it found (`const raf = requestAnimationFrame`) keeps the ungated one.
 */
export function createFrameGate(host: object = globalThis): FrameGate {
  const h = host as Host;
  const win = (h.window || h) as Host;
  const nativeRaf = (h.requestAnimationFrame || win.requestAnimationFrame) as Raf | undefined;
  const nativeCancel = (h.cancelAnimationFrame || win.cancelAnimationFrame) as ((id: number) => void) | undefined;
  if (typeof nativeRaf !== "function") throw new Error("createFrameGate: there is no requestAnimationFrame to gate.");
  let paused = false;
  let ids = 0;
  // Our id -> the native id while it waits for a frame, or the callback while it is held.
  const pending = new Map<number, number>();
  const held = new Map<number, (t: number) => void>();

  const schedule = (id: number, cb: (t: number) => void) => {
    pending.set(
      id,
      nativeRaf.call(win, (t: number) => {
        pending.delete(id);
        // Paused between the request and the frame: hold it.
        if (paused) held.set(id, cb);
        else cb(t);
      }),
    );
  };
  const raf: Raf = (cb) => {
    const id = ++ids;
    if (paused) held.set(id, cb);
    else schedule(id, cb);
    return id;
  };
  const cancel = (id: number) => {
    held.delete(id);
    const n = pending.get(id);
    if (n !== undefined) {
      pending.delete(id);
      if (typeof nativeCancel === "function") nativeCancel.call(win, n);
    }
  };
  const targets = win === h ? [h] : [h, win];
  for (const t of targets) {
    t.requestAnimationFrame = raf;
    t.cancelAnimationFrame = cancel;
  }
  return {
    get paused() {
      return paused;
    },
    pause() {
      paused = true;
    },
    resume() {
      if (!paused) return;
      paused = false;
      const list: [number, (t: number) => void][] = [];
      held.forEach((cb, id) => list.push([id, cb]));
      held.clear();
      for (const [id, cb] of list) schedule(id, cb);
    },
    uninstall() {
      for (const t of targets) {
        if (t.requestAnimationFrame === raf) t.requestAnimationFrame = nativeRaf;
        if (t.cancelAnimationFrame === cancel) t.cancelAnimationFrame = nativeCancel;
      }
    },
  };
}

/** The part of NativeScript's `Application` the lifecycle listens on. */
export interface AppEvents {
  on(event: string, handler: (...args: unknown[]) => void): void;
  off(event: string, handler: (...args: unknown[]) => void): void;
}

/** Options of {@link bindLifecycle}. */
export interface LifecycleOptions {
  /** The frames to hold in the background. */
  gate: FrameGate;
  /** Its held buttons are released on suspend: their `up` will not come. */
  bridge?: KeyBridge;
  /**
   * `document`, whose `visibilityState` and `hidden` follow the app and which gets a
   * `visibilitychange` event each time (a video can pause on it, as in a browser tab). Default
   * the global `document`, if any.
   */
  document?: object;
  /** Called after the app went to the background. */
  onSuspend?(): void;
  /** Called after it came back. */
  onResume?(): void;
}

/** What {@link bindLifecycle} returns. */
export interface LifecycleBinding {
  /** Whether the app is in the background. */
  readonly suspended: boolean;
  /** Stops listening (frames stay as they are). */
  unbind(): void;
}

/**
 * Pauses the frames when NativeScript's `Application` raises `suspend` (the app left the screen:
 * Home, an unhandled Menu) and resumes them on `resume`. On suspend the held buttons are released
 * first, and `document` becomes `hidden` with a `visibilitychange` event; on resume it becomes
 * `visible` again, then frames go on.
 */
export function bindLifecycle(application: AppEvents, options: LifecycleOptions): LifecycleBinding {
  const doc = (options.document || (globalThis as { document?: object }).document) as
    (Record<string, unknown> & { dispatchEvent?: (e: unknown) => boolean }) | undefined;
  let suspended = false;
  const visibility = (hidden: boolean) => {
    if (!doc) return;
    for (const [name, value] of [
      ["hidden", hidden],
      ["visibilityState", hidden ? "hidden" : "visible"],
    ] as const)
      try {
        Object.defineProperty(doc, name, { value, configurable: true, writable: true });
      } catch {
        // A sealed document keeps its own.
      }
    if (typeof doc.dispatchEvent === "function")
      doc.dispatchEvent(createHostEvent("visibilitychange", { bubbles: true, cancelable: false }));
  };
  const suspend = () => {
    if (suspended) return;
    suspended = true;
    if (options.bridge) options.bridge.releaseAll();
    visibility(true);
    options.gate.pause();
    if (options.onSuspend) options.onSuspend();
  };
  const resume = () => {
    if (!suspended) return;
    suspended = false;
    visibility(false);
    options.gate.resume();
    if (options.onResume) options.onResume();
  };
  application.on("suspend", suspend);
  application.on("resume", resume);
  return {
    get suspended() {
      return suspended;
    },
    unbind() {
      application.off("suspend", suspend);
      application.off("resume", resume);
    },
  };
}
