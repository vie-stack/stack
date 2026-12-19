// The run of the mixed scene (?scene=mixed): the key script of ./scene.ts, measured as a whole
// (the same numbers as the home scene's run) and by part: each phase of the script (a row kind
// visited along, the menu, scrolling down, scrolling up), and the scroll keys by the kind of row
// they land in. It also measures key-to-frame latency: from a key press to the first draw call
// after it. Both apps call `focusLabel` when an item gets focus; each press is checked against
// where the script says focus lands, so the two apps are known to make the same moves. After each
// Up or Down, a frame's content area is read back (`contentDrawn`): a page that draws nothing
// there (its rows culled, say) is counted in `blank`, so the numbers of an empty screen cannot pass
// for a full one.
import {
  box,
  counters as c,
  fpsOverlay,
  keepReport,
  nativeRaf,
  pct,
  rafMs,
  report,
  round,
  sendKey,
  setAfterFrame,
  settled,
  sleep,
  type Result,
  glHealth,
} from "../bench";
import { IMAGES } from "../images";
import { uploads } from "./gl-time";
import { firstScreenImages, mixedScript, rowsParam, virtualRowsParam, type Press } from "./scene";

let label = "";

/**
 * Whether the last key was Up or Down. A rail that gets focus from it (focus came from another
 * row) jumps to its offset instead of animating, on both pages: the next row's entry item is
 * picked from where the focused item is on the screen, so it must not be moving under a fast key.
 */
export const lastKey = { vertical: false };
addEventListener("keydown", (e) => (lastKey.vertical = e.keyCode === 38 || e.keyCode === 40), true);

/** The apps call it when an item gets focus: "<row>:<item>" or "menu:<k>". */
export function focusLabel(value: string): void {
  label = value;
}

/** The numbers of one part of the run. */
export interface Part {
  name: string;
  presses: number;
  frames: number;
  /** Vsyncs missed: each frame interval of n * 16.7 ms counts n - 1. */
  dropped: number;
  frameP50: number;
  frameP95: number;
  frameMax: number;
  /** Draw calls per frame that drew. */
  drawCallsAvg: number;
  /** Bytes sent to the GPU (buffers and textures). */
  uploadBytes: number;
  /** Key-to-frame latency of the part's presses. */
  latencyP50: number;
  latencyP95: number;
  latencyMax: number;
  /** Time in requestAnimationFrame callbacks per frame. */
  rafMsAvg: number;
}

/** What a run of the mixed scene measured. */
export interface MixedResult extends Result {
  scene: "mixed";
  rows: number;
  /** Rows made only around the screen (?vvirtual=0: false). */
  virtualRows: boolean;
  /** Renderer nodes alive at the end (ours: `stats.nodes` when the renderer has it). */
  nodes: number;
  presses: number;
  latencyP50: number;
  latencyP95: number;
  latencyMax: number;
  /** Presses with no draw call after them before the next press. */
  undrawn: number;
  /** By phase of the script. */
  phases: Part[];
  /** The scroll presses (down, then up) by the kind of row they land in. */
  kinds: Part[];
  /** ?images: generated, real (TMDB CDN) or real-local. */
  images: string;
  /** Images on the first screen, and when the last of them was uploaded (from navigation start). */
  firstScreenImages: number;
  imagesInMs: number;
  /** Main-thread ms inside texture uploads before the run (loading) and during it. */
  uploadMsLoad: number;
  uploadMsRun: number;
  /**
   * After the run, the first screen's files decoded again one by one with createImageBitmap at
   * their drawn size (the files cached; the same for both pages): ms per image, and in all.
   */
  decodeMsAvg: number;
  decodeMsTotal: number;
  /** Presses after which focus was not where the script says, and the first of them. */
  mismatches: number;
  firstMismatch: string;
  /**
   * Up and Down presses whose frame was read back (`contentDrawn`), those after which the content
   * area right of the menu drew nothing, and the first of them.
   */
  probes: number;
  blank: number;
  firstBlank: string;
}

/**
 * Whether the frame just drawn shows something in the content area: one column of pixels through
 * it (x 600 of 1920, inside the first cards of every row kind) is read back right after the
 * renderer's frame, before it is shown. An empty area is one color from top to bottom; a drawn one
 * has rows of cards, images and text across it. The renderer's bound framebuffer is put back.
 */
