/** One laid-out line of a text node. */
export interface TextLine {
  text: string;
  /** Width in stage pixels. */
  width: number;
  /** Offset of the line in the node (the alignment), in stage pixels. */
  x: number;
  y: number;
}

/** A text node's lines and size, from {@link layoutText}. */
export interface TextLayout {
  lines: TextLine[];
  width: number;
  height: number;
  lineHeight: number;
  /**
   * Each line's alphabetic baseline, from the line's top, in stage pixels: the cap height is
   * centered in the line, so a one-line label sits optically centered in a box of its line height.
   */
  baseline: number;
  /** The font's cap height (the top of `H` above the baseline), in stage pixels. */
  capHeight: number;
  /** The CSS font of the lines. */
  font: string;
}

/** The style {@link layoutText} reads. */
export interface TextStyle {
  fontSize: number;
  fontFamily: string;
  fontWeight: string;
  /** 0: 1.2 times the font size. */
  lineHeight: number;
  /** 0: no limit. */
  maxLines: number;
  /** 0: no wrapping. */
  maxWidth: number;
  align: "left" | "center" | "right";
}

/** Measures a string's width in pixels in a CSS font. */
export type MeasureFn = (text: string, font: string) => number;

/** Measures a CSS font's cap height in pixels; `fontSize` is the font's size in it. */
export type CapHeightFn = (font: string, fontSize: number) => number;

// The cap height when the font's own cannot be read (no canvas, or a browser before Chrome 77,
// whose `measureText` has no `actualBoundingBoxAscent`): most UI fonts' caps are 0.7 of the size
// (Roboto 0.711, Arial and Helvetica 0.716).
const capFallback: CapHeightFn = (_font, fontSize) => fontSize * 0.7;

/** The CSS font string of a style. */
export function cssFont(style: Pick<TextStyle, "fontSize" | "fontFamily" | "fontWeight">): string {
  return `${style.fontWeight} ${style.fontSize}px ${style.fontFamily}`;
}

const ELLIPSIS = "…";

// Any letter outside printable ASCII may carry marks above the caps or below the line (Vietnamese Ấ, Ể, ặ).
const NON_ASCII = /[^ -~]/;

/**
 * How far a line's ink reaches above and below its baseline, in the context's pixels (its font is
 * set). A browser before Chrome 77 has no `actualBoundingBoxAscent`: there a line of ASCII only is
 * taken to stay in its box, and any other line to reach 1.15 of the size above and 0.35 below.
 */
function inkOf(ctx: CanvasRenderingContext2D, text: string, size: number): { ascent: number; descent: number } {
  const m = ctx.measureText(text);
  if (typeof m.actualBoundingBoxAscent === "number")
    return { ascent: m.actualBoundingBoxAscent, descent: m.actualBoundingBoxDescent || 0 };
  return NON_ASCII.test(text) ? { ascent: size * 1.15, descent: size * 0.35 } : { ascent: 0, descent: 0 };
}

/**
 * Splits text into lines: on new lines, and at spaces to fit `maxWidth`; at most `maxLines`, the
 * last cut one ending with an ellipsis. Sync: the measure function is Canvas2D's `measureText`
 * (cached) in the browser. Each line's baseline puts the font's cap height (`capHeight`, else
 * 0.7 of the size) in the middle of the line.
 */
export function layoutText(
  text: string,
  style: TextStyle,
  measure: MeasureFn,
  capHeight: CapHeightFn = capFallback,
): TextLayout {
  const font = cssFont(style);
  const lineHeight = style.lineHeight || Math.round(style.fontSize * 1.2);
  const max = style.maxWidth > 0 ? style.maxWidth : Infinity;
  const maxLines = style.maxLines > 0 ? style.maxLines : Infinity;
  const out: string[] = [];
  let cut = false;
  const paragraphs = text.split("\n");
  outer: for (let p = 0; p < paragraphs.length; p++) {
    // A paragraph that fits is one line: one measure, not one per word (a TV measured every word of a
    // card title, and of each try of a cut, as a held key brought new cards).
    if (max === Infinity || measure(paragraphs[p]!, font) <= max) {
      out.push(paragraphs[p]!);
      if (out.length >= maxLines && p < paragraphs.length - 1) {
        cut = true;
        break;
      }
      continue;
    }
    const words = paragraphs[p]!.split(" ");
    let line = "";
    for (let i = 0; i < words.length; i++) {
      const word = words[i]!;
      const next = line ? line + " " + word : word;
      if (line && measure(next, font) > max) {
        out.push(line);
        if (out.length >= maxLines) {
          cut = true;
          break outer;
        }
        line = word;
      } else line = next;
    }
    out.push(line);
    if (out.length >= maxLines && p < paragraphs.length - 1) {
      cut = true;
      break;
    }
  }
  if (cut || (out.length && measure(out[out.length - 1]!, font) > max)) {
    // The last line ends with an ellipsis, cut to fit.
    let last = out[out.length - 1]!;
    while (last && measure(last + ELLIPSIS, font) > max) last = last.slice(0, -1);
    out[out.length - 1] = last.replace(/\s+$/, "") + ELLIPSIS;
  }
  let width = 0;
  const widths = out.map((l) => {
    const w = measure(l, font);
    width = Math.max(width, w);
    return w;
  });
  const box = style.maxWidth > 0 ? style.maxWidth : width;
  const lines = out.map((l, i) => ({
    text: l,
    width: widths[i]!,
    x: style.align === "center" ? (box - widths[i]!) / 2 : style.align === "right" ? box - widths[i]! : 0,
    y: i * lineHeight,
  }));
  const cap = capHeight(font, style.fontSize);
  return {
    lines,
    width: Math.ceil(width),
    height: lines.length * lineHeight,
    lineHeight,
    baseline: (lineHeight + cap) / 2,
    capHeight: cap,
    font,
  };
}

