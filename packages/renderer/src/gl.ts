// The WebGL backend: one vertex buffer of all quads in slot order, one index buffer in draw order,
// and a small program per kind of quad (they share the vertex shader and its attributes).

/** Floats per vertex: pos 2, local 2, size 2, uv 2, params 4, then the color and the border color as 4 bytes each. */
export const VERTEX_FLOATS = 14;
/** Bytes per vertex. */
export const VERTEX_BYTES = VERTEX_FLOATS * 4;
/** Floats per quad (4 vertices). */
export const QUAD_FLOATS = VERTEX_FLOATS * 4;

/**
 * The programs, one per kind of quad. A plain fill (a color or a gradient), a plain image and a
 * text line only read a color or a texel; the edge distance (rounded corners, a border, a soft
 * shadow) is computed only by the programs of the quads that have one.
 */
export const PROGRAM_FILL = 0;
export const PROGRAM_IMAGE = 1;
export const PROGRAM_TEXT = 2;
/** A fill with rounded corners or a border. */
export const PROGRAM_SHAPE = 3;
/** An image with rounded corners or a border. */
export const PROGRAM_SHAPE_IMAGE = 4;
export const PROGRAM_SHADOW = 5;
/** Programs that sample a texture. */
export const TEXTURED = [false, true, true, false, true, false];

/**
 * Translate layers: offsets the vertex shader adds to the quads of a layer (its index in
 * `params.w`), so moving a layer moves everything in it with one uniform. Layer 0 is the screen
 * (offset 0). 64 offsets fit the 128 vertex uniform vectors every WebGL1 GPU has.
 */
export const MAX_LAYERS = 64;

// The edge distance works in the quad's own pixels from its center (v_p, half size v_hs), so
// mediump stays within a quarter pixel on quads up to 1024 px wide.
const VERTEX = `
attribute vec2 a_pos;
attribute vec2 a_local;
attribute vec2 a_size;
attribute vec2 a_uv;
attribute vec4 a_params;
attribute vec4 a_color;
attribute vec4 a_border;
uniform vec2 u_res;
uniform vec2 u_offset[${MAX_LAYERS}];
varying vec2 v_p;
varying vec2 v_hs;
varying vec2 v_uv;
varying vec3 v_params;
varying vec4 v_color;
varying vec4 v_border;
void main() {
  vec2 pos = a_pos + u_offset[int(a_params.w + 0.5)];
  gl_Position = vec4(pos.x / u_res.x * 2.0 - 1.0, 1.0 - pos.y / u_res.y * 2.0, 0.0, 1.0);
  v_hs = a_size * 0.5;
  v_p = a_local - v_hs;
  v_uv = a_uv;
  v_params = a_params.xyz;
  v_color = vec4(a_color.rgb * a_color.a, a_color.a);
  v_border = vec4(a_border.rgb * a_border.a, a_border.a);
}`;

// mediump: on TV GPUs (Mali) highp fragment math runs at half speed. The texture coordinates stay
// highp where the GPU has it: in mediump they would be off by up to a texel at the far side of a
// 2048 atlas page.
const HEAD = `precision mediump float;
#ifdef GL_FRAGMENT_PRECISION_HIGH
varying highp vec2 v_uv;
#else
varying vec2 v_uv;
#endif
uniform sampler2D u_t;
varying vec2 v_p;
varying vec2 v_hs;
varying vec3 v_params;
varying vec4 v_color;
varying vec4 v_border;
float edge() {
  float r = min(v_params.x, min(v_hs.x, v_hs.y));
  vec2 q = abs(v_p) - v_hs + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}
`;
// A pixel more than the radius and the border (plus one) inside the edge is covered whole and
// has no border: it skips the distance (on a 2020 Samsung TV, 1.2 ms less per frame of the
// benchmark's rails, where the posters are rounded).
const SHAPE = (c: string) =>
  `void main(){vec4 c=${c};vec2 e=abs(v_p)-v_hs+max(v_params.x,v_params.y)+1.0;if(max(e.x,e.y)<0.0){gl_FragColor=c;}else{float d=edge();if(v_params.y>0.0)c=mix(c,v_border,clamp(d+v_params.y+0.5,0.0,1.0));gl_FragColor=c*clamp(0.5-d,0.0,1.0);}}`;
const FRAGMENTS = [
  "void main(){gl_FragColor=v_color;}",
  "void main(){gl_FragColor=v_color*texture2D(u_t,v_uv);}",
  "void main(){gl_FragColor=v_color*texture2D(u_t,v_uv).a;}",
  SHAPE("v_color"),
  SHAPE("v_color*texture2D(u_t,v_uv)"),
  "void main(){float b=max(v_params.z,0.5);gl_FragColor=v_color*(1.0-smoothstep(-b,b,edge()));}",
];

