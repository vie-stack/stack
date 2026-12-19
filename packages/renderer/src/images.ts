/** A decoded image ready to upload. */
export interface Decoded {
  source: TexImageSource;
  width: number;
  height: number;
  /** The file's own size (0 when unknown). */
  nw: number;
  nh: number;
  /** Whether the file has no transparent pixels (a JPEG, a PNG without alpha or tRNS). */
  opaque: boolean;
  /**
   * The picture cut across into bands, top to bottom, each as wide as the picture (`band` asked
   * for them): uploaded one after another, so no upload is larger than a band. `source` is then the
   * first one, and `width` x `height` the whole picture's size.
   */
  bands?: TexImageSource[];
  /** Frees the decoded pixels after the upload (an `ImageBitmap`'s `close`). */
  close(): void;
}

/** Decodes images for the renderer. */
export interface ImageDecoder {
  /**
   * Decodes the image at `url` at `w` x `h` (0: its own size). `fit` 1 (contain) decodes it at
   * the largest size of its own shape inside `w` x `h`; 2 (cover) at `w` x `h` from the middle of
   * the image that has the shape of `w` x `h`. Never larger than the file: a picture drawn larger than
   * its file is decoded at the file's size (the same shape) and the GPU scales it. With `band` (bytes),
   * a picture of more bytes comes in `bands` of at most that many; a decoder may ignore it.
   */
  decode(url: string, w: number, h: number, fit?: number, band?: number): Promise<Decoded>;
  /** Whether decoding runs in a Web Worker. */
  readonly worker: boolean;
  /** Stops the worker. */
  destroy(): void;
}

interface Bitmap {
  bitmap: ImageBitmap;
  /** The bands, the first one `bitmap`, when it was asked for them. */
  bands?: ImageBitmap[];
  opaque: boolean;
  nw: number;
  nh: number;
}

function fromBitmap(r: Bitmap): Decoded {
  const b = r.bitmap;
  const bands = r.bands;
  if (!bands)
    return {
      source: b,
      width: b.width,
      height: b.height,
      nw: r.nw,
      nh: r.nh,
      opaque: r.opaque,
      close: () => b.close(),
    };
  let height = 0;
  for (let i = 0; i < bands.length; i++) height += bands[i]!.height;
  const close = () => {
    for (let i = 0; i < bands.length; i++) bands[i]!.close();
  };
  return { source: b, bands, width: b.width, height, nw: r.nw, nh: r.nh, opaque: r.opaque, close };
}

/**
 * The width and height of a PNG, JPEG, GIF or WebP file from its bytes ([0, 0] for another
 * format). It is passed to the worker as an argument, so it uses nothing from outside.
 */
export function imageSize(b: Uint8Array): number[] {
  const be = (o: number) => (b[o]! << 8) | b[o + 1]!;
  const le = (o: number) => b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16);
  if (b[0] === 0x89 && b[1] === 0x50) return [be(18), be(22)];
  if (b[0] === 0x47 && b[1] === 0x49) return [le(6) & 0xffff, le(8) & 0xffff];
  if (b[0] === 0xff && b[1] === 0xd8)
    for (let o = 2; o + 9 < b.length;) {
      const m = b[o + 1]!;
      if (b[o] !== 0xff) break;
      if (m === 0xff) o++;
      // A start of frame (not DHT, JPG or DAC): height, then width.
      else if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [be(o + 7), be(o + 5)];
      else o += 2 + be(o + 2);
    }
  if (b[0] === 0x52 && b[8] === 0x57) {
    const c = b[15];
    if (c === 0x20) return [le(26) & 0x3fff, le(28) & 0x3fff];
    if (c === 0x4c) {
      const v = le(21) | (b[24]! << 24);
      return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1];
    }
    if (c === 0x58) return [le(24) + 1, le(27) + 1];
  }
  return [0, 0];
}

