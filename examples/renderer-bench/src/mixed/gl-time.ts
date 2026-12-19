// Times the texture uploads of both renderers (texImage2D, texSubImage2D): the main thread's time
// inside them, and when each image (an ImageBitmap or an <img>, not a canvas of text) went up.
// Imported before any WebGL context exists (by ./run.ts, which the apps import before they render).

/** Upload time so far (ms) and the times images were uploaded (performance.now()). */
export const uploads = { ms: 0, images: [] as number[] };

type Proto = Record<string, (...args: unknown[]) => unknown>;

const isImage = (x: unknown) =>
  (typeof ImageBitmap !== "undefined" && x instanceof ImageBitmap) ||
  (typeof HTMLImageElement !== "undefined" && x instanceof HTMLImageElement);

function time(proto: Proto | undefined): void {
  if (!proto) return;
  for (const name of ["texImage2D", "texSubImage2D"]) {
    const original = proto[name];
    if (typeof original !== "function") continue;
    proto[name] = function (this: unknown, ...args: unknown[]) {
      const s = performance.now();
      try {
        return original.apply(this, args);
      } finally {
        const e = performance.now();
        uploads.ms += e - s;
        // The source is the last argument of the forms that take one.
        if (isImage(args[args.length - 1])) uploads.images.push(e);
      }
    };
  }
}

const g = globalThis as unknown as Record<string, { prototype: Proto } | undefined>;
time(g.WebGLRenderingContext && g.WebGLRenderingContext.prototype);
time(g.WebGL2RenderingContext && g.WebGL2RenderingContext.prototype);
