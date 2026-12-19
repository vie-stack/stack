// The bench harness, imported first by both apps (before any WebGL context exists). It counts
// WebGL draw calls and texture bytes by wrapping the context's methods, records every animation
// frame, and runs the scripted remote-key session. It runs the same in headless Chrome
// (scripts/bench.mjs calls window.__bench.run()) and on a TV (open the page with ?run: the result
// is shown on the screen). ?fps shows a frame-rate counter of the page (both apps).

/** One step of the script: a key sent `count` times, `every` ms apart, then `after` ms of rest. */
export interface Step {
  key: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";
  count: number;
  every: number;
  after?: number;
}

/**
 * The session: down into the first rail, right along it held (8 per second), back fast (20 per
 * second), down through every rail, right along the last one fast, up to the hero fast and down
 * again.
 */
export const SCRIPT: Step[] = [
  { key: "ArrowDown", count: 1, every: 400, after: 400 },
  { key: "ArrowRight", count: 19, every: 125, after: 300 },
  { key: "ArrowLeft", count: 19, every: 50, after: 400 },
  { key: "ArrowDown", count: 5, every: 300, after: 300 },
  { key: "ArrowRight", count: 19, every: 50, after: 400 },
  { key: "ArrowUp", count: 6, every: 80, after: 400 },
  { key: "ArrowDown", count: 6, every: 80, after: 0 },
];

const KEY_CODES: Record<string, number> = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };

/** What a run measured. */
export interface Result {
  renderer: string;
  /** Frames between the first key and 800 ms after the last. */
  frames: number;
  durationMs: number;
  fpsAvg: number;
  /** 1% low: the frame rate of the 99th percentile frame time. */
  fpsP1Low: number;
  /** Vsyncs missed: each frame interval of n * 16.7 ms counts n - 1. */
  dropped: number;
  frameP50: number;
  frameP95: number;
  frameMax: number;
  /** Draw calls per frame that drew, average and max. */
  drawCallsAvg: number;
  drawCallsMax: number;
  /** Texture bytes alive at the end (counted from texImage2D/texStorage2D minus deleteTexture). */
  textureBytes: number;
  /** Bytes sent to the GPU during the run (buffers and textures). */
  uploadBytes: number;
  /** Time spent in requestAnimationFrame callbacks (the renderer's frames), per frame. */
  rafMsAvg: number;
  rafMsP95: number;
  /** Time spent in the key handlers (focus, app code, the framework's updates), per key. */
  keyMsAvg: number;
  keyMsMax: number;
  /** From navigation start to the first draw call after the app mounted. */
  firstFrameMs: number;
  /** From navigation start until no texture upload for 1 s (images of the first screen loaded). */
  settledMs: number;
  /** usedJSHeapSize at the end, when the browser exposes it. */
  heapBytes: number;
  gl: string;
  /** webglcontextlost events since the page loaded (a GPU out of memory shows here). */
  contextLost: number;
  /** gl.getError() read once at the end of the run: 0, or the first error code since it was last read. */
  glError: number;
}

/** A key whose focus change is not drawn yet: when it was due, handled, and done (microtasks included). */
interface Pending {
  due: number;
  start: number;
  end: number;
}

/** Where a key's latency went (ms): they add up to the latency. */
export interface Parts {
  /** From when the key was due to its handler (a busy main thread). */
  input: number;
  /** The key's JS: handlers and the microtasks they queued (focus, app callbacks, Solid updates). */
  js: number;
  /** From the end of that JS to the start of the animation frame that draws (vsync, other tasks). */
  wait: number;
  /** From the start of that frame's callback to its first draw call (the renderer's work before drawing). */
  frame: number;
}

interface Counters {
  draws: number;
  uploads: number;
  textures: Map<WebGLTexture, number>;
  bound: Map<number, WebGLTexture | null>;
  unit: number;
  firstDraw: number;
  lastUpload: number;
  mounted: number;
  gl: string;
  /** The app's focus callbacks ran since the last key (see `focusCallback`). */
  focusChanged: boolean;
  /** Time spent in the app's focus callbacks. */
  appMs: number;
  /** The label of the item that got focus last. */
  lastFocus: string;
  /** Key presses whose new focus is not drawn yet: when they were pressed. */
  undrawn: Pending[];
  /** Key-to-frame latencies of the keys drawn so far, and where their time went. */
  latencies: number[];
  parts: Parts[];
  /** When the requestAnimationFrame callback running now started. */
  rafStart: number;
}