/**
 * Whether an image file has no transparent pixels, from its first bytes: a JPEG, or a PNG of a
 * color type without alpha and no tRNS chunk before its pixels. Anything else counts as
 * transparent. It is passed to the worker as an argument, so it uses nothing from outside.
 */
export function opaqueFile(b: Uint8Array): boolean {
  if (b[0] === 0xff && b[1] === 0xd8) return true;
  if (b[0] !== 0x89 || b[1] !== 0x50 || b[25] === 4 || b[25] === 6) return false;
  for (let o = 8; o + 8 <= b.length;) {
    const type = String.fromCharCode(b[o + 4]!, b[o + 5]!, b[o + 6]!, b[o + 7]!);
    if (type === "tRNS") return false;
    if (type === "IDAT") return true;
    o += 12 + ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!);
  }
  return false;
}

/**
 * Decodes the bytes of an image file at `w` x `h` (0: its own size; `fit` as in
 * {@link ImageDecoder.decode}, for the formats {@link imageSize} reads) with `createImageBitmap`. Where the resize options are refused or
 * ignored (Chromium 69 on Tizen 5.5 takes them and ignores them: the size of the bitmap is
 * checked, not only whether the call worked), it is scaled on an `OffscreenCanvas` when there is
 * one. Never larger than the file (the bytes a GPU uploads for nothing sharper). With `band`, a bitmap
 * of more bytes is cut across into bitmaps of at most `band` bytes. Runs in the worker as its text, and
 * on the main thread: it uses nothing from outside, and gets the file checks as arguments.
 */
function decodeFile(
  buffer: ArrayBuffer,
  w: number,
  h: number,
  fit: number,
  opaqueFile: (b: Uint8Array) => boolean,
  imageSize: (b: Uint8Array) => number[],
  band?: number,
): Promise<Bitmap> {
  const bytes = new Uint8Array(buffer);
  const opaque = opaqueFile(bytes.subarray(0, 4096));
  let [nw, nh] = imageSize(bytes);
  const src = new Blob([buffer]);
  const base: ImageBitmapOptions = { premultiplyAlpha: "premultiply", colorSpaceConversion: "none" };
  return Promise.resolve()
    .then(() => {
      if (!(w > 0 && h > 0)) return createImageBitmap(src, base);
      // The part of the image to keep (cover), and the size to decode it at. A format whose size
      // its bytes do not tell is stretched.
      let crop: number[] | null = null;
      if (!nw) fit = 0;
      if (fit === 1) {
        const k = Math.min(w / nw, h / nh);
        w = Math.max(1, Math.round(nw * k));
        h = Math.max(1, Math.round(nh * k));
      } else if (fit === 2) {
        const k = Math.max(w / nw, h / nh);
        const cw = Math.round(w / k);
        const ch = Math.round(h / k);
        crop = [(nw - cw) >> 1, (nh - ch) >> 1, cw, ch];
      }
      // Larger than the part of the file it shows on both sides: the file's own pixels, its shape
      // kept (no sharper, and more bytes to upload).
      const sw = crop ? crop[2]! : nw;
      const sh = crop ? crop[3]! : nh;
      const up = sw > 0 && sh > 0 ? Math.min(w / sw, h / sh) : 0;
      if (up > 1) {
        w = Math.max(1, Math.round(w / up));
        h = Math.max(1, Math.round(h / up));
      }
      const make = (o: ImageBitmapOptions) =>
        crop ? createImageBitmap(src, crop[0]!, crop[1]!, crop[2]!, crop[3]!, o) : createImageBitmap(src, o);
      const sized = (full: ImageBitmap): ImageBitmap => {
        const Offscreen = (self as unknown as { OffscreenCanvas?: new (w: number, h: number) => OffscreenCanvas })
          .OffscreenCanvas;
        if (!Offscreen || (full.width === w && full.height === h)) return full;
        const canvas = new Offscreen(w, h);
        const ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D | null;
        if (!ctx) return full;
        ctx.drawImage(full, 0, 0, w, h);
        full.close();
        return canvas.transferToImageBitmap();
      };
      const resize: ImageBitmapOptions = {
        premultiplyAlpha: "premultiply",
        colorSpaceConversion: "none",
        resizeWidth: w,
        resizeHeight: h,
        resizeQuality: "medium",
      };
      return make(resize).then(sized, () => make(base).then(sized));
    })
    .then((bitmap) => {
      if (!nw) {
        nw = bitmap.width;
        nh = bitmap.height;
      }
      const bw = bitmap.width;
      const bh = bitmap.height;
      const rows = band && band > 0 ? Math.max(1, Math.floor(band / (bw * 4))) : bh;
      if (rows >= bh) return { bitmap, opaque, nw, nh };
      // Cut across: each band a bitmap of its own (a WebGL 1 upload takes a whole source).
      const cuts: Promise<ImageBitmap>[] = [];
      for (let y = 0; y < bh; y += rows)
        cuts.push(
          createImageBitmap(bitmap, 0, y, bw, Math.min(rows, bh - y), {
            premultiplyAlpha: "premultiply",
            colorSpaceConversion: "none",
          }),
        );
      return Promise.all(cuts).then(
        (bands) => {
          bitmap.close();
          return { bitmap: bands[0]!, bands, opaque, nw, nh };
        },
        // Not cut (an engine that does not crop a bitmap): whole.
        () => ({ bitmap, opaque, nw, nh }),
      );
    });
}

