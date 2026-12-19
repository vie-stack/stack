// @js-stack/renderer/subpixel: everything drawn at its exact place, to a fraction of a canvas pixel,
// with antialiased edges. Import it from "@js-stack/renderer/subpixel" and pass it to
// `createRenderer({ subpixel })`. For video and motion graphics, where slow motion must be even; a TV
// app does without it (its shaders cost more per pixel).
//
// Nothing here looks at an earlier frame: what is drawn depends only on where the nodes are now.
import type { Entry } from "./atlas";
import {
  GLBackend,
  MAX_LAYERS,
  PROGRAM_IMAGE,
  PROGRAM_SHADOW,
  PROGRAM_TEXT,
  QUAD_FLOATS,
  TEXTURED,
  VERTEX_FLOATS,
  type Batch,
  type Scissor,
} from "./gl";
import type { RendererOwner } from "./renderer";

// A second vertex buffer, in slot order as the first: per vertex, where the texels start and the texels
// per pixel (4), the size of a texel (2) and the share of a gradient in a pixel (1; negative: top to bottom), the color of the
// opposite corner (4 bytes), then the joins (see `join`): the spans of the left and right edges, of the
// top and bottom ones, and how opaque the quad joined there is (left, top, right, bottom).
const FLOATS = 20;
const QUAD = FLOATS * 4;
const LAYOUT: [string, number][] = [
  ["a_map", 4],
  ["a_texel", 3],
  ["a_other", 1],
  ["a_spanX", 4],
  ["a_spanY", 4],
  ["a_joined", 4],
];
/** The first float of the joins. */
const JOINS = 8;

// The first 7 attributes are those of gl.ts, in its order (`a_uv` is not read), then `LAYOUT`.
const VERTEX = `
attribute vec2 a_pos;
attribute vec2 a_local;
attribute vec2 a_size;
attribute vec2 a_uv;
attribute vec4 a_params;
attribute vec4 a_color;
attribute vec4 a_border;
attribute vec4 a_map;
attribute vec3 a_texel;
attribute vec4 a_other;
attribute vec4 a_spanX;
attribute vec4 a_spanY;
attribute vec4 a_joined;
uniform vec2 u_res;
uniform vec2 u_offset[${MAX_LAYERS}];
varying vec4 v_at;
varying vec4 v_size;
varying vec4 v_map;
varying vec3 v_params;
varying vec4 v_color;
varying vec4 v_border;
varying vec4 v_spanX;
varying vec4 v_spanY;
varying vec4 v_joined;
void main() {
  vec2 exact = a_pos + u_offset[int(a_params.w + 0.5)];
  // The corners go on whole pixels: a GPU moves them to a fraction of its own (1/16 in software), which
  // would move all the rest. The place in the quad says where the edges are.
  vec2 pos = floor(exact + 0.5);
  vec2 moved = pos - exact;
  gl_Position = vec4(pos.x / u_res.x * 2.0 - 1.0, 1.0 - pos.y / u_res.y * 2.0, 0.0, 1.0);
  v_at = vec4(a_local + moved, pos);
  v_size = vec4(a_size, a_texel.xy);
  v_map = a_map;
  v_params = a_params.xyz;
  v_color = vec4(a_color.rgb * a_color.a, a_color.a);
  // The corner is about a pixel outside the box: the gradient goes on as far.
  vec2 beyond = 1.0 + moved * sign(a_local - a_size * 0.5);
  v_color += (v_color - vec4(a_other.rgb * a_other.a, a_other.a)) * (a_texel.z > 0.0 ? beyond.x * a_texel.z : -beyond.y * a_texel.z);
  v_border = vec4(a_border.rgb * a_border.a, a_border.a);
  v_spanX = a_spanX;
  v_spanY = a_spanY;
  v_joined = a_joined;
}`;

