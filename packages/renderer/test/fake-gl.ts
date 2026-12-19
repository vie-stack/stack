// A renderer without a GPU, for tests: a canvas whose WebGL context does nothing but keep the
// vertex buffer the renderer uploads, and image files that "decode" to bitmaps of the size asked.
import { createRenderer, type Renderer, type RendererOptions } from "@js-stack/renderer";

/** The bytes of a PNG header of `w` x `h` (enough for the renderer's size and opaque checks). */
export function pngHeader(w: number, h: number): Uint8Array {
  const b = new Uint8Array(64);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  b.set(
    [w >>> 24, (w >>> 16) & 255, (w >>> 8) & 255, w & 255, h >>> 24, (h >>> 16) & 255, (h >>> 8) & 255, h & 255],
    16,
  );
  b[24] = 8;
  b[25] = 2; // RGB, and the pixels (IDAT) come with no tRNS before them: opaque
  b.set([0, 0, 0, 0, 0x49, 0x44, 0x41, 0x54], 33);
  return b;
}

/** A call of `createImageBitmap` that the fake saw: its crop (if any) and the size it gave. */
export interface BitmapCall {
  crop: number[] | null;
  width: number;
  height: number;
  /** Cut from a decoded bitmap (a band), not a decode of a file. */
  band?: boolean;
}

/**
 * Installs XMLHttpRequest and createImageBitmap on the global object: `files[url]` is the file's
 * size (or `null`: a 404). Returns the createImageBitmap calls, with `loads`: the URL of each
 * request sent, in order (a download).
 */
export function fakeImages(files: Record<string, [number, number] | null>): BitmapCall[] & { loads: string[] } {
  const calls = Object.assign([] as BitmapCall[], { loads: [] as string[] });
  const g = globalThis as Record<string, unknown>;
  g.self = globalThis;
  g.XMLHttpRequest = class {
    url = "";
    status = 0;
    response: ArrayBuffer | null = null;
    responseType = "";
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    open(_m: string, url: string) {
      this.url = url;
    }
    send() {
      calls.loads.push(this.url);
      setTimeout(() => {
        const f = files[this.url];
        if (!f) {
          this.status = 404;
          this.onload!();
          return;
        }
        this.status = 200;
        this.response = pngHeader(f[0], f[1]).buffer as ArrayBuffer;
        this.onload!();
      }, 0);
    }
  };
  g.createImageBitmap = (src: unknown, ...args: unknown[]) => {
    const crop = args.length >= 4 ? (args.slice(0, 4) as number[]) : null;
    const o = (args.length >= 4 ? args[4] : args[0]) as ImageBitmapOptions | undefined;
    const size = (): Promise<number[]> =>
      src instanceof Blob
        ? src.arrayBuffer().then((b) => {
            const v = new DataView(b);
            return [v.getUint32(16), v.getUint32(20)];
          })
        : Promise.resolve([(src as ImageBitmap).width, (src as ImageBitmap).height]);
    return size().then(([nw, nh]) => {
      let w = crop ? crop[2]! : nw!;
      let h = crop ? crop[3]! : nh!;
      if (o && o.resizeWidth) {
        w = o.resizeWidth;
        h = o.resizeHeight!;
      }
      calls.push({ crop, width: w, height: h, band: !(src instanceof Blob) });
      return { width: w, height: h, close() {} };
    });
  };
  return calls;
}

/** GL calls recorded by {@link fakeRenderer}. */
export interface FakeGLStats {
  createdTextures: object[];
  deletedTextures: object[];
  liveTextures: Set<object>;
  texImage2D: { texture: object | null; args: unknown[] }[];
  texSubImage2D: { texture: object | null; args: unknown[] }[];
  texParams: Map<object, Record<string, string>>;
  viewport: [number, number, number, number] | null;
  resolution: [number, number] | null;
  vertexUploads: number;
  indexUploads: number;
  drawTextures: (object | null)[];
  /** Framebuffers made and deleted (`/backdrop`). */
  createdFramebuffers: number;
  deletedFramebuffers: number;
  /** Draw calls into a framebuffer, and `drawArrays` calls (the passes of `/backdrop`), so far. */
  framebufferDraws: number;
  passes: number;
  /** Bytes of the vertex buffer's store. */
  vertexBytes(): number;
  /** Frames drawn (cleared and drawn) so far. */
  frames: number;
  loseContext(): void;
  restoreContext(): void;
}

