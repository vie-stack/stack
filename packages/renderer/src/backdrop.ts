// @js-stack/renderer/backdrop: a node drawn as a blurred, tinted copy of what is drawn behind it (a
// frosted panel over the page). Import it from "@js-stack/renderer/backdrop". The renderer only asks a
// node's `texture` what to draw (`NodeTexture`); all of it is here, so an app without it pays nothing.
//
// How: before the frame is drawn, the quads drawn before the node (in draw order) are drawn again into
// a small texture that covers the node's box, at a fraction of the canvas's resolution; a box filter
// halves it, a separable Gaussian blurs it (two passes) and a last pass mixes in the tint and turns it
// the right way up. The node draws that texture as an opaque image, so its own fill is not drawn. All
// of it runs only when what is behind the node changed (a quad drawn before it that is, or was, under
// it; a layer that moved under it; another draw order; its own box), never for the node's children.
import type { Entry, Page } from "./atlas";
import { toRgba, type Color } from "./color";
import { GLBackend, MAX_LAYERS, QUAD_FLOATS, VERTEX_BYTES, VERTEX_FLOATS, type Batch, type Scissor } from "./gl";
import { DIRTY_VISUAL, type Node, type NodeTexture } from "./node";
import type { DrawState, Renderer, RendererOwner } from "./renderer";

/** Why a backdrop draws its node's fill instead of the blur. */
export type BackdropFallback =
  /** The GPU cannot draw into a texture (an incomplete framebuffer), or has no memory for one. */
  | "unsupported"
  /** The renderer draws with `subpixel`, whose shaders this does not know. */
  | "subpixel"
  /** The first blurs took longer than `maxMs` (a slow GPU). */
  | "slow";

/** Options of {@link createBackdrop}. */
export interface BackdropOptions {
  /** How much the backdrop is blurred: the Gaussian's standard deviation in stage pixels (CSS `blur()`). Default 28. */
  blur?: number;
  /** Mixed over the blur: its alpha is how much (`#1b1d22a6` is 65% of that color). Default transparent. */
  tint?: Color;
  /** Draws the blur (true) or the node's fill. Default true. */
  enabled?: boolean;
  /**
   * The most the first blurs may take, in ms (drawn and waited for, three times, the least counted):
   * past it the backdrop falls back to the node's fill for good (`"slow"`). 0 measures nothing. Default 8.
   */
  maxMs?: number;
  /** Called once when the backdrop falls back to the node's fill for good, with why. */
  onFallback?: (reason: BackdropFallback) => void;
}

/** Counters of a backdrop, for tests and measurements. */
export interface BackdropStats {
  /** Times the blur was drawn (what was behind the node changed). */
  updates: number;
  /** The least time a blur took when measured (ms; -1 before it was). */
  probeMs: number;
}

// The texture as an atlas page of its own, which the renderer draws like any other.
type OwnPage = { -readonly [K in keyof Page<WebGLTexture | null>]: Page<WebGLTexture | null>[K] };

// A texture and the framebuffer that draws into it.
interface Target {
  tex: WebGLTexture;
  fb: WebGLFramebuffer;
  w: number;
  h: number;
}

// The programs of the passes: a box filter or the tint (`mix`), and a Gaussian along one axis (`blur`).
interface Programs {
  mix: WebGLProgram;
  blur: WebGLProgram;
  quad: WebGLBuffer;
  /** Uniform locations by program and name. */
  u: Map<WebGLProgram, Record<string, WebGLUniformLocation | null>>;
}

// The backdrops a renderer draws.
interface Host {
  owner: RendererOwner;
  renderer: Renderer;
  b: GLBackend;
  list: Backdrop[];
  programs: Programs | null;
  /** The vertex data last uploaded. */
  data: Float32Array | null;
  /** Each slot's place in the draw order (in quads; -1: not drawn). */
  pos: Int32Array;
  /** Counts the draw orders built. */
  order: number;
}
const hosts = new WeakMap<RendererOwner, Host>();

