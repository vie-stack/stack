// @js-stack/renderer/stats: an on-screen overlay of frame rate, frame time, draw calls and texture
// memory, for checking a build on a real TV. Import it from "@js-stack/renderer/stats".
import { Node } from "./node";
import type { Renderer, RendererStats } from "./renderer";

/** Options of {@link createStatsOverlay}. */
export interface StatsOverlayOptions {
  /** Where the overlay is. Default 16, 16. */
  x?: number;
  y?: number;
  /** Milliseconds between updates of the text. Default 500. */
  interval?: number;
}

/** What the overlay shows, also readable by code (a benchmark). */
export interface FrameSummary {
  /** Frames per second over the last second of frames (0 when idle: no frame is drawn then). */
  fps: number;
  /** The longest gap between two frames in the last second, in ms. */
  worstGap: number;
  /** The renderer's own work per frame (JavaScript and GL calls), average over the last second. */
  workMs: number;
  drawCalls: number;
  quads: number;
  textureMB: number;
}

/** The overlay: a node in the renderer's root, and its numbers. */
export interface StatsOverlay {
  readonly node: Node;
  summary(): FrameSummary;
  destroy(): void;
}

/**
 * Shows `fps`, the worst frame gap, the renderer's work per frame, draw calls, quads and texture
 * memory in the top left corner. It counts only drawn frames: when nothing changes, nothing is
 * drawn, and the overlay keeps the last numbers until the next frame.
 */
export function createStatsOverlay(renderer: Renderer, options: StatsOverlayOptions = {}): StatsOverlay {
  const box = new Node({
    x: options.x || 16,
    y: options.y || 16,
    color: 0x000000b0,
    radius: 8,
    layout: "column",
    padding: 10,
  });
  const text = new Node({ text: "", fontSize: 22, fontFamily: "monospace", color: 0x7cff7cff });
  box.insert(text);
  renderer.root.insert(box);
  const interval = options.interval || 500;
  const times: number[] = [];
  const work: number[] = [];
  let shown = 0;
  let last: RendererStats | undefined;
  const summary = (): FrameSummary => {
    const t = times.length;
    let worst = 0;
    for (let i = 1; i < t; i++) worst = Math.max(worst, times[i]! - times[i - 1]!);
    const span = t > 1 ? times[t - 1]! - times[0]! : 0;
    let sum = 0;
    for (const w of work) sum += w;
    return {
      fps: span > 0 ? ((t - 1) * 1000) / span : 0,
      worstGap: worst,
      workMs: work.length ? sum / work.length : 0,
      drawCalls: last ? last.drawCalls : 0,
      quads: last ? last.quads : 0,
      textureMB: last ? last.textureBytes / 1048576 : 0,
    };
  };
  const off = renderer.onFrame((s) => {
    const now = performance.now();
    // A gap of more than a second starts a new run (the loop was idle).
    if (times.length && now - times[times.length - 1]! > 1000) {
      times.length = 0;
      work.length = 0;
    }
    times.push(now);
    work.push(s.frameMs);
    while (times.length && now - times[0]! > 1000) {
      times.shift();
      work.shift();
    }
    last = s;
    if (now - shown < interval) return;
    shown = now;
    // On top of whatever was added after it.
    const kids = renderer.root.children;
    if (kids[kids.length - 1] !== box) renderer.root.insert(box);
    const m = summary();
    text.text =
      `${m.fps.toFixed(0)} fps  worst ${m.worstGap.toFixed(0)} ms\n` +
      `work ${m.workMs.toFixed(1)} ms  calls ${m.drawCalls}  quads ${m.quads}\n` +
      `textures ${m.textureMB.toFixed(1)} MB`;
  });
  return {
    node: box,
    summary,
    destroy() {
      off();
      renderer.root.remove(box);
    },
  };
}
