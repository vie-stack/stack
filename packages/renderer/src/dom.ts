// The renderer's nodes drawn as DOM elements instead of WebGL quads. Opt-in:
// `import { createDomRenderer } from "@js-stack/renderer/dom"`.
//
// The tree, the dirty flags, the rows and columns (`runLayout`) and the text layout (`layoutText`) are
// the renderer's own, so everything placed above the renderer (focus, lists, the kit's adapter) sees the
// same nodes at the same places. Once a frame the dirty nodes are written into absolutely placed
// elements, one per node. What every element has in common (the reset, the root, a node, a text line, a
// clip, a hidden node, a layer, a picture) is a fixed set of classes compiled from StyleX when the
// package is built: the CSS is a string in this module and `dist/dom.css`, and no StyleX code is left.
// Everything that changes at run time (place, size, colors, radius, alpha, borders) is written to the
// element's own style, only when the node's dirty flags say it changed.
//
// What it does not draw: a `texture` of live pixels (`./dynamic-texture` needs WebGL). A backdrop
// (`./backdrop`) is CSS `backdrop-filter`, which needs Chrome 76 or later: an older browser draws the node's
// fill. A clip whose node has a radius cuts its children with round corners (WebGL cuts them square).
import * as stylex from "@stylexjs/stylex";
import {
  DIRTY_ALPHA,
  DIRTY_CHILD,
  DIRTY_SIZE,
  DIRTY_TEXT,
  DIRTY_TRANSFORM,
  DIRTY_VISUAL,
  Node,
  attachRoot,
  type Layout,
  type NodeOwner,
} from "./node";
import { runLayout } from "./layout";
import { CanvasText, layoutText, type MeasureFn, type TextLayout } from "./text";
import { toRgba, type Color } from "./color";
import type { Renderer, RendererStats } from "./renderer";

// Replaced by the build with the CSS StyleX compiled from the styles below (see rolldown.config.js).
declare const __DOM_CSS__: string;

const s = stylex.create({
  root: {
    position: "relative",
    overflow: "hidden",
    margin: 0,
    padding: 0,
    cursor: "default",
    userSelect: "none",
    WebkitUserSelect: "none",
    WebkitTapHighlightColor: "transparent",
  },
  stage: { position: "absolute", left: 0, top: 0, transformOrigin: "0 0" },
  node: {
    position: "absolute",
    left: 0,
    top: 0,
    margin: 0,
    padding: 0,
    boxSizing: "border-box",
    pointerEvents: "none",
  },
  clip: { overflow: "hidden" },
  hidden: { display: "none" },
  layer: { willChange: "transform" },
  img: {
    position: "absolute",
    left: 0,
    top: 0,
    width: "100%",
    height: "100%",
    display: "block",
    borderRadius: "inherit",
    pointerEvents: "none",
    WebkitUserDrag: "none",
  },
  border: {
    position: "absolute",
    left: 0,
    top: 0,
    width: "100%",
    height: "100%",
    boxSizing: "border-box",
    borderStyle: "solid",
    borderRadius: "inherit",
    pointerEvents: "none",
  },
  line: { position: "absolute", left: 0, top: 0, display: "block", whiteSpace: "pre", margin: 0, padding: 0 },
  probe: { position: "absolute", visibility: "hidden", whiteSpace: "pre", left: 0, top: 0 },
  mark: { display: "inline-block", width: 0, height: 0 },
});

// One class string per combination of clip, hidden and layer: StyleX compiles these calls into constants.
const NODE_CLASSES = [
  stylex.props(s.node).className!,
  stylex.props(s.node, s.clip).className!,
  stylex.props(s.node, s.hidden).className!,
  stylex.props(s.node, s.clip, s.hidden).className!,
  stylex.props(s.node, s.layer).className!,
  stylex.props(s.node, s.clip, s.layer).className!,
  stylex.props(s.node, s.hidden, s.layer).className!,
  stylex.props(s.node, s.clip, s.hidden, s.layer).className!,
];
const ROOT = stylex.props(s.root).className!;
const STAGE = stylex.props(s.stage).className!;
const IMG = stylex.props(s.img).className!;
const BORDER = stylex.props(s.border).className!;
const LINE = stylex.props(s.line).className!;
const PROBE = stylex.props(s.probe).className!;
const MARK = stylex.props(s.mark).className!;