const c: Counters = {
  draws: 0,
  uploads: 0,
  textures: new Map(),
  bound: new Map(),
  unit: 0,
  firstDraw: 0,
  lastUpload: 0,
  mounted: 0,
  gl: "",
  focusChanged: false,
  appMs: 0,
  lastFocus: "",
  undrawn: [],
  latencies: [],
  parts: [],
  rafStart: 0,
};

type Proto = Record<string, (...args: unknown[]) => unknown>;

// The event does not bubble, but a capture listener on window sees it on any canvas.
let contextLost = 0;
window.addEventListener("webglcontextlost", () => contextLost++, true);

/** Context losses so far and the GL error flag (read once: it clears), for a run's result. */
export function glHealth(): { contextLost: number; glError: number } {
  return { contextLost, glError: context ? context.getError() : 0 };
}

function wrap(proto: Proto, name: string, before: (gl: WebGLRenderingContext, args: unknown[]) => void): void {
  const original = proto[name];
  if (typeof original !== "function") return;
  proto[name] = function (this: WebGLRenderingContext, ...args: unknown[]) {
    before(this, args);
    return original.apply(this, args);
  };
}

const bytesPer = (gl: WebGLRenderingContext, format: number) =>
  format === gl.ALPHA || format === gl.LUMINANCE ? 1 : format === gl.LUMINANCE_ALPHA ? 2 : 4;

function draw(gl: WebGLRenderingContext): void {
  c.draws++;
  context = gl;
  // The first draw call after a focus change: the frame that shows it.
  if (c.undrawn.length) {
    const now = performance.now();
    for (const p of c.undrawn) {
      c.latencies.push(now - p.due);
      const raf = Math.max(c.rafStart, p.end);
      c.parts.push({ input: p.start - p.due, js: p.end - p.start, wait: raf - p.end, frame: now - raf });
    }
    c.undrawn.length = 0;
  }
  if (!c.firstDraw && c.mounted) c.firstDraw = performance.now();
  if (!c.gl) {
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    c.gl = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  }
}

