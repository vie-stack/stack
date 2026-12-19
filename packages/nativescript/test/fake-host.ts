// A stand-in for the globals `@nativescript/canvas-polyfill` leaves: a window whose listeners go to
// an emitter that copies each event (as the polyfill's does), a document that drops listeners, an
// empty location, an XMLHttpRequest that records the URL it is opened with, and a Worker.

export interface FakeHost extends Record<string, unknown> {
  window: Record<string, unknown>;
  document: Record<string, unknown>;
  /** The URLs `XMLHttpRequest.open` got, after the shims. */
  opened: string[];
  /** What the polyfill's own window emitter has, by event type. */
  emitter: Map<string, ((e: unknown) => void)[]>;
  /** Runs the polyfill's emitter for `type`, as it does for the events it raises (resize, load). */
  emit(type: string, data: object): void;
  /** The frame callbacks waiting for the next frame. */
  frames: Map<number, (t: number) => void>;
  /** Runs one frame. */
  frame(t?: number): void;
}

export class FakeCanvasElement {
  declare view: unknown;
  declare width: number;
  declare height: number;
  constructor(view?: unknown) {
    this.view = view === undefined ? "offscreen" : view;
    this.width = 300;
    this.height = 150;
  }
  getContext(type: string, options?: unknown) {
    const view = this.view as { getContext?: (t: string, o?: unknown) => unknown };
    return typeof view.getContext === "function" ? view.getContext(type, options) : { type, view };
  }
}

export function createFakeHost(): FakeHost {
  const emitter = new Map<string, ((e: unknown) => void)[]>();
  const opened: string[] = [];
  const frames = new Map<number, (t: number) => void>();
  let frameIds = 0;
  const window: Record<string, unknown> = {
    addEventListener(type: string, listener: (e: unknown) => void) {
      const list = emitter.get(type) || [];
      list.push(listener);
      emitter.set(type, list);
    },
    removeEventListener(type: string, listener: (e: unknown) => void) {
      const list = emitter.get(type) || [];
      const i = list.indexOf(listener);
      if (i >= 0) list.splice(i, 1);
    },
    location: { href: "", hostname: "", pathname: "", protocol: "https", search: "" },
  };
  const document: Record<string, unknown> = {
    baseURI: "/var/containers/Bundle/Application/X/App.app/app",
    // The polyfill's: no emitter behind it, so listeners are dropped.
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
    body: { appendChild: (c: unknown) => c },
    createElement(tag: string) {
      return tag === "canvas" ? new FakeCanvasElement() : { tagName: tag.toUpperCase() };
    },
    getElementById: () => null,
  };
  class XMLHttpRequest {
    open(_method: string, url: string) {
      opened.push(url);
    }
  }
  class Worker {
    declare url: unknown;
    constructor(url: unknown) {
      this.url = url;
    }
  }
  const host: FakeHost = {
    window,
    document,
    opened,
    emitter,
    frames,
    XMLHttpRequest,
    Worker,
    HTMLCanvasElement: FakeCanvasElement,
    requestAnimationFrame(cb: (t: number) => void) {
      frames.set(++frameIds, cb);
      return frameIds;
    },
    cancelAnimationFrame(id: number) {
      frames.delete(id);
    },
    emit(type, data) {
      for (const l of (emitter.get(type) || []).slice()) l({ ...data, eventName: type });
    },
    frame(t = 16) {
      const list = Array.from(frames.values());
      frames.clear();
      for (const cb of list) cb(t);
    },
  };
  window.document = document;
  return host;
}
