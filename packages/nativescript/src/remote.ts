// The Siri Remote's buttons, read with UIKit gesture recognizers, into a key bridge.
import type { KeyBridge, RemoteButton } from "./keys";

/** What the Menu button does after the app got its `keydown`. */
export type MenuMode =
  /** Goes to the system (Home) when no listener called `preventDefault()`; stays in the app when one did. */
  | "unhandled"
  /** Always goes to the system too: for an app with no screen to go back from. */
  | "system"
  /** Never goes to the system. tvOS App Review expects Menu to leave the app's first screen. */
  | "app";

/** One press, as {@link RemoteOptions.onPress} gets it. */
export interface RemotePress {
  button: RemoteButton;
  /** `down` when the button went down, `up` when it came up (or the press was cancelled). */
  phase: "down" | "up";
  /** Whether a listener called `preventDefault()`. */
  handled: boolean;
  /** Whether the press went on to the system (an unhandled Menu). */
  toSystem: boolean;
}

/** Options of {@link bindRemote}. */
export interface RemoteOptions {
  /** See {@link MenuMode}. Default `"unhandled"`. */
  menu?: MenuMode;
  /** Called after every press, for logs. */
  onPress?(press: RemotePress): void;
  /** The NativeScript runtime's globals (`UIGestureRecognizer`, ...). Default `globalThis` (tests pass fakes). */
  runtime?: object;
}

/** What {@link bindRemote} returns. */
export interface RemoteBinding {
  /** Stops reading the remote: the recognizers leave the view. */
  unbind(): void;
  /**
   * Stops reading every button but `keep`, which then reach the views below and the system as
   * if the remote were not bound (a native player shown over the canvas takes the remote).
   */
  pause(keep?: RemoteButton[]): void;
  /** Reads every button again. */
  resume(): void;
}

/** A view that takes gesture recognizers. */
export interface RecognizerHost {
  addGestureRecognizer(recognizer: object): void;
  removeGestureRecognizer(recognizer: object): void;
}

/** The app's window, `Application.ios.window` (or any view to read the remote on). */
export interface RemoteWindow extends RecognizerHost {
  rootViewController?: { view: RecognizerHost | null } | null;
}

/** `UIPressType` of each button. */
export const PRESS_TYPES: Readonly<Record<RemoteButton, number>> = {
  up: 0,
  down: 1,
  left: 2,
  right: 3,
  select: 4,
  menu: 5,
  playPause: 6,
};

// UIGestureRecognizerState
const BEGAN = 1;
const ENDED = 3;
const CANCELLED = 4;
const FAILED = 5;

interface NativeSet {
  readonly allObjects: { readonly count: number; objectAtIndex(i: number): { readonly type: number } };
}

interface Recognizer {
  state: number;
  enabled: boolean;
  allowedPressTypes: unknown;
  delegate: object | null;
  /** Ours: what this recognizer reports to. */
  button?: Channel | null;
}

interface NativeClass<T> {
  new (): T;
  extend(methods: object, options?: object): NativeClass<T>;
}

interface Runtime {
  NSObject: NativeClass<object>;
  UIGestureRecognizer: NativeClass<Recognizer>;
  UIGestureRecognizerDelegate: object;
}

interface Channel {
  type: number;
  began(): number;
  ended(state: number): number;
}

const classes = new WeakMap<object, { recognizer: NativeClass<Recognizer>; delegate: NativeClass<object> }>();
/** Bindings in use: the runtime drops a native object's JavaScript side once nothing holds it. */
const live: RemoteBinding[] = [];

const hasType = (presses: NativeSet, type: number) => {
  const all = presses.allObjects;
  for (let i = 0; i < all.count; i++) if (all.objectAtIndex(i).type === type) return true;
  return false;
};

