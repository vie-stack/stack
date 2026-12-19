// Events on the host's `document` and `window`. The canvas polyfill's document drops every
// listener (it has no native emitter behind it) and its window hands each event to an observable
// that copies it, so `preventDefault()` there changes nothing the sender can see. These keep the
// listeners themselves and pass the sender's own event object to each.

/** A listener, as `addEventListener` takes it: a function or an object with `handleEvent`. */
export type HostListener = ((event: HostEvent) => void) | { handleEvent(event: HostEvent): void };

/** An event the host dispatches: the part of a DOM `Event` apps read. */
export interface HostEvent {
  readonly type: string;
  /** Always `true`: the events come from the device, not from a script. */
  readonly isTrusted: boolean;
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  readonly defaultPrevented: boolean;
  readonly timeStamp: number;
  /** The object the event was dispatched on (`document` for keys). */
  target: unknown;
  /** The object whose listeners run now. */
  currentTarget: unknown;
  preventDefault(): void;
  stopPropagation(): void;
  stopImmediatePropagation(): void;
}

/** The fields {@link createHostEvent} fills in besides `type`. */
export interface HostEventInit {
  bubbles?: boolean;
  cancelable?: boolean;
  timeStamp?: number;
}

/** Flags of a {@link HostEvent} the dispatch reads. */
interface EventState {
  stopped: boolean;
  stoppedNow: boolean;
}

const states = new WeakMap<object, EventState>();

const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/**
 * A new event of `type`, with `extra` copied onto it (`key`, `keyCode`, `repeat` for a key event).
 * Its methods are its own properties, so a copy of it (`{ ...event }`) keeps them.
 */
export function createHostEvent<T extends object>(type: string, init: HostEventInit = {}, extra?: T): HostEvent & T {
  const state: EventState = { stopped: false, stoppedNow: false };
  let prevented = false;
  const cancelable = init.cancelable !== false;
  const event = {
    type,
    isTrusted: true,
    bubbles: init.bubbles !== false,
    cancelable,
    timeStamp: init.timeStamp === undefined ? clock() : init.timeStamp,
    target: null as unknown,
    currentTarget: null as unknown,
    preventDefault() {
      if (cancelable) prevented = true;
    },
    stopPropagation() {
      state.stopped = true;
    },
    stopImmediatePropagation() {
      state.stopped = true;
      state.stoppedNow = true;
    },
  };
  Object.defineProperty(event, "defaultPrevented", { get: () => prevented, enumerable: true });
  // Legacy names some key handlers still read.
  Object.defineProperty(event, "returnValue", { get: () => !prevented, enumerable: true });
  if (extra) for (const k in extra) (event as Record<string, unknown>)[k] = extra[k];
  states.set(event, state);
  return event as unknown as HostEvent & T;
}

/** Whether `stopPropagation()` was called on an event made by {@link createHostEvent}. */
export function propagationStopped(event: HostEvent): boolean {
  const s = states.get(event);
  return !!s && s.stopped;
}

/** The listeners of one object, by event type. */
export interface ListenerMap {
  add(type: string, listener: HostListener | null | undefined, options?: unknown): void;
  remove(type: string, listener: HostListener | null | undefined, options?: unknown): void;
  /**
   * Calls the listeners of `event.type` with `currentTarget` set to `self`. A listener that throws
   * is reported on the console and the others still run, as in a browser.
   */
  dispatch(self: unknown, event: HostEvent): void;
  /** How many listeners `type` has. */
  count(type: string): number;
}

interface Entry {
  listener: HostListener;
  capture: boolean;
  once: boolean;
}

const captureOf = (options: unknown) =>
  typeof options === "boolean" ? options : !!(options && (options as { capture?: boolean }).capture);

/** A new, empty {@link ListenerMap}. */
export function createListenerMap(): ListenerMap {
  const byType = new Map<string, Entry[]>();
  return {
    add(type, listener, options) {
      if (!listener) return;
      const capture = captureOf(options);
      const list = byType.get(type) || [];
      for (const e of list) if (e.listener === listener && e.capture === capture) return;
      list.push({ listener, capture, once: !!(options && (options as { once?: boolean }).once) });
      byType.set(type, list);
    },
    remove(type, listener, options) {
      const list = byType.get(type);
      if (!list || !listener) return;
      const capture = captureOf(options);
      for (let i = 0; i < list.length; i++)
        if (list[i]!.listener === listener && list[i]!.capture === capture) {
          list.splice(i, 1);
          return;
        }
    },
    dispatch(self, event) {
      const list = byType.get(event.type);
      if (!list || list.length === 0) return;
      event.currentTarget = self;
      const state = states.get(event);
      // A copy: a listener may add or remove listeners while this runs.
      for (const entry of list.slice()) {
        if (entry.once) {
          const i = list.indexOf(entry);
          if (i >= 0) list.splice(i, 1);
        }
        try {
          const l = entry.listener;
          if (typeof l === "function") l.call(self, event);
          else l.handleEvent(event);
        } catch (error) {
          console.error(`An error in a "${event.type}" listener:`, error);
        }
        if (state && state.stoppedNow) break;
      }
    },
    count: (type) => (byType.get(type) || []).length,
  };
}