/** A scissor rect in canvas pixels, top-left origin. */
export interface Scissor {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A run of quads drawn by one draw call. */
export interface Batch {
  /** First index (6 per quad). */
  start: number;
  /** Number of indices. */
  count: number;
  /** One of the `PROGRAM_*` constants. */
  program: number;
  /** The texture the program samples, or `null`. */
  texture: WebGLTexture | null;
  /** The translate layer of its quads. */
  layer: number;
  /** Its quads' slots, in draw order. */
  slots: number[];
  /** The box around its quads (x0, y0, x1, y1 in the layer); it may be bigger, never smaller. */
  box: number[];
  scissor: Scissor | null;
}

/** The WebGL resources and calls. `@js-stack/renderer/subpixel` extends it with its own shaders. */
export class GLBackend {
  declare gl: WebGLRenderingContext;
  declare canvas: HTMLCanvasElement;
  declare programs: WebGLProgram[];
  /** Uniform locations of each program: u_res, u_offset. */
  declare uniforms: (WebGLUniformLocation | null)[][];
  /** The offsets and size each program last got (they are per program). */
  declare seen: number[];
  declare version: number;
  declare offsets: Float32Array;
  declare current: number;
  /** The canvas size the programs last got. */
  declare size: number[];
  declare vbo: WebGLBuffer | null;
  declare ibo: WebGLBuffer | null;
  declare vboBytes: number;
  declare iboBytes: number;
  /** 32-bit indices (OES_element_index_uint or WebGL2). */
  declare uintIndices: boolean;
  declare webgl2: boolean;
  /** The texture bound to unit 0, to skip redundant binds. */
  declare bound: WebGLTexture | null;
  declare drawCalls: number;
  declare uploadBytes: number;

  constructor(canvas: HTMLCanvasElement, attributes: WebGLContextAttributes, webgl2: boolean) {
    this.canvas = canvas;
    let gl: WebGLRenderingContext | null = null;
    if (webgl2) gl = canvas.getContext("webgl2", attributes) as WebGLRenderingContext | null;
    this.webgl2 = !!gl;
    if (!gl)
      gl = (canvas.getContext("webgl", attributes) ||
        canvas.getContext("experimental-webgl", attributes)) as WebGLRenderingContext | null;
    if (!gl) throw new Error("WebGL is not available.");
    this.gl = gl;
    this.programs = [];
    this.uniforms = [];
    this.seen = [];
    this.version = 1;
    this.offsets = new Float32Array(MAX_LAYERS * 2);
    this.current = -1;
    this.size = [0, 0];
    this.vbo = null;
    this.ibo = null;
    this.vboBytes = 0;
    this.iboBytes = 0;
    this.uintIndices = false;
    this.bound = null;
    this.drawCalls = 0;
    this.uploadBytes = 0;
    this.init();
  }

