import { TextureCache, type Entry, type Page } from "./atlas";
import { packColor, toRgba, type Color } from "./color";
import {
  GLBackend,
  MAX_LAYERS,
  PROGRAM_FILL,
  PROGRAM_IMAGE,
  PROGRAM_SHADOW,
  PROGRAM_SHAPE,
  PROGRAM_SHAPE_IMAGE,
  PROGRAM_TEXT,
  QUAD_FLOATS,
  TEXTURED,
  VERTEX_FLOATS,
  intersect,
  type Batch,
  type Scissor,
} from "./gl";
import { createImageDecoder, IMAGE_FILES, type Decoded, type ImageDecoder } from "./images";
import { runLayout } from "./layout";
import {
  DIRTY_ALPHA,
  DIRTY_CHILD,
  DIRTY_SIZE,
  DIRTY_TEXT,
  DIRTY_TRANSFORM,
  DIRTY_VISUAL,
  Node,
  attachRoot,
  detachTree,
  type Layout,
  type NodeOwner,
  type NodeProps,
  type NodeTexture,
} from "./node";
import { CanvasText, layoutText, type TextLayout } from "./text";

/** Options of {@link createRenderer}. */
export interface RendererOptions {
  /** The canvas to draw on. Default: a new one, appended to `target`. */
  canvas?: HTMLCanvasElement;
  /** Where a new canvas goes. Default `document.body`. */
  target?: HTMLElement;
  /** Stage width: the coordinate space of the nodes. Default 1920. */
  width?: number;
  /** Stage height. Default 1080. */
  height?: number;
  /** Canvas pixels per stage pixel (0.6667 draws a 1920 stage on a 1280x720 canvas). Default 1. */
  ratio?: number;
  /** Background. Default opaque black. */
  clearColor?: Color;
  /** Bytes of image textures to keep before evicting the least recently drawn. Default 128 MB. */
  imageBudget?: number;
  /** Bytes of text textures (one byte per texel). Default 16 MB. */
  textBudget?: number;
  /** Size of an atlas page. Default 2048 (lowered to the GPU's limit). */
  atlasSize?: number;
  /**
   * Milliseconds per frame for texture uploads and text rasterising; the text lines on the screen have as
   * much again from the end of the frame's layout, whatever its pictures took (three times as much while
   * nothing animates). The rest waits for the next
   * frame so scrolling does not drop frames. At least one upload is done per frame. Default 4.
   */
  uploadBudget?: number;
  /**
   * Bytes of pixels uploaded per frame, past the first upload of the frame, which always goes. A
   * WebGL upload hands its pixels to the GPU and returns before the GPU has copied them, so
   * `uploadBudget`'s time does not see what it costs: without this, a fling past a row of new
   * pictures could upload several megabytes in one frame, and that frame is late on a phone or a TV.
   * The rest go up in the next frames. It bounds one picture too: the decoder (in its worker) cuts a
   * picture of more bytes into bands of at most this many, one upload each, and the picture shows
   * once its last band is in. Default 2 MB (a full HD backdrop goes up in four frames); a phone's
   * GPU copies more slowly, so 512 KB suits it.
   */
  uploadByteBudget?: number;
  /** Images this far outside the screen (stage pixels) are loaded ahead. Default 540. */
  preloadMargin?: number;
  /**
   * Decodes images at the size they are drawn (`createImageBitmap`'s resize options, or an
   * `OffscreenCanvas` in the worker), so an atlas holds no more pixels than the screen shows.
   * `false` keeps the file's size and lets the GPU scale it. Default `true`.
   */
  resizeImages?: boolean;
  /**
   * Draws text lines on a canvas kept in memory (`willReadFrequently`) instead of one the GPU draws.
   * Each line is uploaded to a texture: from a GPU canvas a browser may first read the line back on
   * the main thread, about 4 ms a line in a phone's WebKit (0.1 ms in memory), while Chrome reads it
   * on its GPU process and draws in memory more slowly on the main thread (0.5 ms a line on a
   * throttled CPU against 0.01). Turn it on where the readback is the cost. Default `false`.
   */
  textInMemory?: boolean;
  /**
   * Fetches, decodes and resizes images in a Web Worker (made from a `blob:` URL), so the main
   * thread only uploads them. Falls back to the main thread where a worker cannot start or has
   * no `createImageBitmap`. Resizing on the main thread stalls frames in Chrome: with
   * `imageWorker: false`, think about `resizeImages: false` too. Default `true`.
   */
  imageWorker?: boolean;
  /**
   * Bytes of image files (as downloaded, before decoding) the built-in decoder keeps in memory, the
   * least recently asked for going first: a picture evicted from the atlas and drawn again is decoded
   * from them, not downloaded again. 0 keeps none. Not read with `imageDecoder`. Default 32 MB.
   */
  imageFiles?: number;
  /**
   * Milliseconds after which a picture that failed to load or decode is asked for again, one try after
   * each; its nodes get their error event after the last. A file that downloaded is decoded again from
   * the bytes kept (`imageFiles`), not downloaded again. `[]` never tries again. Default 1, 3 and 9 s.
   */
  imageRetry?: number[];
  /**
   * Every picture a node asks for goes on the atlas, in the order asked: each load starts at once
   * (no limit of 6 at a time), a node in a subtree the draw order leaves out (`hidden`, or under a
   * parent at alpha 0) loads its picture and rasters its text as soon as it is made, and a picture
   * whose node took another `src` before it came is uploaded all the same. With a decoder that
   * resolves in the order it was called, what is on the atlas, and where, then follows the nodes and
   * the frames drawn, never the time a load took, and a restored context puts it back in the order
   * of the tree. For an offline render (video), whose frames must be the same in every process: a
   * place in the atlas changes how texture coordinates round. Give it budgets that hold every
   * picture. Default `false`.
   */
  loadAll?: boolean;
  /**
   * Redraws only the part of the screen that changed (needs a preserved drawing buffer, which
   * costs a copy on some GPUs). Default `false`.
   */
  damage?: boolean;
  /**
   * Loads and decodes the images instead of the built-in decoder (then `imageWorker` is not
   * read): `createImageUrlDecoder` from `@js-stack/renderer/image-url` loads each image at the
   * size it is decoded at from a resizing server.
   */
  imageDecoder?: ImageDecoder;
  /**
   * `subpixel` from `@js-stack/renderer/subpixel`: draws everything at its exact place, to a
   * fraction of a canvas pixel, with antialiased edges, so slow motion is even (video, motion
   * graphics). Default: none (text on whole pixels, straight edges with no antialiasing).
   */
  subpixel?: SubpixelBackend;
  /** Tries a WebGL2 context first (32-bit indices without an extension). Default `false`. */
  webgl2?: boolean;
  /** Extra context attributes. */
  contextAttributes?: WebGLContextAttributes;
  /**
   * Gets what a callback threw (`onLoad`, `onError`, `onLayout`, a ticker, an `onFrame` listener): the
   * frame goes on, and the next events are sent. A ticker that threw is taken out. Default: thrown again
   * outside the frame (`setTimeout`), so the console and `window.onerror` see it.
   */
  onError?: (error: unknown) => void;
  /**
   * Called when the WebGL context is lost. Nothing is drawn until the browser restores it (then everything
   * is drawn again, `stats.contextLosses`); a browser that does not (a GPU process that crashed too
   * often) leaves the canvas black for good, so an app may reload the page if no restore comes soon.
   */
  onContextLost?: () => void;
}

/**
 * @internal What `@js-stack/renderer/subpixel` is: the WebGL backend with shaders of its own. Its
 * `round`, `floor` and `ceil` give a place back as it is.
 */
export type SubpixelBackend = new (...args: ConstructorParameters<typeof GLBackend>) => GLBackend &
  Pick<Math, "round" | "floor" | "ceil"> & {
    /** Once the renderer is made, with the texture each slot draws (the array stays the same). */
    attach(owner: RendererOwner, entries: (Entry<WebGLTexture> | null)[]): void;
  };

/** Counters of the last frame and totals, for overlays and benchmarks. */
export interface RendererStats {
  /** Frames drawn. */
  frames: number;
  /** Frames skipped because nothing changed (requests that found nothing dirty). */
  idle: number;
  /** Draw calls in the last frame. */
  drawCalls: number;
  /** Quads drawn in the last frame. */
  quads: number;
  /** Bytes uploaded to the GPU in the last frame (vertices, indices, textures). */
  uploadBytes: number;
  /** Bytes of textures held: images and text. */
  textureBytes: number;
  imageBytes: number;
  textBytes: number;
  /**
   * The bytes of images and of text the caches keep now: `imageBudget` and `textBudget`, or less for a
   * while after the GPU refused a page (`imageRefused`, `textRefused`: how many times it did).
   */
  imageBudget: number;
  textBudget: number;
  imageRefused: number;
  textRefused: number;
  /** Images waiting for upload. */
  pendingUploads: number;
  /** Preloads not uploaded yet (waiting, decoding or decoded). */
  preloads: number;
  /** Milliseconds of the last frame's work (JavaScript and GL calls), and of its parts. */
  frameMs: number;
  layoutMs: number;
  updateMs: number;
  uploadMs: number;
  drawMs: number;
  /** Nodes whose quads were rewritten in the last frame. */
  written: number;
  /** Whether the last frame rebuilt the draw order. */
  rebuilt: boolean;
  /** Context losses recovered from. */
  contextLosses: number;
  /** Whether images are decoded in a Web Worker (see `imageWorker`). */
  imageWorker: boolean;
}

/** The renderer: a scene of nodes drawn with WebGL on demand. */
export interface Renderer {
  /** The root node, the size of the stage. */
  readonly root: Node;
  readonly canvas: HTMLCanvasElement;
  readonly width: number;
  readonly height: number;
  readonly ratio: number;
  readonly stats: RendererStats;
  /** A new node (not in the tree yet). */
  createNode(props?: NodeProps): Node;
  /** Asks for a frame. Nodes do it when they change; call it after changing something else. */
  requestFrame(): void;
  /**
   * Runs `tick(now)` before each frame while it returns `true` (an animation). Returns a
   * function that removes it.
   */
  addTicker(tick: (now: number) => boolean): () => void;
  /** Runs `listener` after each drawn frame. Returns a function that removes it. */
  onFrame(listener: (stats: RendererStats) => void): () => void;
  /** Draws a frame now, if anything changed. */
  flush(): void;
  /**
   * Loads an image before a node draws it (the cards of a rail just off the screen): decoded in
   * the worker and uploaded to the atlas at `w` x `h` (the node's size), with the lowest
   * priority. At most 2 decodes run at once, none while an image a node waits for is decoding,
   * and one upload a frame at most, once nothing has animated for 200 ms, with time left in the
   * upload budget. Returns a function that cancels it (a decode not started is dropped, a
   * finished one is not uploaded); once uploaded, the image stays in the cache like any other.
   * `fit` is the node's (`contain` and `cover` are other textures than `fill`).
   */
  preload(src: string, w: number, h: number, fit?: NodeProps["fit"]): () => void;
  /** Lays text out with the renderer's measure (sync). */
  measureText(
    text: string,
    style?: Partial<Pick<NodeProps, "fontSize" | "fontFamily" | "fontWeight" | "lineHeight" | "maxLines">> & {
      maxWidth?: number;
    },
  ): TextLayout;
  /** Stops drawing and frees the GL resources. */
  destroy(): void;
}

/** The scissor of a clip node in a translate layer, worked out again in place when it moves. */
interface LiveClip extends Scissor {
  node: Node;
  /** The clip around it (its scissor is cut to it). */
  parent: Scissor | null;
}

/** @internal What the renderer keeps of a node (`node.draw`). */
export interface DrawState {
  shadow: number;
  fill: number;
  image: number;
  text: number[];
  imageKey: string | null;
  imageEntry: Entry<WebGLTexture> | null;
  /** The `texture` that draws the node, kept here by the texture itself. */
  texture?: NodeTexture | null;
  textKeys: string[];
  /** The text layout the keys were made for (made again only when it changes; null: make them again). */
  keysFor: TextLayout | null | undefined;
  textEntries: (Entry<WebGLTexture> | null)[];
  inView: boolean;
  /** The layer the node's quads are in (null: the screen). */
  layer: Node | null;
  clip: Scissor | null;
  /** The image at the node's drawn size, held while it is drawn bigger than its image (null: none). */
  variantKey: string | null;
  /** The key, URL and size of the image at the drawn size, from the last write (null: not bigger). */
  wantKey: string | null;
  wantSrc: string;
  wantW: number;
  wantH: number;
  /** The `pass` of the node's last write. */
  writtenPass: number;
  /** Its first write waited a frame (a new node of a layer, off the screen). */
  waited: boolean;
  /** The `src` whose load or error event was sent. */
  event: string | null;
  /** The box last given to `onLayout`. */
  box: string;
  /**
   * In a subtree the draw order leaves out (`hidden`, or a parent at alpha 0): it loads no picture
   * and rasters no text line, since nothing it got would be drawn, and it would be the first evicted.
   */
  hid: boolean;
  /** In a text group (`textGroup`) that is not ready: its lines are kept empty. */
  held: boolean;
}