const VERTEX = `attribute vec2 a_p;
uniform vec4 u_src;
varying vec2 v_uv;
void main(){v_uv=mix(u_src.xy,u_src.zw,a_p*0.5+0.5);gl_Position=vec4(a_p,0.0,1.0);}`;
const HEAD = `precision mediump float;
#ifdef GL_FRAGMENT_PRECISION_HIGH
varying highp vec2 v_uv;
#else
varying vec2 v_uv;
#endif
uniform sampler2D u_t;
uniform vec2 u_lo;
uniform vec2 u_hi;
`;
const MIX = `uniform vec4 u_tint;
void main(){vec4 c=texture2D(u_t,clamp(v_uv,u_lo,u_hi));gl_FragColor=vec4(mix(c.rgb,u_tint.rgb,u_tint.a),1.0);}`;
// Taps in pairs between two texels (one bilinear fetch for both): 8 fetches each way reach 15 texels.
const BLUR = `uniform vec2 u_d;
uniform float u_w[8];
uniform float u_o[8];
void main(){vec4 c=texture2D(u_t,v_uv)*u_w[0];
for(int i=1;i<8;i++){vec2 d=u_d*u_o[i];c+=(texture2D(u_t,clamp(v_uv+d,u_lo,u_hi))+texture2D(u_t,clamp(v_uv-d,u_lo,u_hi)))*u_w[i];}
gl_FragColor=c;}`;
const UNIFORMS = ["u_src", "u_t", "u_lo", "u_hi", "u_tint", "u_d", "u_w", "u_o"];

/** The standard deviation of the blur in texels of its texture. */
const SIGMA = 3.5;

function programsOf(host: Host): Programs | null {
  if (host.programs) return host.programs;
  const gl = host.b.gl;
  const shader = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vertex = shader(gl.VERTEX_SHADER, VERTEX);
  const u = new Map<WebGLProgram, Record<string, WebGLUniformLocation | null>>();
  const make = (f: string) => {
    const s = shader(gl.FRAGMENT_SHADER, HEAD + f);
    if (!vertex || !s) return null;
    const p = gl.createProgram()!;
    gl.attachShader(p, vertex);
    gl.attachShader(p, s);
    gl.bindAttribLocation(p, 0, "a_p");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
    const loc: Record<string, WebGLUniformLocation | null> = {};
    for (let i = 0; i < UNIFORMS.length; i++) loc[UNIFORMS[i]!] = gl.getUniformLocation(p, UNIFORMS[i]!);
    u.set(p, loc);
    return p;
  };
  const mix = make(MIX);
  const blur = make(BLUR);
  if (!mix || !blur) return null;
  const quad = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, host.b.vbo);
  return (host.programs = { mix, blur, quad, u });
}

function hostOf(owner: RendererOwner): Host {
  const had = hosts.get(owner);
  if (had) return had;
  const renderer = owner.renderer!;
  const b = owner.gl;
  const host: Host = { owner, renderer, b, list: [], programs: null, data: null, pos: new Int32Array(0), order: 0 };
  const list = host.list;
  // The draw order: where each slot is in it. A new order may put anything behind a backdrop.
  const { uploadIndices, uploadVertices, draw } = b;
  b.uploadIndices = (indices, count) => {
    const done = uploadIndices.call(b, indices, count);
    if (list.length) {
      host.order++;
      let top = 0;
      for (let i = 0; i < count; i += 6) if (indices[i]! > top) top = indices[i]!;
      if (host.pos.length <= top / 4) host.pos = new Int32Array(top / 4 + 64);
      host.pos.fill(-1);
      for (let i = 0; i < count; i += 6) host.pos[indices[i]! / 4] = i / 6;
      for (let i = 0; i < list.length; i++) list[i]!._dirty = true;
    }
    return done;
  };
  // Quads written: those drawn before a backdrop that are, or were, under it.
  b.uploadVertices = (data, capacity, ranges) => {
    const all = capacity * QUAD_FLOATS * 4 !== b.vboBytes;
    const done = uploadVertices.call(b, data, capacity, ranges);
    if (list.length) {
      host.data = data;
      for (let i = 0; i < list.length; i++) {
        const bd = list[i]!;
        if (!bd._dirty && bd.active) bd._dirty = all || bd._touched(ranges);
      }
    }
    return done;
  };
  b.draw = (batches, count, clear, uint, damage) => {
    for (let i = 0; i < list.length; i++) damage = list[i]!._draw(batches, count, clear, uint, damage);
    draw.call(b, batches, count, clear, uint, damage);
  };
  // Other pixels in a texture (a video) or another canvas size.
  const { redraw, detach } = owner;
  owner.redraw = (x, y, w, h, r) => {
    for (let i = 0; i < list.length; i++) {
      const bd = list[i]!;
      const s = bd._rect;
      if (x < s.x + s.w && y < s.y + s.h && x + w > s.x && y + h > s.y) bd._dirty = true;
    }
    redraw(x, y, w, h, r);
  };
  // A node freed by the renderer lets its backdrop go; all of them go with the root.
  owner.detach = (node) => {
    const st = node.draw as DrawState | undefined;
    detach(node);
    if (st && st.texture instanceof Backdrop) st.texture._detach(node);
    if (node === renderer.root) list.slice().forEach((bd) => bd._leave());
  };
  // A lost context took every texture and program: made again when next drawn.
  renderer.canvas.addEventListener(
    "webglcontextrestored",
    () => {
      host.programs = null;
      for (let i = 0; i < list.length; i++) list[i]!._lost();
    },
    false,
  );
  hosts.set(owner, host);
  return host;
}

