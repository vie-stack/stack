// @js-stack/renderer/dynamic-texture: live pixels (a canvas, a video, a bitmap) drawn by a node,
// uploaded in place. Import it from "@js-stack/renderer/dynamic-texture". The renderer only asks a
// node's `texture` what to draw (`NodeTexture`); all of it is here, so an app without it pays nothing.
import type { Entry, Page } from "./atlas";
import { DIRTY_CHILD, DIRTY_TRANSFORM, DIRTY_VISUAL, type Node, type NodeTexture } from "./node";
import type { DrawState, Renderer, RendererOwner, RendererStats } from "./renderer";

/** Pixel sources a {@link DynamicTexture} uploads directly to WebGL without URL loading or probing. */
export type DynamicTextureSource =
  HTMLCanvasElement | OffscreenCanvas | ImageBitmap | HTMLVideoElement | HTMLImageElement;

interface SourceLike {
  videoWidth?: number;
  videoHeight?: number;
  readyState?: number;
  naturalWidth?: number;
  naturalHeight?: number;
  complete?: boolean;
  width?: number;
  height?: number;
}

// Reusable scratch pair so reading dimensions allocates nothing on 60 fps updates.
const tmpDims: [number, number] = [0, 0];

function sourceDims(source: DynamicTextureSource, out: [number, number]): boolean {
  const v = source as unknown as SourceLike;
  let w: number;
  let h: number;
  if (v.videoWidth !== undefined) {
    if (v.readyState !== undefined && v.readyState < 2) return false;
    w = v.videoWidth;
    h = v.videoHeight || 0;
  } else if (v.naturalWidth !== undefined) {
    if (v.complete === false) return false;
    w = v.naturalWidth;
    h = v.naturalHeight || 0;
  } else {
    w = v.width || 0;
    h = v.height || 0;
  }
  if (w > 0 && h > 0) {
    out[0] = w;
    out[1] = h;
    return true;
  }
  return false;
}

// The texture as an atlas page of its own, which the renderer draws like any other.
type OwnPage = { -readonly [K in keyof Page<WebGLTexture | null>]: Page<WebGLTexture | null>[K] };

// The dynamic textures a renderer draws.
interface Host {
  owner: RendererOwner;
  renderer: Renderer;
  /** Bytes of their WebGL textures. */
  bytes: number;
  active: Set<DynamicTexture>;
  /** Pixels to upload before the next frame, by a ticker that is there only then. */
  dirty: Set<DynamicTexture>;
  mark(tex: DynamicTexture): void;
}
const hosts = new WeakMap<RendererOwner, Host>();

function hostOf(owner: RendererOwner): Host {
  const had = hosts.get(owner);
  if (had) return had;
  const renderer = owner.renderer!;
  const active = new Set<DynamicTexture>();
  const dirty = new Set<DynamicTexture>();
  let queued = false;
  // Runs before the frame's own work, after the tickers that were there before it.
  const tick = () => {
    queued = false;
    dirty.forEach((tex) => {
      dirty.delete(tex);
      const res = tex._sync();
      if (res === 2) tex._users.forEach((n) => n.mark(DIRTY_VISUAL));
      else if (res === 1) tex._users.forEach((n) => redraw(owner, renderer, n));
    });
    return false;
  };
  const host: Host = {
    owner,
    renderer,
    bytes: 0,
    active,
    dirty,
    mark(tex) {
      dirty.add(tex);
      if (queued) return;
      queued = true;
      renderer.addTicker(tick);
    },
  };
  // After the renderer's own listener: it wrote every node off, and the old textures are gone.
  const restored = () => active.forEach((tex) => tex._lost());
  renderer.canvas.addEventListener("webglcontextrestored", restored, false);
  // A node freed by the renderer lets its texture go. Its root is freed when it is destroyed: then all
  // of them go, those of nodes taken out of the tree since the last frame too.
  const { detach } = owner;
  owner.detach = (node) => {
    const st = node.draw as DrawState | undefined;
    detach(node);
    if (st && st.texture) (st.texture as DynamicTexture)._detach(node);
    if (node !== renderer.root) return;
    renderer.canvas.removeEventListener("webglcontextrestored", restored, false);
    active.forEach((tex) => {
      tex._users.clear();
      tex._leave();
    });
  };
  // The renderer counts its atlases: these textures are on top of them.
  countBytes(renderer.stats, "imageBytes", host);
  countBytes(renderer.stats, "textureBytes", host);
  hosts.set(owner, host);
  return host;
}