interface Pending {
  key: string;
  users: Set<Node>;
  decoded: Decoded | null;
  failed: Error | null;
  /** An image at a node's drawn size: dropped on arrival when no node wants it any more. */
  variant: boolean;
  /** A node asked for it (not only preloads). */
  forNode: boolean;
  /** Preloads that hold it; a preload-only image no one holds is dropped. */
  holders: number;
  /** Tries that failed (`imageRetry`). */
  tries: number;
  /** When it was given up (`now()`), with `failed`. */
  failedAt: number;
  /** Its atlas entry while its bands go up (`Decoded.bands`), the bands that went and their height. */
  entry: Entry<WebGLTexture> | null;
  band: number;
  y: number;
}

interface Preload {
  key: string;
  src: string;
  w: number;
  h: number;
  fit: number;
  holders: number;
}

/** Milliseconds without animation before a preload is uploaded. */
const PRELOAD_QUIET = 200;
/** Milliseconds before images the GPU had no room for are tried again. */
const NO_ROOM_RETRY = 250;
/** Default `imageRetry`: a TV short of memory refuses a decode now and then. */
const IMAGE_RETRY = [1000, 3000, 9000];
// After this long (ms), a picture given up is asked for again by a node that is written (shown, scrolled
// near): a network that was down for a while is likely back.
const FAILED_MS = 30000;
// After the GPU had no room for a picture, pictures of layer quads past the preload margin are let go
// for this long (ms): they are asked for again when they come near.
const TIGHT_MS = 2000;
// How long nothing must have animated for a frame to count as the first after a rest.
const REST_MS = 50;
// Pictures nodes wait for that load at once (the browser runs 6 requests to a host at once anyway). The
// others wait, the newest first, and one no node wants any more by its turn is never loaded: a key held
// in a grid brings a row of new cards a step, and the rows it passed must not delay the last ones (on an
// old engine a worker's request also costs the page's main thread).
const NODE_LOADS = 6;