// Gaussian weights for `s` texels, in pairs of taps (offset between the two, weight of both).
function gauss(s: number, o: Float32Array, w: Float32Array): void {
  o.fill(0);
  w.fill(0);
  if (s < 0.2) {
    w[0] = 1;
    return;
  }
  const n = Math.min(15, Math.ceil(s * 3));
  const g = (i: number) => (i <= n ? Math.exp((-i * i) / (2 * s * s)) : 0);
  let total = g(0);
  for (let i = 1; i <= n; i++) total += 2 * g(i);
  w[0] = 1 / total;
  for (let p = 1; p < 8; p++) {
    const a = g(2 * p - 1);
    const c = g(2 * p);
    w[p] = (a + c) / total;
    o[p] = a + c > 0 ? ((2 * p - 1) * a + 2 * p * c) / (a + c) : 0;
  }
}

/**
 * Draws a node as a blurred copy of what is drawn behind it, with a tint mixed over it: set it as the
 * node's `texture` (`node.texture = createBackdrop({ blur: 28, tint: "#1b1d22a6" })`). It covers the
 * node's box like an opaque image (with its `radius`); the node's `color` is what is drawn instead
 * when the backdrop cannot be (`fallback`), or is turned off (`enabled = false`).
 *
 * The blur is drawn again only when what is behind the node changed, or the node moved or changed
 * size; the node's children and what is drawn after it cost nothing. One node per backdrop.
 */
export class Backdrop implements NodeTexture {
  declare _blur: number;
  declare _tint: number;
  declare _enabled: boolean;
  declare _maxMs: number;
  declare _onFallback: ((reason: BackdropFallback) => void) | undefined;
  declare _fallback: BackdropFallback | null;
  declare _node: Node | null;
  declare _host: Host | null;
  /** What the node draws: the last pass's texture on a page of its own. */
  declare _drawn: Entry<WebGLTexture> | null;
  declare _targets: Target[] | null;
  /** Canvas size and blur the targets were sized for. */
  declare _fit: string;
  declare _dirty: boolean;
  /** The node's box on the canvas (canvas pixels) when last blurred. */
  declare _rect: Scissor;
  declare _clear: number[];
  declare _offsets: Float32Array;
  declare _shifted: Float32Array;
  /** Slots drawn into the last blur (stamped with `_stamp`). */
  declare _inside: Int32Array;
  declare _stamp: number;
  /** The vertices of those slots then: a slot written again is a change only if they differ. */
  declare _seen: Float32Array;
  /** Where the node's quad was in the batches (batch, place in it), and in which order. */
  declare _k: number;
  declare _j: number;
  declare _order: number;
  declare _probes: number;
  declare _o: Float32Array;
  declare _w: Float32Array;
  declare stats: BackdropStats;

