/** Undoes one thing `start()` did. */
export type Undo = () => void;

/**
 * Replaces a method and returns the way back: the property is exactly as it was, an inherited one included.
 * When something else replaced the method in the meantime it is left alone (taking it out would break that
 * other code), and the wrapper below it must only pass calls on by then.
 */
export function patch(object: object, name: string, wrap: (original: (...args: any[]) => any) => unknown): Undo {
  const holder = object as Record<string, unknown>;
  const original = holder[name];
  if (typeof original !== "function") return () => {};
  const before = Object.getOwnPropertyDescriptor(object, name);
  const wrapper = wrap(original as (...args: any[]) => any);
  if (before && !before.configurable && !before.writable) return () => {};
  if (before && !before.configurable) holder[name] = wrapper;
  else {
    Object.defineProperty(object, name, {
      configurable: true,
      enumerable: before ? before.enumerable : true,
      writable: true,
      value: wrapper,
    });
  }
  return () => {
    if (holder[name] !== wrapper) return;
    if (!before) delete holder[name];
    else if (before.configurable) Object.defineProperty(object, name, before);
    else holder[name] = original;
  };
}

/** Listens in the capture phase, without ever blocking a scroll. Returns the way back. */
export function listen(target: EventTarget, type: string, handler: (event: any) => void): Undo {
  const options = { capture: true, passive: true };
  target.addEventListener(type, handler, options);
  return () => target.removeEventListener(type, handler, options);
}