/**
 * Milliseconds a download may take before it fails (and is tried again, `imageRetry`): a request that
 * never answers (a socket left half open by a Wi-Fi drop) would otherwise hold its picture, and the
 * connection it takes, for good.
 */
export const IMAGE_TIMEOUT = 30000;

/** Bytes of image files the built-in decoder keeps by default (`imageFiles`). */
export const IMAGE_FILES = 32 * 1024 * 1024;

/**
 * `load` with the files it gave kept in memory, `max` bytes at most, the least recently asked for
 * going first: a picture the atlas evicted and a node asks for again is decoded from its bytes, never
 * fetched again (a browser's HTTP cache may be off, small or slow on a TV). Two asks while a file is
 * on its way share one request; a failed one is asked for again next time. A file larger than `max`
 * is not kept; `max` 0 keeps none. Runs in the worker as its text, and on the main thread: it uses
 * nothing from outside.
 */
export function keepFiles(
  load: (url: string) => Promise<ArrayBuffer>,
  max: number,
): (url: string) => Promise<ArrayBuffer> {
  // In the order they were last asked for; a size once the file is in.
  const files = new Map<string, Promise<ArrayBuffer>>();
  const sizes = new Map<string, number>();
  let bytes = 0;
  return (url) => {
    const had = files.get(url);
    if (had) {
      files.delete(url);
      files.set(url, had);
      return had;
    }
    if (!(max > 0)) return load(url);
    const p = load(url);
    files.set(url, p);
    p.then(
      (buffer) => {
        if (files.get(url) !== p) return;
        const n = buffer.byteLength;
        if (n > max) {
          files.delete(url);
          return;
        }
        sizes.set(url, n);
        bytes += n;
        // Indexed walk of the keys, no for...of: this text runs as it is in an old TV's worker.
        const keys = files.keys();
        for (let k = keys.next(); bytes > max && !k.done; k = keys.next()) {
          const size = sizes.get(k.value);
          if (size === undefined || k.value === url) continue;
          files.delete(k.value);
          sizes.delete(k.value);
          bytes -= size;
        }
      },
      () => {
        if (files.get(url) === p) files.delete(url);
      },
    );
    return p;
  };
}

/**
 * The worker's code. It runs in the worker (as the text of this function), so it uses nothing
 * from outside it. For each `{ id, url, w, h, fit }` it fetches the image, decodes it with
 * `decode` and sends the bitmap back (transferred, so no copy) with whether the file is opaque and
 * its own size. `{ id, error }` on failure; `{ ready, ok }` first, which says whether the worker
 * can decode at all. The files are kept by `keep` (`keepFiles`), `max` bytes at most; a download that
 * has not answered after `timeout` ms fails.
 */
