// @js-stack/renderer/text-skeleton: a rounded bar in the place of each text line that is laid out but not
// drawn yet. Import it from "@js-stack/renderer/text-skeleton". The renderer rasters a few milliseconds of
// text a frame, so on a slow device (or a page that shows a lot of new text at once) the last lines come a
// few frames later; without this part their places stay empty until then.
import { toRgba, packColor, type Color } from "./color";
import { PROGRAM_SHAPE } from "./gl";
import { DIRTY_VISUAL, type Node } from "./node";
import type { Renderer, RendererOwner } from "./renderer";

/** What {@link createTextSkeleton} draws. The functions are read each time a bar is written, so a new theme shows in place. */
export interface TextSkeletonOptions {
  /** A bar's color. */
  color: () => Color;
  /** The color of the sheen that sweeps across the bars. Default: none, the bars hold still. */
  highlight?: () => Color;
  /** Whether the sheen moves now: `false` under reduced motion. Default always. */
  animate?: () => boolean;
  /** Corner radius in stage pixels; at most half a bar's height. Default 4. */
  radius?: () => number;
  /** Milliseconds a sweep takes. Default 1600. */
  period?: number;
}

/** The bars {@link createTextSkeleton} draws. */
export interface TextSkeleton {
  /** Writes the bars shown again, in the next frame: a color changed while they hold still. */
  refresh(): void;
  /** Draws no more bars: a line not drawn yet leaves its place empty, as without this part. */
  destroy(): void;
}

// Stage pixels from one sheen to the next: wider than a paragraph, so a bar shows a slope of it at a time.
const WAVE = 1600;

/** `a` to `b` by `t` (0 to 1), channel by channel (`0xRRGGBBAA`). */
function mix(a: number, b: number, t: number): number {
  let out = 0;
  for (let shift = 24; shift >= 0; shift -= 8) {
    const from = (a >>> shift) & 0xff;
    out = out * 256 + Math.round(from + (((b >>> shift) & 0xff) - from) * t);
  }
  return out;
}

/**
 * Draws a bar for every text line of `renderer` that waits to be rastered (or, in a text group, for the
 * group's other lines): as wide as the line, as tall as its letters, on the line's own place, so the text
 * takes over with no jump. The bars use the lines' own quads: no node is made, and nothing runs once every
 * line is drawn. One per renderer; a renderer that never leaves text waiting (`/dom`) draws none.
 */
export function createTextSkeleton(renderer: Renderer, options: TextSkeletonOptions): TextSkeleton {
  const owner = renderer.root.owner as RendererOwner;
  const { color, highlight, animate, radius } = options;
  const period = options.period || 1600;
  // The nodes with a bar in the frame drawn last.
  const waiting = new Set<Node>();
  const moves = () => !!highlight && (!animate || animate());

  const refresh = () => {
    // Those that still wait add themselves again as they are written.
    const nodes = Array.from(waiting);
    waiting.clear();
    for (const n of nodes) if (n.draw) n.mark(DIRTY_VISUAL);
  };
  // Not a ticker: the frames of the sheen are no motion of the app's, which text and preloads give way to.
  const stop = renderer.onFrame(() => {
    if (waiting.size && moves()) refresh();
  });
  const bar: RendererOwner["textBar"] = (write, node, slot, x, y, w, h, scale, alpha) => {
    waiting.add(node);
    const base = toRgba(color());
    let c0 = base;
    let c1 = base;
    if (moves()) {
      const sheen = toRgba(highlight!());
      const time = performance.now();
      const at = (px: number) =>
        mix(base, sheen, 0.5 + 0.5 * Math.cos(2 * Math.PI * (px / (WAVE * renderer.ratio) - time / period)));
      c0 = at(x);
      c1 = at(x + w);
    }
    const tall = Math.min(h, node.fontSize * scale);
    const r = Math.min((radius ? radius() : 4) * scale, tall / 2);
    write(
      slot,
      PROGRAM_SHAPE,
      Math.round(x),
      Math.round(y + (h - tall) / 2),
      Math.round(w),
      Math.round(tall),
      0,
      0,
      0,
      0,
      0,
      r,
      0,
      0,
      packColor(c0, alpha),
      packColor(c1, alpha),
      true,
      0,
    );
  };
  owner.textBar = bar;
  return {
    refresh,
    destroy() {
      if (owner.textBar === bar) owner.textBar = undefined;
      stop();
      refresh();
    },
  };
}
