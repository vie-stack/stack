import { createRecorder } from "@js-stack/debug";
import type { RecordedEvent, Recorder, RecorderOptions, Recording } from "@js-stack/debug";

/** A recorder that is stopped after the test, whose own failures fail the test. */
export function recorders(): {
  make: (options?: RecorderOptions) => Recorder;
  stopAll: () => void;
  failures: unknown[];
} {
  const made: Recorder[] = [];
  const failures: unknown[] = [];
  return {
    failures,
    make(options = {}) {
      const recorder = createRecorder({ onFailure: (e) => void failures.push(e), ...options });
      made.push(recorder);
      recorder.start();
      return recorder;
    },
    stopAll() {
      for (const r of made.splice(0)) r.stop();
    },
  };
}

/** The exported events of one type. */
export async function eventsOf<T extends RecordedEvent["type"]>(
  recorder: Recorder,
  type: T,
): Promise<Array<Extract<RecordedEvent, { type: T }>>> {
  const { events } = await recorder.export();
  return events.filter((e): e is Extract<RecordedEvent, { type: T }> => e.type === type);
}

/** Puts HTML on the page and returns what `selector` finds in it. */
export function page(html: string, selector: string): HTMLElement {
  document.body.innerHTML = html;
  return document.querySelector(selector) as HTMLElement;
}

/** Presses and releases a key on an element. */
export function press(el: EventTarget, key: string, init: KeyboardEventInit & { keyCode?: number } = {}): void {
  const make = (type: string) => {
    const e = new KeyboardEvent(type, { key, code: key, bubbles: true, cancelable: true, ...init });
    if (init.keyCode) Object.defineProperty(e, "keyCode", { value: init.keyCode });
    return e;
  };
  el.dispatchEvent(make("keydown"));
  el.dispatchEvent(make("keyup"));
}

/** Types a text into a field, as a browser does: a key, the new value, an `input` event. */
export function typeText(field: HTMLInputElement, text: string): void {
  for (const c of text) {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: c, bubbles: true }));
    field.value += c;
    field.dispatchEvent(new InputEvent("input", { data: c, inputType: "insertText", bubbles: true }));
  }
}

/** A recording made by hand. */
export function recording(events: RecordedEvent[], extra: Partial<Recording> = {}): Recording {
  return {
    format: "js-stack-debug",
    version: 1,
    startedAt: "2026-01-02T03:04:05.000Z",
    duration: events.reduce((max, e) => Math.max(max, e.t), 0),
    dropped: 0,
    environment: { url: "https://shop.test/" },
    events,
    ...extra,
  };
}