  constructor(options: BackdropOptions = {}) {
    this._blur = options.blur === undefined ? 28 : Math.max(0, options.blur);
    this._tint = toRgba(options.tint);
    this._enabled = options.enabled !== false;
    this._maxMs = options.maxMs === undefined ? 8 : options.maxMs;
    this._onFallback = options.onFallback;
    this._fallback = null;
    this._node = null;
    this._host = null;
    this._drawn = null;
    this._targets = null;
    this._fit = "";
    this._dirty = true;
    this._rect = { x: 0, y: 0, w: 0, h: 0 };
    this._clear = [-1, 0, 0, 0];
    this._offsets = new Float32Array(MAX_LAYERS * 2);
    this._shifted = new Float32Array(MAX_LAYERS * 2);
    this._inside = new Int32Array(0);
    this._stamp = 0;
    this._seen = new Float32Array(0);
    this._k = -1;
    this._j = 0;
    this._order = -1;
    this._probes = 0;
    this._o = new Float32Array(8);
    this._w = new Float32Array(8);
    this.stats = { updates: 0, probeMs: -1 };
  }

  /** The blur's standard deviation in stage pixels. */
  get blur(): number {
    return this._blur;
  }
  set blur(v: number) {
    v = Math.max(0, v);
    if (v === this._blur) return;
    this._blur = v;
    this._changed();
  }

  /** The tint mixed over the blur (its alpha is how much). */
  get tint(): Color {
    return this._tint;
  }
  set tint(v: Color) {
    const c = toRgba(v);
    if (c === this._tint) return;
    this._tint = c;
    this._changed();
  }

  /** Draws the blur (true) or the node's fill (false). */
  get enabled(): boolean {
    return this._enabled;
  }
  set enabled(v: boolean) {
    if (v === this._enabled) return;
    this._enabled = v;
    this._dirty = true;
    if (this._node) this._node.mark(DIRTY_VISUAL);
  }

  /** Why the backdrop draws the node's fill for good, or null. */
  get fallback(): BackdropFallback | null {
    return this._fallback;
  }

  /** Whether the node draws the blur now: enabled, with no fallback. */
  get active(): boolean {
    return this._enabled && !this._fallback;
  }

  // Blur or tint changed: the passes run again at the next frame.
  _changed(): void {
    this._dirty = true;
    const host = this._host;
    if (host && this._node && this.active)
      host.owner.redraw(this._rect.x, this._rect.y, this._rect.w, this._rect.h, host.renderer.ratio);
  }

  // Falls back to the node's fill for good.
  _fail(reason: BackdropFallback): void {
    if (this._fallback) return;
    this._fallback = reason;
    // Its textures go when the node is written next (this frame may still draw them).
    if (this._node) this._node.mark(DIRTY_VISUAL);
    if (this._onFallback) this._onFallback(reason);
  }

  /** @internal */
  _entry(node: Node): Entry<WebGLTexture> | null {
    const owner = node.owner as RendererOwner;
    const st = node.draw as DrawState;
    const next = node._texture;
    if (next !== this) {
      st.texture = null;
      this._detach(node);
      return next && next._entry(node);
    }
    // One node: another draws its fill.
    if (this._node && this._node !== node) return null;
    st.texture = this;
    if (!this._node) {
      const host = (this._host = hostOf(owner));
      this._node = node;
      host.list.push(this);
      this._dirty = true;
    }
    if (this._fallback) {
      if (this._targets) this._free();
      return null;
    }
    if (!this._enabled) return null;
    if (Object.getPrototypeOf(owner.gl) !== GLBackend.prototype) {
      this._fail("subpixel");
      return null;
    }
    if (!this._drawn && !this._make()) return null;
    return node._w > 0 && node._h > 0 ? this._drawn : null;
  }

  // Makes the textures, their framebuffers and the programs; false (and the fallback) when the GPU cannot.
  _make(): boolean {
    const host = this._host!;
    const gl = host.b.gl;
    if (!programsOf(host)) {
      this._fail("unsupported");
      return false;
    }
    const targets: Target[] = [];
    for (let i = 0; i < 4; i++) {
      const tex = gl.createTexture()!;
      const fb = gl.createFramebuffer()!;
      targets.push({ tex, fb, w: 0, h: 0 });
    }
    this._targets = targets;
    this._fit = "";
    if (!this._size()) return false;
    const f = targets[3]!;
    const page = {
      id: -1,
      texture: f.tex,
      width: f.w,
      height: f.h,
      packer: undefined,
      bytes: 0,
      entries: 1,
      deleted: false,
    };
    this._drawn = {
      key: "",
      page,
      rect: { x: 0, y: 0, w: f.w, h: f.h },
      used: 0,
      inList: false,
      onEvict: undefined,
      opaque: true,
    };
    this._bytes();
    return true;
  }