// `v_at` is the pixel's center from the quad's top left corner (xy) and on the canvas (zw). A share is
// how much of the pixel is inside an edge (left, top, right, bottom), 0 to 1: the area of the pixel an
// upright box covers is exact.
// `texel` gives the texture coordinate: the outermost texel centers are the last ones read (nothing of
// a neighbor in the atlas), and the place is rounded to the 1/256 texel the GPU filters at, from the
// quad's corner, so a quad samples the same wherever its texture was packed.
const HEAD = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D u_t;
uniform vec4 u_clip;
varying vec4 v_at;
varying vec4 v_size;
varying vec4 v_map;
varying vec3 v_params;
varying vec4 v_color;
varying vec4 v_border;
varying vec4 v_spanX;
varying vec4 v_spanY;
varying vec4 v_joined;
vec4 clipShares() {
  return clamp(vec4(v_at.zw - u_clip.xy, u_clip.zw - v_at.zw) + 0.5, 0.0, 1.0);
}
vec4 shares() {
  return min(clamp(vec4(v_at.xy, v_size.xy - v_at.xy) + 0.5, 0.0, 1.0), clipShares());
}
float area(vec4 s) {
  vec2 a = max(s.xy + s.zw - 1.0, 0.0);
  return a.x * a.y;
}
float along(float p, vec2 span) {
  return clamp(min(p + 0.5, span.y) - max(p - 0.5, span.x), 0.0, 1.0);
}
float box() {
  vec4 s = shares();
  vec4 on = vec4(along(v_at.y, v_spanX.xy), along(v_at.x, v_spanY.xy), along(v_at.y, v_spanX.zw), along(v_at.x, v_spanY.zw));
  // Of the part of the pixel between the two other edges (less than all of it at a corner).
  vec2 own = max(s.yx + s.wz - 1.0, 0.001);
  on = min(on / own.xyxy, 1.0);
  return area(mix(s, s / max(1.0 - v_joined * (1.0 - s), 0.001), on));
}
float edge() {
  vec2 h = v_size.xy * 0.5;
  float r = min(v_params.x, min(h.x, h.y));
  vec2 q = abs(v_at.xy - h) - h + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}
