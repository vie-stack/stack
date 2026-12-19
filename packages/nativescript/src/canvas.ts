// The renderer's canvas on Apple TV: the `@nativescript/canvas` view in the app's layout.

/** The part of an `@nativescript/canvas` `Canvas` view the binding uses. */
export interface CanvasView {
  getContext(type: string, options?: unknown): unknown;
  /** The polyfill adds it: the view as an `HTMLCanvasElement`. */
  toHTMLCanvas?: () => HTMLCanvasElement;
}

/** Options of {@link bindCanvas}. */
export interface BindCanvasOptions {
  /**
   * Element ids the app mounts into (`createRenderer({ target: document.getElementById("app") })`):
   * where the polyfill finds no view of that id, `getElementById` returns a stand-in that takes
   * the canvas and puts it nowhere (the view is in the layout already). Default `["app", "root"]`.
   */
  ids?: string[];
  /** The global object. Default `globalThis` (tests pass a stand-in). */
  host?: object;
}

/** What {@link bindCanvas} returns. */
export interface CanvasBinding {
  /** The view as the `HTMLCanvasElement` the renderer gets. */
  readonly element: HTMLCanvasElement;
  /** Whether the app has taken the element yet (its first `document.createElement("canvas")`). */
  readonly claimed: boolean;
  /** Gives `document.createElement` and `getElementById` back as they were. */
  unbind(): void;
}

type Host = Record<string, unknown> & { document?: Record<string, unknown> };

/**
 * The view as an `HTMLCanvasElement`, for an app that passes its canvas to the renderer
 * (`createRenderer({ canvas: canvasElement(view) })`).
 */
export function canvasElement(view: CanvasView, host: object = globalThis): HTMLCanvasElement {
  if (typeof view.toHTMLCanvas === "function") return view.toHTMLCanvas();
  const Element = (host as Host).HTMLCanvasElement as (new (view: CanvasView) => HTMLCanvasElement) | undefined;
  if (typeof Element !== "function")
    throw new Error(
      "bindCanvas: no HTMLCanvasElement. Import @nativescript/canvas-polyfill before binding the canvas.",
    );
  return new Element(view);
}

/**
 * Makes the view the canvas of an app written for the browser, which makes its own canvas
 * (`createRenderer()` with no `canvas`): the app's first `document.createElement("canvas")`
 * after this call gets the view, and the later ones (the renderer's text canvas) get the
 * polyfill's offscreen canvases as before. So call it right before the app's entry runs.
 * `getElementById` returns a stand-in for the mount ids the layout has no view for, whose
 * `appendChild` keeps nothing.
 */
export function bindCanvas(view: CanvasView, options: BindCanvasOptions = {}): CanvasBinding {
  const host = (options.host || globalThis) as Host;
  const doc = host.document;
  if (!doc || typeof doc.createElement !== "function")
    throw new Error("bindCanvas: no document. Import @nativescript/canvas-polyfill before binding the canvas.");
  const element = canvasElement(view, host);
  const ids = options.ids || ["app", "root"];
  const create = doc.createElement as (tag: string, opts?: unknown) => unknown;
  const byId = doc.getElementById as ((id: string) => unknown) | undefined;
  let claimed = false;
  const stand: Record<string, unknown> = {};
  const createElement = function (this: unknown, tag: string, opts?: unknown) {
    if (!claimed && typeof tag === "string" && tag.toLowerCase() === "canvas") {
      claimed = true;
      return element;
    }
    return create.call(this === undefined ? doc : this, tag, opts);
  };
  const getElementById = function (this: unknown, id: string) {
    const found = typeof byId === "function" ? byId.call(this === undefined ? doc : this, id) : null;
    if (found || ids.indexOf(id) < 0) return found === undefined ? null : found;
    let el = stand[id];
    if (!el) {
      const children: unknown[] = [];
      el = stand[id] = {
        id,
        nodeName: "DIV",
        tagName: "DIV",
        style: {},
        children,
        childNodes: children,
        appendChild: (child: unknown) => child,
        insertBefore: (child: unknown) => child,
        removeChild: (child: unknown) => child,
        addEventListener() {},
        removeEventListener() {},
        setAttribute() {},
        getAttribute: () => null,
        getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }),
      };
    }
    return el;
  };
  doc.createElement = createElement;
  doc.getElementById = getElementById;
  return {
    element,
    get claimed() {
      return claimed;
    },
    unbind() {
      if (doc.createElement === createElement) doc.createElement = create;
      if (doc.getElementById === getElementById) doc.getElementById = byId;
    },
  };
}