/** The memory of {@link fakeRenderer}'s GPU; past it, OUT_OF_MEMORY. A test may change it as it goes. */
export interface FakeGPU {
  /** How many image pages (RGBA textures with no pixels yet) it has memory for. */
  imagePages?: number;
  /** How many text pages (alpha textures with no pixels yet) it has memory for. */
  textPages?: number;
  /**
   * The largest vertex or index buffer it stores. Past it, the buffer gets a store of the size asked
   * for with nothing in it (zeros), as a TV's driver may leave it.
   */
  bufferBytes?: number;
  /** MAX_TEXTURE_SIZE. Default 4096. */
  maxTexture?: number;
  /** No OES_element_index_uint (16-bit indices only). */
  noUint?: boolean;
  /** Framebuffers are never complete (a GPU that cannot draw into a texture). */
  noFramebuffer?: boolean;
}

/** A renderer on a fake WebGL canvas; `quads()` reads what the vertex buffer holds. */
export function fakeRenderer(
  options: RendererOptions = {},
  gpu: FakeGPU = {},
): {
  renderer: Renderer;
  /** The GPU's memory, as given (change it to give more or less). */
  gpu: FakeGPU;
  /** Non-empty quads: position (x0, y0, x1, y1, canvas pixels) and texture coordinates (texels of a 2048 page). */
  quads(): { x0: number; y0: number; x1: number; y1: number; u0: number; v0: number; u1: number; v1: number }[];
  /** The quads the last drawn frame drew (by its draw calls), in draw order, as `quads` gives them. */
  drawn(): { x0: number; y0: number; x1: number; y1: number; u0: number; v0: number; u1: number; v1: number }[];
  /** The top left corner (canvas pixels) of each quad the last frame drew, with its layer's offset added. */
  onScreen(): { x: number; y: number }[];
  /** The second vertex buffer (`/subpixel`), as last uploaded. */
  extra(): Float32Array;
  /** Waits for the decodes and draws the frames they ask for. */
  settle(): Promise<void>;
  /** The translate layers' offsets (canvas pixels) of the last frame drawn: x, y of layer 1, then layer 2, … */
  offsets(): number[];
  /** The scissor of each draw call of the last frame drawn (x, y, w, h from the top left; null: none). */
  scissors(): ([number, number, number, number] | null)[];
  /** Recorded WebGL calls and context loss triggers. */
  gl: FakeGLStats;
  /** The size (width, height) of every source uploaded into a texture page so far. */
  uploads(): [number, number][];
} {
  let vertices: Float32Array = new Float32Array(0);
  let extra: Float32Array = new Float32Array(0);
  // The vertex buffer bound, and the one the first attribute reads.
  let boundBuffer: unknown = null;
  let mainBuffer: unknown = null;
  let offsets: number[] = [];
  let indices: Uint16Array | Uint32Array = new Uint16Array(0);
  // The draw calls of the last frame drawn: first index and index count of each.
  let calls: number[] = [];
  let scissor: [number, number, number, number] | null = null;
  let scissorOn = false;
  let callScissors: ([number, number, number, number] | null)[] = [];
  const uploads: [number, number][] = [];
  const names = new Map<string, number>();
  const revNames = new Map<number, string>();
  const listeners = new Map<string, Set<(e: Event) => void>>();
  let boundTexture: object | null = null;
  let framebuffer: unknown = null;
  let contextLost = false;
  // The error getError gives next, and the image and text pages that have memory.
  let error = "NO_ERROR";
  const pages = new Set<object>();
  const textPages = new Set<object>();
  // A new store for a buffer: a copy of `data`, or zeros past the GPU's memory.
  const store = <T extends Float32Array | Uint16Array | Uint32Array>(data: T): T => {
    if (data.byteLength <= (gpu.bufferBytes === undefined ? Infinity : gpu.bufferBytes)) return data.slice() as T;
    error = "OUT_OF_MEMORY";
    return new (data.constructor as new (n: number) => T)(data.length);
  };
  const stats: FakeGLStats = {
    createdTextures: [],
    deletedTextures: [],
    liveTextures: new Set(),
    texImage2D: [],
    texSubImage2D: [],
    texParams: new Map(),
    viewport: null,
    resolution: null,
    vertexUploads: 0,
    indexUploads: 0,
    drawTextures: [],
    createdFramebuffers: 0,
    deletedFramebuffers: 0,
    framebufferDraws: 0,
    passes: 0,
    vertexBytes: () => vertices.byteLength,
    frames: 0,
    loseContext() {
      contextLost = true;
      extra = new Float32Array(0);
      const set = listeners.get("webglcontextlost");
      if (set) set.forEach((fn) => fn({ preventDefault() {} } as Event));
    },
    restoreContext() {
      contextLost = false;
      const set = listeners.get("webglcontextrestored");
      if (set) set.forEach((fn) => fn({} as Event));
    },
  };
  const gl = new Proxy(
    {},
    {
      get(_t, name: string) {
        if (/^[A-Z0-9_]+$/.test(name)) {
          if (!names.has(name)) {
            const id = names.size + 1;
            names.set(name, id);
            revNames.set(id, name);
          }
          return names.get(name);
        }
        switch (name) {
          case "getError":
            return () => {
              const e = error;
              error = "NO_ERROR";
              return (gl as Record<string, unknown>)[e];
            };
          case "getParameter":
            return () => gpu.maxTexture || 4096;
          case "getExtension":
            return (ext: string) => (gpu.noUint && ext === "OES_element_index_uint" ? null : {});
          case "getShaderParameter":
          case "getProgramParameter":
            return () => true;
          case "isContextLost":
            return () => contextLost;
          case "getAttribLocation":
            return () => 0;
          case "getUniformLocation":
            return (_p: unknown, uname: string) => ({ uname });
          case "uniform2f":
            return (loc: { uname?: string } | null, x: number, y: number) => {
              if (loc && loc.uname === "u_res") stats.resolution = [x, y];
            };
          case "uniform2fv":
            return (_location: unknown, data: Float32Array) => {
              if (data.length > 2) offsets = [...data.subarray(2)];
            };
          case "viewport":
            return (x: number, y: number, w: number, h: number) => {
              stats.viewport = [x, y, w, h];
            };
          case "createTexture":
            return () => {
              const t = { id: stats.createdTextures.length + 1 };
              stats.createdTextures.push(t);
              stats.liveTextures.add(t);
              stats.texParams.set(t, {});
              return t;
            };
          case "deleteTexture":
            return (t: object | null) => {
              if (!t) return;
              stats.deletedTextures.push(t);
              stats.liveTextures.delete(t);
              pages.delete(t);
              textPages.delete(t);
              // As WebGL does: a deleted texture is no longer bound.
              if (boundTexture === t) boundTexture = null;
            };
          case "bindTexture":
            return (_target: number, t: object | null) => {
              boundTexture = t;
            };
          case "texParameteri":
            return (_target: number, pname: number, param: number) => {
              if (boundTexture) {
                const map = stats.texParams.get(boundTexture);
                if (map) map[revNames.get(pname) || String(pname)] = revNames.get(param) || String(param);
              }
            };
          case "texImage2D":
            return (...args: unknown[]) => {
              stats.texImage2D.push({ texture: boundTexture, args });
              // An image or text page (RGBA or alpha, allocated with no pixels): no memory past the GPU's.
              if (boundTexture && args[8] === null) {
                const text = args[2] === names.get("ALPHA");
                const set = text ? textPages : pages;
                const room = text ? gpu.textPages : gpu.imagePages;
                if (set.size >= (room === undefined ? Infinity : room)) error = "OUT_OF_MEMORY";
                else set.add(boundTexture);
              }
            };
          case "texSubImage2D":
            return (...args: unknown[]) => {
              stats.texSubImage2D.push({ texture: boundTexture, args });
              const source = args[6] as { width: number; height: number };
              uploads.push([source.width, source.height]);
            };
          case "bindBuffer":
            return (target: number, buffer: unknown) => {
              if (target === names.get("ARRAY_BUFFER")) boundBuffer = buffer;
            };
          case "vertexAttribPointer":
            return (index: number) => {
              if (index === 0) mainBuffer = boundBuffer;
            };
          case "bufferData":
            return (target: number, data: unknown) => {
              if (target === names.get("ARRAY_BUFFER") && boundBuffer !== mainBuffer) {
                extra = data as Float32Array;
                return;
              }
              if (target === names.get("ARRAY_BUFFER") && data instanceof Float32Array) {
                vertices = store(data);
                stats.vertexUploads++;
              }
              if (
                target === names.get("ELEMENT_ARRAY_BUFFER") &&
                (data instanceof Uint16Array || data instanceof Uint32Array)
              ) {
                indices = store(data);
                stats.indexUploads++;
              }
            };
          case "bufferSubData":
            return (target: number, offset: number, data: Float32Array | Uint16Array | Uint32Array) => {
              if (target === names.get("ARRAY_BUFFER") && boundBuffer !== mainBuffer) {
                extra.set(data as Float32Array, offset / 4);
                return;
              }
              // What the store holds, as a GPU keeps it: a part past its end is not written.
              const to = target === names.get("ARRAY_BUFFER") ? vertices : indices;
              const at = offset / to.BYTES_PER_ELEMENT;
              if (at + data.length <= to.length) to.set(data, at);
              if (target === names.get("ARRAY_BUFFER")) stats.vertexUploads++;
              if (target === names.get("ELEMENT_ARRAY_BUFFER")) stats.indexUploads++;
            };
          case "createFramebuffer":
            return () => {
              stats.createdFramebuffers++;
              return {};
            };
          case "deleteFramebuffer":
            return () => {
              stats.deletedFramebuffers++;
            };
          case "bindFramebuffer":
            return (_target: number, fb: unknown) => {
              framebuffer = fb;
            };
          case "checkFramebufferStatus":
            return () =>
              (gl as Record<string, unknown>)[gpu.noFramebuffer ? "FRAMEBUFFER_UNSUPPORTED" : "FRAMEBUFFER_COMPLETE"];
          case "drawArrays":
            return () => {
              stats.passes++;
            };
          case "clear":
            return () => {
              // A clear of a framebuffer is not a frame of the canvas.
              if (framebuffer) return;
              stats.frames++;
              calls = [];
              callScissors = [];
              stats.drawTextures = [];
            };
          case "enable":
          case "disable":
            return (cap: number) => {
              if (cap === names.get("SCISSOR_TEST")) scissorOn = name === "enable";
            };
          case "scissor":
            return (x: number, y: number, w: number, h: number) => {
              scissor = [x, canvas.height - y - h, w, h];
            };
          case "drawElements":
            return (_mode: number, count: number, _type: number, offset: number) => {
              if (framebuffer) {
                stats.framebufferDraws++;
                return;
              }
              calls.push(offset / indices.BYTES_PER_ELEMENT, count);
              callScissors.push(scissorOn ? scissor : null);
              stats.drawTextures.push(boundTexture);
            };
          default:
            return () => ({});
        }
      },
    },
  );
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => gl,
    addEventListener(type: string, fn: (e: Event) => void) {
      let set = listeners.get(type);
      if (!set) listeners.set(type, (set = new Set()));
      set.add(fn);
    },
    removeEventListener(type: string, fn: (e: Event) => void) {
      const set = listeners.get(type);
      if (set) set.delete(fn);
    },
  } as unknown as HTMLCanvasElement;
  const renderer = createRenderer({ canvas, imageWorker: false, atlasSize: 2048, uploadBudget: 1000, ...options });
  const P = 2048;
  const quadAt = (o: number) => {
    const x0 = vertices[o]!;
    const y0 = vertices[o + 1]!;
    const x1 = vertices[o + 42]!;
    const y1 = vertices[o + 43]!;
    if (!(x1 > x0 && y1 > y0)) return null;
    return {
      x0,
      y0,
      x1,
      y1,
      u0: vertices[o + 6]! * P,
      v0: vertices[o + 7]! * P,
      u1: vertices[o + 48]! * P,
      v1: vertices[o + 49]! * P,
    };
  };
  return {
    renderer,
    gpu,
    gl: stats,
    quads() {
      const out = [];
      for (let o = 0; o + 56 <= vertices.length; o += 56) {
        const q = quadAt(o);
        if (q) out.push(q);
      }
      return out;
    },
    drawn() {
      const out = [];
      for (let c = 0; c < calls.length; c += 2)
        for (let i = calls[c]!; i < calls[c]! + calls[c + 1]!; i += 6) {
          const q = quadAt((indices[i]! / 4) * 56);
          if (q) out.push(q);
        }
      return out;
    },
    onScreen() {
      const out = [];
      for (let c = 0; c < calls.length; c += 2)
        for (let i = calls[c]!; i < calls[c]! + calls[c + 1]!; i += 6) {
          const o = (indices[i]! / 4) * 56;
          if (!quadAt(o)) continue;
          const L = vertices[o + 11]!;
          out.push({
            x: vertices[o]! + (L ? offsets[2 * L - 2]! : 0),
            y: vertices[o + 1]! + (L ? offsets[2 * L - 1]! : 0),
          });
        }
      return out;
    },
    extra: () => extra,
    offsets: () => offsets,
    scissors: () => callScissors,
    uploads: () => uploads,
    async settle() {
      for (let i = 0; i < 5; i++) {
        renderer.flush();
        await new Promise((r) => setTimeout(r, 5));
      }
      renderer.flush();
    },
  };
}