function instrument(proto: Proto | undefined): void {
  if (!proto) return;
  for (const name of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"])
    wrap(proto, name, draw);
  wrap(proto, "activeTexture", (gl, a) => void (c.unit = (a[0] as number) - gl.TEXTURE0));
  wrap(proto, "bindTexture", (_gl, a) => void c.bound.set(c.unit, a[1] as WebGLTexture | null));
  wrap(proto, "deleteTexture", (_gl, a) => void c.textures.delete(a[0] as WebGLTexture));
  wrap(proto, "texImage2D", (gl, a) => {
    const t = c.bound.get(c.unit);
    let bytes = 0;
    if (a.length >= 8) bytes = (a[3] as number) * (a[4] as number) * bytesPer(gl, a[6] as number);
    else {
      const src = a[5] as { width?: number; height?: number; videoWidth?: number };
      bytes = (src.width || 0) * (src.height || 0) * bytesPer(gl, a[3] as number);
    }
    if (t && (a[1] as number) === 0) c.textures.set(t, bytes);
    c.uploads += bytes;
    c.lastUpload = performance.now();
  });
  wrap(proto, "texStorage2D", (_gl, a) => {
    const t = c.bound.get(c.unit);
    if (t) c.textures.set(t, (a[3] as number) * (a[4] as number) * 4);
  });
  wrap(proto, "texSubImage2D", (gl, a) => {
    let bytes = 0;
    if (a.length >= 9) bytes = (a[4] as number) * (a[5] as number) * bytesPer(gl, a[6] as number);
    else {
      const src = a[6] as { width?: number; height?: number };
      bytes = (src.width || 0) * (src.height || 0) * bytesPer(gl, a[4] as number);
    }
    c.uploads += bytes;
    c.lastUpload = performance.now();
  });
  wrap(
    proto,
    "bufferData",
    (_gl, a) => void (c.uploads += typeof a[1] === "number" ? 0 : (a[1] as ArrayBufferView).byteLength || 0),
  );
  wrap(proto, "bufferSubData", (_gl, a) => void (c.uploads += (a[2] as ArrayBufferView).byteLength || 0));
}

const g = globalThis as unknown as Record<string, { prototype: Proto } | undefined>;
instrument(g.WebGLRenderingContext && g.WebGLRenderingContext.prototype);
instrument(g.WebGL2RenderingContext && g.WebGL2RenderingContext.prototype);
// ANGLE_instanced_arrays draws.
const getExtension = (g.WebGLRenderingContext!.prototype as Proto).getExtension!;
(g.WebGLRenderingContext!.prototype as Proto).getExtension = function (this: WebGLRenderingContext, name: unknown) {
  const ext = getExtension.call(this, name) as Proto | null;
  if (ext && name === "ANGLE_instanced_arrays" && !(ext as { __wrapped?: boolean }).__wrapped) {
    for (const n of ["drawElementsInstancedANGLE", "drawArraysInstancedANGLE"]) wrap(ext, n, () => draw(this));
    (ext as { __wrapped?: boolean }).__wrapped = true;
  }
  return ext;
};

// The context of the last draw call, and a function run right after an animation frame callback
// that drew: the frame's pixels can still be read then (src/mixed/run.ts checks the content area).
let context: WebGLRenderingContext | null = null;
let afterFrame: ((gl: WebGLRenderingContext) => void) | null = null;
const setAfterFrame = (fn: ((gl: WebGLRenderingContext) => void) | null) => void (afterFrame = fn);

// Time spent in other requestAnimationFrame callbacks: the renderer's frames.
let rafMs = 0;
const nativeRaf = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = (cb: FrameRequestCallback) =>
  nativeRaf((t) => {
    const s = performance.now();
    const draws = c.draws;
    c.rafStart = s;
    try {
      cb(t);
    } finally {
      rafMs += performance.now() - s;
      if (afterFrame && context && c.draws !== draws) afterFrame(context);
    }
  });

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function sendKey(key: string, type: "keydown" | "keyup", repeat = false): number {
  const e = new KeyboardEvent(type, { key, code: key, bubbles: true, cancelable: true, repeat });
  Object.defineProperty(e, "keyCode", { get: () => KEY_CODES[key] });
  Object.defineProperty(e, "which", { get: () => KEY_CODES[key] });
  const s = performance.now();
  (document.activeElement || document.body).dispatchEvent(e);
  return performance.now() - s;
}

const pct = (sorted: number[], p: number) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))]! : 0;