function classesFor(runtime: Runtime) {
  const made = classes.get(runtime.UIGestureRecognizer);
  if (made) return made;
  // One method per selector, with every parameter declared: the runtime matches an override by
  // its name and its number of parameters.
  const recognizer = runtime.UIGestureRecognizer.extend(
    {
      pressesBeganWithEvent(
        this: Recognizer & { super?: Record<string, (...a: unknown[]) => void> },
        presses: NativeSet,
        event: object,
      ) {
        const c = this.button;
        if (c && hasType(presses, c.type)) this.state = c.began();
        else if (this.super) this.super.pressesBeganWithEvent!(presses, event);
      },
      pressesEndedWithEvent(
        this: Recognizer & { super?: Record<string, (...a: unknown[]) => void> },
        presses: NativeSet,
        event: object,
      ) {
        const c = this.button;
        if (c && hasType(presses, c.type)) this.state = c.ended(ENDED);
        else if (this.super) this.super.pressesEndedWithEvent!(presses, event);
      },
      pressesCancelledWithEvent(
        this: Recognizer & { super?: Record<string, (...a: unknown[]) => void> },
        presses: NativeSet,
        event: object,
      ) {
        const c = this.button;
        if (c && hasType(presses, c.type)) this.state = c.ended(CANCELLED);
        else if (this.super) this.super.pressesCancelledWithEvent!(presses, event);
      },
    },
    { name: "VieStackRemoteRecognizer" },
  );
  const delegate = runtime.NSObject.extend(
    {
      // Two buttons held at once are both read.
      gestureRecognizerShouldRecognizeSimultaneouslyWithGestureRecognizer(a: Recognizer, b: Recognizer): boolean {
        return !!(a && a.button && b && b.button);
      },
    },
    { name: "VieStackRemoteDelegate", protocols: [runtime.UIGestureRecognizerDelegate] },
  );
  const out = { recognizer, delegate };
  classes.set(runtime.UIGestureRecognizer, out);
  return out;
}

/**
 * Reads the Siri Remote's buttons (arrows, Select, Menu, Play/Pause) on the app's window and
 * presses them on `bridge`: a held arrow repeats its `keydown` through the bridge. One gesture
 * recognizer per button takes its presses from the system, so the app gets them; an unhandled
 * Menu (see {@link MenuMode}) is let go instead, and the system takes the app to the Home screen.
 * Swipes on the touch surface are not read. tvOS only: it throws where UIKit's recognizers are
 * missing.
 */
export function bindRemote(bridge: KeyBridge, window: RemoteWindow, options: RemoteOptions = {}): RemoteBinding {
  const runtime = (options.runtime || globalThis) as Partial<Runtime>;
  if (!runtime.UIGestureRecognizer || !runtime.NSObject || !runtime.UIGestureRecognizerDelegate)
    throw new Error("bindRemote: UIGestureRecognizer is missing. It reads the Siri Remote on tvOS only.");
  const native = classesFor(runtime as Runtime);
  const menu = options.menu || "unhandled";
  const report = options.onPress || (() => {});
  const root = window.rootViewController && window.rootViewController.view;
  // The recognizers go on the root view controller's view: presses reach the recognizers of the
  // views from the focused one up to it, not the window's.
  const view: RecognizerHost = root || window;
  const delegate = new native.delegate();
  const recognizers: { button: RemoteButton; recognizer: Recognizer }[] = [];

  for (const button of Object.keys(PRESS_TYPES) as RemoteButton[]) {
    let down = false;
    const channel: Channel = {
      type: PRESS_TYPES[button],
      began() {
        const handled = bridge.press(button);
        const toSystem = button === "menu" && (menu === "system" || (menu === "unhandled" && !handled));
        if (toSystem) {
          // Failed: the press goes on to the responders and the system. A failed recognizer hears
          // nothing more of the press, so its keyup goes now.
          bridge.release(button);
          report({ button, phase: "down", handled, toSystem });
          return FAILED;
        }
        down = true;
        report({ button, phase: "down", handled, toSystem });
        return BEGAN;
      },
      ended(state) {
        if (!down) return state;
        down = false;
        const handled = bridge.release(button);
        report({ button, phase: "up", handled, toSystem: false });
        return state;
      },
    };
    const recognizer = new native.recognizer();
    recognizer.button = channel;
    recognizer.allowedPressTypes = [PRESS_TYPES[button]];
    recognizer.delegate = delegate;
    view.addGestureRecognizer(recognizer);
    recognizers.push({ button, recognizer });
  }

  const enable = (keep: RemoteButton[] | null) => {
    for (const r of recognizers) r.recognizer.enabled = keep === null || keep.indexOf(r.button) >= 0;
  };
  const binding: RemoteBinding = {
    unbind() {
      const i = live.indexOf(binding);
      if (i < 0) return;
      live.splice(i, 1);
      for (const r of recognizers) {
        view.removeGestureRecognizer(r.recognizer);
        r.recognizer.delegate = null;
        r.recognizer.button = null;
      }
      bridge.releaseAll();
    },
    pause(keep = []) {
      enable(keep);
    },
    resume() {
      enable(null);
    },
  };
  live.push(binding);
  return binding;
}