function workerMain(
  decode: typeof decodeFile,
  opaqueFile: (b: Uint8Array) => boolean,
  imageSize: (b: Uint8Array) => number[],
  keep: typeof keepFiles,
  max: number,
  timeout: number,
): void {
  const scope = self as unknown as {
    onmessage: (e: MessageEvent) => void;
    postMessage(message: unknown, transfer?: Transferable[]): void;
  };
  const ok = typeof createImageBitmap === "function" && typeof XMLHttpRequest === "function";
  // XMLHttpRequest, not fetch: a packaged TV app loads its own files from file: URLs, which fetch
  // refuses (status 0 is a file read).
  const fetchFile = (url: string): Promise<ArrayBuffer> =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("GET", url);
      xhr.responseType = "arraybuffer";
      xhr.timeout = timeout;
      xhr.onload = () =>
        (xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300)) && xhr.response
          ? resolve(xhr.response as ArrayBuffer)
          : reject(new Error("HTTP " + xhr.status));
      xhr.onerror = () => reject(new Error("network error"));
      xhr.ontimeout = () => reject(new Error("no answer in " + timeout + " ms"));
      xhr.send();
    });
  const load = keep(fetchFile, max);
  scope.postMessage({ ready: true, ok });
  scope.onmessage = (e: MessageEvent) => {
    const d = e.data as { id: number; url: string; w: number; h: number; fit: number; band: number };
    load(d.url)
      .then((buffer) => decode(buffer, d.w, d.h, d.fit, opaqueFile, imageSize, d.band))
      .then(
        (r) =>
          scope.postMessage(
            { id: d.id, bitmap: r.bitmap, bands: r.bands, opaque: r.opaque, nw: r.nw, nh: r.nh },
            r.bands || [r.bitmap],
          ),
        (err) => scope.postMessage({ id: d.id, error: String((err && err.message) || err) }),
      );
  };
}

/** The file at `url` (XMLHttpRequest: it also reads the file: URLs of a packaged TV app). */
function loadFile(url: string): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url);
    xhr.responseType = "arraybuffer";
    xhr.timeout = IMAGE_TIMEOUT;
    xhr.onload = () =>
      (xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300)) && xhr.response
        ? resolve(xhr.response as ArrayBuffer)
        : reject(new Error(`Image ${url}: HTTP ${xhr.status}`));
    xhr.onerror = () => reject(new Error(`Image ${url} did not load.`));
    xhr.ontimeout = () => reject(new Error(`Image ${url}: no answer in ${IMAGE_TIMEOUT} ms.`));
    xhr.send();
  });
}

/**
 * Decodes on the main thread's event loop: the file and `createImageBitmap`, else an `<img>` at its
 * own size (the renderer then fits it with texture coordinates).
 */
function decodeHere(
  url: string,
  w: number,
  h: number,
  fit: number,
  band: number,
  load: (url: string) => Promise<ArrayBuffer>,
): Promise<Decoded> {
  if (typeof createImageBitmap === "function")
    return load(url)
      .then((buffer) => decodeFile(buffer, w, h, fit, opaqueFile, imageSize, band))
      .then(fromBitmap);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const nw = img.naturalWidth;
      const nh = img.naturalHeight;
      const done = () => resolve({ source: img, width: nw, height: nh, nw, nh, opaque: false, close: () => {} });
      if (typeof img.decode === "function") img.decode().then(done, done);
      else done();
    };
    img.onerror = () => reject(new Error(`Image ${url} did not load.`));
    img.src = url;
  });
}

/**
 * Makes the renderer's image decoder. With `worker` (and where the engine allows a worker made
 * from a `blob:` URL that has `XMLHttpRequest` and `createImageBitmap`), the load, the decode and the
 * resize run in a Web Worker: the main thread only receives the bitmap. Otherwise, or when the
 * worker cannot start (a Content-Security-Policy without `worker-src blob:`), on the main thread.
 * Either keeps `files` bytes of the image files it loaded (`keepFiles`), so a picture decoded again
 * is not downloaded again.
 */