/** Runs the script and measures it. */
export async function run(name: string, script: Step[] = SCRIPT): Promise<Result> {
  const times: number[] = [];
  const draws: number[] = [];
  const raf: number[] = [];
  let recording = true;
  let lastDraws = c.draws;
  let lastRaf = rafMs;
  const tick = (t: number) => {
    if (!recording) return;
    times.push(t);
    draws.push(c.draws - lastDraws);
    raf.push(rafMs - lastRaf);
    lastDraws = c.draws;
    lastRaf = rafMs;
    nativeRaf(tick);
  };
  const uploads0 = c.uploads;
  nativeRaf(tick);
  await sleep(100);
  const keyMs: number[] = [];
  for (const step of script) {
    for (let i = 0; i < step.count; i++) {
      keyMs.push(sendKey(step.key, "keydown"));
      sendKey(step.key, "keyup");
      await sleep(step.every);
    }
    await sleep(step.after || 0);
  }
  await sleep(800);
  recording = false;
  // Frame intervals; the first entry has no interval.
  const gaps: number[] = [];
  for (let i = 1; i < times.length; i++) gaps.push(times[i]! - times[i - 1]!);
  const sorted = gaps.slice().sort((a, b) => a - b);
  const vsync = 1000 / 60;
  let dropped = 0;
  for (const d of gaps) dropped += Math.max(0, Math.round(d / vsync) - 1);
  const drawn = draws.slice(1).filter((d) => d > 0);
  const rafSorted = raf.slice(1).sort((a, b) => a - b);
  const duration = times[times.length - 1]! - times[0]!;
  const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  let tex = 0;
  c.textures.forEach((b) => (tex += b));
  return {
    renderer: name,
    frames: gaps.length,
    durationMs: Math.round(duration),
    fpsAvg: round((gaps.length * 1000) / duration),
    fpsP1Low: round(1000 / pct(sorted, 0.99)),
    dropped,
    frameP50: round(pct(sorted, 0.5)),
    frameP95: round(pct(sorted, 0.95)),
    frameMax: round(sorted[sorted.length - 1] || 0),
    drawCallsAvg: round(drawn.reduce((a, b) => a + b, 0) / Math.max(1, drawn.length)),
    drawCallsMax: Math.max(0, ...drawn),
    textureBytes: tex,
    uploadBytes: c.uploads - uploads0,
    rafMsAvg: round(rafSorted.reduce((a, b) => a + b, 0) / Math.max(1, rafSorted.length)),
    rafMsP95: round(pct(rafSorted, 0.95)),
    keyMsAvg: round(keyMs.reduce((a, b) => a + b, 0) / Math.max(1, keyMs.length)),
    keyMsMax: round(Math.max(0, ...keyMs)),
    firstFrameMs: round(c.firstDraw),
    settledMs: round(c.lastUpload),
    heapBytes: mem ? mem.usedJSHeapSize : 0,
    ...glHealth(),
    gl: c.gl,
  };
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Wraps an app's focus callback (`onFocusChange`, `onFocusChanged`, `onSelectedChanged`, ...) for
 * the focus run: its time counts as the app's, not the focus engine's, and `label` (of an item;
 * empty for a group) is the item that has focus when it is called with `true`.
 */
export function focusCallback<A extends unknown[]>(label: string, fn: (...args: A) => void): (...args: A) => void {
  return (...args: A) => {
    const s = performance.now();
    try {
      fn(...args);
    } finally {
      c.appMs += performance.now() - s;
      c.focusChanged = true;
      if (label && args[0] === true) c.lastFocus = label;
    }
  };
}

/** One part of the focus run: taps, or a held key (`every` ms apart, the TV's repeat rate). */
export interface FocusStep {
  key: Step["key"];
  count: number;
  every: number;
  /** Held: every key-down after the first is an auto-repeat (`repeat: true`), with no key-up between. */
  held?: boolean;
  /** The item that should have focus at the end (held steps). */
  expect?: string;
  after: number;
}

/** The key repeat interval of the held steps, in ms (a TV remote held down: about 20 a second). */
export const REPEAT_MS = 50;

// One round of taps: down into the rails, along, down, back up and left, up to the hero.
const TAPS: FocusStep[] = [
  { key: "ArrowDown", count: 1, every: 400, after: 0 },
  { key: "ArrowRight", count: 5, every: 400, after: 0 },
  { key: "ArrowDown", count: 2, every: 400, after: 0 },
  { key: "ArrowUp", count: 2, every: 400, after: 0 },
  { key: "ArrowLeft", count: 5, every: 400, after: 0 },
  { key: "ArrowUp", count: 1, every: 400, after: 400 },
];

/**
 * The focus run: taps about 400 ms apart (4 rounds of 17: down into the rails, along, down, back),
 * then held keys at the repeat rate: Right 30 times along the first rail (20 cards: 19 moves, then
 * the end), Left 30 back, Down 6 through the rails (5 moves), Up 7 to the hero.
 */
export const FOCUS_SCRIPT: FocusStep[] = [
  ...TAPS,
  ...TAPS,
  ...TAPS,
  ...TAPS,
  { key: "ArrowDown", count: 1, every: 400, after: 400 },
  { key: "ArrowRight", count: 30, every: REPEAT_MS, held: true, expect: "0:19", after: 800 },
  { key: "ArrowLeft", count: 30, every: REPEAT_MS, held: true, expect: "0:0", after: 800 },
  { key: "ArrowDown", count: 6, every: REPEAT_MS, held: true, expect: "5:0", after: 800 },
  { key: "ArrowUp", count: 7, every: REPEAT_MS, held: true, expect: "hero:Play", after: 800 },
];

/** Latencies and frames of one kind of press (taps or held keys). */
export interface FocusSection {
  /** Key presses, and those that moved focus. */
  presses: number;
  moves: number;
  /** From the press (when it was due: a late key counts its wait) to the first frame drawn after its focus change. */
  latencyP50: number;
  latencyP95: number;
  latencyMax: number;
  /** Vsyncs missed while these keys ran. */
  dropped: number;
  /** Moves that shared a frame with the next one (focus went on before it was shown). */
  coalesced: number;
  /** Where the latency went: the median and p95 of each part (each part on its own). */
  parts: { p50: Parts; p95: Parts };
}

/** A held key: did focus keep up? */
export interface Burst {
  key: string;
  presses: number;
  moves: number;
  final: string;
  expect: string;
  /** From the press of the last move (when it was due) to the frame that shows the final focus. */
  lagMs: number;
  dropped: number;
}

/** What a focus run measured. */
export interface FocusResult {
  renderer: string;
  tap: FocusSection;
  hold: FocusSection;
  bursts: Burst[];
  /**
   * JS time of a key that moved focus (its handlers and the microtasks they queued), minus the
   * app's focus callbacks: the focus engine and the framework updates of the focus change.
   */
  engineMsAvg: number;
  engineMsP95: number;
  engineMsMax: number;
  /** All of a moving key's JS (handlers and their microtasks), the app's focus callbacks included. */
  keyMsAvg: number;
  keyMsMax: number;
  gl: string;
}

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

/** Runs the focus script and measures it. */
export async function runFocus(name: string, script: FocusStep[] = FOCUS_SCRIPT): Promise<FocusResult> {
  const frames: number[] = [];
  let recording = true;
  const tick = (t: number) => {
    if (!recording) return;
    frames.push(t);
    nativeRaf(tick);
  };
  nativeRaf(tick);
  await sleep(100);
  const engineMs: number[] = [];
  const keyMs: number[] = [];
  const sections = { tap: newSection(), hold: newSection() };
  const bursts: Burst[] = [];
  let jitter = 0;
  for (const step of script) {
    const section = step.held ? sections.hold : sections.tap;
    const start = performance.now();
    const latencies0 = c.latencies.length;
    const parts0 = c.parts.length;
    let moves = 0;
    for (let i = 0; i < step.count; i++) {
      // Taps get 0 to 16 ms more each (7 ms steps, modulo 17): 400 ms is 24 frames at 60 Hz, so
      // without it every tap of a step would land at the same point of the frame.
      const due = start + i * step.every + (step.held ? 0 : (jitter += 7) % 17);
      const wait = due - performance.now();
      if (wait > 1) await sleep(wait);
      c.focusChanged = false;
      c.appMs = 0;
      const t0 = performance.now();
      sendKey(step.key, "keydown", !!step.held && i > 0);
      if (!step.held) sendKey(step.key, "keyup");
      // The microtasks the key queued run first (@solidtv moves focus into a group in one, Solid
      // applies the callbacks' writes in one): they are part of the key's work.
      await Promise.resolve();
      const ms = performance.now() - t0;
      section.presses++;
      if (c.focusChanged) {
        // Several moves before a frame: all but the last were never shown.
        if (c.undrawn.length) section.coalesced++;
        c.undrawn.push({ due, start: t0, end: t0 + ms });
        moves++;
        keyMs.push(ms);
        engineMs.push(ms - c.appMs);
      }
    }
    if (step.held) sendKey(step.key, "keyup");
    const end = performance.now();
    await sleep(step.after || 300);
    section.moves += moves;
    const lat = c.latencies.slice(latencies0);
    section.latencies.push(...lat);
    section.parts.push(...c.parts.slice(parts0));
    const dropped = droppedIn(frames, start, end + 100);
    section.dropped += dropped;
    if (step.held)
      bursts.push({
        key: step.key,
        presses: step.count,
        moves,
        final: c.lastFocus,
        expect: step.expect || "",
        lagMs: round(lat.length ? lat[lat.length - 1]! : 0),
        dropped,
      });
  }
  recording = false;
  const sorted = engineMs.slice().sort((a, b) => a - b);
  return {
    renderer: name,
    tap: closeSection(sections.tap),
    hold: closeSection(sections.hold),
    bursts,
    engineMsAvg: round(avg(engineMs)),
    engineMsP95: round(pct(sorted, 0.95)),
    engineMsMax: round(sorted[sorted.length - 1] || 0),
    keyMsAvg: round(avg(keyMs)),
    keyMsMax: round(Math.max(0, ...keyMs)),
    gl: c.gl,
  };
}

const newSection = () => ({
  presses: 0,
  moves: 0,
  dropped: 0,
  coalesced: 0,
  latencies: [] as number[],
  parts: [] as Parts[],
});

// The median and p95 of each part.
function partsOf(list: Parts[]): { p50: Parts; p95: Parts } {
  const at = (p: number) => {
    const out = { input: 0, js: 0, wait: 0, frame: 0 };
    for (const k of ["input", "js", "wait", "frame"] as const)
      out[k] = round(
        pct(
          list.map((x) => x[k]).sort((a, b) => a - b),
          p,
        ),
      );
    return out;
  };
  return { p50: at(0.5), p95: at(0.95) };
}

function closeSection(s: ReturnType<typeof newSection>): FocusSection {
  const sorted = s.latencies.slice().sort((a, b) => a - b);
  return {
    presses: s.presses,
    moves: s.moves,
    latencyP50: round(pct(sorted, 0.5)),
    latencyP95: round(pct(sorted, 0.95)),
    latencyMax: round(sorted[sorted.length - 1] || 0),
    dropped: s.dropped,
    coalesced: s.coalesced,
    parts: partsOf(s.parts),
  };
}

// Vsyncs missed between two times, from the recorded frame times.
function droppedIn(frames: number[], from: number, to: number): number {
  const vsync = 1000 / 60;
  let dropped = 0;
  for (let i = 1; i < frames.length; i++)
    if (frames[i]! > from && frames[i - 1]! < to)
      dropped += Math.max(0, Math.round((frames[i]! - frames[i - 1]!) / vsync) - 1);
  return dropped;
}

/** Waits until no texture was uploaded for `quiet` ms (the first screen's images are in). */
export async function settled(quiet = 1000, max = 20000): Promise<void> {
  const start = performance.now();
  while (performance.now() - start < max) {
    if (c.lastUpload && performance.now() - c.lastUpload > quiet) return;
    await sleep(100);
  }
}

/** The app calls it once its scene is rendered. */
export function mounted(name: string): void {
  c.mounted = performance.now();
  const params = new URLSearchParams(location.search);
  if (params.has("fps")) fpsOverlay();
  if (params.has("run") && params.has("focus")) {
    settled()
      .then(() => runFocus(name))
      .then((r) => {
        showFocus(r);
        report(name, r, params, params.has("repeat") ? "-repeat-focus" : "-focus", true);
      });
  } else if (params.has("run")) {
    // ?warm: the script runs twice in the same page; the second pass is reported as "<app>-warm".
    const warm = params.has("warm");
    settled()
      .then(() => run(name))
      .then((r) => {
        show(r);
        report(name, r, params, "", !warm);
        if (warm)
          return settled()
            .then(() => run(name))
            .then((w) => {
              show(w);
              report(name, w, params, "-warm", true);
            });
      });
  }
  // Back (a TV remote's Back key, Escape, Backspace) returns to the launcher.
  document.addEventListener("keydown", (e) => {
    if (e.isTrusted && (e.keyCode === 10009 || e.keyCode === 461 || e.keyCode === 27 || e.keyCode === 8)) {
      // Handled: a phone shell (Android's Back button) then keeps the app open.
      e.preventDefault();
      location.href = "./index.html" + keepReport(location.search);
    }
  });
}

// Only the report address goes back to the launcher.
function keepReport(query: string): string {
  const report = new URLSearchParams(query).get("report");
  return report ? "?report=" + encodeURIComponent(report) : "";
}

/**
 * After a run: keeps the result for the launcher (localStorage), POSTs it to `report` (the
 * collector of scripts/tizen.mjs on the computer) and logs it, then, after the `last` run, goes
 * on to `next` if given. `suffix` is added to the app's name ("-warm" for a second pass).
 */
function report(name: string, r: Result | FocusResult, params: URLSearchParams, suffix: string, last: boolean): void {
  // The page's name (viestack, solidtv): the launcher and the collector key results by it.
  const app = ((/(\w+)\.html/.exec(location.pathname) || [])[1] || name) + suffix;
  const renderer = (window as unknown as { __renderer?: { stats: { imageWorker: boolean } } }).__renderer;
  const text = JSON.stringify({
    app,
    ...r,
    imageWorker: renderer && renderer.stats ? renderer.stats.imageWorker : undefined,
    userAgent: navigator.userAgent,
    screen: [screen.width, screen.height],
  });
  console.log("BENCH_RESULT " + text);
  try {
    localStorage.setItem("bench:" + app, text);
  } catch {
    // Private mode: the screen and the collector still have it.
  }
  const url = params.get("report");
  if (url) {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    // text/plain: a simple request, no CORS preflight.
    xhr.setRequestHeader("Content-Type", "text/plain");
    xhr.send(text);
  }
  const next = params.get("next");
  if (next && last) setTimeout(() => (location.href = next), 5000);
}

function box(): HTMLElement {
  const el = document.createElement("pre");
  el.style.cssText =
    "position:fixed;left:16px;bottom:16px;margin:0;padding:12px 16px;background:rgba(0,0,0,.75);color:#7cff7c;font:22px monospace;z-index:9;white-space:pre";
  document.body.appendChild(el);
  return el;
}

function showFocus(r: FocusResult): void {
  (window as unknown as { __benchResult: FocusResult }).__benchResult = r;
  const line = (n: string, s: FocusSection) =>
    `${n}: ${s.moves}/${s.presses} moved, latency p50 ${s.latencyP50} p95 ${s.latencyP95} max ${s.latencyMax} ms, dropped ${s.dropped}, coalesced ${s.coalesced}`;
  box().textContent =
    `${r.renderer} focus\n${line("tap", r.tap)}\n${line("hold", r.hold)}\n` +
    r.bursts
      .map((b) => `${b.key} x${b.presses}: ${b.moves} moves, at ${b.final} (want ${b.expect}), lag ${b.lagMs} ms`)
      .join("\n") +
    `\nengine ${r.engineMsAvg} ms (p95 ${r.engineMsP95}, max ${r.engineMsMax})  key ${r.keyMsAvg} ms`;
}

function show(r: Result): void {
  (window as unknown as { __benchResult: Result }).__benchResult = r;
  box().textContent =
    `${r.renderer}\nfps ${r.fpsAvg} (1% low ${r.fpsP1Low})  dropped ${r.dropped}\n` +
    `frame p50 ${r.frameP50} p95 ${r.frameP95} max ${r.frameMax} ms\n` +
    `rAF work ${r.rafMsAvg} ms (p95 ${r.rafMsP95})  key ${r.keyMsAvg} ms (max ${r.keyMsMax})\n` +
    `draw calls ${r.drawCallsAvg} (max ${r.drawCallsMax})  textures ${(r.textureBytes / 1048576).toFixed(1)} MB\n` +
    `first frame ${r.firstFrameMs} ms  images in ${r.settledMs} ms`;
}

// A frame counter of the page: every animation frame, whatever draws it.
function fpsOverlay(): void {
  const el = box();
  el.style.bottom = "";
  el.style.top = "16px";
  el.style.left = "";
  el.style.right = "16px";
  const times: number[] = [];
  let shown = 0;
  const loop = (t: number) => {
    times.push(t);
    while (t - times[0]! > 1000) times.shift();
    if (t - shown > 500) {
      shown = t;
      let worst = 0;
      for (let i = 1; i < times.length; i++) worst = Math.max(worst, times[i]! - times[i - 1]!);
      el.textContent = `${times.length - 1} fps  worst ${worst.toFixed(0)} ms`;
    }
    nativeRaf(loop);
  };
  nativeRaf(loop);
}

(window as unknown as { __bench: unknown }).__bench = { run, runFocus, settled, mounted, counters: c };

// For the mixed scene's run (src/mixed/run.ts).
export {
  c as counters,
  setAfterFrame,
  nativeRaf,
  rafMs,
  report,
  box,
  fpsOverlay,
  keepReport,
  pct,
  round,
  sleep,
  sendKey,
};