  // The steps (canvas pixels a texel covers) of the drawn scene and of the blur.
  _steps(): number[] {
    const sigma = this._blur * this._host!.renderer.ratio;
    const step = Math.max(2, sigma / SIGMA);
    return [step / 2, step, sigma / step];
  }

  // Sizes the targets for the canvas and the blur (the same textures, so batches keep them); false when
  // a framebuffer is not complete, or the GPU had no memory.
  _size(): boolean {
    const host = this._host!;
    const gl = host.b.gl;
    const canvas = host.renderer.canvas;
    const step = this._steps()[1]!;
    const fit = canvas.width + "x" + canvas.height + "/" + step;
    if (fit === this._fit) return true;
    this._fit = fit;
    const bw = Math.ceil(canvas.width / step) + 1;
    const bh = Math.ceil(canvas.height / step) + 1;
    // The scene at twice the blur's resolution, the blur (twice: one pass each way) and the tinted copy.
    const sizes = [2 * bw, 2 * bh, bw, bh, bw, bh, bw, bh];
    const targets = this._targets!;
    for (let i = 0; i < 4; i++) {
      const t = targets[i]!;
      t.w = sizes[2 * i]!;
      t.h = sizes[2 * i + 1]!;
      for (let e = 0; e < 4 && gl.getError() !== gl.NO_ERROR; e++) {}
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, t.w, t.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const memory = gl.getError() === gl.OUT_OF_MEMORY;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
      const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (memory || !complete) {
        host.b.bound = null;
        this._fail("unsupported");
        return false;
      }
    }
    host.b.bound = null;
    const drawn = this._drawn;
    if (drawn) {
      const f = targets[3]!;
      const page = drawn.page as OwnPage;
      page.width = f.w;
      page.height = f.h;
      drawn.rect = { x: 0, y: 0, w: f.w, h: f.h };
      this._bytes();
      // Its texture coordinates follow the new size.
      this._node!.mark(DIRTY_VISUAL);
    }
    this._dirty = true;
    return true;
  }

  _bytes(): void {
    let bytes = 0;
    const t = this._targets!;
    for (let i = 0; i < 4; i++) bytes += t[i]!.w * t[i]!.h * 4;
    (this._drawn!.page as OwnPage).bytes = bytes;
  }

  // Lets the GL objects go (`lost`: they went with the context).
  _free(lost = false): void {
    const host = this._host;
    const targets = this._targets;
    this._targets = null;
    this._dirty = true;
    if (this._drawn) {
      (this._drawn.page as OwnPage).texture = null;
      this._drawn = null;
      // Quads kept empty in the draw order still hold the page: it has no texture to bind now.
      if (host) host.owner.invalidateDisplay();
    }
    if (!targets || lost || !host) return;
    const gl = host.b.gl;
    for (let i = 0; i < targets.length; i++) {
      host.b.deleteTexture(targets[i]!.tex);
      gl.deleteFramebuffer(targets[i]!.fb);
    }
  }

  _lost(): void {
    this._free(true);
    if (this._node) this._node.mark(DIRTY_VISUAL);
  }

  /** @internal The node was freed, or draws another texture. */
  _detach(node: Node): void {
    if (node === this._node) this._leave();
  }

  // Leaves its renderer: no node draws it any more.
  _leave(): void {
    const host = this._host;
    this._free();
    if (host) {
      const i = host.list.indexOf(this);
      if (i >= 0) host.list.splice(i, 1);
    }
    this._node = null;
    this._host = null;
    this._k = -1;
    this._order = -1;
  }

  /** Lets the GPU textures go; the node draws its fill from then on. */
  destroy(): void {
    const node = this._node;
    this._leave();
    this._enabled = false;
    if (node && node._texture === this) node.texture = null;
  }

