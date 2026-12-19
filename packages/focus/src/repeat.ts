// @vie-stack/focus/repeat: held keys and long presses on top of the focus engine. Import it from
// "@vie-stack/focus/repeat"; the root entry never imports it.
import type { FocusEngine } from "./engine";
import { isDirection, keyAction, type Action, type KeyLike, type KeyMap } from "./keys";

/** A key event as the key handler reads it: a `KeyboardEvent` has these. */
export interface RepeatKeyLike extends KeyLike {
  /** `true` for the auto-repeat key-downs of a held key. */
  repeat?: boolean;
}

/** Options of {@link createKeyRepeat}. */
export interface KeyRepeatOptions {
  /** The key map. Default: the engine's default map. */
  map?: KeyMap;
  /**
   * A held arrow moves again only after the previous move was drawn: call `drawn()` after each
   * frame (`renderer.onFrame(() => keys.drawn())`). Repeats that come before are dropped, so focus
   * never runs ahead of what the screen shows. Default `true`.
   */
  waitForFrame?: boolean;
  /** With `waitForFrame`, a repeat moves anyway when the last move is this many ms old (no frame came). Default 200. */
  maxWait?: number;
  /** Least milliseconds between two moves of a held arrow. Default 0. */
  interval?: number;
  /** Once an arrow is held for `after` ms, each repeat moves `step` items. Default: no acceleration. */
  accelerate?: { after: number; step: number };
  /**
   * Long presses: a key of this map, held for `longPressMs`, dispatches the mapped action instead
   * of its own (`{ enter: "menu" }`: a long OK opens the context menu). Its own action is then
   * dispatched on release, or after `longPressMs` when no key-up and no repeat came (remotes that
   * drop the key-up). Default: none.
   */
  longPress?: Partial<Record<Action, Action>>;
  /** Milliseconds of a long press. Default 500. */
  longPressMs?: number;
  /** A key-down of the same key within this many ms of the last, with no key-up between, is a repeat even when `repeat` is not set. Default 250. */
  repeatWindow?: number;
  /** The clock, in ms. Default `performance.now` (else `Date.now`). */
  now?: () => number;
}

/** The key handler of {@link createKeyRepeat}. */
export interface KeyRepeat {
  /** Handles a key-down. Returns `true` when the key is one of the map's (call `preventDefault`). */
  keydown(event: RepeatKeyLike): boolean;
  /** Handles a key-up. Returns `true` when the key is one of the map's. */
  keyup(event: RepeatKeyLike): boolean;
  /** Tells it a frame was drawn: the next repeat of a held arrow may move. */
  drawn(): void;
  /** Forgets held keys and a pending long press (a page change). */
  reset(): void;
}

interface Press {
  action: Action;
  long: Action;
  repeated: boolean;
  fired: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/**
 * Key handling for held keys: repeats of an arrow wait for the frame of the previous move (and
 * `interval`), optional acceleration, and long presses. Taps go to `engine.dispatch` at once.
 */
export function createKeyRepeat(engine: FocusEngine, options: KeyRepeatOptions = {}): KeyRepeat {
  const now = options.now || (typeof performance !== "undefined" ? () => performance.now() : () => Date.now());
  const waitForFrame = options.waitForFrame !== false;
  const maxWait = options.maxWait === undefined ? 200 : options.maxWait;
  const interval = options.interval || 0;
  const window = options.repeatWindow === undefined ? 250 : options.repeatWindow;
  const longMs = options.longPressMs === undefined ? 500 : options.longPressMs;
  let held: Action | undefined;
  let heldSince = 0;
  let lastKey = 0;
  let lastMove = -Infinity;
  let undrawn = false;
  let press: Press | undefined;

  function clearPress(): void {
    if (press && press.timer !== undefined) clearTimeout(press.timer);
    press = undefined;
  }

  function moveHeld(action: Action, t: number): void {
    if (t - lastMove < interval) return;
    if (waitForFrame && undrawn && t - lastMove < maxWait) return;
    const a = options.accelerate;
    const steps = a && t - heldSince >= a.after ? Math.max(1, a.step) : 1;
    for (let i = 0; i < steps; i++) {
      const r = engine.dispatch(action);
      if (r.handledBy || !r.move || !r.move.moved) break;
    }
    lastMove = t;
    undrawn = true;
  }

  return {
    keydown(event) {
      const action = keyAction(event, options.map);
      if (action === undefined) return false;
      const t = now();
      const repeat = !!event.repeat || (held === action && t - lastKey < window);
      lastKey = t;
      if (!repeat) {
        held = action;
        heldSince = t;
      }
      const long = options.longPress && options.longPress[action];
      if (long !== undefined) {
        // A repeat never starts a press (it may come after a press resolved as a tap).
        if (repeat) {
          if (press && press.action === action) press.repeated = true;
          return true;
        }
        clearPress();
        const p: Press = { action, long, repeated: false, fired: false, timer: undefined };
        p.timer = setTimeout(() => {
          p.timer = undefined;
          if (press !== p) return;
          if (p.repeated) {
            p.fired = true;
            engine.dispatch(p.long);
          } else {
            press = undefined;
            engine.dispatch(p.action);
          }
        }, longMs);
        press = p;
        return true;
      }
      if (repeat && isDirection(action)) moveHeld(action, t);
      else {
        engine.dispatch(action);
        lastMove = t;
        undrawn = true;
      }
      return true;
    },
    keyup(event) {
      const action = keyAction(event, options.map);
      if (action === undefined) return false;
      if (held === action) held = undefined;
      const p = press;
      if (p && p.action === action) {
        clearPress();
        if (!p.fired) engine.dispatch(p.action);
      }
      return true;
    },
    drawn() {
      undrawn = false;
    },
    reset() {
      clearPress();
      held = undefined;
      undrawn = false;
    },
  };
}