function countBytes(stats: RendererStats, key: "imageBytes" | "textureBytes", host: Host): void {
  let atlases = stats[key];
  Object.defineProperty(stats, key, {
    enumerable: true,
    configurable: true,
    get: () => atlases + host.bytes,
    set: (v: number) => {
      atlases = v;
    },
  });
}

// New pixels in a node's quad, which stays as it is: only a node seen on the screen needs the frame.
function redraw(owner: RendererOwner, renderer: Renderer, node: Node): void {
  const st = node.draw as DrawState | undefined;
  if (!st || st.image < 0 || !st.inView || node.wa <= 0) return;
  for (let p: Node | null = node; p; p = p.parent) if (p._hidden) return;
  const r = renderer.ratio;
  const layer = st.layer && st.layer.layerIndex > 0 ? st.layer : null;
  // A layer that holds still is drawn on whole pixels: up to half a pixel away.
  const pad = layer ? 1 : 0;
  const x = (node.wx + (layer ? layer.ox : 0)) * r - pad;
  const y = (node.wy + (layer ? layer.oy : 0)) * r - pad;
  const w = node._w * node.ws * r + 2 * pad;
  const h = node._h * node.ws * r + 2 * pad;
  if (x < renderer.canvas.width && y < renderer.canvas.height && x + w > 0 && y + h > 0) owner.redraw(x, y, w, h, r);
}

/**
 * A live WebGL1 texture backed by a local pixel source (`HTMLCanvasElement`, `OffscreenCanvas`,
 * `ImageBitmap`, `HTMLVideoElement` or `HTMLImageElement`). Bind it to one or more nodes via
 * `node.texture = tex` and call `tex.update()` (or `tex.invalidate()`) whenever the source's pixels
 * change: same-size frames upload in place with `texSubImage2D` without rebuilding the draw order
 * or rewriting node quads. The WebGL texture is deleted automatically when the last attached node
 * is freed (in the frame after it leaves the tree), when `tex.source` is set to `null`, or when
 * `tex.destroy()` or `renderer.destroy()` is called.
 */
export class DynamicTexture implements NodeTexture {
  declare _source: DynamicTextureSource | null;
  declare _uploadedSource: DynamicTextureSource | null;
  declare _destroyed: boolean;
  declare _dirty: boolean;
  /** What its nodes draw (null: nothing uploaded), on a page that is this texture alone. */
  declare _drawn: Entry<WebGLTexture> | null;
  declare _host: Host | null;
  declare _users: Set<Node>;

  constructor(source: DynamicTextureSource | null = null) {
    this._source = source;
    this._uploadedSource = null;
    this._destroyed = false;
    this._dirty = source !== null;
    this._drawn = null;
    this._host = null;
    this._users = new Set();
  }

  /** Current pixel source (`null` draws nothing and frees the GPU texture). */
  get source(): DynamicTextureSource | null {
    return this._source;
  }
  set source(v: DynamicTextureSource | null) {
    const next = v === undefined ? null : v;
    if (next === null && this._source === null) return;
    this.update(next);
  }

  /** Width of the uploaded WebGL texture in pixels (0 when none is uploaded). */
  get width(): number {
    return this._drawn ? this._drawn.page.width : 0;
  }

  /** Height of the uploaded WebGL texture in pixels (0 when none is uploaded). */
  get height(): number {
    return this._drawn ? this._drawn.page.height : 0;
  }

  /** Whether {@link destroy} has been called. */
  get destroyed(): boolean {
    return this._destroyed;
  }

  /**
   * Marks the texture dirty so its pixels upload on the next frame. Pass `source` to replace the
   * pixel source at the same time (or `null` to clear it and release its GPU memory). When the
   * dimensions are unchanged, pixels upload in place via `texSubImage2D` with no draw-order rebuild.
   */
  update(source?: DynamicTextureSource | null): void {
    if (this._destroyed) return;
    if (source !== undefined) this._source = source;
    this._dirty = true;
    if (this._host) this._host.mark(this);
  }

  /** Marks the current source's pixels dirty for upload on the next frame. */
  invalidate(): void {
    this.update();
  }

  /** Deletes the WebGL texture and takes it off every node using it (their `texture` is null). */
  destroy(): void {
    if (this._destroyed) return;
    this._destroyed = true;
    this._source = null;
    this._dirty = false;
    const users = this._users;
    this._users = new Set();
    this._leave();
    users.forEach((n) => {
      if (n._texture === this) n.texture = null;
    });
  }