vec4 texel() {
  vec2 p = clamp(v_at.xy, vec2(0.5), max(v_size.xy - 0.5, 0.5));
  return texture2D(u_t, (v_map.xy + floor(p * v_map.zw * 256.0 + 0.6) / 256.0) * v_size.zw);
}
`;
const SHAPE = (c: string) => `void main() {
  vec4 c = ${c};
  float d = edge();
  if (v_params.y > 0.0) c = mix(c, v_border, clamp(d + v_params.y + 0.5, 0.0, 1.0));
  vec2 thin = min(v_size.xy, 1.0);
  gl_FragColor = c * (v_params.x > 0.0 ? clamp(0.5 - d, 0.0, 1.0) * thin.x * thin.y * area(clipShares()) : box());
}`;
// One per `PROGRAM_*`, as in gl.ts.
const FRAGMENTS = [
  "void main(){gl_FragColor=v_color*box();}",
  "void main(){gl_FragColor=v_color*texel()*box();}",
  "void main(){gl_FragColor=v_color*texel().a*area(shares());}",
  SHAPE("v_color"),
  SHAPE("v_color*texel()"),
  "void main(){float b=max(v_params.z,0.5);gl_FragColor=v_color*(1.0-smoothstep(-b,b,edge()))*area(clipShares());}",
];

/** An edge of an upright box between two pixels, on the canvas. */
interface Edge {
  slot: number;
  /** Its place in the draw order. */
  order: number;
  /** Where it is, across. */
  at: number;
  /** Where it starts and ends, along. */
  from: number;
  to: number;
  /** Where the quad starts, along (the spans are from there). */
  origin: number;
  /** How opaque the quad is. */
  alpha: number;
}

// Nearer than this to a whole pixel, or to each other, edges are on it, or together.
const NEAR = 0.005;

/**
 * Draws at exact places with antialiased edges: `createRenderer({ subpixel })`.
 *
 * - Boxes, images, text, borders, shadows, clips and translate layers are drawn where they are, to a
 *   fraction of a canvas pixel, whether they move or not, so slow motion moves by even steps. No frame
 *   depends on the one before.
 * - Text on a whole pixel is drawn texel on pixel, as sharp as without the option; between pixels it is
 *   a little softer. A text's alignment, and centering it in a row or column, add no fraction.
 * - Boxes that share an edge between two pixels show nothing of what is under them.
 */
class SubpixelRenderer extends GLBackend {
  declare extra: Float32Array;
  declare extraBuffer: WebGLBuffer | null;
  /** The bytes the extra buffer has on the GPU. */
  declare extraBytes: number;
  declare clips: (WebGLUniformLocation | null)[];
  /** The renderer's vertices, and the ranges of slots written since the last draw (from, to). */
  declare data: Float32Array;
  declare written: number[];
  /** The texture each slot draws. */
  declare entries: (Entry<WebGLTexture> | null)[];
  /** The slots with joins, and their 12 floats. */
  declare joins: Map<number, number[]>;

  init(): void {
    super.init(VERTEX, HEAD, FRAGMENTS);
    const gl = this.gl;
    this.clips = this.programs.map((p) => gl.getUniformLocation(p, "u_clip"));
    this.extra = this.extra || new Float32Array(0);
    this.extraBuffer = gl.createBuffer();
    this.extraBytes = 0;
    this.joins = this.joins || new Map();
    this.data = this.data || new Float32Array(0);
    this.written = [];
    gl.bindBuffer(gl.ARRAY_BUFFER, this.extraBuffer);
    let at = 7;
    let offset = 0;
    for (const [name, size] of LAYOUT) {
      const color = name === "a_other";
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(
        at++,
        color ? 4 : size,
        color ? gl.UNSIGNED_BYTE : gl.FLOAT,
        color,
        FLOATS * 4,
        offset * 4,
      );
      offset += size;
    }
  }

  // Nothing goes to whole pixels.
  round(v: number): number {
    return v;
  }
  floor(v: number): number {
    return v;
  }
  ceil(v: number): number {
    return v;
  }

  uploadVertices(data: Float32Array, capacity: number, ranges: number[]): boolean {
    const stored = super.uploadVertices(data, capacity, ranges);
    this.data = data;
    for (const v of ranges) this.written.push(v);
    return stored;
  }

  draw(
    batches: Batch[],
    count: number,
    clear: [number, number, number, number],
    uint: boolean,
    damage: Scissor | null,
  ): void {
    this.prepare(batches, count);
    super.draw(batches, count, clear, uint, damage);
  }

  /** Uploads what the shaders need of the quads written since the last draw and of the draw order. */
  private prepare(batches: Batch[], count: number): void {
    const { data, entries, written } = this;
    const size = (data.length / QUAD_FLOATS) * QUAD;
    if (this.extra.length < size) {
      const grown = new Float32Array(size);
      grown.set(this.extra);
      this.extra = grown;
    }
    const extra = this.extra;
    const colors = new Uint32Array(data.buffer);
    const others = new Uint32Array(extra.buffer);
    let lo = Infinity;
    let hi = -1;
    const changed = (slot: number) => {
      lo = Math.min(lo, slot);
      hi = Math.max(hi, slot);
    };
    for (let i = 0; i < written.length; i += 2)
      for (let slot = written[i]!; slot < written[i + 1]!; slot++) {
        const entry = entries[slot];
        const page = entry && entry.page;
        const o = slot * QUAD_FLOATS;
        const w = data[o + 4]!;
        const h = data[o + 5]!;
        if (!(w > 0 && h > 0)) continue;
        const first = slot * QUAD;
        const c0 = colors[o + 12]!;
        const c1 = colors[o + QUAD_FLOATS - 2]!;
        const fade = c0 === c1 ? 0 : 1 / (colors[o + VERTEX_FLOATS + 12] === c1 ? w : -h);
        let u = 0;
        let v = 0;
        let kx = 0;
        let ky = 0;
        if (page) {
          // Rounded, so that they do not depend on the place in the atlas by a float's last bits.
          u = Math.round(data[o + 6]! * page.width * 256) / 256;
          v = Math.round(data[o + 7]! * page.height * 256) / 256;
          const end = o + QUAD_FLOATS - 8;
          kx = Math.round((((data[end]! - data[o + 6]!) * page.width) / w) * 65536) / 65536;
          ky = Math.round((((data[end + 1]! - data[o + 7]!) * page.height) / h) * 65536) / 65536;
        }
        for (let i = 0; i < 4; i++) {
          const e = first + i * FLOATS;
          extra[e] = u;
          extra[e + 1] = v;
          extra[e + 2] = kx;
          extra[e + 3] = ky;
          extra[e + 4] = page ? 1 / page.width : 0;
          extra[e + 5] = page ? 1 / page.height : 0;
          extra[e + 6] = fade;
          others[e + 7] = colors[o + (3 - i) * VERTEX_FLOATS + 12]!;
        }
        changed(slot);
      }
    written.length = 0;
    const joins = this.join(batches, count);
    const put = (slot: number, j: number[] | null) => {
      for (let e = slot * QUAD + JOINS; e < (slot + 1) * QUAD; e += FLOATS)
        for (let k = 0; k < 12; k++) extra[e + k] = j ? j[k]! : 0;
      changed(slot);
    };
    this.joins.forEach((_j, slot) => {
      if (!joins.has(slot)) put(slot, null);
    });
    joins.forEach((j, slot) => {
      const had = this.joins.get(slot);
      if (!had || had.some((v, k) => v !== j[k])) put(slot, j);
    });
    this.joins = joins;
    if (extra.byteLength !== this.extraBytes) {
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.extraBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, extra, gl.DYNAMIC_DRAW);
      this.uploadBytes += this.extraBytes = extra.byteLength;
    } else if (hi >= 0) {
      const gl = this.gl;
      const part = extra.subarray(lo * QUAD, (hi + 1) * QUAD);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.extraBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, lo * QUAD * 4, part);
      this.uploadBytes += part.byteLength;
    }
  }

  /**
   * Two boxes that meet between two pixels each cover a part of the same pixels, f and 1 - f. Drawn one
   * over the other they would leave (1 - f) * f of what is under them: a seam. So along the part of the
   * edge they share, the box drawn first covers f / (1 - a * (1 - f)), a being how opaque the other one
   * is: with the other one drawn over it, exactly f of it and 1 - f of the other is left.
   */
  private join(batches: Batch[], count: number): Map<number, number[]> {
    const { data, entries, offsets } = this;
    const joins = new Map<number, number[]>();
    // The edges between pixels, by the pixel they are in: ends (right, bottom) and starts (left, top).
    const ends: Map<number, Edge[]>[] = [new Map(), new Map()];
    const starts: Map<number, Edge[]>[] = [new Map(), new Map()];
    const bytes = new Uint8Array(data.buffer);
    let order = 0;
    for (let k = 0; k < count; k++) {
      const b = batches[k]!;
      if (b.program === PROGRAM_TEXT || b.program === PROGRAM_SHADOW) continue;
      const ox = offsets[b.layer * 2]!;
      const oy = offsets[b.layer * 2 + 1]!;
      const c = b.scissor;
      for (let i = 0; i < b.slots.length; i++) {
        const slot = b.slots[i]!;
        const o = slot * QUAD_FLOATS;
        // Rounded corners fit no neighbor.
        if (!(data[o + 4]! > 0) || data[o + 8]! > 0) continue;
        const x = data[o]! - data[o + 2]! + ox;
        const y = data[o + 1]! - data[o + 3]! + oy;
        let x0 = x;
        let y0 = y;
        let x1 = x + data[o + 4]!;
        let y1 = y + data[o + 5]!;
        if (c) {
          x0 = Math.max(x0, c.x);
          y0 = Math.max(y0, c.y);
          x1 = Math.min(x1, c.x + c.w);
          y1 = Math.min(y1, c.y + c.h);
        }
        if (!(x1 > x0 && y1 > y0 && x1 > 0 && y1 > 0 && x0 < this.canvas.width && y0 < this.canvas.height)) continue;
        order++;
        // The alpha at its edges: the border's, else the lowest of the gradient's ends.
        const color = o * 4 + 48;
        let alpha = data[o + 9]! > 0 ? bytes[color + 7]! : Math.min(bytes[color + 3]!, bytes[color + 171]!);
        const e = entries[slot];
        if (TEXTURED[b.program] && !(e && e.opaque) && !(b.program !== PROGRAM_IMAGE && data[o + 9]! > 0)) alpha = 0;
        alpha /= 255;
        add(starts[0]!, { slot, order, at: x0, from: y0, to: y1, origin: y, alpha });
        add(starts[1]!, { slot, order, at: y0, from: x0, to: x1, origin: x, alpha });
        add(ends[0]!, { slot, order, at: x1, from: y0, to: y1, origin: y, alpha });
        add(ends[1]!, { slot, order, at: y1, from: x0, to: x1, origin: x, alpha });
      }
    }
    for (let axis = 0; axis < 2; axis++)
      ends[axis]!.forEach((list, pixel) => {
        const others = starts[axis]!.get(pixel);
        if (!others) return;
        for (const a of list)
          for (const b of others) {
            const from = Math.max(a.from, b.from);
            const to = Math.min(a.to, b.to);
            if (a.slot === b.slot || Math.abs(a.at - b.at) > NEAR || to - from < NEAR) continue;
            const [first, over, side] = a.order < b.order ? [a, b, 2] : [b, a, 0];
            let j = joins.get(first.slot);
            if (!j) joins.set(first.slot, (j = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
            const at = axis * 4 + side;
            // Several neighbors along one edge: from the first to the last of them.
            const none = j[at] === j[at + 1];
            j[at] = none ? from - first.origin : Math.min(j[at]!, from - first.origin);
            j[at + 1] = none ? to - first.origin : Math.max(j[at + 1]!, to - first.origin);
            j[8 + axis + side] = Math.max(j[8 + axis + side]!, over.alpha);
          }
      });
    return joins;
  }

  drawBatch(b: Batch, s: Scissor | null, type: number, size: number): void {
    const gl = this.gl;
    // A clip is drawn to a fraction of a pixel by the shaders, inside the scissor of the pixels it touches.
    const clip = this.clips[b.program]!;
    if (s) {
      const x = Math.floor(s.x + NEAR);
      const y = Math.floor(s.y + NEAR);
      const bottom = Math.ceil(s.y + s.h - NEAR);
      gl.scissor(x, this.canvas.height - bottom, Math.ceil(s.x + s.w - NEAR) - x, bottom - y);
      gl.uniform4f(clip, s.x, s.y, s.x + s.w, s.y + s.h);
    } else gl.uniform4f(clip, -1e5, -1e5, 1e5, 1e5);
    super.drawBatch(b, s, type, size);
  }

  /**
   * @internal Where a text rests must not be between pixels only because of how wide its words are: its
   * lines are placed as if they were an even number of canvas pixels wide, and a text with no `w` or `h`
   * of its own gets an even size, so centered in an even box it is on whole pixels. Its place, and
   * a size the app gives it, count in full: they may be moving.
   */
  attach(owner: RendererOwner, entries: (Entry<WebGLTexture> | null)[]): void {
    this.entries = entries;
    const measure = owner.measureText;
    owner.measureText = (node) => {
      const t = measure(node);
      if (!t) return t;
      const ratio = owner.renderer!.ratio;
      const even = (v: number, round: (v: number) => number) => (round((v * ratio) / 2) * 2) / ratio;
      if (!node._userW) t.width = even(t.width, Math.ceil);
      if (!node._userH) t.height = even(t.height, Math.ceil);
      const box = node._userW && node._w > 0 ? node._w : t.width;
      if (node._textAlign !== "left")
        for (const l of t.lines)
          l.x = node._textAlign === "center" ? (box - even(l.width, Math.round)) / 2 : box - even(l.width, Math.round);
      return t;
    };
  }
}

function add(map: Map<number, Edge[]>, e: Edge): void {
  const pixel = Math.floor(e.at);
  if (e.at - pixel < NEAR || e.at - pixel > 1 - NEAR) return;
  const list = map.get(pixel);
  if (list) list.push(e);
  else map.set(pixel, [e]);
}

/** Pass it as it is: `createRenderer({ subpixel })` draws at exact places with antialiased edges. */
export const subpixel = SubpixelRenderer;