/** The CSS of the classes the DOM renderer gives its elements (also in `@js-stack/renderer/dom.css`). */
export const DOM_CSS: string = __DOM_CSS__;

/** Options of {@link createDomRenderer}. */
export interface DomRendererOptions {
  /** The element the root goes in. Default the document's body. */
  target?: HTMLElement;
  /** The document the elements are made in. Default the target's, else the page's. */
  document?: Document;
  /** The stage's width in stage pixels. Default 1920. */
  width?: number;
  /** The stage's height. Default 1080. */
  height?: number;
  /**
   * Device pixels per stage pixel, as the WebGL renderer takes it. Kept as `ratio` for whoever reads it;
   * the browser draws at its own resolution. The stage is scaled to the root's CSS width (`style.width`)
   * when one is set, else drawn 1 CSS pixel per stage pixel.
   */
  ratio?: number;
  /** The root's background. Default black. */
  clearColor?: Color;
  /**
   * Puts {@link DOM_CSS} in the document's head once, in a `<style>`, with this `nonce` when given.
   * `false` leaves it to the page (link `@js-stack/renderer/dom.css`, for a strict Content Security
   * Policy). Default `true`.
   */
  css?: boolean | { nonce?: string };
  /** Measures a line of text (stage pixels). Default the browser's, on a 2D canvas, as the WebGL renderer. */
  measure?: MeasureFn;
  /**
   * Asks for a frame: calls `frame(now)` once. Default `requestAnimationFrame`. A test passes its own
   * and calls `flush()`.
   */
  schedule?: (frame: (now: number) => void) => void;
  /**
   * Gives each translate layer (a list that scrolls) `will-change: transform`, its own compositor layer. Off by
   * default: on LinkFim's Home (39 such lists) Chrome's layerize step then took 52 ms of a held key's 73 at 6x CPU
   * throttling; without it 14 of 33, the moving lists painted again instead.
   */
  layerHint?: boolean;
  /** Gets what a callback threw (`onLoad`, `onError`, `onLayout`, a ticker, a frame listener). Default `console.error`. */
  onError?: (error: unknown) => void;
}

