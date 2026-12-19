// Remote buttons to DOM-shaped key events, so key handlers written for the browser (and
// @vie-stack/focus) work unchanged.
import { createHostEvent, type HostEvent } from "./events";

/** A button of the Siri Remote that the app gets as a key. */
export type RemoteButton = "up" | "down" | "left" | "right" | "select" | "menu" | "playPause";

/** The key event a button raises: its `key` and legacy `keyCode`. */
export interface RemoteKey {
  key: string;
  keyCode: number;
}

/**
 * The key each button raises: the arrows, `Enter` for Select, `Backspace` (8) for Menu, which
 * `@vie-stack/focus` maps to `back`, and `MediaPlayPause` (179) for Play/Pause.
 */
export const REMOTE_KEYS: Readonly<Record<RemoteButton, RemoteKey>> = {
  up: { key: "ArrowUp", keyCode: 38 },
  down: { key: "ArrowDown", keyCode: 40 },
  left: { key: "ArrowLeft", keyCode: 37 },
  right: { key: "ArrowRight", keyCode: 39 },
  select: { key: "Enter", keyCode: 13 },
  menu: { key: "Backspace", keyCode: 8 },
  playPause: { key: "MediaPlayPause", keyCode: 179 },
};

/** A key event as the bridge dispatches it. */
export interface RemoteKeyEvent extends HostEvent {
  readonly key: string;
  readonly code: string;
  readonly keyCode: number;
  readonly which: number;
  /** `true` on the `keydown`s a held button repeats. */
  readonly repeat: boolean;
}

/** Where the bridge dispatches its events: `document`, after `installShims()`. */
export interface KeyTarget {
  dispatchEvent(event: HostEvent): boolean;
}

/** Options of {@link createKeyBridge}. */
export interface KeyBridgeOptions {
  /** Where the events go. Default `document` (after `installShims`, they bubble to `window`). */
  target?: KeyTarget;
  /** Milliseconds a button is held before its first repeated `keydown`. 0: no repeats. Default 400. */
  repeatDelay?: number;
  /** Milliseconds between repeated `keydown`s. Default 100. */
  repeatInterval?: number;
  /** The buttons that repeat while held. Default the four arrows. */
  repeatButtons?: RemoteButton[];
}

/** Turns presses of remote buttons into `keydown` and `keyup` events. */
export interface KeyBridge {
  /**
   * The button went down: a `keydown`, then repeated ones while it is held (for the repeat
   * buttons). Returns whether a listener called `preventDefault()`: the app handled it.
   */
  press(button: RemoteButton): boolean;
  /** The button came up: its repeats stop and a `keyup` is dispatched. Returns as `press` does. */
  release(button: RemoteButton): boolean;
  /** A press with no hold: `keydown` then `keyup`. Returns the `keydown`'s result. */
  tap(button: RemoteButton): boolean;
  /** Whether the button is down. */
  isDown(button: RemoteButton): boolean;
  /** Releases every held button (the app leaves the screen: their `up` will not come). */
  releaseAll(): void;
}

/** A key bridge. Each event goes to `target`, `document` by default. */
export function createKeyBridge(options: KeyBridgeOptions = {}): KeyBridge {
  const delay = options.repeatDelay === undefined ? 400 : options.repeatDelay;
  const interval = options.repeatInterval === undefined ? 100 : options.repeatInterval;
  const repeating = options.repeatButtons || ["up", "down", "left", "right"];
  const held = new Map<RemoteButton, ReturnType<typeof setTimeout> | undefined>();

  const target = (): KeyTarget => {
    const t = options.target || (globalThis as { document?: KeyTarget }).document;
    if (!t || typeof t.dispatchEvent !== "function")
      throw new Error("The key bridge has no target: call installShims() first, or pass a target.");
    return t;
  };
  const send = (type: "keydown" | "keyup", button: RemoteButton, repeat: boolean): boolean => {
    const k = REMOTE_KEYS[button];
    const event = createHostEvent<Omit<RemoteKeyEvent, keyof HostEvent>>(
      type,
      {},
      {
        key: k.key,
        code: k.key,
        keyCode: k.keyCode,
        which: k.keyCode,
        repeat,
      },
    );
    target().dispatchEvent(event);
    return event.defaultPrevented;
  };
  const stop = (button: RemoteButton) => {
    const timer = held.get(button);
    if (timer !== undefined) clearTimeout(timer);
  };
  const repeat = (button: RemoteButton) => {
    // The next one is set first: a listener that releases the button clears it.
    held.set(
      button,
      setTimeout(() => repeat(button), interval),
    );
    send("keydown", button, true);
  };

  const bridge: KeyBridge = {
    press(button) {
      stop(button);
      held.set(
        button,
        delay > 0 && repeating.indexOf(button) >= 0 ? setTimeout(() => repeat(button), delay) : undefined,
      );
      return send("keydown", button, false);
    },
    release(button) {
      stop(button);
      held.delete(button);
      return send("keyup", button, false);
    },
    tap(button) {
      const handled = bridge.press(button);
      bridge.release(button);
      return handled;
    },
    isDown: (button) => held.has(button),
    releaseAll() {
      const buttons: RemoteButton[] = [];
      held.forEach((_t, b) => buttons.push(b));
      for (const b of buttons) bridge.release(b);
    },
  };
  return bridge;
}