  // Whether quads written in `ranges` (slots, from-to pairs) are drawn before the node and under it, or were.
  _touched(ranges: number[]): boolean {
    const host = this._host!;
    const st = this._node!.draw as DrawState | undefined;
    const pos = host.pos;
    if (!st || st.image < 0 || st.image >= pos.length || pos[st.image]! < 0) return false;
    const own = pos[st.image]!;
    const data = host.data!;
    const off = host.b.offsets;
    const r = this._rect;
    const inside = this._inside;
    for (let i = 0; i < ranges.length; i += 2)
      for (let s = ranges[i]!; s < ranges[i + 1]!; s++) {
        if (s >= pos.length || pos[s]! < 0 || pos[s]! >= own) continue;
        const q = s * QUAD_FLOATS;
        if (s < inside.length && inside[s] === this._stamp) {
          // Ranges of written slots take in the clean ones between them: only another vertex counts.
          const seen = this._seen;
          for (let f = q; f < q + QUAD_FLOATS; f++) if (data[f] !== seen[f]) return true;
          continue;
        }
        const L = data[q + 11]! | 0;
        const x0 = data[q]! + off[2 * L]!;
        const y0 = data[q + 1]! + off[2 * L + 1]!;
        const x1 = data[q + 3 * VERTEX_FLOATS]! + off[2 * L]!;
        const y1 = data[q + 3 * VERTEX_FLOATS + 1]! + off[2 * L + 1]!;
        if (x1 > x0 && y1 > y0 && x0 < r.x + r.w && y0 < r.y + r.h && x1 > r.x && y1 > r.y) return true;
      }
    return false;
  }

  // Before the frame is drawn: the blur again if what is behind the node changed. Gives the damage
  // with the node's box added when it was drawn again.
  _draw(batches: Batch[], count: number, clear: number[], uint: boolean, damage: Scissor | null): Scissor | null {
    const node = this._node;
    const host = this._host;
    if (!node || !host || !this.active || !this._drawn) return damage;
    const st = node.draw as DrawState;
    const slot = st.image;
    if (slot < 0) return damage;
    // Where its quad is in the batches.
    let k = this._k;
    let j = this._j;
    if (this._order !== host.order || k < 0 || k >= count || batches[k]!.slots[j] !== slot) {
      this._order = host.order;
      k = -1;
      for (let i = 0; i < count && k < 0; i++) {
        const at = batches[i]!.slots.indexOf(slot);
        if (at >= 0) {
          k = i;
          j = at;
        }
      }
      this._k = k;
      this._j = j;
    }
    if (k < 0) return damage;
    const canvas = host.renderer.canvas;
    const ratio = host.renderer.ratio;
    // The node's box on the canvas.
    const layer = st.layer && st.layer.layerIndex > 0 ? st.layer : null;
    const x = Math.floor((node.wx + (layer ? layer.ox : 0)) * ratio);
    const y = Math.floor((node.wy + (layer ? layer.oy : 0)) * ratio);
    const x1 = Math.min(canvas.width, Math.ceil((node.wx + (layer ? layer.ox : 0) + node._w * node.ws) * ratio));
    const y1 = Math.min(canvas.height, Math.ceil((node.wy + (layer ? layer.oy : 0) + node._h * node.ws) * ratio));
    const rx = Math.max(0, x);
    const ry = Math.max(0, y);
    const rw = x1 - rx;
    const rh = y1 - ry;
    if (rw <= 0 || rh <= 0) return damage;
    const r = this._rect;
    if (r.x !== rx || r.y !== ry || r.w !== rw || r.h !== rh) {
      r.x = rx;
      r.y = ry;
      r.w = rw;
      r.h = rh;
      this._dirty = true;
    }
    const c = this._clear;
    if (c[0] !== clear[0] || c[1] !== clear[1] || c[2] !== clear[2] || c[3] !== clear[3]) {
      for (let i = 0; i < 4; i++) c[i] = clear[i]!;
      this._dirty = true;
    }
    // A layer that moved: dirty if a batch of it drawn before the node is, or was, under it.
    const off = host.b.offsets;
    const was = this._offsets;
    if (!this._dirty)
      for (let i = 0; i <= k && !this._dirty; i++) {
        const bt = batches[i]!;
        const L = bt.layer;
        if (off[2 * L] === was[2 * L] && off[2 * L + 1] === was[2 * L + 1]) continue;
        const box = bt.box;
        for (let p = 0; p < 2; p++) {
          const o = p ? was : off;
          const ox = o[2 * L]!;
          const oy = o[2 * L + 1]!;
          if (box[0]! + ox < rx + rw && box[1]! + oy < ry + rh && box[2]! + ox > rx && box[3]! + oy > ry)
            this._dirty = true;
        }
      }
    if (!this._dirty) return damage;
    if (!this._size()) return damage;
    this._render(batches, k, j, uint);
    if (!this.active) return damage;
    return damage ? union(damage, r) : null;
  }