// Grows a box (x0, y0, x1, y1) to cover another.
function cover(box: number[], x0: number, y0: number, x1: number, y1: number): void {
  if (x0 < box[0]!) box[0] = x0;
  if (y0 < box[1]!) box[1] = y0;
  if (x1 > box[2]!) box[2] = x1;
  if (y1 > box[3]!) box[3] = y1;
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
/**
 * @internal The renderer as its opt-in parts see it (`/dynamic-texture`, `/resize`), the owner of its
 * nodes (`renderer.root.owner`). Small and general on purpose: what only one of them needs is in that
 * part, which may wrap a method (`detach`) to hear of it.
 */
export interface RendererOwner extends NodeOwner {
  renderer?: Renderer;
  gl: GLBackend;
  /** The whole canvas, what nodes outside any clip are culled against. */
  screen: Scissor;
  /**
   * The next frame draws this part of the screen (canvas pixels) again, though no quad changed: other
   * pixels in a texture, another canvas size. `ratio` is the pixel ratio from now on.
   */
  redraw(x: number, y: number, w: number, h: number, ratio: number): void;
  /**
   * Set by `/text-skeleton`: writes `slot`, the quad of a text line laid out but not drawn yet (its box at
   * `x`, `y`, `w`, `h` in canvas pixels, `scale` canvas pixels to one of the node's), at alpha `alpha`.
   */
  textBar?(
    write: WriteQuad,
    node: Node,
    slot: number,
    x: number,
    y: number,
    w: number,
    h: number,
    scale: number,
    alpha: number,
  ): void;
}

/** @internal Writes one quad (see `writeQuad` in {@link createRenderer}). */
export type WriteQuad = (
  slot: number,
  program: number,
  x: number,
  y: number,
  w: number,
  h: number,
  pad: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  radius: number,
  border: number,
  blur: number,
  c0: number,
  c1: number,
  horizontal: boolean,
  borderColor: number,
) => void;

/**
 * Runs `fn(arg)`; what it throws goes to `report` and `fallback` is returned. Its own function, so the
 * frame loop has no try/catch (an old engine, Chromium 53, would not optimise it).
 */
function attempt<A, R>(fn: (arg: A) => R, arg: A, fallback: R, report: (error: unknown) => void): R {
  try {
    return fn(arg);
  } catch (e) {
    report(e);
    return fallback;
  }
}

const raf: (cb: (t: number) => void) => unknown =
  typeof requestAnimationFrame === "function"
    ? (cb) => requestAnimationFrame(cb)
    : (cb) => setTimeout(() => cb(now()), 16);

/**
 * Creates a renderer on a canvas. Nothing is drawn until something changes; then one frame does
 * the layout of the dirty rows and columns, rewrites the quads of the dirty nodes (only their
 * ranges of the vertex buffer are uploaded), rebuilds the draw order only when the tree or a
 * node's kinds of quads changed, and draws with as few draw calls as textures and clips allow.
 */
export function createRenderer(options: RendererOptions = {}): Renderer {
  const width = options.width || 1920;
  const height = options.height || 1080;
  let ratio = options.ratio || 1;
  const canvas = options.canvas || document.createElement("canvas");
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  if (!options.canvas) (options.target || document.body).appendChild(canvas);
  const damageOn = !!options.damage;
  const attributes: WebGLContextAttributes = {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: damageOn,
    powerPreference: "high-performance",
  };
  if (options.contextAttributes)
    for (const k in options.contextAttributes)
      (attributes as Record<string, unknown>)[k] = (options.contextAttributes as Record<string, unknown>)[k];
  const gl = new (options.subpixel || GLBackend)(canvas, attributes, !!options.webgl2);
  // The backend again when it draws between pixels (`subpixel`), else undefined.
  const sub = options.subpixel && (gl as InstanceType<SubpixelBackend>);
  // Rounds to whole canvas pixels; with `subpixel`, everything stays where it is.
  const px = sub || Math;
  const maxTexture = gl.gl.getParameter(gl.gl.MAX_TEXTURE_SIZE) as number;
  const pageSize = Math.min(options.atlasSize || 2048, maxTexture);
  const uploadBudget = options.uploadBudget === undefined ? 4 : options.uploadBudget;
  const uploadByteBudget = options.uploadByteBudget === undefined ? 2 * 1024 * 1024 : options.uploadByteBudget;
  const loadAll = !!options.loadAll;
  const nodeLoads = loadAll ? Infinity : NODE_LOADS;
  /** Whether a decoded picture (its next band) fits in this frame's uploads: its time and bytes. */
  const fitsFrame = (p: Pending): boolean => {
    const d = p.decoded!;
    const s = d.bands ? (d.bands[p.band] as ImageBitmap) : d;
    return now() < budgetEnd && gl.uploadBytes + s.width * s.height * 4 <= uploadByteBudget;
  };
  const resizeImages = options.resizeImages !== false;
  const retryAfter = options.imageRetry || IMAGE_RETRY;
  const report =
    options.onError ||
    ((e: unknown) => {
      setTimeout(() => {
        throw e;
      }, 0);
    });
  const decoder =
    options.imageDecoder ||
    createImageDecoder(
      options.imageWorker !== false,
      options.imageFiles === undefined ? IMAGE_FILES : options.imageFiles,
    );
  let preload = (options.preloadMargin === undefined ? 540 : options.preloadMargin) * ratio;
  const clearRgba = toRgba(options.clearColor === undefined ? 0x000000ff : options.clearColor);
  const clear: [number, number, number, number] = [
    (clearRgba >>> 24) / 255,
    ((clearRgba >>> 16) & 0xff) / 255,
    ((clearRgba >>> 8) & 0xff) / 255,
    (clearRgba & 0xff) / 255,
  ];

  const backend = (alpha: boolean) => ({
    create: (w: number, h: number) => gl.createTexture(w, h, alpha),
    delete: (t: WebGLTexture) => {
      // A texture of a lost context is gone with it: nothing to delete in the new one.
      if (!lost) gl.deleteTexture(t);
      // A batch of the draw order still on it (a quad kept empty while its next picture loads names
      // its last one's page): the order is built again before the next draw, which never binds it.
      for (let i = 0; i < batchCount; i++)
        if (batches[i]!.texture === t) {
          displayDirty = true;
          break;
        }
    },
  });
  const images = new TextureCache<WebGLTexture>(backend(false), {
    pageSize,
    budget: options.imageBudget === undefined ? 128 * 1024 * 1024 : options.imageBudget,
  });
  const texts = new TextureCache<WebGLTexture>(backend(true), {
    pageSize,
    // A quarter page: a screen's text lines fill a few hundred rows (1 MB, not 4 MB, of texture).
    pageHeight: pageSize / 4,
    bytesPerPixel: 1,
    budget: options.textBudget === undefined ? 16 * 1024 * 1024 : options.textBudget,
  });
  const canvasText = new CanvasText(options.textInMemory);
  canvasText.ratio = ratio;

  // --- quads ---
  let cap = 1024;
  let data = new Float32Array(cap * QUAD_FLOATS);
  let u32 = new Uint32Array(data.buffer);
  let slotPage: (Page<WebGLTexture> | null)[] = [];
  // Each slot's program and layer.
  const slotProgram: number[] = [];
  const slotLayer: number[] = [];
  const slotEntry: (Entry<WebGLTexture> | null)[] = [];
  let bounds = new Float32Array(cap * 4);
  // The bounds of each drawn slot when the draw order was built, and whether it is in it (empty
  // quads are, though they are not drawn): a quad that grows out of them may overlap a quad it was
  // batched past, so the order is built again.
  let orderBounds = new Float32Array(cap * 4);
  let ordered = new Uint8Array(cap);
  // Each drawn slot's place in the tree order and its batch (-1: not drawn).
  let orderIndex = new Int32Array(cap);
  let slotBatch = new Int32Array(cap);
  // Whether this frame changed what the screen shows: a frame that did not is not drawn (the
  // canvas keeps the last one), as when an image arrives for a card off the screen.
  let shown = true;
  let shownHash = 0;
  const drawnOffsets = new Float32Array(MAX_LAYERS * 2);
  let used = 0;
  const freeSlots: number[] = [];
  let dirtySlots: number[] = [];
  let indices: Uint16Array | Uint32Array = new Uint16Array(cap * 6);
  let indexCount = 0;
  let batches: Batch[] = [];
  let batchCount = 0;
  let displayDirty = true;

  // --- translate layers ---
  // Layer i's offset (canvas pixels) is offsets[2i], offsets[2i + 1]; index 0 is the screen.
  const offsets = new Float32Array(MAX_LAYERS * 2);
  const layerNodes: (Node | null)[] = [];
  for (let i = 0; i < MAX_LAYERS; i++) layerNodes.push(null);
  let layersMoved = false;
  // The clips of nodes in a layer, parents first: a layer's move moves their scissors, which are
  // worked out again in place (the batches hold them) instead of building the draw order again.
  let liveClips: LiveClip[] = [];
  // A clip node in a layer moved or changed size: its scissor (and those under it) follow.
  let clipsMoved = false;
  // The layer of the quads being written.
  let quadLayer = 0;
  // Nodes in a layer that wait for a texture until they come near the screen.
  const needy = new Set<Node>();
  // A layer moved in a frame that did not look at them: the next frame does, whether it moves or not.
  let needyLate = false;

  function assignLayer(node: Node): void {
    for (let i = 1; i < MAX_LAYERS; i++)
      if (!layerNodes[i]) {
        layerNodes[i] = node;
        node.layerIndex = i;
        // No place yet: `layerOrigin` gives it one in this same walk.
        node.ox = node.oy = NaN;
        return;
      }
  }
  function releaseLayer(node: Node): void {
    if (node.layerIndex > 0) {
      layerNodes[node.layerIndex] = null;
      offsets[node.layerIndex * 2] = 0;
      offsets[node.layerIndex * 2 + 1] = 0;
    }
    node.layerIndex = 0;
  }
  // Where a layer's children start on the stage: its position in its own layer, plus that layer's start.
  function layerOrigin(node: Node, stamp: number): void {
    const st = node.draw as DrawState | undefined;
    const outer = st ? st.layer : null;
    let ox = 0;
    let oy = 0;
    // The outer layer's offset as drawn (on whole canvas pixels when it holds still).
    let x = node.wx * ratio;
    let y = node.wy * ratio;
    if (outer && outer.layerIndex > 0) {
      if (layerStamp[outer.layerIndex] !== stamp) layerOrigin(outer, stamp);
      ox = outer.ox;
      oy = outer.oy;
      x += offsets[outer.layerIndex * 2]!;
      y += offsets[outer.layerIndex * 2 + 1]!;
    }
    ox += node.wx;
    oy += node.wy;
    // A new layer (NaN, see `assignLayer`) comes from nowhere: it holds still.
    const movesX = node.ox === node.ox && node.ox !== ox;
    const movesY = node.oy === node.oy && node.oy !== oy;
    node.ox = ox;
    node.oy = oy;
    const i = node.layerIndex;
    layerStamp[i] = stamp;
    // A layer that moves is drawn where it is, to a fraction of a canvas pixel, so a slow scroll (a
    // glide slowing down, the end of an ease) moves by even steps instead of whole-pixel ones (1, 0,
    // 1, 0). One that holds still is drawn on whole canvas pixels, so its text is sharp: the frame
    // after one stopped between pixels works its origin out again (`unrounded`), and rounds it. Each
    // axis on its own: a line that runs sideways keeps its height, as sharp there as at rest.
    offsets[i * 2] = movesX ? x : px.round(x);
    offsets[i * 2 + 1] = movesY ? y : px.round(y);
    if ((movesX && x % 1) || (movesY && y % 1)) unrounded = true;
  }
  const layerStamp: number[] = [];
  for (let i = 0; i < MAX_LAYERS; i++) layerStamp.push(0);
  // A layer was drawn between pixels: the next frame puts it on whole pixels if it stopped there.
  let unrounded = false;
  let damage: Scissor | null = null;
  let listEntries: Entry<WebGLTexture>[] = [];

  function grow(): void {
    const next = cap * 2;
    const d = new Float32Array(next * QUAD_FLOATS);
    d.set(data);
    data = d;
    u32 = new Uint32Array(data.buffer);
    const b = new Float32Array(next * 4);
    b.set(bounds);
    bounds = b;
    const ob = new Float32Array(next * 4);
    ob.set(orderBounds);
    orderBounds = ob;
    const od = new Uint8Array(next);
    od.set(ordered);
    ordered = od;
    const oi = new Int32Array(next);
    oi.set(orderIndex);
    orderIndex = oi;
    const sb = new Int32Array(next);
    sb.set(slotBatch);
    slotBatch = sb;
    cap = next;
  }

  function alloc(): number {
    if (freeSlots.length) return freeSlots.pop()!;
    if (used === cap) grow();
    slotPage[used] = null;
    slotEntry[used] = null;
    slotProgram[used] = PROGRAM_FILL;
    slotLayer[used] = 0;
    ordered[used] = 0;
    return used++;
  }

  function addDamage(x: number, y: number, w: number, h: number): void {
    if (!damageOn || w <= 0 || h <= 0) return;
    if (!damage) damage = { x, y, w, h };
    else {
      const x0 = Math.min(damage.x, x);
      const y0 = Math.min(damage.y, y);
      damage = {
        x: x0,
        y: y0,
        w: Math.max(damage.x + damage.w, x + w) - x0,
        h: Math.max(damage.y + damage.h, y + h) - y0,
      };
    }
  }

  function release(slot: number): void {
    if (slot < 0) return;
    const b = slot * 4;
    addDamage(bounds[b]!, bounds[b + 1]!, bounds[b + 2]!, bounds[b + 3]!);
    if (ordered[slot]) see(slot, slotLayer[slot]!);
    slotPage[slot] = null;
    slotEntry[slot] = null;
    freeSlots.push(slot);
  }

  // Writes one quad: a box at x, y, w, h (canvas pixels) grown by `pad` on each side (shadows),
  // with uv corners, the program (-1: an empty quad, which keeps its program), corner radius, border width, blur, and colors (c0 at the
  // start of the gradient, c1 at its end; `horizontal` says which way).
  function writeQuad(
    slot: number,
    program: number,
    x: number,
    y: number,
    w: number,
    h: number,
    pad: number,
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    radius: number,
    border: number,
    blur: number,
    c0: number,
    c1: number,
    horizontal: boolean,
    borderColor: number,
  ): void {
    let o = slot * QUAD_FLOATS;
    // Room for the pixels its edges cover in part.
    if (sub && w > 0) pad++;
    const x0 = x - pad;
    const y0 = y - pad;
    const x1 = x + w + pad;
    const y1 = y + h + pad;
    const params = quadLayer;
    if (program >= 0 && slotProgram[slot] !== program) {
      // Another program is another batch.
      slotProgram[slot] = program;
      displayDirty = true;
    }
    slotLayer[slot] = quadLayer;
    for (let v = 0; v < 4; v++) {
      const right = v === 1 || v === 3;
      const bottom = v >= 2;
      data[o] = right ? x1 : x0;
      data[o + 1] = bottom ? y1 : y0;
      data[o + 2] = right ? w + pad : -pad;
      data[o + 3] = bottom ? h + pad : -pad;
      data[o + 4] = w;
      data[o + 5] = h;
      data[o + 6] = right ? u1 : u0;
      data[o + 7] = bottom ? v1 : v0;
      data[o + 8] = radius;
      data[o + 9] = border;
      data[o + 10] = blur;
      data[o + 11] = params;
      u32[o + 12] = (horizontal ? right : bottom) ? c1 : c0;
      u32[o + 13] = borderColor;
      o += 14;
    }
    const b = slot * 4;
    if (ordered[slot]) see(slot, slotLayer[slot]!);
    if (damageOn) {
      addDamage(bounds[b]!, bounds[b + 1]!, bounds[b + 2]!, bounds[b + 3]!);
      addDamage(x0, y0, x1 - x0, y1 - y0);
    }
    bounds[b] = x0;
    bounds[b + 1] = y0;
    bounds[b + 2] = x1 - x0;
    bounds[b + 3] = y1 - y0;
    see(slot, quadLayer);
    outgrown(slot);
    dirtySlots.push(slot);
  }

  // Notes when a quad (at its bounds, in `layer`) is on the screen.
  function see(slot: number, layer: number): void {
    if (shown) return;
    const b = slot * 4;
    const w = bounds[b + 2]!;
    const h = bounds[b + 3]!;
    const x = bounds[b]! + offsets[layer * 2]!;
    const y = bounds[b + 1]! + offsets[layer * 2 + 1]!;
    if (w > 0 && h > 0 && x < canvas.width && y < canvas.height && x + w > 0 && y + h > 0) shown = true;
  }

  // A quad in the draw order that left the bounds it was batched with: build the order again.
  function outgrown(slot: number): void {
    const b = slot * 4;
    const x0 = bounds[b]!;
    const y0 = bounds[b + 1]!;
    const w = bounds[b + 2]!;
    const h = bounds[b + 3]!;
    if (
      displayDirty ||
      !ordered[slot] ||
      w <= 0 ||
      h <= 0 ||
      (x0 >= orderBounds[b]! &&
        y0 >= orderBounds[b + 1]! &&
        x0 + w <= orderBounds[b]! + orderBounds[b + 2]! &&
        y0 + h <= orderBounds[b + 1]! + orderBounds[b + 3]!)
    )
      return;
    // Only the quads it was batched past matter: those drawn after it that come before it in
    // the tree, and the other way round.
    const own = slotBatch[slot]!;
    const at = orderIndex[slot]!;
    const layer = slotLayer[slot]!;
    if (own < 0) {
      displayDirty = true;
      return;
    }
    for (let k = 0; k < batchCount; k++) {
      const bt = batches[k]!;
      if (k === own || bt.layer !== layer) continue;
      for (const t of bt.slots) {
        const i = orderIndex[t]!;
        if (k > own ? i > at : i < at) continue;
        const o = t * 4;
        if (
          x0 + w > bounds[o]! &&
          x0 < bounds[o]! + bounds[o + 2]! &&
          y0 + h > bounds[o + 1]! &&
          y0 < bounds[o + 1]! + bounds[o + 3]!
        ) {
          displayDirty = true;
          return;
        }
      }
    }
    orderBounds[b] = x0;
    orderBounds[b + 1] = y0;
    orderBounds[b + 2] = w;
    orderBounds[b + 3] = h;
    // The batch's box keeps covering the quad: a batch whose box is off the screen is not drawn.
    cover(batches[own]!.box, x0, y0, x0 + w, y0 + h);
  }

  // --- nodes ---
  const imageUsers = new Map<string, Set<Node>>();
  // Images at a node's drawn size, for nodes drawn bigger than their image (a focused card scaled
  // up): asked for once the node's size stops changing, freed as soon as it changes again.
  const variantUsers = new Map<string, Set<Node>>();
  // Nodes drawn bigger than their image, written lately: each frame, the ones not written again
  // have settled and ask for their image at that size.
  const settling = new Set<Node>();
  let pass = 0;
  const textUsers = new Map<string, Set<Node>>();
  const pending = new Map<string, Pending>();
  const ready: Pending[] = [];
  let frame = 0;
  let budgetEnd = 0;
  // Until when this frame rasters text lines on the screen: pictures and layout must not leave them blank.
  let textEnd = 0;
  // Whether this frame rastered a line: one always goes, however long the frame.
  let rastered = false;
  let written = 0;
  // Nodes written in the next frame (text over the upload budget, new nodes off the screen).
  const writeLater = new Set<Node>();
  // Sent after the frame: nodes with `onLayout` that moved or changed size, and image events
  // (a node, then its image's entry or the error).
  const laidOut: Node[] = [];
  const events: (Node | Entry<WebGLTexture> | Error)[] = [];

  function state(node: Node): DrawState {
    let st = node.draw as DrawState | undefined;
    if (!st) {
      st = {
        shadow: -1,
        fill: -1,
        image: -1,
        text: [],
        imageKey: null,
        imageEntry: null,
        textKeys: [],
        keysFor: undefined,
        textEntries: [],
        inView: false,
        layer: null,
        clip: null,
        variantKey: null,
        wantKey: null,
        wantSrc: "",
        wantW: 0,
        wantH: 0,
        writtenPass: 0,
        waited: false,
        event: null,
        box: "",
        hid: false,
        held: false,
      };
      node.draw = st;
    }
    return st;
  }

  function use(map: Map<string, Set<Node>>, key: string, node: Node): void {
    let set = map.get(key);
    if (!set) map.set(key, (set = new Set()));
    set.add(node);
  }

  function unuse(map: Map<string, Set<Node>>, key: string | null, node: Node): void {
    if (key === null) return;
    const set = map.get(key);
    if (set) {
      set.delete(node);
      if (!set.size) {
        map.delete(key);
        // A picture given up that no node draws any more is forgotten: the next node asks for it anew.
        const p = map === imageUsers ? pending.get(key) : undefined;
        if (p && p.failed) pending.delete(key);
      }
    }
  }

  function touchUsers(map: Map<string, Set<Node>>, key: string): void {
    const set = map.get(key);
    // Written again: the draw order is built again if their quads change (`writeNode`).
    if (set) set.forEach((n) => n.mark(DIRTY_VISUAL));
  }

  function requestImage(
    key: string,
    url: string,
    w: number,
    h: number,
    fit: number,
    variant = false,
    preload = false,
  ): void {
    const had = pending.get(key);
    // Given up a while ago (the network was down): a node that asks for it again asks anew, and gets its
    // load or error event again.
    if (had && had.failed && !preload && now() - had.failedAt >= FAILED_MS) {
      pending.delete(key);
      const set = imageUsers.get(key);
      if (set)
        set.forEach((n) => {
          const st = n.draw as DrawState | undefined;
          if (st) st.event = null;
        });
    } else if (had) {
      if (!preload) had.forNode = true;
      // Asked for again while it waits: it goes first.
      const q = preload ? undefined : waitingNodes.get(key);
      if (q) {
        waitingNodes.delete(key);
        waitingNodes.set(key, q);
      }
      return;
    }
    const p: Pending = {
      key,
      users: new Set(),
      decoded: null,
      failed: null,
      variant,
      forNode: !preload,
      holders: 0,
      tries: 0,
      failedAt: 0,
      entry: null,
      band: 0,
      y: 0,
    };
    pending.set(key, p);
    if (preload) {
      preloading++;
      decodeFor(p, url, w, h, fit, true);
    } else {
      waitingNodes.set(key, { p, url, w, h, fit });
      pumpNodes();
    }
  }

  // Pictures nodes asked for that wait for a load (`NODE_LOADS`), in the order they were asked for.
  const waitingNodes = new Map<string, { p: Pending; url: string; w: number; h: number; fit: number }>();
  function pumpNodes(): void {
    while (nodeDecodes < nodeLoads && waitingNodes.size) {
      let q!: { p: Pending; url: string; w: number; h: number; fit: number };
      waitingNodes.forEach((v) => (q = v));
      const key = q.p.key;
      waitingNodes.delete(key);
      if (pending.get(key) !== q.p) continue;
      // No node draws it any more (a reused card took another image), and no preload holds it.
      if (!imageUsers.has(key) && !variantUsers.has(key) && q.p.holders <= 0) {
        pending.delete(key);
        continue;
      }
      nodeDecodes++;
      decodeFor(q.p, q.url, q.w, q.h, q.fit, false);
    }
  }

  // Timers of failed pictures asked for again.
  const retries = new Set<ReturnType<typeof setTimeout>>();
  function decodeFor(p: Pending, url: string, w: number, h: number, fit: number, preload: boolean): void {
    const key = p.key;
    decoder.decode(url, w, h, fit, uploadByteBudget).then(
      (d) => {
        if (preload) preloading--;
        else nodeDecodes--;
        pumpNodes();
        if (pending.get(key) !== p) return d.close();
        p.decoded = d;
        if (p.forNode) ready.push(p);
        else if (p.holders > 0) readyPreloads.push(p);
        else {
          pending.delete(key);
          d.close();
        }
        pumpPreloads();
        requestFrame();
      },
      (e: Error) => {
        if (preload) preloading--;
        else nodeDecodes--;
        pumpNodes();
        pumpPreloads();
        if (pending.get(key) !== p) return;
        // Asked for again a little later, while a node or a preload still wants it; meanwhile its
        // nodes wait as for a picture on its way. No one wants it: forgotten, and asked for anew.
        if (p.tries < retryAfter.length) {
          const t = setTimeout(() => {
            retries.delete(t);
            if (destroyed || pending.get(key) !== p) return;
            if (!(imageUsers.has(key) || p.variant || p.holders > 0)) return pending.delete(key);
            if (p.forNode) nodeDecodes++;
            else preloading++;
            decodeFor(p, url, w, h, fit, !p.forNode);
          }, retryAfter[p.tries++]);
          retries.add(t);
          return;
        }
        // Given up: its nodes send their error event.
        p.failed = e;
        p.failedAt = now();
        if (imageUsers.has(key)) touchUsers(imageUsers, key);
      },
    );
  }

  // Preloads: waiting (not sent to the decoder yet), in insertion order.
  const preloadQueue = new Map<string, Preload>();
  const readyPreloads: Pending[] = [];
  let lastAnimated = 0;
  // The frame comes after REST_MS with nothing animated (a key press after a pause).
  let fromRest = false;
  let preloading = 0;
  let nodeDecodes = 0;

  // 0 fill, 1 contain, 2 cover.
  const fitOf = (f?: NodeProps["fit"]) => (f === "contain" ? 1 : f === "cover" ? 2 : 0);

  // The key of an image at a size (stage pixels times `k`) and fit, and the size it is decoded at.
  // Without resizing, every fit is the same texture (the file's size).
  function imageKeyFor(src: string, w: number, h: number, fit: number, k = ratio): [string, number, number] {
    // At most the GPU's largest texture: drawn bigger, it is scaled up.
    const dw = resizeImages ? Math.min(maxTexture, Math.round(w * k)) : 0;
    const dh = resizeImages ? Math.min(maxTexture, Math.round(h * k)) : 0;
    return [resizeImages ? src + "|" + dw + "x" + dh + (fit ? "|" + fit : "") : src, dw, dh];
  }

  // Sends waiting preloads to the decoder: 2 at a time, none while a node's image decodes, none
  // before the first frame (its nodes ask for their images then, and go first).
  function pumpPreloads(): void {
    if (lost || destroyed || frame < 1 || nodeDecodes > 0 || waitingNodes.size) return;
    while (preloading < 2 && preloadQueue.size) {
      let next: Preload | undefined;
      preloadQueue.forEach((q) => {
        if (!next) next = q;
      });
      const q = next!;
      preloadQueue.delete(q.key);
      if (images.get(q.key) || pending.has(q.key)) {
        const had = pending.get(q.key);
        if (had) had.holders += q.holders;
        continue;
      }
      requestImage(q.key, q.src, q.w, q.h, q.fit, false, true);
      pending.get(q.key)!.holders = q.holders;
    }
  }

  function preloadImage(src: string, w: number, h: number, fitName?: NodeProps["fit"]): () => void {
    const fit = fitOf(fitName);
    const [key, dw, dh] = imageKeyFor(src, w, h, fit);
    if (images.get(key)) return () => {};
    let done = false;
    const p = pending.get(key);
    if (p) p.holders++;
    else {
      const q = preloadQueue.get(key);
      if (q) q.holders++;
      else preloadQueue.set(key, { key, src, w: dw, h: dh, fit, holders: 1 });
      pumpPreloads();
    }
    return () => {
      if (done) return;
      done = true;
      const q = preloadQueue.get(key);
      if (q) {
        if (--q.holders <= 0) preloadQueue.delete(key);
        return;
      }
      const pp = pending.get(key);
      if (pp && pp.holders > 0) pp.holders--;
    };
  }

  /**
   * Uploads a decoded image, or its next band: 1 when it is in, 2 when bands are left (it stays first
   * in its queue), 0 when the GPU has no room for it now (it waits in `noRoom`).
   */
  function addEntry(p: Pending): number {
    const d = p.decoded!;
    const bands = d.bands;
    let entry = p.entry;
    if (!entry) {
      if (d.width > maxTexture || d.height > maxTexture) {
        // No texture can hold it (a file decoded at its own size, `resizeImages: false`): one past the limit
        // would have no storage and draw nothing, for good. Given up, and not asked for again while its
        // nodes draw it; they get their error event.
        d.close();
        p.failed = new Error(`Image ${p.key} is ${d.width}x${d.height}, past the GPU's ${maxTexture} texels.`);
        p.failedAt = Infinity;
        pending.set(p.key, p);
        touchUsers(imageUsers, p.key);
        return 1;
      }
      const e = images.tryAdd(p.key, d.width, d.height, frame, p.variant);
      if (!e) return 0;
      entry = e;
      e.opaque = d.opaque;
      e.nw = d.nw;
      e.nh = d.nh;
      e.onEvict = () => {
        // Evicted before its last band (not drawn yet): its bands go up again from the first.
        if (p.entry === e) p.entry = null;
        touchUsers(imageUsers, p.key);
        touchUsers(variantUsers, p.key);
      };
      // A place a freed picture left holds its texels, padding included: cleared, or they show as a thin
      // line at the edge of a transparent picture at a fractional place (a page no entry left is clear).
      if (e.page.reused) gl.clearPadding(e.page.texture, e.rect.x, e.rect.y, e.rect.w, e.rect.h, false);
      // In bands: not drawn until the last is in (`loading`).
      if (bands) {
        e.loading = true;
        p.entry = e;
        p.band = p.y = 0;
      }
    }
    // A band, or the whole picture.
    const s = bands ? (bands[p.band++] as ImageBitmap) : d;
    gl.upload(
      entry.page.texture,
      entry.rect.x,
      entry.rect.y + p.y,
      bands ? s : d.source,
      false,
      s.width * s.height * 4,
    );
    if (bands) {
      p.y += s.height;
      // Kept from eviction while it is on its way.
      entry.used = frame;
      if (p.band < bands.length) return 2;
      entry.loading = false;
      p.entry = null;
    }
    d.close();
    // Nothing draws a preloaded image yet: no frame to draw for it.
    if (imageUsers.has(p.key) || variantUsers.has(p.key)) {
      touchUsers(imageUsers, p.key);
      touchUsers(variantUsers, p.key);
    }
    return 1;
  }

  // Until then (ms), a layer's quad past the preload margin draws no picture: its entry can be evicted.
  let tightUntil = 0;
  // Entries a quad gave up: once no quad of the draw order holds them, they are evicted first.
  const givenUp: Entry<WebGLTexture>[] = [];
  // Whether a node's box is within the preload margin of the screen.
  function isNear(node: Node, L: number): boolean {
    const x = node.wx * ratio + offsets[L * 2]!;
    const y = node.wy * ratio + offsets[L * 2 + 1]!;
    const w = node._w * node.ws * ratio;
    const h = node._h * node.ws * ratio;
    return x + w + preload > 0 && x - preload < canvas.width && y + h + preload > 0 && y - preload < canvas.height;
  }
  // No room on the GPU: layer quads far off the screen let go of their pictures and text lines
  // (written again this frame). Returns whether any still held one, so the retry can come at once; a
  // quad that gave them up holds none, so a GPU full of what is near only waits for the usual retry.
  function squeeze(): boolean {
    tightUntil = now() + TIGHT_MS;
    let freed = false;
    const give = (n: Node) => {
      const st = n.draw as DrawState | undefined;
      if (!st || !st.layer || isNear(n, st.layer.layerIndex)) return;
      let holds = !!st.imageEntry;
      for (let i = 0; !holds && i < st.textEntries.length; i++) holds = !!st.textEntries[i];
      if (!holds) return;
      n.mark(DIRTY_VISUAL);
      freed = true;
    };
    imageUsers.forEach((set) => set.forEach(give));
    textUsers.forEach((set) => set.forEach(give));
    return freed;
  }
  // Whether far layer quads give their textures up now.
  const tight = () => tightUntil > 0 && now() < tightUntil;

  // Decoded images the GPU had no room for (everything in its pages was on the screen): tried again
  // a little later, when what is drawn has changed. Until then their nodes show their placeholder.
  const noRoom: Pending[] = [];
  // Text nodes with a line the GPU had no room for: written again with the images.
  const noRoomText = new Set<Node>();
  let noRoomTimer: ReturnType<typeof setTimeout> | undefined;
  const retryNoRoom = () => {
    noRoomTimer = undefined;
    for (const p of noRoom) ready.push(p);
    noRoom.length = 0;
    noRoomText.forEach((n) => n.mark(DIRTY_VISUAL));
    noRoomText.clear();
    requestFrame();
  };
  // No room for a texture: far layer quads give theirs up, and what waits is tried again after
  // NO_ROOM_RETRY ms, or at once when some were given up.
  function noRoomRetry(): void {
    const freed = squeeze();
    if (noRoomTimer !== undefined && freed) clearTimeout(noRoomTimer);
    if (noRoomTimer === undefined || freed) noRoomTimer = setTimeout(retryNoRoom, freed ? 0 : NO_ROOM_RETRY);
  }

  function uploadReady(force: boolean, quiet: boolean): void {
    while (ready.length && (force || fitsFrame(ready[0]!))) {
      const p = ready[0]!;
      // No node draws it any more (a reused card took another image before this one came, a node
      // was dropped): not uploaded. A node that asks for it again has it decoded again. With
      // `loadAll` it goes all the same: whether it came in time must not change the atlas.
      if (!loadAll && !variantUsers.has(p.key) && !imageUsers.has(p.key)) {
        if (p.entry) {
          images.evict(p.entry);
          continue;
        }
        ready.shift();
        pending.delete(p.key);
        p.decoded!.close();
        continue;
      }
      const done = addEntry(p);
      if (!done) {
        ready.shift();
        noRoom.push(p);
        // Pictures far off the screen that a layer still holds give up their place (this frame's
        // write, then the draw order built again): the retry right after can take it.
        noRoomRetry();
        break;
      }
      // With bands left it waits first in `pending`, so its nodes do not ask for it again; one too
      // large for the GPU stays there, given up.
      if (done === 1) {
        ready.shift();
        if (!p.failed) pending.delete(p.key);
      }
      force = false;
    }
    // One preload a frame, after what nodes wait for, in a frame with no animation and time left.
    while (readyPreloads.length) {
      const p = readyPreloads[0]!;
      if (p.forNode) {
        // A node asked for it meanwhile: it is in `ready` now.
        readyPreloads.shift();
        ready.push(p);
        continue;
      }
      if (p.holders <= 0) {
        readyPreloads.shift();
        pending.delete(p.key);
        // Its bands that went give their place back.
        if (p.entry) images.evict(p.entry);
        p.decoded!.close();
        continue;
      }
      if (!quiet || ready.length || !fitsFrame(p)) break;
      const done = addEntry(p);
      if (done !== 2) {
        readyPreloads.shift();
        if (!p.failed) pending.delete(p.key);
      }
      // No room: a preload is not needed yet, and a node that asks for it has it decoded again.
      if (!done) p.decoded!.close();
      break;
    }
  }

  function textEntry(node: Node, key: string, line: string, t: TextLayout, seen: boolean): Entry<WebGLTexture> | null {
    let e = texts.get(key) || null;
    if (e) return e;
    // No room for it lately: tried again with the retry, not each time the node is written.
    if (noRoomText.has(node)) return null;
    if (frame > 1 && (seen ? rastered && now() > textEnd : now() > budgetEnd)) {
      writeLater.add(node);
      return null;
    }
    if (seen) rastered = true;
    const r = canvasText.raster(line, t.font, node._fontSize, t.lineHeight, t.baseline, ratio, maxTexture);
    e = texts.tryAdd(key, r.w, r.h, frame) || null;
    // No room on the GPU now: written again once far quads gave theirs up, or a little later (not in
    // every frame: the line is rasterised each time).
    if (!e) {
      noRoomText.add(node);
      noRoomRetry();
      return null;
    }
    e.onEvict = () => touchUsers(textUsers, key);
    e.top = r.top;
    gl.upload(e.page.texture, e.rect.x, e.rect.y, r.canvas, true, r.w * r.h);
    if (e.page.reused) gl.clearPadding(e.page.texture, e.rect.x, e.rect.y, r.w, r.h, true);
    return e;
  }

  // Which quads a node has, to see when its draw order entry changes.
  function kinds(st: DrawState): number {
    let k = (st.shadow >= 0 ? 1 : 0) + (st.fill >= 0 ? 2 : 0) + (st.image >= 0 ? 4 : 0);
    for (let i = 0; i < st.text.length; i++) k = k * 2 + (st.text[i]! >= 0 ? 1 : 0);
    return k + st.text.length * 1e6;
  }

  function emptyText(st: DrawState, i: number, x: number, y: number): void {
    const slot = st.text[i]!;
    if (slot < 0) return;
    writeQuad(slot, -1, x, y, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, false, 0);
    slotEntry[slot] = null;
  }

  // Rewrites a node's quads from its world transform and look.
  function writeNode(node: Node): void {
    const st = state(node);
    written++;
    const r = ratio;
    const s = node.ws * r;
    const x = node.wx * r;
    const y = node.wy * r;
    const w = node._w * s;
    const h = node._h * s;
    const a = node.wa;
    const before = kinds(st);
    // Quads are written in their layer's space; the screen position adds the layer's offset.
    const L = st.layer ? st.layer.layerIndex : 0;
    quadLayer = L;
    const ax = x + offsets[L * 2]!;
    const ay = y + offsets[L * 2 + 1]!;

    // In view (with the preload margin for images)? A layer's quads are not culled (it moves
    // without them being visited), but what they load waits until they come near.
    const clip = L > 0 ? screen : st.clip || screen;
    let ext = 0;
    const sh = node._shadow;
    if (sh)
      ext =
        ((sh.blur === undefined ? 16 : sh.blur) +
          (sh.spread || 0) +
          Math.max(Math.abs(sh.x || 0), Math.abs(sh.y || 0))) *
        s;
    // A new node of a layer, off the screen (an item a virtual list makes ahead of a scroll), in
    // the first frame after a rest: its first write waits for the next frame, which is drawn
    // before the layer can bring it in. The frame of a key press then shows the focus without
    // that node's text and a new draw order. While things move (a held key) it is written at once:
    // the next frame is the next move's, and waiting would only stack the work there.
    if (
      L > 0 &&
      fromRest &&
      frame > 1 &&
      !st.waited &&
      st.shadow < 0 &&
      st.fill < 0 &&
      st.image < 0 &&
      !st.text.length &&
      !(ax + w + ext > 0 && ax - ext < canvas.width && ay + h + ext > 0 && ay - ext < canvas.height)
    ) {
      st.waited = true;
      writeLater.add(node);
      written--;
      return;
    }
    const inView =
      ax + w + ext > clip.x && ax - ext < clip.x + clip.w && ay + h + ext > clip.y && ay - ext < clip.y + clip.h;
    const drawn = L > 0 || inView;
    if (drawn !== st.inView) {
      st.inView = drawn;
      displayDirty = true;
    }
    // A node the draw order leaves out is never near: what it would load is not drawn, so it would be
    // evicted first and asked for again at once, in a loop for as long as the GPU is full (a page
    // kept hidden behind the one shown). It loads once it shows (`update` writes it again then).
    // With `loadAll` it loads all the same (an offline render, whose atlas must follow the tree).
    const near =
      (loadAll || !st.hid) &&
      ax + w + preload > 0 &&
      ax - preload < canvas.width &&
      ay + h + preload > 0 &&
      ay - preload < canvas.height;
    let waits = false;

    // Shadow.
    if (sh && node._shadowColor & 0xff) {
      if (st.shadow < 0) st.shadow = alloc();
      const blur = (sh.blur === undefined ? 16 : sh.blur) * s;
      const spread = (sh.spread || 0) * s;
      const c = packColor(node._shadowColor, a);
      writeQuad(
        st.shadow,
        PROGRAM_SHADOW,
        x + (sh.x || 0) * s - spread,
        y + (sh.y || 0) * s - spread,
        w + 2 * spread,
        h + 2 * spread,
        blur,
        0,
        0,
        0,
        0,
        node._radius * s + spread,
        0,
        blur,
        c,
        c,
        false,
        0,
      );
    } else if (st.shadow >= 0) {
      // Kept as an empty quad (no pixels): a focus look that comes and goes does not rebuild
      // the draw order. Freed with the node.
      writeQuad(st.shadow, -1, x, y, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, false, 0);
    }

    // Image (looked up first: the border goes on the top quad).
    const tex = st.texture || node._texture;
    let entry: Entry<WebGLTexture> | null = tex ? tex._entry(node) : null;
    let gave = false;
    let variant = false;
    const fit = fitOf(node._fit);
    if (!node._texture && node._src !== null && w > 0 && h > 0) {
      const [key, dw, dh] = imageKeyFor(node._src, node._w, node._h, fit);
      if (key !== st.imageKey) {
        unuse(imageUsers, st.imageKey, node);
        st.imageKey = key;
        st.imageEntry = null;
        use(imageUsers, key, node);
      }
      entry = images.get(key) || null;
      // Its bands still on their way: drawn once the last is in.
      if (entry && entry.loading) entry = null;
      // Short of GPU memory, a layer's quad far off the screen gives its picture up.
      if (entry && L > 0 && !near && tight()) {
        givenUp.push(entry);
        gave = true;
        entry = null;
      }
      st.imageEntry = entry;
      if (!entry && near) requestImage(key, node._src, dw, dh, fit);
      // Its load or error event, once per src (sent after the frame).
      if (st.event !== node._src) {
        const p = entry ? undefined : pending.get(key);
        const failed = p ? p.failed : null;
        if (entry || failed) {
          st.event = node._src;
          if (entry ? node.onLoad : node.onError) events.push(node, entry || failed!);
        }
      }
      if (!entry && !near) waits = true;
      // Drawn bigger than its image: the image at the drawn size once the size settles (drawn
      // 1:1, so as sharp as at scale 1); until then this one, scaled. Not past the GPU's largest texture.
      const vw = Math.round(w);
      const vh = Math.round(h);
      // Nor when this one has the pixels already: an engine that cannot resize as it decodes (Chrome 53) gives
      // the file's own size whatever is asked for, and would only upload the same picture again.
      const enough = entry && (entry.rect.w >= vw ? fit === 1 || entry.rect.h >= vh : fit === 1 && entry.rect.h >= vh);
      const want =
        resizeImages && inView && !st.hid && !enough && (vw > dw || vh > dh) && vw <= maxTexture && vh <= maxTexture
          ? imageKeyFor(node._src, vw, vh, fit, 1)[0]
          : null;
      if (want !== st.variantKey) dropVariant(st, node);
      st.wantKey = want;
      if (want !== null) {
        st.wantSrc = node._src;
        st.wantW = vw;
        st.wantH = vh;
        const got = images.get(want);
        const v = got && !got.loading ? got : undefined;
        if (v && st.variantKey === null) {
          st.variantKey = want;
          use(variantUsers, want, node);
        }
        if (v) {
          entry = v;
          // Texel on pixel only when it came at the drawn size (contain keeps the picture's shape: on its
          // longer side). A file smaller than that is decoded at its own pixels (never larger), and one
          // the engine cannot resize (Chrome 53) comes larger: both are fitted to the box as any image.
          // Drawn 1:1, the first would show small in the middle of the box, the second past its edges.
          const ow = v.rect.w - vw;
          const oh = v.rect.h - vh;
          variant = !sub && Math.abs(Math.max(ow, oh)) <= 1 && (fit === 1 || Math.min(ow, oh) >= -1);
        } else if (st.variantKey === null) {
          st.writtenPass = pass;
          settling.add(node);
        }
      }
    } else if (st.imageKey !== null) {
      unuse(imageUsers, st.imageKey, node);
      st.imageKey = null;
      st.imageEntry = null;
      dropVariant(st, node);
      st.wantKey = null;
    }
    if (node._src === null) st.event = null;
    const isText = node._text !== null;
    // A contained image does not cover the box: the border goes on the fill.
    const borderOnImage = entry !== null && fit !== 1;

    // Fill and border. An opaque image that covers the box hides the fill under it (same box,
    // same corners): it is not drawn, which saves filling those pixels twice.
    const fillAlpha =
      borderOnImage && entry!.opaque && a >= 1 ? 0 : node._color & 0xff || (node._gradient ? node._colorEnd & 0xff : 0);
    if (!isText && (fillAlpha || (node._borderWidth && !borderOnImage))) {
      if (st.fill < 0) st.fill = alloc();
      const c0 = packColor(node._color, a);
      const c1 = node._gradient ? packColor(node._colorEnd, a) : c0;
      const bw = borderOnImage ? 0 : node._borderWidth * s;
      writeQuad(
        st.fill,
        node._radius || bw ? PROGRAM_SHAPE : PROGRAM_FILL,
        x,
        y,
        w,
        h,
        0,
        0,
        0,
        0,
        0,
        node._radius * s,
        bw,
        0,
        c0,
        c1,
        node._gradient === 2,
        packColor(node._borderColor, a),
      );
    } else if (st.fill >= 0) {
      // Kept as an empty quad (no pixels): a focus look that comes and goes does not rebuild
      // the draw order. Freed with the node.
      writeQuad(st.fill, -1, x, y, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, false, 0);
    }

    if (entry) {
      if (st.image < 0) st.image = alloc();
      const p = entry.page;
      const rc = entry.rect;
      const tint = packColor(0xffffffff, a);
      // The first and last pixel centres sample the first and last texel centres: drawn at its
      // own size (images are resized to it) the image maps 1:1, texel on pixel, with no bilinear
      // blur; drawn bigger (a focused card) it never reads the atlas padding around it.
      // The image at the drawn size goes on whole pixels (it moves by less than half a pixel), so
      // each texel lands on one pixel. `contain` draws the image's own shape in the middle of the
      // box; `cover` samples the middle of the image that has the box's shape (`gx`..`gx + gw`
      // texels across). A resized image already has that shape: both are then the whole texture.
      let iw = w;
      let ih = h;
      let gw = rc.w;
      let gh = rc.h;
      if (variant) {
        iw = gw;
        ih = gh;
      } else if (fit === 1) {
        const k = Math.min(w / gw, h / gh);
        iw = gw * k;
        ih = gh * k;
      } else if (fit === 2) {
        const k = Math.max(w / gw, h / gh);
        gw = w / k;
        gh = h / k;
      }
      let ix = x + (w - iw) / 2;
      let iy = y + (h - ih) / 2;
      if (variant) {
        ix = Math.round(ix);
        iy = Math.round(iy);
      }
      const kx = iw > 1 ? (gw - 1) / (iw - 1) : 0;
      const ky = ih > 1 ? (gh - 1) / (ih - 1) : 0;
      const u0 = rc.x + (rc.w - gw) / 2 + 0.5 - 0.5 * kx;
      const v0 = rc.y + (rc.h - gh) / 2 + 0.5 - 0.5 * ky;
      const ib = borderOnImage ? node._borderWidth : 0;
      writeQuad(
        st.image,
        node._radius || ib ? PROGRAM_SHAPE_IMAGE : PROGRAM_IMAGE,
        ix,
        iy,
        iw,
        ih,
        0,
        u0 / p.width,
        v0 / p.height,
        (u0 + iw * kx) / p.width,
        (v0 + ih * ky) / p.height,
        node._radius * s,
        ib * s,
        0,
        tint,
        tint,
        false,
        packColor(node._borderColor, a),
      );
      setEntry(st.image, p, entry);
    } else if (st.image >= 0) {
      // Kept as an empty quad while its next image loads (a card a rail reuses): the image that
      // comes, on the same atlas page, is drawn without a new draw order. Freed with the node.
      writeQuad(st.image, -1, x, y, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, false, 0);
      // Its entry is no longer held by the draw order once that is built again.
      if (gave && ordered[st.image]) displayDirty = true;
      slotEntry[st.image] = null;
    }

    // Text lines.
    const t = isText ? node.textLayout : undefined;
    const lines = t ? t.lines : [];
    let keys = st.textKeys;
    // A new layout comes with new text or font (another ratio clears `keysFor`): only then new keys.
    if (t !== st.keysFor) {
      keys = [];
      for (let i = 0; i < lines.length; i++)
        keys.push(t!.font + "|" + node._fontSize * r + "|" + t!.lineHeight + "|" + lines[i]!.text);
      for (const k of st.textKeys) if (keys.indexOf(k) < 0) unuse(textUsers, k, node);
      for (const k of keys) use(textUsers, k, node);
      st.textKeys = keys;
      st.keysFor = t;
    }
    // Lines it no longer has, or not drawn yet, keep their quads, empty, as an image does.
    while (st.text.length < lines.length) st.text.push(-1);
    for (let i = lines.length; i < st.text.length; i++) emptyText(st, i, x, y);
    const color = node._color & 0xff ? node._color : 0xffffffff;
    const tc = packColor(color, a);
    st.textEntries.length = lines.length;
    let ready = true;
    for (let i = 0; i < lines.length; i++) {
      let e =
        (inView && (loadAll || !st.hid)) || near
          ? textEntry(node, keys[i]!, lines[i]!.text, t!, inView)
          : texts.get(keys[i]!) || null;
      // Short of GPU memory, a layer's line far off the screen gives its place up, as a picture does.
      if (e && L > 0 && !near && tight()) {
        givenUp.push(e);
        if (st.text[i]! >= 0 && ordered[st.text[i]!]) displayDirty = true;
        e = null;
      }
      st.textEntries[i] = e;
      if (!e) ready = false;
      if (!e && !((inView && (loadAll || !st.hid)) || near)) waits = true;
    }
    // In a text group, its lines show only with those of every other text node of the group.
    let group: Node | null = lines.length ? node : null;
    while (group && !group.textGroup) group = group.parent;
    const held = !!group && !(ready && linesIn(group, node));
    st.held = held;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const e = held ? null : st.textEntries[i]!;
      if (!e) {
        // Asked for and not drawn yet: its bar, if the app wants one (`/text-skeleton`).
        if (owner.textBar && line.width && near && a > 0) {
          if (st.text[i]! < 0) st.text[i] = alloc();
          owner.textBar(
            writeQuad,
            node,
            st.text[i]!,
            x + line.x * s,
            y + line.y * s,
            line.width * s,
            t!.lineHeight * s,
            s,
            a,
          );
          slotEntry[st.text[i]!] = null;
        } else emptyText(st, i, x, y);
        continue;
      }
      if (st.text[i]! < 0) st.text[i] = alloc();
      const p = e.page;
      const rc = e.rect;
      const k = node.ws;
      let lx = x + line.x * s - k;
      let ly = y + line.y * s - (e.top || 0) * k;
      if (k === 1) {
        lx = px.round(lx);
        ly = px.round(ly);
      }
      writeQuad(
        st.text[i]!,
        PROGRAM_TEXT,
        lx,
        ly,
        rc.w * k,
        rc.h * k,
        0,
        rc.x / p.width,
        rc.y / p.height,
        (rc.x + rc.w) / p.width,
        (rc.y + rc.h) / p.height,
        0,
        0,
        0,
        tc,
        tc,
        false,
        0,
      );
      setEntry(st.text[i]!, p, e);
    }
    // At alpha 0 its quads stay, empty: a leaf that hides and shows again (a focus mask as the focus
    // leaves its list) keeps its place in the draw order.
    if (a <= 0) {
      for (const slot of [st.shadow, st.fill, st.image, ...st.text])
        if (slot >= 0) writeQuad(slot, -1, x, y, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, false, 0);
    }
    const after = kinds(st);
    if (after !== before) displayDirty = true;
    if (L > 0 && waits) needy.add(node);
    else needy.delete(node);
    // The group changed with this node (held or shown): the others follow in this frame, so the
    // lines come and go together. Each is written at most twice a frame (a group only gets ready).
    if (group) follow(group, node, held);
  }

  // Whether every text node under `n` but `node` has its lines on the atlas (a hidden one draws
  // nothing, and does not count).
  function linesIn(n: Node, node: Node): boolean {
    const o = n.draw as DrawState | undefined;
    const t = n.textLayout;
    if (n !== node && n._text !== null && !(o && o.hid) && !(t && !t.lines.length)) {
      if (!o || !t || o.keysFor !== t) return false;
      for (let k = 0; k < o.textKeys.length; k++) if (!texts.get(o.textKeys[k]!)) return false;
    }
    for (let i = 0; i < n.children.length; i++) if (!linesIn(n.children[i]!, node)) return false;
    return true;
  }

  // The text nodes under `n` held otherwise than `held` are written again.
  function follow(n: Node, node: Node, held: boolean): void {
    const o = n.draw as DrawState | undefined;
    if (n !== node && n._text !== null && o && !o.hid && o.held !== held) writeNode(n);
    for (let i = 0; i < n.children.length; i++) follow(n.children[i]!, node, held);
  }

  // A quad's texture. A quad of the draw order that takes another page goes to another batch: the
  // order is built again. One that takes another entry on the same page (a reused card's new image
  // or text) keeps its batch, and the entry is kept from eviction like those the last build listed.
  function setEntry(slot: number, page: Page<WebGLTexture>, e: Entry<WebGLTexture>): void {
    if (ordered[slot]) {
      if (slotPage[slot] !== page) displayDirty = true;
      if (!e.inList) {
        e.inList = true;
        e.used = frame;
        listEntries.push(e);
      }
    }
    slotPage[slot] = page;
    slotEntry[slot] = e;
  }

  // Moves one quad by dx, dy (positions only).
  function shiftSlot(slot: number, dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    const b = slot * 4;
    if (damageOn) addDamage(bounds[b]!, bounds[b + 1]!, bounds[b + 2]!, bounds[b + 3]!);
    if (ordered[slot]) see(slot, slotLayer[slot]!);
    let o = slot * QUAD_FLOATS;
    for (let v = 0; v < 4; v++, o += VERTEX_FLOATS) {
      data[o] = data[o]! + dx;
      data[o + 1] = data[o + 1]! + dy;
    }
    bounds[b] = bounds[b]! + dx;
    bounds[b + 1] = bounds[b + 1]! + dy;
    see(slot, slotLayer[slot]!);
    outgrown(slot);
    if (damageOn) addDamage(bounds[b]!, bounds[b + 1]!, bounds[b + 2]!, bounds[b + 3]!);
    dirtySlots.push(slot);
  }

  // The fast path of a node that only moved: its quads keep their size, look and texture, so
  // only their positions change. Returns false when the node needs a full write (a texture to
  // ask for now that it comes near the screen, or shows again: a page shown where it was hidden moves
  // by nothing, and what it lost meanwhile is asked for here).
  function shiftNode(node: Node, dx: number, dy: number): boolean {
    const st = node.draw as DrawState | undefined;
    if (!st) return false;
    const r = ratio;
    const s = node.ws * r;
    const x = node.wx * r;
    const y = node.wy * r;
    const w = node._w * s;
    const h = node._h * s;
    const L = st.layer ? st.layer.layerIndex : 0;
    quadLayer = L;
    const ax = x + offsets[L * 2]!;
    const ay = y + offsets[L * 2 + 1]!;
    const near =
      (loadAll || !st.hid) &&
      ax + w + preload > 0 &&
      ax - preload < canvas.width &&
      ay + h + preload > 0 &&
      ay - preload < canvas.height;
    if (near && st.imageKey !== null && !st.imageEntry) return false;
    const t = node._text !== null ? node.textLayout : undefined;
    const lines = t ? t.lines : null;
    if (lines && near) for (let i = 0; i < lines.length; i++) if (!st.textEntries[i]) return false;
    // Its layer took an index late, or another one: a shift keeps each quad's layer, so it is written.
    const q = st.fill >= 0 ? st.fill : st.image >= 0 ? st.image : st.shadow >= 0 ? st.shadow : st.text[0]!;
    if (q >= 0 && slotLayer[q] !== L) return false;
    if (dx === 0 && dy === 0) return true;
    written++;
    if (L === 0) {
      const clip = st.clip || screen;
      let ext = 0;
      const sh = node._shadow;
      if (sh)
        ext =
          ((sh.blur === undefined ? 16 : sh.blur) +
            (sh.spread || 0) +
            Math.max(Math.abs(sh.x || 0), Math.abs(sh.y || 0))) *
          s;
      const inView =
        x + w + ext > clip.x && x - ext < clip.x + clip.w && y + h + ext > clip.y && y - ext < clip.y + clip.h;
      if (inView !== st.inView) {
        st.inView = inView;
        displayDirty = true;
      }
    }
    if (st.shadow >= 0) shiftSlot(st.shadow, dx, dy);
    if (st.fill >= 0) shiftSlot(st.fill, dx, dy);
    if (st.image >= 0) shiftSlot(st.image, dx, dy);
    if (lines) {
      // Text snaps to whole pixels at scale 1, so its place is worked out again.
      const k = node.ws;
      for (let i = 0; i < st.text.length && i < lines.length; i++) {
        const slot = st.text[i]!;
        if (slot < 0) continue;
        const line = lines[i]!;
        const e = slotEntry[slot];
        let lx = x + line.x * s - k;
        let ly = y + line.y * s - ((e && e.top) || 0) * k;
        if (k === 1) {
          lx = Math.round(lx);
          ly = Math.round(ly);
        }
        shiftSlot(slot, lx - bounds[slot * 4]!, ly - bounds[slot * 4 + 1]!);
      }
    }
    return true;
  }

  // A node of a layer that waits for a texture: written again once it is near the screen.
  function nearNow(node: Node): void {
    const st = node.draw as DrawState;
    const L = st.layer ? st.layer.layerIndex : 0;
    const x = node.wx * ratio + offsets[L * 2]!;
    const y = node.wy * ratio + offsets[L * 2 + 1]!;
    const w = node._w * node.ws * ratio;
    const h = node._h * node.ws * ratio;
    if (x + w + preload > 0 && x - preload < canvas.width && y + h + preload > 0 && y - preload < canvas.height)
      writeNode(node);
  }

  // Lets go of the node's image at its drawn size; freed when no other node draws it.
  function dropVariant(st: DrawState, node: Node): void {
    const key = st.variantKey;
    if (key === null) return;
    st.variantKey = null;
    unuse(variantUsers, key, node);
    if (variantUsers.has(key) || imageUsers.has(key)) return;
    const e = images.get(key);
    if (e) images.evict(e);
  }

  // Nodes drawn bigger than their image that were not written in the last frame: their size has
  // settled, so they ask for their image at that size.
  function settle(): void {
    settling.forEach((n) => {
      const st = n.draw as DrawState | undefined;
      if (st && st.writtenPass === pass) return;
      settling.delete(n);
      if (!st || st.wantKey === null || st.variantKey !== null) return;
      st.variantKey = st.wantKey;
      use(variantUsers, st.wantKey, n);
      requestImage(st.wantKey, st.wantSrc, st.wantW, st.wantH, fitOf(n._fit), true);
    });
  }

  function freeNode(node: Node): void {
    const st = node.draw as DrawState | undefined;
    if (!st) return;
    dropVariant(st, node);
    settling.delete(node);
    release(st.shadow);
    release(st.fill);
    release(st.image);
    for (const s of st.text) release(s);
    unuse(imageUsers, st.imageKey, node);
    for (const k of st.textKeys) unuse(textUsers, k, node);
    writeLater.delete(node);
    noRoomText.delete(node);
    needy.delete(node);
    if (node.layerIndex > 0) releaseLayer(node);
    node.draw = undefined;
  }

  // Walks the dirty parts of the tree: world transforms, alpha, quads. `layer` is the layer the
  // node is in; `full` rewrites everything (the first frame, a restored context).
  // `hid`: a parent is left out of the draw order (`collect`'s rule).
  function update(
    node: Node,
    parent: Node | null,
    force: boolean,
    layer: Node | null,
    full: boolean,
    hid: boolean,
  ): void {
    const f = node.flags;
    node.flags = 0;
    const st = state(node);
    // Left out of the draw order from now on, or back in it: written again with its whole subtree,
    // layers included, so what shows asks for its pictures and text lines.
    const out = hid || node._hidden || (node._alpha <= 0 && node.children.length > 0);
    const turned = st.hid !== out;
    if (turned) {
      st.hid = out;
      force = true;
    }
    if (st.layer !== layer) {
      st.layer = layer;
      force = true;
    }
    // Becomes, or stops being, a layer: its children move to the other space.
    let relayer = false;
    if (node._layer !== node.layerIndex > 0) {
      if (node._layer) assignLayer(node);
      else releaseLayer(node);
      relayer = node._layer === node.layerIndex > 0;
      if (relayer) displayDirty = true;
    }
    const moved = force || full || (f & (DIRTY_TRANSFORM | DIRTY_ALPHA)) !== 0;
    const ows = node.ws;
    const owa = node.wa;
    const owx = node.wx;
    const owy = node.wy;
    if (moved) {
      if (parent) {
        const ps = parent.ws;
        const sc = node._scale;
        // Children of a layer are placed in its space, which starts at the layer's origin.
        const inner = parent.layerIndex > 0;
        node.ws = ps * sc;
        node.wx = (inner ? 0 : parent.wx) + ps * (node._x + node._lx + node._w * (1 - sc) * node._pivotX);
        node.wy = (inner ? 0 : parent.wy) + ps * (node._y + node._ly + node._h * (1 - sc) * node._pivotY);
        node.wa = parent.wa * node._alpha;
      } else {
        node.ws = node._scale;
        node.wx = node._x;
        node.wy = node._y;
        node.wa = node._alpha;
      }
    }
    if (node._clip && (moved || f & DIRTY_SIZE)) {
      // A clip in a layer is a live scissor; one on the screen culls what it holds again.
      if (layer && layer.layerIndex > 0) clipsMoved = true;
      else displayDirty = true;
    }
    const isLayer = node.layerIndex > 0;
    if (isLayer && (moved || relayer)) {
      layerOrigin(node, frame);
      layersMoved = true;
    }
    if (f & DIRTY_TEXT) node.measure();
    if (node.onLayout && f & (DIRTY_TRANSFORM | DIRTY_SIZE)) laidOut.push(node);
    if (f & (DIRTY_VISUAL | DIRTY_TEXT)) writeNode(node);
    else if (moved) {
      // Only moved (same scale and alpha): shift the quads instead of writing them again. With
      // `subpixel` they are written: shifts add up, and a frame must not depend on the ones before.
      if (
        sub ||
        node.ws !== ows ||
        node.wa !== owa ||
        !shiftNode(node, (node.wx - owx) * ratio, (node.wy - owy) * ratio)
      )
        writeNode(node);
    }
    // A layer that only moved leaves its children as they are: the GPU moves them.
    const childForce =
      (isLayer ? relayer || (moved && (node.ws !== ows || node.wa !== owa)) : moved || relayer) || turned;
    if (childForce || full || f & DIRTY_CHILD) {
      const inner = isLayer ? node : layer;
      // Indexed loops in the walks of every frame: an old engine (Chromium 53 on a TV) runs `for...of` far slower.
      const children = node.children;
      for (let i = 0; i < children.length; i++) update(children[i]!, node, childForce, inner, full, out);
    }
  }

  const screen: Scissor = { x: 0, y: 0, w: canvas.width, h: canvas.height };

  // The draw order: quads of the visible nodes, parents before children, and the batches.
  let order: number[] = [];
  // Slots the indices reach, whether `collect` left one out for it, and whether `onError` was told.
  let slotLimit = Infinity;
  let cut = false;
  let cutSaid = false;
  let orderClip: (Scissor | null)[] = [];
  function collect(node: Node, clip: Scissor | null): void {
    // A node at alpha 0 is left out with what it holds; a leaf keeps its (empty) quads in the order.
    if (node._hidden || (node._alpha <= 0 && node.children.length)) return;
    const st = node.draw as DrawState | undefined;
    const inLayer = !!st && !!st.layer && st.layer.layerIndex > 0;
    if (st) {
      if (st.clip !== clip) {
        st.clip = clip;
        // In view against the new clip (a layer's quads are not culled).
        if (!inLayer) {
          const c = clip || screen;
          st.inView = slotIn(st.shadow, c) || slotIn(st.fill, c) || slotIn(st.image, c);
          for (let i = 0; !st.inView && i < st.text.length; i++) st.inView = slotIn(st.text[i]!, c);
        }
      }
      if (st.inView) {
        if (st.shadow >= 0) push(st.shadow, clip);
        if (st.fill >= 0) push(st.fill, clip);
        if (st.image >= 0) push(st.image, clip);
        for (let i = 0; i < st.text.length; i++) if (st.text[i]! >= 0) push(st.text[i]!, clip);
      }
    }
    if (node._clip) {
      const layer = inLayer ? st!.layer : null;
      const rect = clipRect(node, layer, clip);
      if (layer) {
        const live = rect as LiveClip;
        live.node = node;
        live.parent = clip;
        liveClips.push(live);
      }
      clip = rect;
    }
    const children = node.children;
    for (let i = 0; i < children.length; i++) collect(children[i]!, clip);
  }
  // A clip node's scissor on the screen, cut to the clip around it; in a layer, the layer's offset
  // is added.
  function clipRect(node: Node, layer: Node | null, parent: Scissor | null): Scissor {
    const r = ratio * node.ws;
    const box = {
      x: px.floor(node.wx * ratio + (layer ? layer.ox * ratio : 0)),
      y: px.floor(node.wy * ratio + (layer ? layer.oy * ratio : 0)),
      w: px.ceil(node._w * r),
      h: px.ceil(node._h * r),
    };
    return parent ? intersect(parent, box) : box;
  }
  function slotIn(slot: number, c: Scissor): boolean {
    if (slot < 0) return false;
    const o = slot * 4;
    return (
      bounds[o]! + bounds[o + 2]! > c.x &&
      bounds[o]! < c.x + c.w &&
      bounds[o + 1]! + bounds[o + 3]! > c.y &&
      bounds[o + 1]! < c.y + c.h
    );
  }
  function push(slot: number, clip: Scissor | null): void {
    if (slot >= slotLimit) {
      cut = true;
      return;
    }
    order.push(slot);
    orderClip.push(clip);
  }

  const LOOKBACK = 32;
  // A live clip (in a layer) is only the same as itself: its rect changes without a new order.
  const sameClip = (a: Scissor | null, b: Scissor | null) =>
    a === b ||
    (!!a &&
      !!b &&
      !(a as LiveClip).node &&
      !(b as LiveClip).node &&
      a.x === b.x &&
      a.y === b.y &&
      a.w === b.w &&
      a.h === b.h);

  // The scissors of the clips in layers, where their layers and nodes are now, without building
  // the draw order again (the batches hold the same objects). Only after a rebuild in an earlier
  // frame: every node of `liveClips` is still in the tree, in a layer.
  function moveClips(): void {
    let changed = false;
    for (const c of liveClips) {
      const b = clipRect(c.node, (c.node.draw as DrawState).layer, c.parent);
      if (b.x !== c.x || b.y !== c.y || b.w !== c.w || b.h !== c.h) {
        Object.assign(c, b);
        changed = true;
      }
    }
    if (changed) {
      shown = true;
      if (damageOn) addDamage(0, 0, canvas.width, canvas.height);
    }
  }

  // Whether a quad (x0, y0, x1, y1 in its layer) may overlap a quad of batch `b`.
  function overlaps(b: Batch, layer: number, x0: number, y0: number, x1: number, y1: number): boolean {
    if (b.layer !== layer) return true;
    const box = b.box;
    if (x1 <= box[0]! || x0 >= box[2]! || y1 <= box[1]! || y0 >= box[3]!) return false;
    const slots = b.slots;
    for (let i = 0; i < slots.length; i++) {
      const o = slots[i]! * 4;
      if (
        x1 > bounds[o]! &&
        x0 < bounds[o]! + bounds[o + 2]! &&
        y1 > bounds[o + 1]! &&
        y0 < bounds[o + 1]! + bounds[o + 3]!
      )
        return true;
    }
    return false;
  }

  // Nodes taken out of the tree since the last frame (`moved`), each followed by the parent it left.
  const movedNodes: Node[] = [];

  function inTree(node: Node): boolean {
    for (let p: Node | null = node; p; p = p.parent) if (p === root) return true;
    return false;
  }

  // The nearest clip and layer around `node` (itself included), or null when it is not drawn (hidden,
  // at alpha 0, out of the tree).
  function contextOf(node: Node): [Node | null, Node | null] | null {
    let clip: Node | null = null;
    let layer: Node | null = null;
    let p: Node | null = node;
    for (; p; p = p.parent) {
      if (p._hidden || p._alpha <= 0) return null;
      if (!clip && p._clip) clip = p;
      if (!layer && p.layerIndex > 0) layer = p;
      if (p === root) return [clip, layer];
    }
    return null;
  }

  // The last quad of the order drawn before `node` in the tree (from the subtrees before it, then its
  // parents' own quads), or -1.
  function orderBefore(node: Node): number {
    const last = (n: Node): number => {
      for (let i = n.children.length - 1; i >= 0; i--) {
        const at = last(n.children[i]!);
        if (at >= 0) return at;
      }
      return own(n);
    };
    const own = (n: Node): number => {
      const st = n.draw as DrawState | undefined;
      let at = -1;
      if (st)
        for (const s of [st.shadow, st.fill, st.image, ...st.text])
          if (s >= 0 && ordered[s]) at = Math.max(at, orderIndex[s]!);
      return at;
    };
    for (let n: Node = node; n.parent; n = n.parent) {
      const siblings = n.parent.children;
      for (let i = siblings.indexOf(n) - 1; i >= 0; i--) {
        const at = last(siblings[i]!);
        if (at >= 0) return at;
      }
      const at = own(n.parent);
      if (at >= 0) return at;
    }
    return -1;
  }

  // Whether the draw order still holds after the moves: each moved node went between parents
  // under the same clip and layer, and none of its quads overlaps a quad of that layer drawn between
  // where it was and where it goes (quads drawn before or after both keep their order to it). Its
  // quads were written this frame.
  function movesKeepOrder(): boolean {
    const mine = new Set<number>();
    const slotsOf = (n: Node): boolean => {
      const st = n.draw as DrawState | undefined;
      if (st) {
        for (const s of [st.shadow, st.fill, st.image, ...st.text]) {
          if (s < 0) continue;
          if (!ordered[s]) return false;
          mine.add(s);
        }
      }
      for (const c of n.children) if (!slotsOf(c)) return false;
      return true;
    };
    for (let i = 0; i < movedNodes.length; i += 2) {
      const node = movedNodes[i]!;
      if (node.owner !== owner) continue;
      const was = contextOf(movedNodes[i + 1]!);
      const now = node.parent && contextOf(node.parent);
      if (!was || !now || was[0] !== now[0] || was[1] !== now[1]) return false;
      mine.clear();
      if (!slotsOf(node)) return false;
      if (!mine.size) continue;
      let lo = Infinity;
      let hi = -Infinity;
      for (const s of mine) {
        lo = Math.min(lo, orderIndex[s]!);
        hi = Math.max(hi, orderIndex[s]!);
      }
      const to = orderBefore(node) + 0.5;
      lo = Math.min(lo, to);
      hi = Math.max(hi, to);
      const layer = now[1] ? now[1].layerIndex : 0;
      for (let k = 0; k < batchCount; k++) {
        const b = batches[k]!;
        if (b.layer !== layer) continue;
        for (const t of b.slots) {
          if (mine.has(t) || orderIndex[t]! < lo || orderIndex[t]! > hi) continue;
          const o = t * 4;
          if (bounds[o + 2]! <= 0 || bounds[o + 3]! <= 0) continue;
          for (const s of mine) {
            const q = s * 4;
            if (
              bounds[q]! < bounds[o]! + bounds[o + 2]! &&
              bounds[o]! < bounds[q]! + bounds[q + 2]! &&
              bounds[q + 1]! < bounds[o + 1]! + bounds[o + 3]! &&
              bounds[o + 1]! < bounds[q + 1]! + bounds[q + 3]!
            )
              return false;
          }
        }
      }
    }
    return true;
  }

  function rebuild(): void {
    order = [];
    orderClip = [];
    liveClips = [];
    // 16-bit indices reach the first 16384 quads: without OES_element_index_uint, the quads past them are
    // not drawn (said once to `onError`), rather than no frame at all.
    slotLimit = gl.uintIndices ? Infinity : 16384;
    cut = false;
    collect(root, null);
    if (cut && !cutSaid) {
      cutSaid = true;
      report(new Error("More than 16384 quads need OES_element_index_uint: the quads past them are not drawn."));
    }
    const n = order.length;
    const need = n * 6;
    const uint = used * 4 > 65535 && gl.uintIndices;
    if (indices.length < need || (uint && !(indices instanceof Uint32Array))) {
      const size = Math.max(need, indices.length * 2);
      indices = uint ? new Uint32Array(size) : new Uint16Array(size);
    }
    for (const e of listEntries) {
      e.inList = false;
      e.used = frame;
    }
    listEntries = [];
    // Batches: a quad joins the latest batch of the same program, texture and clip unless a
    // batch after that one overlaps it (then the order would show), so quads of a kind that do
    // not overlap (the cards of a rail, their titles) are drawn by one call whatever their order.
    // Quads of different layers may come to overlap when a layer moves: they never pass each
    // other.
    batchCount = 0;
    ordered.fill(0);
    for (let i = 0; i < n; i++) {
      const slot = order[i]!;
      let page = slotPage[slot];
      // Its texture deleted (the last picture of a quad that waits for its next one): none.
      if (page && page.deleted) page = slotPage[slot] = null;
      const clip = orderClip[i]!;
      const e = slotEntry[slot];
      if (e) {
        e.inList = true;
        e.used = frame;
        listEntries.push(e);
      }
      const program = slotProgram[slot]!;
      const tex = TEXTURED[program] && page ? page.texture : null;
      const layer = slotLayer[slot]!;
      const o = slot * 4;
      const x0 = bounds[o]!;
      const y0 = bounds[o + 1]!;
      const x1 = x0 + bounds[o + 2]!;
      const y1 = y0 + bounds[o + 3]!;
      ordered[slot] = 1;
      orderIndex[slot] = i;
      slotBatch[slot] = -1;
      orderBounds[o] = x0;
      orderBounds[o + 1] = y0;
      orderBounds[o + 2] = x1 - x0;
      orderBounds[o + 3] = y1 - y0;
      // An empty quad draws nothing, but takes its place in a batch of its kind like any other: a look
      // that comes back (a fill or a ring that was cleared, a leaf at alpha 0 shown again) is drawn
      // without building the order again.
      let target: Batch | undefined;
      for (let k = batchCount - 1; k >= 0 && k >= batchCount - LOOKBACK; k--) {
        const b = batches[k]!;
        if (b.program === program && b.texture === tex && sameClip(b.scissor, clip) && b.layer === layer) {
          target = b;
          break;
        }
        if (overlaps(b, layer, x0, y0, x1, y1)) break;
      }
      if (!target) {
        if (batchCount === batches.length)
          batches.push({
            start: 0,
            count: 0,
            program: 0,
            texture: null,
            scissor: null,
            layer: 0,
            slots: [],
            box: [0, 0, 0, 0],
          });
        target = batches[batchCount++]!;
        target.program = program;
        target.texture = tex;
        target.scissor = clip;
        target.layer = layer;
        target.slots.length = 0;
        target.box[0] = x0;
        target.box[1] = y0;
        target.box[2] = x1;
        target.box[3] = y1;
      }
      target.slots.push(slot);
      cover(target.box, x0, y0, x1, y1);
    }
    let at = 0;
    // What the screen shows of the order: when only quads off the screen came or went, the
    // frame is not drawn again.
    let hash = batchCount;
    for (let k = 0; k < batchCount; k++) {
      const b = batches[k]!;
      b.start = at;
      const c = b.scissor;
      if (c) hash = (hash * 31 + c.x * 7 + c.y * 5 + c.w * 3 + c.h) | 0;
      const slots = b.slots;
      for (let j = 0; j < slots.length; j++) {
        const slot = slots[j]!;
        slotBatch[slot] = k;
        const q = slot * 4;
        const x = bounds[q]! + offsets[b.layer * 2]!;
        const y = bounds[q + 1]! + offsets[b.layer * 2 + 1]!;
        if (x < canvas.width && y < canvas.height && x + bounds[q + 2]! > 0 && y + bounds[q + 3]! > 0)
          hash = (hash * 31 + slot * 8 + k) | 0;
        const v = slot * 4;
        indices[at] = v;
        indices[at + 1] = v + 1;
        indices[at + 2] = v + 2;
        indices[at + 3] = v + 1;
        indices[at + 4] = v + 3;
        indices[at + 5] = v + 2;
        at += 6;
      }
      b.count = at - b.start;
    }
    indexCount = at;
    if (sub || hash !== shownHash) {
      shownHash = hash;
      shown = true;
    }
    if (!gl.uploadIndices(indices, indexCount)) retryBuffers(false);
    displayDirty = false;
    stats.rebuilt = true;
    // Pictures given up that no quad of the order holds any more: evicted before anything else.
    for (const e of givenUp) if (!e.inList) e.used = -1e9;
    givenUp.length = 0;
    if (damageOn) addDamage(0, 0, canvas.width, canvas.height);
  }

  function flushVertices(): void {
    if (!dirtySlots.length) return;
    // The GPU had no memory for the buffer: nothing is sent until the retry sends all of it.
    if (buffersWait) {
      dirtySlots = [];
      return;
    }
    const ranges: number[] = [];
    {
      dirtySlots.sort((p, q) => p - q);
      let a = dirtySlots[0]!;
      let b = a + 1;
      for (let i = 1; i < dirtySlots.length; i++) {
        const s = dirtySlots[i]!;
        if (s <= b + 16) b = Math.max(b, s + 1);
        else {
          ranges.push(a, b);
          a = s;
          b = s + 1;
        }
      }
      ranges.push(a, b);
    }
    // A buffer the GPU had no memory for holds what it holds: all of it is sent again later.
    if (!gl.uploadVertices(data, cap, ranges)) retryBuffers();
    dirtySlots = [];
  }

  // Vertices or indices the GPU had no memory for: sent again whole after NO_ROOM_RETRY ms (a frame
  // that builds the draw order again, so both go), until the GPU takes them. Nothing waits for a
  // change on the screen, and frames in between send nothing (a full upload each frame would cost a
  // held key on a TV).
  let buffersTimer: ReturnType<typeof setTimeout> | undefined;
  let buffersWait = false;
  function retryBuffers(vertices = true): void {
    if (vertices) buffersWait = true;
    if (buffersTimer !== undefined || destroyed) return;
    buffersTimer = setTimeout(() => {
      buffersTimer = undefined;
      buffersWait = false;
      displayDirty = true;
      dirtySlots.push(0);
      // Drawn though no quad changed: the screen showed what the GPU had lost.
      shown = true;
      requestFrame();
    }, NO_ROOM_RETRY);
  }

  // --- the loop ---
  let scheduled = false;
  let lost = false;
  let destroyed = false;
  const tickers: ((t: number) => boolean)[] = [];
  const listeners: ((s: RendererStats) => void)[] = [];
  const stats: RendererStats = {
    frames: 0,
    idle: 0,
    drawCalls: 0,
    quads: 0,
    uploadBytes: 0,
    textureBytes: 0,
    imageBytes: 0,
    textBytes: 0,
    imageBudget: 0,
    textBudget: 0,
    imageRefused: 0,
    textRefused: 0,
    pendingUploads: 0,
    preloads: 0,
    frameMs: 0,
    layoutMs: 0,
    updateMs: 0,
    uploadMs: 0,
    drawMs: 0,
    written: 0,
    rebuilt: false,
    contextLosses: 0,
    imageWorker: false,
  };

  function requestFrame(): void {
    if (scheduled || lost || destroyed) return;
    scheduled = true;
    raf(run);
  }

  function run(t: number): void {
    scheduled = false;
    renderFrame(t);
  }

  let first = true;
  function renderFrame(t: number): void {
    if (lost || destroyed) return;
    const t0 = now();
    budgetEnd = t0 + uploadBudget;
    // Before the tickers: a dynamic texture uploads its pixels in one.
    gl.uploadBytes = 0;
    let again = false;
    for (let i = 0; i < tickers.length; i++) {
      if (!attempt(tickers[i]!, t, false, report)) tickers.splice(i--, 1);
      else again = true;
    }
    if (settling.size) settle();
    pass++;
    // A preload is uploaded once nothing has animated for PRELOAD_QUIET ms (an upload can stall
    // the GPU for a while on a TV); such a frame draws nothing.
    fromRest = t0 - lastAnimated >= REST_MS;
    if (again) lastAnimated = t0;
    const quiet = t0 - lastAnimated >= PRELOAD_QUIET;
    const preloadNow = readyPreloads.length > 0 && quiet;
    const idle =
      !root.flags &&
      !displayDirty &&
      !shown &&
      !movedNodes.length &&
      !ready.length &&
      !writeLater.size &&
      !preloadNow &&
      !needyLate &&
      !unrounded;
    if (idle) {
      stats.idle++;
      if (again || settling.size || readyPreloads.length) requestFrame();
      return;
    }
    frame++;
    gl.drawCalls = 0;
    written = 0;
    stats.rebuilt = false;
    uploadReady(true, quiet);
    const t1 = now();
    runLayout(root);
    const t2 = now();
    // Longer while nothing moves: a page that opens shows its text a few frames sooner, and no motion waits.
    textEnd = Math.max(budgetEnd, t2 + uploadBudget * (again ? 1 : 3));
    rastered = false;
    if (writeLater.size) {
      writeLater.forEach((n) => n.mark(DIRTY_VISUAL));
      writeLater.clear();
    }
    layersMoved = false;
    const settleLayers = unrounded;
    unrounded = false;
    update(root, null, false, null, first, false);
    first = false;
    // A layer drawn between pixels last frame: its origin again, on whole pixels if it did not move.
    if (settleLayers) layersMoved = true;
    if (layersMoved) {
      // Layers inside a moved layer were not visited: their origins follow.
      for (let i = 1; i < MAX_LAYERS; i++) {
        const l = layerNodes[i];
        if (l && layerStamp[i] !== frame) layerOrigin(l, frame);
      }
      if (liveClips.length) clipsMoved = true;
      if (damageOn) addDamage(0, 0, canvas.width, canvas.height);
    }
    // What waited in a layer for a texture may be near now: every 4th frame of a move (the preload
    // margin is far wider than 4 frames of scrolling), and the first frame after it.
    if (layersMoved || needyLate) {
      const look = needy.size > 0 && (!layersMoved || frame % 4 === 0 || !again);
      needyLate = needy.size > 0 && !look;
      if (look) needy.forEach(nearNow);
    }
    images.trim(frame);
    texts.trim(frame);
    const t3 = now();
    if (movedNodes.length) {
      // Taken out and not put back: let go now. Put back: moved, the order holds or is built again.
      let kept = true;
      for (let i = 0; i < movedNodes.length; i += 2) {
        const node = movedNodes[i]!;
        if (node.owner !== owner || node.parent) continue;
        detachTree(node, owner);
        kept = false;
      }
      if (!kept || (!displayDirty && !movesKeepOrder())) displayDirty = true;
      movedNodes.length = 0;
    }
    if (displayDirty) rebuild();
    else if (clipsMoved) moveClips();
    clipsMoved = false;
    flushVertices();
    for (let i = 0; !shown && i < offsets.length; i++) if (offsets[i] !== drawnOffsets[i]) shown = true;
    if (shown && (damage || !damageOn || stats.rebuilt)) {
      const d = damageOn && damage ? clampToScreen(damage) : null;
      drawnOffsets.set(offsets);
      gl.setOffsets(offsets);
      gl.draw(batches, batchCount, clear, indices instanceof Uint32Array, d);
    }
    shown = false;
    damage = null;
    const t4 = now();
    stats.frames++;
    stats.drawCalls = gl.drawCalls;
    stats.quads = indexCount / 6;
    stats.uploadBytes = gl.uploadBytes;
    stats.imageBytes = images.bytes;
    stats.textBytes = texts.bytes;
    stats.textureBytes = images.bytes + texts.bytes;
    stats.imageBudget = images.budget;
    stats.textBudget = texts.budget;
    stats.imageRefused = images.refused;
    stats.textRefused = texts.refused;
    stats.pendingUploads = ready.length + pending.size;
    if (preloadQueue.size) pumpPreloads();
    stats.preloads = preloadQueue.size + readyPreloads.length + preloading;
    stats.frameMs = t4 - t0;
    stats.uploadMs = t1 - t0;
    stats.layoutMs = t2 - t1;
    stats.updateMs = t3 - t2;
    stats.drawMs = t4 - t3;
    stats.written = written;
    stats.imageWorker = decoder.worker;
    sendEvents();
    for (let i = 0; i < listeners.length; i++) attempt(listeners[i]!, stats, undefined, report);
    if (
      again ||
      ready.length ||
      readyPreloads.length ||
      writeLater.size ||
      root.flags ||
      settling.size ||
      unrounded ||
      needyLate
    )
      requestFrame();
  }

  // Calls `onLayout` for the nodes whose box changed, and the image events, after the frame (they
  // may change the tree: the next frame draws that).
  function sendEvents(): void {
    // Taken out first: a callback that throws (sent to `report`) leaves no event to send again.
    const nodes = laidOut.splice(0);
    const list = events.splice(0);
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]!;
      const box: Layout = { x: n._x + n._lx, y: n._y + n._ly, w: n._w, h: n._h };
      const st = n.draw as DrawState | undefined;
      // An earlier callback may have taken it out of the tree.
      if (!st || !inTree(n)) continue;
      const key = box.x + " " + box.y + " " + box.w + " " + box.h;
      const changed = st.box !== key;
      st.box = key;
      if (changed && n.onLayout) attempt((b: Layout) => n.onLayout!(n, b), box, undefined, report);
    }
    for (let i = 0; i < list.length; i += 2) {
      const n = list[i] as Node;
      const e = list[i + 1] as Entry<WebGLTexture> & Error;
      if (e.nw === undefined) {
        if (n.onError) attempt((err: Error) => n.onError!(n, err), e, undefined, report);
      } else if (n.onLoad) attempt((size) => n.onLoad!(n, size), { width: e.nw, height: e.nh! }, undefined, report);
    }
  }

  function clampToScreen(d: Scissor): Scissor {
    const x = Math.max(0, Math.floor(d.x));
    const y = Math.max(0, Math.floor(d.y));
    return intersect({ x, y, w: Math.ceil(d.x + d.w) - x + 1, h: Math.ceil(d.y + d.h) - y + 1 }, screen);
  }

  // --- context loss: textures are described on the CPU (URLs, text lines) and made again ---
  const onLost = (e: Event) => {
    e.preventDefault();
    lost = true;
    if (options.onContextLost) attempt(options.onContextLost, undefined, undefined, report);
  };
  const onRestored = () => {
    // The pages of the lost context go first, while `lost` keeps their textures from the new one.
    images.reset();
    texts.reset();
    lost = false;
    stats.contextLosses++;
    gl.init();
    pending.clear();
    waitingNodes.clear();
    ready.length = 0;
    for (const p of noRoom) p.decoded!.close();
    noRoom.length = 0;
    noRoomText.clear();
    // New buffers: all of the quads go at the next frame.
    buffersWait = false;
    for (const p of readyPreloads) p.decoded!.close();
    readyPreloads.length = 0;
    preloadQueue.clear();
    // Every quad again: a full upload of the vertex buffer.
    const all = (n: Node) => {
      n.mark(DIRTY_VISUAL | DIRTY_TRANSFORM);
      for (const c of n.children) all(c);
    };
    all(root);
    gl.vboBytes = 0;
    gl.iboBytes = 0;
    displayDirty = true;
    first = true;
    shown = true;
    requestFrame();
  };
  canvas.addEventListener("webglcontextlost", onLost, false);
  canvas.addEventListener("webglcontextrestored", onRestored, false);

  const owner: RendererOwner = {
    gl,
    screen,
    redraw: (x, y, w, h, r) => {
      preload *= r / ratio;
      if (r !== ratio) {
        // Text is measured at the size it is drawn at: widths at the old ratio are stale.
        canvasText.ratio = r;
        canvasText.widths.clear();
      }
      ratio = r;
      shown = true;
      addDamage(x, y, w, h);
    },
    requestFrame,
    invalidateDisplay: () => {
      displayDirty = true;
      requestFrame();
    },
    attach: () => {},
    detach: freeNode,
    moved: (node, from) => {
      movedNodes.push(node, from);
      requestFrame();
    },
    measureText: (node) =>
      node._text === null
        ? undefined
        : layoutText(
            node._text,
            {
              fontSize: node._fontSize,
              fontFamily: node._fontFamily,
              fontWeight: node._fontWeight,
              lineHeight: node._lineHeight,
              maxLines: node._maxLines,
              maxWidth: node._userW ? node._w : 0,
              align: node._textAlign,
            },
            canvasText.measure,
            canvasText.capHeight,
          ),
  };
  if (sub) sub.attach(owner, slotEntry);

  const root = new Node({ w: width, h: height });
  attachRoot(root, owner);

  return (owner.renderer = {
    root,
    canvas,
    width,
    height,
    ratio,
    stats,
    createNode: (props) => new Node(props),
    requestFrame,
    addTicker(tick) {
      tickers.push(tick);
      requestFrame();
      return () => {
        const i = tickers.indexOf(tick);
        if (i >= 0) tickers.splice(i, 1);
      };
    },
    onFrame(listener) {
      listeners.push(listener);
      return () => {
        const i = listeners.indexOf(listener);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    flush: () => renderFrame(now()),
    preload: preloadImage,
    measureText: (text, style = {}) =>
      layoutText(
        text,
        {
          fontSize: style.fontSize || 24,
          fontFamily: style.fontFamily || "sans-serif",
          fontWeight: String(style.fontWeight || "normal"),
          lineHeight: style.lineHeight || 0,
          maxLines: style.maxLines || 0,
          maxWidth: style.maxWidth || 0,
          align: "left",
        },
        canvasText.measure,
        canvasText.capHeight,
      ),
    destroy() {
      destroyed = true;
      clearTimeout(noRoomTimer);
      clearTimeout(buffersTimer);
      retries.forEach(clearTimeout);
      decoder.destroy();
      canvas.removeEventListener("webglcontextlost", onLost, false);
      canvas.removeEventListener("webglcontextrestored", onRestored, false);
      detachTree(root, owner);
      images.reset();
      texts.reset();
    },
  });
}