  // Lets the WebGL texture go; with `lost`, it went with its context.
  _release(lost = false): void {
    this._uploadedSource = null;
    if (!this._drawn) return;
    const host = this._host!;
    const { owner } = host;
    const page = this._drawn.page as OwnPage;
    if (!lost) owner.gl.deleteTexture(page.texture!);
    host.bytes -= page.bytes;
    // Quads kept empty in the draw order still hold the page: it has no texture to bind now.
    page.texture = null;
    this._drawn = null;
    owner.invalidateDisplay();
  }

  // Leaves its renderer: nothing in it draws the texture any more.
  _leave(): void {
    const host = this._host;
    if (!host) return;
    this._release();
    host.active.delete(this);
    host.dirty.delete(this);
    this._host = null;
  }

  /** @internal */
  _entry(node: Node): Entry<WebGLTexture> | null {
    const owner = node.owner as RendererOwner;
    const st = node.draw as DrawState;
    const next = node._texture;
    if (next !== this) {
      // Another texture, or none, since the node was last written.
      st.texture = null;
      this._detach(node);
      return next && next._entry(node);
    }
    if (this._destroyed) return null;
    const had = this._host;
    if (had && had.owner !== owner) {
      // This throws in the middle of the renderer's walk: the next frame walks its whole tree again.
      const again = (n: Node) => {
        n.flags |= DIRTY_VISUAL | DIRTY_TRANSFORM | DIRTY_CHILD;
        n.children.forEach(again);
      };
      again(owner.renderer!.root);
      throw new Error("This DynamicTexture is drawn by another renderer: create one for each renderer.");
    }
    const host = (this._host = hostOf(owner));
    host.active.add(this);
    st.texture = this;
    if (!this._users.has(node)) {
      this._users.add(node);
      if (this._source !== null && !this._drawn) this._dirty = true;
    }
    if (this._dirty) {
      host.dirty.delete(this);
      // Made here: nodes that had it before it had pixels are written again (in the next frame).
      if (this._sync() === 2)
        this._users.forEach((n) => {
          if (n !== node) n.mark(DIRTY_VISUAL);
        });
    }
    return node._w > 0 && node._h > 0 ? this._drawn : null;
  }

  /** @internal The node was freed, or draws another texture. */
  _detach(node: Node): void {
    this._users.delete(node);
    if (!this._users.size) this._leave();
  }

  // The WebGL context was restored: its texture is made again from the source.
  _lost(): void {
    this._release(true);
    if (this._source !== null) this.update();
  }

  // Uploads dirty pixels. Returns 0 (no change, or not ready), 1 (the same texture, new pixels) or
  // 2 (made, another size, or cleared: its nodes are written again).
  _sync(): number {
    this._dirty = false;
    const src = this._source;
    const drawn = this._drawn;
    if (src === null || !sourceDims(src, tmpDims)) {
      // A source that is not ready keeps the last pixels, unless they are another source's.
      if (!drawn || this._uploadedSource === src) return 0;
      this._release();
      return 2;
    }
    const host = this._host!;
    const b = host.owner.gl;
    const w = tmpDims[0];
    const h = tmpDims[1];
    const bytes = w * h * 4;
    this._uploadedSource = src;
    if (drawn && drawn.page.width === w && drawn.page.height === h) {
      b.upload(drawn.page.texture, 0, 0, src, false, bytes);
      return 1;
    }
    const gl = b.gl;
    const texture = drawn ? drawn.page.texture : gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    b.bound = texture;
    if (!drawn) {
      // Any size (not a power of two) works in WebGL1 with these.
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    b.uploadBytes += bytes;
    const rect = { x: 0, y: 0, w, h };
    if (drawn) {
      const page = drawn.page as OwnPage;
      host.bytes -= page.bytes;
      page.width = w;
      page.height = h;
      page.bytes = bytes;
      drawn.rect = rect;
    } else {
      const page = { id: -1, texture, width: w, height: h, packer: undefined, bytes, entries: 1, deleted: false };
      this._drawn = { key: "", page, rect, used: 0, inList: false, onEvict: undefined, opaque: false };
    }
    host.bytes += bytes;
    return 2;
  }
}

/** Creates a {@link DynamicTexture} for live canvas, bitmap, or video pixel sources. */
export function createDynamicTexture(source?: DynamicTextureSource | null): DynamicTexture {
  return new DynamicTexture(source);
}