  // Draws what is behind the node into the first target, then the passes.
  _render(batches: Batch[], k: number, j: number, uint: boolean): void {
    const host = this._host!;
    const b = host.b;
    const gl = b.gl;
    const progs = programsOf(host)!;
    const [stepR, stepB, sigma] = this._steps() as [number, number, number];
    const r = this._rect;
    const t = this._targets!;
    const R = t[0]!;
    const B0 = t[1]!;
    const B1 = t[2]!;
    const F = t[3]!;
    const bw = Math.min(B0.w, Math.ceil(r.w / stepB));
    const bh = Math.min(B0.h, Math.ceil(r.h / stepB));
    const probe = this._maxMs > 0 && this._probes < 3;
    const t0 = probe ? now() : 0;
    this._dirty = false;
    this.stats.updates++;
    this._stamp++;
    this._offsets.set(b.offsets);
    const off = b.offsets;
    const shifted = this._shifted;
    for (let i = 0; i < MAX_LAYERS; i++) {
      shifted[2 * i] = off[2 * i]! - r.x;
      shifted[2 * i + 1] = off[2 * i + 1]! - r.y;
    }
    if (this._inside.length < host.pos.length) this._inside = new Int32Array(host.pos.length);
    const inside = this._inside;
    const data = host.data;
    if (data && this._seen.length !== data.length) this._seen = new Float32Array(data.length);
    const seen = this._seen;
    // The scene behind: the batches drawn before the node, into 2bw x 2bh texels from the node's top left.
    const vw = 2 * bw;
    const vh = 2 * bh;
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.fb);
    gl.viewport(0, 0, vw, vh);
    gl.disable(gl.SCISSOR_TEST);
    const c = this._clear;
    gl.clearColor(c[0]!, c[1]!, c[2]!, c[3]!);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const type = uint ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    const size = uint ? 4 : 2;
    let given = 0;
    let scissorOn = false;
    for (let i = 0; i <= k; i++) {
      const bt = batches[i]!;
      const n = i < k ? bt.count : j * 6;
      if (!n) continue;
      const L = bt.layer;
      const box = bt.box;
      const ox = off[2 * L]!;
      const oy = off[2 * L + 1]!;
      if (box[0]! + ox >= r.x + r.w || box[1]! + oy >= r.y + r.h || box[2]! + ox <= r.x || box[3]! + oy <= r.y)
        continue;
      const slots = bt.slots;
      for (let q = 0; q < n / 6; q++) {
        const s = slots[q]!;
        if (s >= inside.length || !data || (s + 1) * QUAD_FLOATS > data.length) continue;
        // Its own quad under the node (the batch's box may cover far more).
        const f = s * QUAD_FLOATS;
        const x0 = data[f]! + ox;
        const y0 = data[f + 1]! + oy;
        const x1 = data[f + 3 * VERTEX_FLOATS]! + ox;
        const y1 = data[f + 3 * VERTEX_FLOATS + 1]! + oy;
        if (!(x0 < r.x + r.w && y0 < r.y + r.h && x1 > r.x && y1 > r.y)) continue;
        inside[s] = this._stamp;
        seen.set(data.subarray(s * QUAD_FLOATS, (s + 1) * QUAD_FLOATS), s * QUAD_FLOATS);
      }
      const p = bt.program;
      if (b.current !== p) {
        b.current = p;
        gl.useProgram(b.programs[p]!);
      }
      if (!(given & (1 << p))) {
        given |= 1 << p;
        const u = b.uniforms[p]!;
        gl.uniform2f(u[0]!, vw * stepR, vh * stepR);
        gl.uniform2fv(u[1]!, shifted);
      }
      if (bt.texture && b.bound !== bt.texture) {
        gl.bindTexture(gl.TEXTURE_2D, bt.texture);
        b.bound = bt.texture;
      }
      const s = bt.scissor;
      if (s) {
        const sx = Math.floor((s.x - r.x) / stepR);
        const sy = Math.floor(vh - (s.y + s.h - r.y) / stepR);
        const sw = Math.ceil((s.x + s.w - r.x) / stepR) - sx;
        const sh = Math.ceil(vh - (s.y - r.y) / stepR) - sy;
        if (sw <= 0 || sh <= 0) continue;
        if (!scissorOn) gl.enable(gl.SCISSOR_TEST);
        scissorOn = true;
        gl.scissor(sx, sy, sw, sh);
      } else if (scissorOn) {
        gl.disable(gl.SCISSOR_TEST);
        scissorOn = false;
      }
      gl.drawElements(gl.TRIANGLES, n, type, bt.start * size);
    }
    // The main draw gives every program its own size and offsets again.
    b.version++;
    if (scissorOn) gl.disable(gl.SCISSOR_TEST);
    // The passes: one quad over each target, no blending.
    gl.disable(gl.BLEND);
    gl.bindBuffer(gl.ARRAY_BUFFER, progs.quad);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const pass = (
      prog: WebGLProgram,
      from: Target,
      to: Target,
      w: number,
      h: number,
      src: number[],
      lw: number,
      lh: number,
      d: number,
    ) => {
      const u = progs.u.get(prog)!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.fb);
      gl.viewport(0, 0, w, h);
      gl.useProgram(prog);
      gl.bindTexture(gl.TEXTURE_2D, from.tex);
      gl.uniform1i(u.u_t!, 0);
      gl.uniform4f(u.u_src!, src[0]!, src[1]!, src[2]!, src[3]!);
      // Samples stay half a texel inside the part drawn (lw x lh texels from the corner).
      gl.uniform2f(u.u_lo!, 0.5 / from.w, 0.5 / from.h);
      gl.uniform2f(u.u_hi!, (lw - 0.5) / from.w, (lh - 0.5) / from.h);
      if (prog === progs.mix) {
        const tint = this._tint;
        const a = to === F ? (tint & 0xff) / 255 : 0;
        gl.uniform4f(u.u_tint!, (tint >>> 24) / 255, ((tint >>> 16) & 0xff) / 255, ((tint >>> 8) & 0xff) / 255, a);
      } else {
        gl.uniform2f(u.u_d!, d ? 1 / from.w : 0, d ? 0 : 1 / from.h);
        gl.uniform1fv(u.u_w!, this._w);
        gl.uniform1fv(u.u_o!, this._o);
      }
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    gauss(sigma, this._o, this._w);
    // Half the size: each texel of B0 is the mean of 2 x 2 of R (one bilinear fetch between them).
    pass(progs.mix, R, B0, bw, bh, [0, 0, vw / R.w, vh / R.h], vw, vh, 0);
    pass(progs.blur, B0, B1, bw, bh, [0, 0, bw / B0.w, bh / B0.h], bw, bh, 1);
    pass(progs.blur, B1, B0, bw, bh, [0, 0, bw / B1.w, bh / B1.h], bw, bh, 0);
    // The node's box of the blur (its top is row bh) over all of F, top row first as images are.
    pass(progs.mix, B0, F, F.w, F.h, [0, bh / B0.h, r.w / stepB / B0.w, (bh - r.h / stepB) / B0.h], bw, bh, 0);
    let ms = 0;
    if (probe) {
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      ms = now() - t0;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.enable(gl.BLEND);
    gl.bindBuffer(gl.ARRAY_BUFFER, b.vbo);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, VERTEX_BYTES, 0);
    b.current = -1;
    b.bound = null;
    if (probe) {
      this._probes++;
      const s = this.stats;
      s.probeMs = s.probeMs < 0 ? ms : Math.min(s.probeMs, ms);
      if (this._probes === 3 && s.probeMs > this._maxMs) this._fail("slow");
    }
  }
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

function union(a: Scissor, b: Scissor): Scissor {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** Creates a {@link Backdrop}: set it as a node's `texture` to draw the node as a blur of what is behind it. */
export function createBackdrop(options?: BackdropOptions): Backdrop {
  return new Backdrop(options);
}