/** The renderer on the DOM: the same interface as the WebGL one, with each node's element. */
export interface DomRenderer extends Renderer {
  /** The element that draws `node`, once the node is in the tree. */
  elementOf(node: Node): HTMLElement | undefined;
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const css = (c: number) => `rgba(${c >>> 24},${(c >>> 16) & 255},${(c >>> 8) & 255},${(c & 255) / 255})`;
const injected: Document[] = [];

/** What is written for a node besides its element's own style. */
interface DomState {
  el: HTMLElement;
  img: HTMLImageElement | null;
  /** The src the picture shows, and the one whose load or error was told. */
  src: string | null;
  told: string | null;
  border: HTMLElement | null;
  /** The lines written: their text and font, joined (nothing is written again while it holds). */
  lines: string;
  /** The box last given to `onLayout`. */
  box: string;
  /** Its backdrop's blur is written. */
  blurred: boolean;
}

/** What this module reads of a backdrop (`Backdrop` of `./backdrop`), without importing it. */
interface BackdropLike {
  _blur: number;
  _tint: number;
  _node: Node | null;
  readonly active: boolean;
  _changed(): void;
  _fail(reason: "unsupported"): void;
}

/**
 * Creates a renderer whose output is the DOM: `root`, `createNode`, the frame loop, `addTicker`,
 * `onFrame`, `flush` and `measureText` work as on the WebGL renderer; `canvas` is the root element
 * (pointer events, cursor, size); `preload` does nothing; `stats` counts frames and written nodes.
 */
export function createDomRenderer(options: DomRendererOptions = {}): DomRenderer {
  const doc = options.document ?? options.target?.ownerDocument ?? document;
  const width = options.width ?? 1920;
  const layerHint = options.layerHint === true;
  const height = options.height ?? 1080;
  const report = options.onError ?? ((e: unknown) => console.error(e));
  const schedule =
    options.schedule ??
    ((frame: (t: number) => void) =>
      typeof requestAnimationFrame === "function" ? requestAnimationFrame(frame) : setTimeout(() => frame(now()), 16));
  if (options.css !== false && injected.indexOf(doc) < 0) {
    injected.push(doc);
    const style = doc.createElement("style");
    const nonce = typeof options.css === "object" ? options.css.nonce : undefined;
    if (nonce) style.setAttribute("nonce", nonce);
    style.textContent = DOM_CSS;
    (doc.head || doc.documentElement).appendChild(style);
  }

  const text = new CanvasText();
  const measure = options.measure ?? text.measure;
  const capHeight = options.measure ? undefined : text.capHeight;
  const states = new WeakMap<Node, DomState>();
  // Whether a frame was asked for, and whether the renderer was destroyed.
  let asked = false;
  let destroyed = false;

  const canvas = doc.createElement("div");
  canvas.className = ROOT;
  canvas.style.width = width + "px";
  canvas.style.height = height + "px";
  canvas.style.background = css(toRgba(options.clearColor ?? 0x000000ff));
  const stageEl = doc.createElement("div");
  stageEl.className = STAGE;
  stageEl.style.width = width + "px";
  stageEl.style.height = height + "px";
  canvas.appendChild(stageEl);
  (options.target ?? doc.body).appendChild(canvas);
  let shownScale = 1;

  // Where CSS puts the alphabetic baseline of a line of `font` in a box `lineHeight` tall: read once per
  // pair from a mark on the baseline (works on every engine; the metrics of a 2D canvas came later).
  const baselines = new Map<string, number>();
  const baselineOf = (font: string, lineHeight: number): number => {
    const key = font + "\u0001" + lineHeight;
    let b = baselines.get(key);
    if (b === undefined) {
      const probe = doc.createElement("span");
      probe.className = PROBE;
      probe.style.font = font;
      probe.style.lineHeight = lineHeight + "px";
      probe.textContent = "Hg";
      const mark = doc.createElement("i");
      mark.className = MARK;
      probe.appendChild(mark);
      stageEl.appendChild(probe);
      b = mark.offsetTop;
      stageEl.removeChild(probe);
      baselines.set(key, b);
    }
    return b;
  };

  // `@js-stack/renderer/resize` gives the renderer another size: it sets `width`/`height` on it, then calls
  // `redraw`, which sizes the stage's element; `screen` is the WebGL owner's, kept for it.
  const owner: NodeOwner & { screen: { x: number; y: number; w: number; h: number }; redraw(): void } = {
    requestFrame,
    invalidateDisplay: requestFrame,
    screen: { x: 0, y: 0, w: width, h: height },
    redraw() {
      stageEl.style.width = self.width + "px";
      stageEl.style.height = self.height + "px";
      requestFrame();
    },
    attach(node) {
      if (states.has(node)) return;
      const el = doc.createElement("div");
      el.className = NODE_CLASSES[0]!;
      states.set(node, { el, img: null, src: null, told: null, border: null, lines: "", box: "", blurred: false });
      // A new element has nothing yet: everything is written in its first frame.
      node.flags |= DIRTY_TRANSFORM | DIRTY_SIZE | DIRTY_VISUAL | DIRTY_ALPHA | DIRTY_TEXT | DIRTY_CHILD;
    },
    detach(node) {
      // Only the top of what leaves: the elements under it stay in it, so put back (a card a rail
      // moves) the subtree is one insert.
      const st = states.get(node);
      if (st && !node.parent && st.el.parentNode) st.el.parentNode.removeChild(st.el);
    },
    measureText: (node) =>
      node._text === null
        ? undefined
        : layoutText(
            node._text,
            {
              fontSize: node._fontSize,
              fontFamily: node._fontFamily,
              fontWeight: node._fontWeight,
              lineHeight: node._lineHeight,
              maxLines: node._maxLines,
              maxWidth: node._userW ? node._w : 0,
              align: node._textAlign,
            },
            measure,
            capHeight,
          ),
  };

  const root = new Node({ w: width, h: height });
  attachRoot(root, owner);
  states.get(root)!.el = stageEl;

  const call = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      report(e);
    }
  };

  function picture(node: Node, st: DomState): void {
    const src = node._src;
    if (src === st.src) return;
    st.src = src;
    if (src === null) {
      if (st.img) st.img.style.visibility = "hidden";
      st.told = null;
      return;
    }
    let img = st.img;
    if (!img) {
      img = st.img = doc.createElement("img");
      img.className = IMG;
      img.alt = "";
      st.el.insertBefore(img, st.el.firstChild);
    }
    const el = img;
    // Hidden until it is in, as the WebGL renderer draws nothing of a picture before (no white).
    el.style.visibility = "hidden";
    el.style.objectFit = node._fit;
    const shown = () => {
      if (st.src !== src) return;
      el.style.visibility = "";
      if (st.told === src) return;
      st.told = src;
      const fn = node.onLoad;
      if (fn) call(() => fn(node, { width: el.naturalWidth, height: el.naturalHeight }));
    };
    el.onload = () => {
      const decode = (el as { decode?: () => Promise<void> }).decode;
      if (decode) decode.call(el).then(shown, shown);
      else shown();
    };
    el.onerror = () => {
      if (st.src !== src || st.told === src) return;
      st.told = src;
      const fn = node.onError;
      if (fn) call(() => fn(node, new Error(`image failed to load: ${src}`)));
    };
    el.src = src;
  }

  // A backdrop (`@js-stack/renderer/backdrop`, the node's texture) is CSS `backdrop-filter` here: the blur of what
  // the page draws behind the element, under the tint. Read by its fields, so this module imports nothing of it.
  // A browser without the property (Chrome below 76) gets the node's fill, told as the WebGL GPU's "unsupported".
  let canBlur: string | null | undefined;
  function blurProperty(): string | null {
    if (canBlur === undefined) {
      const supports = typeof CSS !== "undefined" && typeof CSS.supports === "function" ? CSS.supports.bind(CSS) : null;
      canBlur = supports?.("backdrop-filter", "blur(1px)")
        ? "backdropFilter"
        : supports?.("-webkit-backdrop-filter", "blur(1px)")
          ? "webkitBackdropFilter"
          : null;
    }
    return canBlur;
  }
  function backdropOf(node: Node, st: DomState): boolean {
    const tex = node._texture as unknown as BackdropLike | null;
    const style = st.el.style as unknown as Record<string, string>;
    const prop = blurProperty();
    const isBackdrop = tex !== null && typeof tex._blur === "number" && typeof tex._fail === "function";
    if (isBackdrop && !tex._node) {
      tex._node = node;
      // A new blur or tint writes the node again. The backdrop module tells only the WebGL renderer, so its
      // instance is told here, and `./backdrop` stays as it is for apps without this renderer.
      const changed = tex._changed;
      tex._changed = function (this: BackdropLike) {
        changed.call(this);
        if (this._node) this._node.mark(DIRTY_VISUAL);
      };
    }
    if (isBackdrop && !prop) tex._fail("unsupported");
    const on = isBackdrop && tex._node === node && tex.active && prop !== null;
    if (on) {
      style[prop!] = `blur(${tex._blur}px)`;
      style.background = tex._tint & 255 ? css(tex._tint) : "transparent";
      st.blurred = true;
    } else if (st.blurred) {
      if (prop) style[prop] = "";
      st.blurred = false;
    }
    return on;
  }

  function look(node: Node, st: DomState): void {
    const style = st.el.style;
    const isText = node._text !== null;
    // A text node's color is its text's; a node's fill is drawn under its picture.
    if (backdropOf(node, st)) {
      // The blur and its tint, in the fill's place.
    } else if (isText) {
      style.color = css(node._color);
      style.background = "";
    } else if (node._gradient) {
      style.background = `linear-gradient(to ${node._gradient === 2 ? "right" : "bottom"},${css(node._color)},${css(node._colorEnd)})`;
    } else style.background = node._color & 255 ? css(node._color) : "";
    style.borderRadius = node._radius ? node._radius + "px" : "";
    const sh = node._shadow;
    const shadow =
      sh && node._shadowColor & 255
        ? `${sh.x || 0}px ${sh.y || 0}px ${sh.blur === undefined ? 16 : sh.blur}px ${sh.spread || 0}px ${css(node._shadowColor)}`
        : "";
    // The border is inside the box, over the picture when there is one (an element of its own), else an
    // inset shadow (no element).
    const bw = node._borderWidth;
    const overPicture = bw > 0 && st.img !== null;
    const inset = bw > 0 && !overPicture ? `inset 0 0 0 ${bw}px ${css(node._borderColor)}` : "";
    style.boxShadow = shadow && inset ? shadow + "," + inset : shadow || inset;
    if (overPicture) {
      if (!st.border) {
        st.border = doc.createElement("div");
        st.border.className = BORDER;
        st.el.insertBefore(st.border, st.img!.nextSibling);
      }
      st.border.style.borderWidth = bw + "px";
      st.border.style.borderColor = css(node._borderColor);
      st.border.style.display = "";
    } else if (st.border) st.border.style.display = "none";
    if (st.img) st.img.style.objectFit = node._fit;
  }

  function lines(node: Node, st: DomState): void {
    const t: TextLayout | undefined = node.textLayout;
    const key = t
      ? t.font + "\u0001" + t.lineHeight + "\u0001" + t.lines.map((l) => l.x + "," + l.y + "," + l.text).join("\u0002")
      : "";
    if (key === st.lines) return;
    st.lines = key;
    const el = st.el;
    // The lines are the element's last children, after the picture and any child node.
    for (let c = el.lastChild; c && (c as HTMLElement).className === LINE; c = el.lastChild) el.removeChild(c);
    if (!t) return;
    el.style.font = t.font;
    el.style.lineHeight = t.lineHeight + "px";
    const top = t.baseline - baselineOf(t.font, t.lineHeight);
    for (const line of t.lines) {
      const span = doc.createElement("span");
      span.className = LINE;
      span.textContent = line.text;
      span.style.transform = `translate(${line.x}px,${line.y + top}px)`;
      el.appendChild(span);
    }
  }

  let written = 0;
  const laidOut: Node[] = [];
  function write(node: Node, st: DomState, f: number): void {
    written++;
    const el = st.el;
    const style = el.style;
    const cls = NODE_CLASSES[(node._clip ? 1 : 0) | (node._hidden ? 2 : 0) | (node._layer && layerHint ? 4 : 0)]!;
    if (el.className !== cls) el.className = cls;
    if (f & (DIRTY_TRANSFORM | DIRTY_SIZE)) {
      const sc = node._scale;
      style.transform =
        `translate(${node._x + node._lx}px,${node._y + node._ly}px)` + (sc !== 1 ? ` scale(${sc})` : "");
      if (sc !== 1) style.transformOrigin = `${node._pivotX * 100}% ${node._pivotY * 100}%`;
      style.width = node._w + "px";
      style.height = node._h + "px";
      if (node.onLayout) laidOut.push(node);
    }
    if (f & DIRTY_ALPHA) style.opacity = node._alpha === 1 ? "" : String(node._alpha);
    if (f & DIRTY_VISUAL) {
      picture(node, st);
      look(node, st);
    }
    if (f & (DIRTY_TEXT | DIRTY_VISUAL) && (node._text !== null || st.lines)) lines(node, st);
  }

  function walk(node: Node, parentEl: HTMLElement, before: ChildNode | null): void {
    const st = states.get(node)!;
    const el = st.el;
    if (el.parentNode !== parentEl || el.nextSibling !== before) parentEl.insertBefore(el, before);
    const f = node.flags;
    node.flags = 0;
    if (f & DIRTY_TEXT) node.measure();
    if (f & ~DIRTY_CHILD) write(node, st, f);
    if (f & DIRTY_CHILD) children(node, el);
  }

  // Children in order, after the node's picture and border and before its text lines.
  function children(node: Node, el: HTMLElement): void {
    const kids = node.children;
    let next: ChildNode | null = null;
    for (let c = el.lastChild; c && (c as HTMLElement).className === LINE; c = c.previousSibling) next = c;
    for (let i = kids.length - 1; i >= 0; i--) {
      const kid = kids[i]!;
      walk(kid, el, next);
      next = states.get(kid)!.el;
    }
  }

  const tickers: ((now: number) => boolean)[] = [];
  const listeners: ((stats: RendererStats) => void)[] = [];
  const stats = {
    frames: 0,
    idle: 0,
    drawCalls: 0,
    quads: 0,
    uploadBytes: 0,
    textureBytes: 0,
    imageBytes: 0,
    textBytes: 0,
    imageBudget: 0,
    textBudget: 0,
    imageRefused: 0,
    textRefused: 0,
    pendingUploads: 0,
    preloads: 0,
    frameMs: 0,
    layoutMs: 0,
    updateMs: 0,
    uploadMs: 0,
    drawMs: 0,
    written: 0,
    rebuilt: false,
    contextLosses: 0,
    imageWorker: false,
  } satisfies RendererStats;

  function requestFrame(): void {
    if (asked || destroyed) return;
    asked = true;
    schedule(frame);
  }

  function frame(time: number): void {
    asked = false;
    if (destroyed) return;
    const t0 = now();
    for (let i = 0; i < tickers.length; i++) {
      let more = false;
      const tick = tickers[i]!;
      try {
        more = tick(time);
      } catch (e) {
        report(e);
      }
      if (!more) tickers.splice(i--, 1);
    }
    // The stage follows the root's CSS width (set by the page, as on a canvas).
    const shown = parseFloat(canvas.style.width) / self.width || 1;
    if (shown !== shownScale) {
      shownScale = shown;
      stageEl.style.transform = shown === 1 ? "" : `scale(${shown})`;
    }
    const t1 = now();
    runLayout(root);
    const t2 = now();
    written = 0;
    if (root.flags & DIRTY_CHILD) {
      root.flags = 0;
      children(root, stageEl);
    } else if (root.flags) {
      root.flags = 0;
    }
    if (written) stats.frames++;
    else stats.idle++;
    stats.written = written;
    stats.layoutMs = t2 - t1;
    stats.updateMs = now() - t2;
    stats.frameMs = now() - t0;
    // After the frame, as the WebGL renderer: the boxes that changed.
    const nodes = laidOut.splice(0);
    for (const n of nodes) {
      const st = states.get(n);
      if (!st || !n.owner || !n.onLayout) continue;
      const box: Layout = { x: n._x + n._lx, y: n._y + n._ly, w: n._w, h: n._h };
      const key = box.x + " " + box.y + " " + box.w + " " + box.h;
      if (key === st.box) continue;
      st.box = key;
      const fn = n.onLayout;
      call(() => fn(n, box));
    }
    for (let i = 0; i < listeners.length; i++) {
      const l = listeners[i]!;
      call(() => l(stats));
    }
    if (tickers.length || root.flags) requestFrame();
  }

  requestFrame();
  const self: DomRenderer = {
    root,
    canvas: canvas as unknown as HTMLCanvasElement,
    width,
    height,
    ratio: options.ratio ?? 1,
    stats,
    createNode: (props) => new Node(props),
    requestFrame,
    addTicker(tick) {
      tickers.push(tick);
      requestFrame();
      return () => {
        const i = tickers.indexOf(tick);
        if (i >= 0) tickers.splice(i, 1);
      };
    },
    onFrame(listener) {
      listeners.push(listener);
      return () => {
        const i = listeners.indexOf(listener);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    flush: () => frame(now()),
    preload: () => () => {},
    measureText: (value, style = {}) =>
      layoutText(
        value,
        {
          fontSize: style.fontSize || 24,
          fontFamily: style.fontFamily || "sans-serif",
          fontWeight: String(style.fontWeight || "normal"),
          lineHeight: style.lineHeight || 0,
          maxLines: style.maxLines || 0,
          maxWidth: style.maxWidth || 0,
          align: "left",
        },
        measure,
        capHeight,
      ),
    elementOf: (node) => (node.owner === owner ? states.get(node)?.el : undefined),
    destroy() {
      destroyed = true;
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    },
  };
  return self;
}