function contentDrawn(gl: WebGLRenderingContext): boolean {
  const w = gl.drawingBufferWidth;
  const h = gl.drawingBufferHeight;
  const bound = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  if (bound) gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  const px = new Uint8Array(h * 4);
  gl.readPixels(Math.round((600 * w) / 1920), 0, 1, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  if (bound) gl.bindFramebuffer(gl.FRAMEBUFFER, bound);
  // How many pixels have the most common color (to 4 bits a channel); the rest differ from it.
  const count = new Map<number, number>();
  let most = 0;
  for (let i = 0; i < h; i++) {
    const k = ((px[i * 4]! >> 4) << 8) | ((px[i * 4 + 1]! >> 4) << 4) | (px[i * 4 + 2]! >> 4);
    const n = (count.get(k) || 0) + 1;
    count.set(k, n);
    if (n > most) most = n;
  }
  return h - most > h * 0.05;
}

/** Runs the mixed scene's script and measures it. */
export async function runMixed(name: string, pass = 1): Promise<MixedResult> {
  const rows = rowsParam(location.search);
  const virtualRows = virtualRowsParam(location.search);
  const script = mixedScript(rows, virtualRows, pass);
  const times: number[] = [];
  const draws: number[] = [];
  const raf: number[] = [];
  /** The press each frame belongs to (-1: before the first). */
  const owner: number[] = [];
  const pressAt: number[] = [];
  const uploadsAt: number[] = [];
  const latency: (number | undefined)[] = [];
  let current = -1;
  let waiting = -1;
  // The first draw call after a press: the frame that answers it.
  let drawCount = c.draws;
  Object.defineProperty(c, "draws", {
    configurable: true,
    enumerable: true,
    get: () => drawCount,
    set: (v: number) => {
      drawCount = v;
      if (waiting >= 0) {
        latency[waiting] = performance.now() - pressAt[waiting]!;
        waiting = -1;
      }
    },
  });
  let recording = true;
  let lastDraws = c.draws;
  let lastRaf = rafMs;
  const tick = (t: number) => {
    if (!recording) return;
    times.push(t);
    draws.push(c.draws - lastDraws);
    raf.push(rafMs - lastRaf);
    owner.push(current);
    lastDraws = c.draws;
    lastRaf = rafMs;
    nativeRaf(tick);
  };
  const uploads0 = c.uploads;
  const shown = firstScreenImages(rows);
  const imagesIn = uploads.images.length >= shown.length ? uploads.images[shown.length - 1]! : 0;
  const uploadMsLoad = uploads.ms;
  nativeRaf(tick);
  await sleep(100);
  const keyMs: number[] = [];
  let mismatches = 0;
  let firstMismatch = "";
  // The read-back after Up and Down: armed at the press, taken from the first frame drawn once
  // the key's wait is nearly over (its scroll done or nearly).
  let probes = 0;
  let blank = 0;
  let firstBlank = "";
  let probe: { k: number; due: number } | null = null;
  setAfterFrame((gl) => {
    if (!probe || performance.now() < probe.due) return;
    const k = probe.k;
    probe = null;
    probes++;
    if (!contentDrawn(gl)) {
      blank++;
      const p = script[k]!;
      if (!firstBlank) firstBlank = `press ${k} (${p.phase}, ${p.key}, focus ${p.expect})`;
    }
  });
  for (let k = 0; k < script.length; k++) {
    const p = script[k]!;
    current = k;
    pressAt.push(performance.now());
    uploadsAt.push(c.uploads);
    waiting = k;
    probe =
      p.key === "ArrowUp" || p.key === "ArrowDown" ? { k, due: performance.now() + Math.max(0, p.wait - 40) } : null;
    keyMs.push(sendKey(p.key, "keydown"));
    sendKey(p.key, "keyup");
    await sleep(p.wait);
    if (label !== p.expect) {
      mismatches++;
      if (!firstMismatch) firstMismatch = `press ${k} (${p.phase}, ${p.key}): ${label}, expected ${p.expect}`;
    }
  }
  await sleep(800);
  setAfterFrame(null);
  recording = false;
  uploadsAt.push(c.uploads);
  const uploadMsRun = uploads.ms - uploadMsLoad;
  const decode = await decodeProbe(shown);

  const gaps: number[] = [];
  for (let i = 1; i < times.length; i++) gaps.push(times[i]! - times[i - 1]!);
  const sorted = gaps.slice().sort((a, b) => a - b);
  const drawn = draws.slice(1).filter((d) => d > 0);
  const rafSorted = raf.slice(1).sort((a, b) => a - b);
  const duration = times[times.length - 1]! - times[0]!;
  const lat = latency.filter((x): x is number => x !== undefined).sort((a, b) => a - b);
  let tex = 0;
  c.textures.forEach((b) => (tex += b));
  const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;

  // A part: the frames of the presses `pick` keeps (each frame belongs to the latest press).
  const part = (partName: string, pick: (p: Press) => boolean): Part => {
    const g: number[] = [];
    const d: number[] = [];
    const r: number[] = [];
    let presses = 0;
    let uploads = 0;
    const l: number[] = [];
    script.forEach((p, k) => {
      if (!pick(p)) return;
      presses++;
      uploads += uploadsAt[k + 1]! - uploadsAt[k]!;
      if (latency[k] !== undefined) l.push(latency[k]!);
    });
    for (let i = 1; i < times.length; i++) {
      const k = owner[i]!;
      if (k < 0 || !pick(script[k]!)) continue;
      g.push(times[i]! - times[i - 1]!);
      if (draws[i]! > 0) d.push(draws[i]!);
      r.push(raf[i]!);
    }
    const gs = g.sort((a, b) => a - b);
    const ls = l.sort((a, b) => a - b);
    return {
      name: partName,
      presses,
      frames: g.length,
      dropped: droppedOf(g),
      frameP50: round(pct(gs, 0.5)),
      frameP95: round(pct(gs, 0.95)),
      frameMax: round(gs[gs.length - 1] || 0),
      drawCallsAvg: round(avg(d)),
      uploadBytes: uploads,
      latencyP50: round(pct(ls, 0.5)),
      latencyP95: round(pct(ls, 0.95)),
      latencyMax: round(ls[ls.length - 1] || 0),
      rafMsAvg: round(avg(r)),
    };
  };
  const phases: string[] = [];
  const kinds: string[] = [];
  const scroll = (p: Press) => p.phase === "scroll down" || p.phase === "scroll up";
  for (const p of script) {
    if (!phases.includes(p.phase)) phases.push(p.phase);
    if (scroll(p) && !kinds.includes(p.kind)) kinds.push(p.kind);
  }

  return {
    renderer: name,
    scene: "mixed",
    rows: rows.length,
    virtualRows,
    nodes: countNodes(),
    presses: script.length,
    frames: gaps.length,
    durationMs: Math.round(duration),
    fpsAvg: round((gaps.length * 1000) / duration),
    fpsP1Low: round(1000 / pct(sorted, 0.99)),
    dropped: droppedOf(gaps),
    frameP50: round(pct(sorted, 0.5)),
    frameP95: round(pct(sorted, 0.95)),
    frameMax: round(sorted[sorted.length - 1] || 0),
    drawCallsAvg: round(avg(drawn)),
    drawCallsMax: Math.max(0, ...drawn),
    textureBytes: tex,
    uploadBytes: c.uploads - uploads0,
    rafMsAvg: round(avg(rafSorted)),
    rafMsP95: round(pct(rafSorted, 0.95)),
    keyMsAvg: round(avg(keyMs)),
    keyMsMax: round(Math.max(0, ...keyMs)),
    firstFrameMs: round(c.firstDraw),
    settledMs: round(c.lastUpload),
    heapBytes: mem ? mem.usedJSHeapSize : 0,
    gl: c.gl,
    ...glHealth(),
    latencyP50: round(pct(lat, 0.5)),
    latencyP95: round(pct(lat, 0.95)),
    latencyMax: round(lat[lat.length - 1] || 0),
    undrawn: script.length - lat.length,
    phases: phases.map((n) => part(n, (p) => p.phase === n)),
    kinds: kinds.map((n) => part(n, (p) => scroll(p) && p.kind === n)),
    images: IMAGES,
    firstScreenImages: shown.length,
    imagesInMs: round(imagesIn),
    uploadMsLoad: round(uploadMsLoad),
    uploadMsRun: round(uploadMsRun),
    decodeMsAvg: round(decode / Math.max(1, shown.length)),
    decodeMsTotal: round(decode),
    mismatches,
    firstMismatch,
    probes,
    blank,
    firstBlank,
  };
}

// Nodes alive in the renderer's tree: ours walks `__renderer.root`, solidtv's its stage root.
function countNodes(): number {
  const r = (window as unknown as { __renderer?: Record<string, unknown> }).__renderer;
  if (!r) return 0;
  const root = (r.root || (r.stage as { root?: unknown } | undefined)?.root) as Walk | undefined;
  let n = 0;
  const walk = (node: Walk) => {
    n++;
    for (const c of node.children || []) walk(c);
  };
  if (root) walk(root);
  return n;
}
interface Walk {
  children?: Walk[];
}

// The first screen's files decoded one by one at their drawn size (fetched first: cached). A fetch
// that takes over 10 s (a stalled CDN request) is given up, so the run always ends.
async function decodeProbe(list: { src: string; w: number; h: number }[]): Promise<number> {
  if (typeof createImageBitmap === "undefined") return 0;
  let total = 0;
  for (const it of list) {
    try {
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 10000);
      const blob = await fetch(it.src, { signal: abort.signal })
        .then((r) => r.blob())
        .finally(() => clearTimeout(timer));
      const s = performance.now();
      const bitmap = await createImageBitmap(blob, { resizeWidth: it.w, resizeHeight: it.h, resizeQuality: "medium" });
      total += performance.now() - s;
      bitmap.close();
    } catch {
      // A file the page cannot fetch (file: URLs on some TVs, a stalled request): left out.
    }
  }
  return total;
}

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