export function createImageDecoder(worker: boolean, files = IMAGE_FILES): ImageDecoder {
  let here: ((url: string) => Promise<ArrayBuffer>) | null = null;
  const decodeOnMain = (url: string, w: number, h: number, fit: number, band: number) =>
    decodeHere(url, w, h, fit, band, here || (here = keepFiles(loadFile, files)));
  let w: Worker | null = null;
  let ok: boolean | null = null;
  let ids = 0;
  const waiting = new Map<
    number,
    { url: string; w: number; h: number; fit: number; band: number; resolve(d: Decoded): void; reject(e: Error): void }
  >();
  // Requests made before the worker said whether it can decode.
  const queue: number[] = [];

  const fallBack = () => {
    ok = false;
    if (w) w.terminate();
    w = null;
    waiting.forEach((p, id) => {
      waiting.delete(id);
      decodeOnMain(p.url, p.w, p.h, p.fit, p.band).then(p.resolve, p.reject);
    });
    queue.length = 0;
  };
  const send = (id: number) => {
    const p = waiting.get(id);
    if (p && w) w.postMessage({ id, url: p.url, w: p.w, h: p.h, fit: p.fit, band: p.band });
  };

  if (worker && typeof Worker === "function" && typeof Blob === "function" && typeof URL !== "undefined") {
    // Each function joined with `+`, never through an array: a build that lowers old syntax (tv-ui's
    // oldTv()) keeps the text only of functions it sees made a string so, and the worker has no helpers.
    const workerText =
      "(" +
      workerMain +
      ")(" +
      decodeFile +
      "," +
      opaqueFile +
      "," +
      imageSize +
      "," +
      keepFiles +
      "," +
      (files > 0 ? Math.floor(files) : 0) +
      "," +
      IMAGE_TIMEOUT +
      ")";
    try {
      const src = URL.createObjectURL(new Blob([workerText], { type: "text/javascript" }));
      w = new Worker(src);
      URL.revokeObjectURL(src);
      w.onmessage = (e: MessageEvent) => {
        const d = e.data as {
          ready?: boolean;
          ok?: boolean;
          id: number;
          bitmap?: ImageBitmap;
          bands?: ImageBitmap[];
          opaque?: boolean;
          nw?: number;
          nh?: number;
          error?: string;
        };
        if (d.ready) {
          if (!d.ok) return fallBack();
          ok = true;
          for (const id of queue) send(id);
          queue.length = 0;
          return;
        }
        const p = waiting.get(d.id);
        if (!p) {
          if (d.bands) for (let i = 0; i < d.bands.length; i++) d.bands[i]!.close();
          else if (d.bitmap) d.bitmap.close();
          return;
        }
        waiting.delete(d.id);
        if (d.bitmap) p.resolve(fromBitmap(d as Bitmap));
        else p.reject(new Error(`Image ${p.url}: ${d.error}`));
      };
      w.onerror = (e) => {
        e.preventDefault();
        fallBack();
      };
    } catch {
      w = null;
      ok = false;
    }
  } else ok = false;

  return {
    get worker() {
      return ok !== false && w !== null;
    },
    decode(url, width, height, fit = 0, band = 0) {
      if (ok === false || !w) return decodeOnMain(url, width, height, fit, band);
      // The worker runs at a blob: URL: give it absolute URLs.
      const abs = new URL(url, location.href).href;
      return new Promise((resolve, reject) => {
        const id = ++ids;
        waiting.set(id, { url: abs, w: width, h: height, fit, band, resolve, reject });
        if (ok) send(id);
        else queue.push(id);
      });
    },
    destroy() {
      if (w) w.terminate();
      w = null;
      ok = false;
      waiting.clear();
    },
  };
}