/** `font` (a CSS font, as `cssFont` writes it) at `ratio` times its size. */
function scaleFont(font: string, ratio: number): string {
  return font.replace(/\s(\d+(?:\.\d+)?)px\s/, (_, size: string) => ` ${Number(size) * ratio}px `);
}

/**
 * Canvas2D text: a cached `measureText`, and lines drawn white on a canvas whose alpha becomes an
 * alpha atlas entry.
 */
export class CanvasText {
  declare canvas: HTMLCanvasElement | undefined;
  declare ctx: CanvasRenderingContext2D | undefined;
  declare widths: Map<string, number>;
  declare measure: MeasureFn;
  declare capHeight: CapHeightFn;
  /**
   * Canvas pixels per stage pixel: lines are measured at the size they are drawn at, then scaled
   * back, so a font whose spacing changes with its size (a system font's tracking) lays out as wide
   * as its glyphs show. Set by the renderer, which clears `widths` when it changes.
   */
  declare ratio: number;
  /** Its canvas kept in memory (`willReadFrequently`): see `RendererOptions.textInMemory`. */
  declare inMemory: boolean;

  constructor(inMemory = false) {
    this.ratio = 1;
    this.inMemory = inMemory;
    this.canvas = undefined;
    this.ctx = undefined;
    this.widths = new Map();
    this.measure = (text, font) => {
      const key = font + "\u0001" + text;
      let w = this.widths.get(key);
      if (w === undefined) {
        const ctx = this.context();
        if (!ctx) return text.length * 10;
        const scaled = scaleFont(font, this.ratio);
        if (ctx.font !== scaled) ctx.font = scaled;
        w = ctx.measureText(text).width / this.ratio;
        if (this.widths.size > 20000) this.widths.clear();
        this.widths.set(key, w);
      }
      return w;
    };
    // The top of `H` above the baseline, once per font (kept with the widths, under its own key).
    this.capHeight = (font, fontSize) => {
      const key = font + "\u0002";
      let c = this.widths.get(key);
      if (c === undefined) {
        const ctx = this.context();
        if (!ctx) return capFallback(font, fontSize);
        if (ctx.font !== font) ctx.font = font;
        c = ctx.measureText("H").actualBoundingBoxAscent || capFallback(font, fontSize);
        this.widths.set(key, c);
      }
      return c;
    };
  }

  context(): CanvasRenderingContext2D | undefined {
    if (!this.ctx && typeof document !== "undefined") {
      this.canvas = document.createElement("canvas");
      this.canvas.width = 2;
      this.canvas.height = 2;
      this.ctx =
        (this.canvas.getContext(
          "2d",
          this.inMemory ? { willReadFrequently: true } : undefined,
        ) as CanvasRenderingContext2D | null) || undefined;
    }
    return this.ctx;
  }

  /**
   * Draws one line at `ratio` (canvas pixels per stage pixel), its alphabetic baseline `baseline`
   * stage pixels from the top of its line box (the layout's, which centers the caps). The canvas is
   * the line box, made taller by the ink that reaches out of it (a Vietnamese capital's stacked
   * marks, a deep descender): `top` canvas pixels above it and the rest below, so nothing is cut.
   * At most `max` canvas pixels each way (the GPU's largest texture): a longer line is cut there.
   */
  raster(
    text: string,
    font: string,
    fontSize: number,
    lineHeight: number,
    baseline: number,
    ratio: number,
    max = Infinity,
  ) {
    const ctx = this.context()!;
    const canvas = this.canvas!;
    const scaled = scaleFont(font, ratio);
    if (ctx.font !== scaled) ctx.font = scaled;
    const box = Math.ceil(lineHeight * ratio);
    const base = baseline * ratio;
    const ink = inkOf(ctx, text, fontSize * ratio);
    const top = Math.max(0, Math.ceil(ink.ascent - base) + 1);
    const bottom = Math.max(0, Math.ceil(base + ink.descent - box) + 1);
    const w = Math.min(max, Math.max(1, Math.ceil(this.measure(text, font) * ratio) + 2));
    const h = Math.min(max, Math.max(1, top + box + bottom));
    // Exactly the line's size: a canvas is uploaded whole (setting a size clears it and its font).
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    } else ctx.clearRect(0, 0, w, h);
    ctx.font = scaled;
    ctx.fillStyle = "#fff";
    // On the context's default `alphabetic` baseline, which nothing here changes.
    ctx.fillText(text, 1, top + base);
    return { canvas, w, h, top };
  }
}