function droppedOf(gaps: number[]): number {
  const vsync = 1000 / 60;
  let dropped = 0;
  for (const d of gaps) dropped += Math.max(0, Math.round(d / vsync) - 1);
  return dropped;
}

function show(r: MixedResult): void {
  (window as unknown as { __benchResult: MixedResult }).__benchResult = r;
  const mb = (b: number) => (b / 1048576).toFixed(1);
  box().textContent =
    `${r.renderer}, mixed scene (${r.rows} rows, ${r.presses} keys)\n` +
    `fps ${r.fpsAvg} (1% low ${r.fpsP1Low})  dropped ${r.dropped}  frame p50 ${r.frameP50} p95 ${r.frameP95} ms\n` +
    `key to frame p50 ${r.latencyP50} p95 ${r.latencyP95} max ${r.latencyMax} ms  draw calls ${r.drawCallsAvg}\n` +
    `textures ${mb(r.textureBytes)} MB  uploads ${mb(r.uploadBytes)} MB  first frame ${r.firstFrameMs} ms\n` +
    `images ${r.images}: first screen in ${r.imagesInMs} ms, upload ${r.uploadMsLoad} + ${r.uploadMsRun} ms, decode ${r.decodeMsAvg} ms each\n` +
    r.phases
      .map((p) => `${p.name}: dropped ${p.dropped}, p95 ${p.frameP95} ms, key ${p.latencyP50}/${p.latencyP95} ms`)
      .join("\n") +
    (r.mismatches ? `\nfocus differs from the script ${r.mismatches} times: ${r.firstMismatch}` : "") +
    (r.blank
      ? `\nthe content area drew nothing after ${r.blank} of ${r.probes} Up/Down keys, first ${r.firstBlank}`
      : "");
}

/** The app calls it once the mixed scene is rendered (instead of `mounted`). */
export function mixedMounted(name: string): void {
  c.mounted = performance.now();
  const params = new URLSearchParams(location.search);
  if (params.has("fps")) fpsOverlay();
  if (params.has("run")) {
    // ?warm: the script runs twice in the same page; the second pass is reported as "<app>-mixed-warm"
    // ("-mixed-allrows" for ?vvirtual=0).
    const warm = params.has("warm");
    // The file name of the result (scripts/tizen.mjs): -mixed[-allrows][-real|-real-local][-warm].
    const suffix =
      "-mixed" + (virtualRowsParam(location.search) ? "" : "-allrows") + (IMAGES === "generated" ? "" : "-" + IMAGES);
    settled()
      .then(() => runMixed(name))
      .then((r) => {
        show(r);
        report(name, r, params, suffix, !warm);
        if (warm)
          return settled()
            .then(() => runMixed(name, 2))
            .then((w) => {
              show(w);
              report(name, w, params, suffix + "-warm", true);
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

(window as unknown as { __mixed: unknown }).__mixed = { run: runMixed };