  /**
   * Makes every GL resource: at start and after a context loss. The attributes of the vertex shader get
   * the locations 0, 1, … in the order it declares them.
   */
  init(source = VERTEX, head = HEAD, fragments = FRAGMENTS): void {
    const gl = this.gl;
    this.uintIndices = this.webgl2 || !!gl.getExtension("OES_element_index_uint");
    const shader = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost())
        throw new Error("Shader: " + gl.getShaderInfoLog(s));
      return s;
    };
    const vertex = shader(gl.VERTEX_SHADER, source);
    const names = source.match(/a_\w+(?=;\n[au])/g)!;
    this.programs = [];
    this.uniforms = [];
    this.seen = [];
    for (const f of fragments) {
      const p = gl.createProgram()!;
      gl.attachShader(p, vertex);
      gl.attachShader(p, shader(gl.FRAGMENT_SHADER, head + f));
      // The same attribute locations in every program: the attributes are set once.
      names.forEach((n, i) => gl.bindAttribLocation(p, i, n));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost())
        throw new Error("Program: " + gl.getProgramInfoLog(p));
      gl.useProgram(p);
      gl.uniform1i(gl.getUniformLocation(p, "u_t"), 0);
      this.programs.push(p);
      this.uniforms.push([gl.getUniformLocation(p, "u_res"), gl.getUniformLocation(p, "u_offset")]);
      this.seen.push(0);
    }
    this.current = -1;
    this.version++;

    this.vbo = gl.createBuffer();
    this.ibo = gl.createBuffer();
    this.vboBytes = 0;
    this.iboBytes = 0;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    // The attributes never change: one buffer, the same locations in every program.
    const f = 4;
    const layout: [number, number, number, boolean][] = [
      [2, gl.FLOAT, 0, false],
      [2, gl.FLOAT, 2 * f, false],
      [2, gl.FLOAT, 4 * f, false],
      [2, gl.FLOAT, 6 * f, false],
      [4, gl.FLOAT, 8 * f, false],
      [4, gl.UNSIGNED_BYTE, 12 * f, true],
      [4, gl.UNSIGNED_BYTE, 13 * f, true],
    ];
    layout.forEach(([size, type, offset, norm], i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, type, norm, VERTEX_BYTES, offset);
    });
    // Premultiplied alpha.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

    gl.activeTexture(gl.TEXTURE0);
    this.bound = null;
  }

  /**
   * A texture of `w` x `h`: RGBA, or one alpha byte per texel (text). Not filled. `null` when the GPU
   * has no memory for it (a TV's GPU holds far less than a desktop's): a texture without storage
   * draws black, and every upload to it fails without a word.
   */
  createTexture(w: number, h: number, alpha: boolean): WebGLTexture | null {
    const gl = this.gl;
    // Errors left by earlier calls, so the one read below is this texture's (a few at most).
    for (let i = 0; i < 4 && gl.getError() !== gl.NO_ERROR; i++) {}
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    this.bound = t;
    const format = alpha ? gl.ALPHA : gl.RGBA;
    gl.texImage2D(gl.TEXTURE_2D, 0, format, w, h, 0, format, gl.UNSIGNED_BYTE, null);
    if (gl.getError() === gl.OUT_OF_MEMORY) {
      gl.deleteTexture(t);
      this.bound = null;
      return null;
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  deleteTexture(t: WebGLTexture): void {
    this.gl.deleteTexture(t);
    if (this.bound === t) this.bound = null;
  }

  /** Copies an image, bitmap or canvas into a texture at `x`, `y`. */
  upload(t: WebGLTexture, x: number, y: number, source: TexImageSource, alpha: boolean, bytes: number): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, t);
    this.bound = t;
    const format = alpha ? gl.ALPHA : gl.RGBA;
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, format, gl.UNSIGNED_BYTE, source);
    this.uploadBytes += bytes;
  }

  /**
   * Makes the texel ring around the rectangle `x`, `y`, `w`, `h` transparent: an atlas entry's padding
   * (1 texel), which its upload does not write. Filtering reads it at the entry's edges (a quad at a
   * fractional place, or drawn smaller), so what a freed picture left there would show as a line.
   */
  clearPadding(t: WebGLTexture, x: number, y: number, w: number, h: number, alpha: boolean): void {
    const gl = this.gl;
    const f = alpha ? gl.ALPHA : gl.RGBA;
    // Rows of RGBA, or of one byte each padded to the unpack alignment (4).
    const z = new Uint8Array(4 * Math.max(w, h) + 8);
    const strip = (sx: number, sy: number, sw: number, sh: number) =>
      gl.texSubImage2D(gl.TEXTURE_2D, 0, sx, sy, sw, sh, f, gl.UNSIGNED_BYTE, z);
    gl.bindTexture(gl.TEXTURE_2D, t);
    this.bound = t;
    strip(x - 1, y - 1, w + 2, 1);
    strip(x - 1, y + h, w + 2, 1);
    strip(x - 1, y, 1, h);
    strip(x + w, y, 1, h);
  }

  /** Uploads quads `from` to `to` (exclusive) of `data`, growing the buffer to `capacity` quads. */
  /**
   * Uploads the quads: all of them when the buffer's size changes, else the slots in `ranges`. `false`
   * when the GPU had no memory for a new size: what the buffer holds is then unknown (a TV's driver
   * may give a store of the new size with nothing in it), so the next call uploads all of it again.
   */
  uploadVertices(data: Float32Array, capacity: number, ranges: number[]): boolean {
    const gl = this.gl;
    const bytes = capacity * QUAD_FLOATS * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    if (bytes !== this.vboBytes) {
      if (!this.store(gl.ARRAY_BUFFER, data)) {
        this.vboBytes = -1;
        return false;
      }
      this.vboBytes = bytes;
      this.uploadBytes += bytes;
      return true;
    }
    for (let i = 0; i < ranges.length; i += 2) {
      const a = ranges[i]! * QUAD_FLOATS;
      const b = ranges[i + 1]! * QUAD_FLOATS;
      gl.bufferSubData(gl.ARRAY_BUFFER, a * 4, data.subarray(a, b));
      this.uploadBytes += (b - a) * 4;
    }
    return true;
  }

  /** Uploads the draw order's indices; `false` as `uploadVertices` gives it (the next call sends them all again). */
  uploadIndices(indices: Uint16Array | Uint32Array, count: number): boolean {
    const gl = this.gl;
    const view = indices.subarray(0, count);
    const bytes = indices.byteLength;
    if (bytes !== this.iboBytes) {
      if (!this.store(gl.ELEMENT_ARRAY_BUFFER, indices)) {
        this.iboBytes = -1;
        return false;
      }
      this.iboBytes = bytes;
    } else gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, view);
    this.uploadBytes += view.byteLength;
    return true;
  }

  // A new store for the bound buffer, with `data` in it; false when the GPU had no memory for it.
  private store(target: number, data: Float32Array | Uint16Array | Uint32Array): boolean {
    const gl = this.gl;
    // Errors left by earlier calls, so the one read below is this store's (a few at most).
    for (let i = 0; i < 4 && gl.getError() !== gl.NO_ERROR; i++) {}
    gl.bufferData(target, data, gl.DYNAMIC_DRAW);
    return gl.getError() !== gl.OUT_OF_MEMORY;
  }

  /** Sets the layers' offsets (x, y pairs in canvas pixels, layer 0 first). */
  setOffsets(offsets: Float32Array): void {
    const o = this.offsets;
    for (let i = 0; i < o.length; i++)
      if (o[i] !== offsets[i]) {
        o.set(offsets);
        this.version++;
        return;
      }
  }

  /** Clears and draws the batches (not those wholly off the screen); with `damage`, only inside it. */
  draw(
    batches: Batch[],
    count: number,
    clear: [number, number, number, number],
    uint: boolean,
    damage: Scissor | null,
  ): void {
    const gl = this.gl;
    const w = this.canvas.width;
    const h = this.canvas.height;
    gl.viewport(0, 0, w, h);
    if (w !== this.size[0] || h !== this.size[1]) {
      this.size = [w, h];
      this.version++;
    }
    if (damage) {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(damage.x, h - damage.y - damage.h, damage.w, damage.h);
    } else gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(clear[0], clear[1], clear[2], clear[3]);
    gl.clear(gl.COLOR_BUFFER_BIT);
    let scissorOn = !!damage;
    const type = uint ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    const size = uint ? 4 : 2;
    for (let i = 0; i < count; i++) {
      const b = batches[i]!;
      // All of it off the screen (a rail scrolled away in a layer): no draw call.
      const box = b.box;
      const ox = this.offsets[b.layer * 2]!;
      const oy = this.offsets[b.layer * 2 + 1]!;
      if (box[0]! + ox >= w || box[2]! + ox <= 0 || box[1]! + oy >= h || box[3]! + oy <= 0) continue;
      if (b.program !== this.current) {
        this.current = b.program;
        gl.useProgram(this.programs[b.program]!);
      }
      if (this.seen[b.program] !== this.version) {
        this.seen[b.program] = this.version;
        const u = this.uniforms[b.program]!;
        gl.uniform2f(u[0]!, w, h);
        gl.uniform2fv(u[1]!, this.offsets);
      }
      if (b.texture && this.bound !== b.texture) {
        gl.bindTexture(gl.TEXTURE_2D, b.texture);
        this.bound = b.texture;
      }
      let s = b.scissor;
      if (damage) s = s ? intersect(s, damage) : damage;
      if (s) {
        if (s.w <= 0 || s.h <= 0) continue;
        if (!scissorOn) gl.enable(gl.SCISSOR_TEST);
        scissorOn = true;
        gl.scissor(s.x, h - s.y - s.h, s.w, s.h);
      } else if (scissorOn) {
        gl.disable(gl.SCISSOR_TEST);
        scissorOn = false;
      }
      this.drawBatch(b, s, type, size);
    }
  }

  /** Draws one batch (its program, texture and scissor `s` are set). */
  drawBatch(b: Batch, _s: Scissor | null, type: number, size: number): void {
    this.gl.drawElements(this.gl.TRIANGLES, b.count, type, b.start * size);
    this.drawCalls++;
  }
}

/** The overlap of two rects (zero size when they do not overlap). */
export function intersect(a: Scissor, b: Scissor): Scissor {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w);
  const bt = Math.min(a.y + a.h, b.y + b.h);
  return { x, y, w: Math.max(0, r - x), h: Math.max(0, bt - y) };
}
