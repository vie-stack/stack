import { afterEach, describe, expect, test, vi } from "vitest";
import { imageSize } from "../src/images";
import { MAX_LAYERS } from "../src/gl";
import { fakeImages, fakeRenderer, pngHeader } from "./fake-gl";

const globals = ["XMLHttpRequest", "createImageBitmap", "self"];
afterEach(() => {
  for (const g of globals) delete (globalThis as Record<string, unknown>)[g];
});

// The only textured quad of a scene with one image node and no fill.
const imageQuad = (quads: ReturnType<ReturnType<typeof fakeRenderer>["quads"]>) => {
  const q = quads.filter((q) => q.u1 > 0);
  expect(q).toHaveLength(1);
  return q[0]!;
};

// createImageBitmap of an engine that knows no resize options (Chrome 53, with no OffscreenCanvas).
const ignoreResize = () => {
  const g = globalThis as Record<string, unknown>;
  const make = g.createImageBitmap as (...args: unknown[]) => Promise<unknown>;
  g.createImageBitmap = (...args: unknown[]) => make(...args.filter((a, i) => i === 0 || typeof a === "number"));
};

describe("image fit", () => {
  test("fill (the default) stretches the image to the box", async () => {
    const calls = fakeImages({ "a.png": [800, 400] });
    const { renderer, quads, settle } = fakeRenderer();
    renderer.root.insert(renderer.createNode({ x: 100, y: 100, w: 300, h: 300, src: "a.png" }));
    await settle();
    expect(calls.at(-1)).toMatchObject({ crop: null, width: 300, height: 300 });
    const q = imageQuad(quads());
    expect([q.x0, q.y0, q.x1, q.y1]).toEqual([100, 100, 400, 400]);
  });

  test("contain: decoded at its own shape and drawn in the middle of the box", async () => {
    const calls = fakeImages({ "a.png": [800, 400] });
    const { renderer, quads, settle } = fakeRenderer();
    renderer.root.insert(renderer.createNode({ x: 100, y: 100, w: 300, h: 300, src: "a.png", fit: "contain" }));
    await settle();
    expect(calls.at(-1)).toMatchObject({ crop: null, width: 300, height: 150 });
    const q = imageQuad(quads());
    expect([q.x0, q.y0, q.x1, q.y1]).toEqual([100, 175, 400, 325]);
    // Texel on pixel: the first and last pixel centres on the first and last texel centres.
    expect(q.u1 - q.u0).toBeCloseTo(300, 5);
    expect(q.v1 - q.v0).toBeCloseTo(150, 5);
  });

  test("cover: the middle of the image with the box's shape, decoded at the box size", async () => {
    const calls = fakeImages({ "a.png": [800, 400] });
    const { renderer, quads, settle } = fakeRenderer();
    renderer.root.insert(renderer.createNode({ x: 0, y: 0, w: 300, h: 300, src: "a.png", fit: "cover" }));
    await settle();
    // The middle 400 x 400 of the file, resized to 300 x 300.
    expect(calls.at(-1)).toMatchObject({ crop: [200, 0, 400, 400], width: 300, height: 300 });
    const q = imageQuad(quads());
    expect([q.x0, q.y0, q.x1, q.y1]).toEqual([0, 0, 300, 300]);
    expect(q.u1 - q.u0).toBeCloseTo(300, 5);
  });

  test("without resizing, contain and cover come from texture coordinates of the whole file", async () => {
    fakeImages({ "a.png": [800, 400] });
    const { renderer, quads, settle } = fakeRenderer({ resizeImages: false });
    const node = renderer.createNode({ x: 0, y: 0, w: 300, h: 300, src: "a.png" });
    renderer.root.insert(node);
    await settle();
    const fill = imageQuad(quads());
    node.fit = "cover";
    await settle();
    let q = imageQuad(quads());
    // The middle 400 texels of the 800 (pixel centres on texel centres), around the same middle.
    expect([q.x0, q.x1]).toEqual([0, 300]);
    expect(q.u1 - q.u0).toBeCloseTo((300 * 399) / 299, 3);
    expect((q.u0 + q.u1) / 2).toBeCloseTo((fill.u0 + fill.u1) / 2, 3);
    expect([q.v0, q.v1]).toEqual([fill.v0, fill.v1]);
    node.fit = "contain";
    await settle();
    q = imageQuad(quads());
    expect([q.x0, q.y0, q.x1, q.y1]).toEqual([0, 75, 300, 225]);
  });

  test("drawn bigger (a focused card): the image at the drawn size keeps the fit", async () => {
    const calls = fakeImages({ "a.png": [800, 400] });
    const { renderer, quads, settle } = fakeRenderer();
    const node = renderer.createNode({ x: 100, y: 100, w: 300, h: 300, src: "a.png", fit: "contain", scale: 1.5 });
    renderer.root.insert(node);
    await settle();
    // The box is 450 x 450 on the screen: the image at 450 x 225, drawn texel on pixel.
    expect(calls.at(-1)).toMatchObject({ width: 450, height: 225 });
    const q = imageQuad(quads());
    expect([q.x0, q.y0, q.x1, q.y1]).toEqual([25, 138, 475, 363]);
  });

  test("drawn bigger than its file (a picture zoomed in): the image still covers the box", async () => {
    // A viewer's picture: a box with a fill, zoomed with `scale`, its picture a child. The image at the
    // drawn size comes back no larger than the file (400 x 600), and is drawn over the whole box, not
    // at its own pixels in the middle with the box's fill around it.
    const calls = fakeImages({ "a.png": [400, 600] });
    const { renderer, quads, settle } = fakeRenderer();
    const box = renderer.createNode({ x: 100, y: 100, w: 300, h: 450, color: 0x303030ff, scale: 2 });
    box.insert(renderer.createNode({ w: 300, h: 450, src: "a.png" }));
    renderer.root.insert(box);
    await settle();
    await settle();
    expect(calls.at(-1)).toMatchObject({ width: 400, height: 600 });
    const q = imageQuad(quads());
    // The box is 600 x 900 on the screen, around its middle (250, 325).
    expect([q.x0, q.y0, q.x1, q.y1]).toEqual([-50, -125, 550, 775]);
    // Back to its own size: drawn at the box again.
    box.scale = 1;
    await settle();
    const r = imageQuad(quads());
    expect([r.x0, r.y0, r.x1, r.y1]).toEqual([100, 100, 400, 550]);
  });

  test.each([
    ["fill", [800, 400], [50, 50, 450, 450]],
    ["cover", [800, 400], [50, 50, 450, 450]],
    // Its own shape, in the middle of the 400 x 400 box.
    ["contain", [800, 400], [50, 150, 450, 350]],
    // Larger than the box on one side only.
    ["fill", [800, 320], [50, 50, 450, 450]],
    ["contain", [320, 800], [170, 50, 330, 450]],
  ] as const)(
    "an engine that cannot resize as it decodes: %s of a %j file fits the box at every scale",
    async (fit, file, focused) => {
      const calls = fakeImages({ "a.png": [file[0], file[1]] });
      ignoreResize();
      const { renderer, quads, settle } = fakeRenderer();
      const node = renderer.createNode({
        x: 100,
        y: 100,
        w: 300,
        h: 300,
        src: "a.png",
        fit,
        border: { width: 4, color: 0xffffffff },
      });
      renderer.root.insert(node);
      await settle();
      const decoded = calls.length;
      const rest = imageQuad(quads());
      node.scale = 4 / 3;
      await settle();
      await settle();
      const q = imageQuad(quads());
      [q.x0, q.y0, q.x1, q.y1].forEach((v, i) => expect(v).toBeCloseTo(focused[i]!, 3));
      // The picture it has is the file itself, as large as the box is drawn: the same pixels are not
      // decoded and uploaded again.
      if (fit === "contain" || Math.min(...file) >= 400) expect(calls).toHaveLength(decoded);
      node.scale = 1;
      await settle();
      const back = imageQuad(quads());
      expect([back.x0, back.y0, back.x1, back.y1]).toEqual([rest.x0, rest.y0, rest.x1, rest.y1]);
    },
  );

  test("a node drawn bigger from the start, its picture larger than asked for: fitted to the box", async () => {
    // Asked for at the box's size and at the drawn size before either is in: both come at the file's.
    fakeImages({ "a.png": [900, 900] });
    ignoreResize();
    const { renderer, quads, settle } = fakeRenderer();
    renderer.root.insert(renderer.createNode({ x: 100, y: 100, w: 300, h: 300, src: "a.png", scale: 1.5 }));
    for (let i = 0; i < 4; i++) {
      await settle();
      for (const q of quads().filter((q) => q.u1 > 0)) expect([q.x0, q.y0, q.x1, q.y1]).toEqual([25, 25, 475, 475]);
    }
    imageQuad(quads());
  });

  test("a contained image keeps the fill under it (it does not cover the box)", async () => {
    fakeImages({ "a.png": [800, 400] });
    const { renderer, quads, settle } = fakeRenderer();
    const node = renderer.createNode({ w: 300, h: 300, src: "a.png", color: 0x202020ff });
    renderer.root.insert(node);
    await settle();
    // An opaque file covering the box hides the fill.
    expect(quads()).toHaveLength(1);
    node.fit = "contain";
    await settle();
    expect(quads()).toHaveLength(2);
  });
});

describe("image events", () => {
  test("onLoad once per src with the file's size; onError for a file that does not load", async () => {
    fakeImages({ "a.png": [800, 400], "b.png": [64, 32] });
    const { renderer, settle } = fakeRenderer({ imageRetry: [] });
    const loads: unknown[] = [];
    const errors: string[] = [];
    const node = renderer.createNode({
      w: 300,
      h: 300,
      src: "a.png",
      onLoad: (_n, size) => loads.push(size),
      onError: (_n, e) => errors.push(e.message),
    });
    renderer.root.insert(node);
    await settle();
    expect(loads).toEqual([{ width: 800, height: 400 }]);
    // A new size is another texture, not another load of the file.
    node.w = 200;
    await settle();
    expect(loads).toHaveLength(1);
    node.src = "missing.png";
    await settle();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/missing\.png/);
    node.src = "b.png";
    await settle();
    expect(loads).toEqual([
      { width: 800, height: 400 },
      { width: 64, height: 32 },
    ]);
  });

  test("a decode that fails is tried again from the bytes already downloaded, then drawn", async () => {
    const calls = fakeImages({ "a.png": [800, 400] });
    const g = globalThis as Record<string, unknown>;
    const make = g.createImageBitmap as (...args: unknown[]) => Promise<unknown>;
    // The first two decodes fail (each tries with the resize options, then without).
    let refused = 0;
    g.createImageBitmap = (...args: unknown[]) =>
      refused++ < 4 ? Promise.reject(new Error("out of memory")) : make(...args);
    const { renderer, quads, settle } = fakeRenderer({ imageRetry: [1, 1, 1] });
    const loads: unknown[] = [];
    const errors: string[] = [];
    renderer.root.insert(
      renderer.createNode({
        w: 300,
        h: 300,
        src: "a.png",
        onLoad: (_n, size) => loads.push(size),
        onError: (_n, e) => errors.push(e.message),
      }),
    );
    for (let i = 0; i < 6 && !loads.length; i++) await settle();
    expect(loads).toEqual([{ width: 800, height: 400 }]);
    expect(errors).toEqual([]);
    expect(imageQuad(quads()).x1).toBe(300);
    // Downloaded once, decoded three times.
    expect(calls.loads).toEqual(["a.png"]);
    expect(refused).toBe(5);
  });

  test("a picture that keeps failing is tried after each imageRetry delay, then gives its error once", async () => {
    const calls = fakeImages({ "missing.png": null });
    const { renderer, settle } = fakeRenderer({ imageRetry: [1, 1, 1] });
    const errors: string[] = [];
    renderer.root.insert(
      renderer.createNode({ w: 300, h: 300, src: "missing.png", onError: (_n, e) => errors.push(e.message) }),
    );
    for (let i = 0; i < 6 && !errors.length; i++) await settle();
    expect(errors).toHaveLength(1);
    // A download that failed is asked for again: the first try and three more, then nothing.
    expect(calls.loads).toEqual(["missing.png", "missing.png", "missing.png", "missing.png"]);
    await settle();
    expect(calls.loads).toHaveLength(4);
    expect(errors).toHaveLength(1);
  });

  test("a node that finds its image already loaded by another still gets its onLoad", async () => {
    fakeImages({ "a.png": [800, 400] });
    const { renderer, settle } = fakeRenderer();
    renderer.root.insert(renderer.createNode({ w: 300, h: 300, src: "a.png" }));
    await settle();
    let got: unknown = null;
    renderer.root.insert(renderer.createNode({ w: 300, h: 300, src: "a.png", onLoad: (_n, s) => (got = s) }));
    await settle();
    expect(got).toEqual({ width: 800, height: 400 });
  });
});

describe("pictures after the network failed", () => {
  test("a download that never answers fails at the request's timeout and is tried again", async () => {
    const files: Record<string, [number, number] | null> = { "a.png": [300, 300], "b.png": [50, 50] };
    const calls = fakeImages(files);
    const g = globalThis as Record<string, unknown>;
    const Answering = g.XMLHttpRequest as new () => { url: string; send(): void };
    // The first request for a.png never answers (a socket left half open): only the browser's
    // timeout, when the request has one, ends it.
    let hung = 1;
    g.XMLHttpRequest = class extends (
      (Answering as new () => {
        url: string;
        timeout?: number;
        ontimeout?: (() => void) | null;
        send(): void;
      })
    ) {
      send() {
        if (this.url === "a.png" && hung-- > 0) {
          calls.loads.push(this.url);
          if (this.timeout! > 0 && this.ontimeout) setTimeout(() => this.ontimeout!(), 0);
          return;
        }
        super.send();
      }
    };
    const { renderer, quads, settle } = fakeRenderer({ imageRetry: [1], imageWorker: false });
    renderer.root.insert(renderer.createNode({ w: 300, h: 300, src: "a.png" }));
    for (let i = 0; i < 6 && !quads().some((q) => q.u1 > 0); i++) await settle();
    expect(calls.loads).toEqual(["a.png", "a.png"]);
    expect(quads().filter((q) => q.u1 > 0)).toHaveLength(1);
    // And the preloads, which wait while a node's picture is on its way, go on.
    renderer.preload("b.png", 50, 50);
    for (let i = 0; i < 4 && renderer.stats.preloads; i++) {
      await settle();
      renderer.root.mark(1);
      renderer.flush();
    }
    expect(renderer.stats.preloads).toBe(0);
    expect(calls.loads).toContain("b.png");
  });

  test("a picture given up is asked for again by a node mounted later, and drawn", async () => {
    const files: Record<string, [number, number] | null> = { "p.png": null };
    const calls = fakeImages(files);
    const { renderer, quads, settle } = fakeRenderer({ imageRetry: [1] });
    const errors: unknown[] = [];
    const first = renderer.createNode({ w: 300, h: 300, src: "p.png", onError: (_n, e) => errors.push(e) });
    renderer.root.insert(first);
    for (let i = 0; i < 6 && !errors.length; i++) await settle();
    expect(calls.loads).toHaveLength(2);
    expect(errors).toHaveLength(1);
    // The network comes back; the page is left and opened again (its card made again).
    files["p.png"] = [300, 300];
    renderer.root.remove(first);
    await settle();
    const loads: unknown[] = [];
    renderer.root.insert(renderer.createNode({ w: 300, h: 300, src: "p.png", onLoad: (_n, s) => loads.push(s) }));
    for (let i = 0; i < 4 && !loads.length; i++) await settle();
    expect(calls.loads).toHaveLength(3);
    expect(loads).toEqual([{ width: 300, height: 300 }]);
    expect(quads().filter((q) => q.u1 > 0)).toHaveLength(1);
  });

  test("a node that stays mounted (a page kept hidden) asks again once the picture was given up 30 s ago", async () => {
    const files: Record<string, [number, number] | null> = { "p.png": null };
    const calls = fakeImages(files);
    const { renderer, quads, settle } = fakeRenderer({ imageRetry: [1] });
    const loads: unknown[] = [];
    const errors: unknown[] = [];
    const node = renderer.createNode({
      w: 300,
      h: 300,
      src: "p.png",
      onLoad: (_n, s) => loads.push(s),
      onError: (_n, e) => errors.push(e),
    });
    const page = renderer.createNode({ w: 1920, h: 1080 });
    page.insert(node);
    renderer.root.insert(page);
    for (let i = 0; i < 6 && !errors.length; i++) await settle();
    expect(calls.loads).toHaveLength(2);
    page.hidden = true;
    await settle();
    files["p.png"] = [300, 300];
    // Shown again within 30 s: still given up, nothing is downloaded.
    page.hidden = false;
    await settle();
    expect(calls.loads).toHaveLength(2);
    page.hidden = true;
    await settle();
    const real = performance.now();
    const spy = vi.spyOn(performance, "now").mockImplementation(() => real + 31000);
    try {
      page.hidden = false;
      for (let i = 0; i < 4 && !loads.length; i++) await settle();
    } finally {
      spy.mockRestore();
    }
    expect(calls.loads).toHaveLength(3);
    expect(loads).toEqual([{ width: 300, height: 300 }]);
    expect(quads().filter((q) => q.u1 > 0)).toHaveLength(1);
  });
});

describe("the GPU's limits", () => {
  // The width and height of every texture made (texImage2D with no pixels).
  const made = (gl: ReturnType<typeof fakeRenderer>["gl"]) =>
    gl.texImage2D.filter((c) => c.args[8] === null).map((c) => [c.args[3], c.args[4]] as number[]);

  test("no texture past MAX_TEXTURE_SIZE: an image is decoded at most that big, a file past it gives its error", async () => {
    const calls = fakeImages({ "wide.png": [4000, 100], "big.png": [2000, 100] });
    const errors: string[] = [];
    const { renderer, gl, quads, settle } = fakeRenderer({ imageRetry: [] }, { maxTexture: 1024 });
    renderer.root.insert(renderer.createNode({ w: 3000, h: 100, src: "wide.png" }));
    await settle();
    // Decoded at 1024 across, drawn 3000 wide.
    expect(calls.at(-1)).toMatchObject({ width: 1024, height: 100 });
    expect(
      quads()
        .filter((q) => q.u1 > 0)
        .map((q) => q.x1),
    ).toEqual([3000]);
    const own = fakeRenderer({ imageRetry: [], resizeImages: false }, { maxTexture: 1024 });
    own.renderer.root.insert(
      own.renderer.createNode({ y: 200, w: 500, h: 100, src: "big.png", onError: (_n, e) => errors.push(e.message) }),
    );
    await own.settle();
    await own.settle();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/2000x100/);
    for (const [w, h] of [...made(gl), ...made(own.gl)]) expect(Math.max(w!, h!)).toBeLessThanOrEqual(1024);
    // Not asked for again while its node draws it.
    const loads = calls.loads.length;
    own.renderer.root.mark(1);
    await own.settle();
    expect(calls.loads).toHaveLength(loads);
  });

  test("a text line wider than MAX_TEXTURE_SIZE is cut there, not put on a texture with no storage", () => {
    vi.stubGlobal("document", {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          font: "",
          clearRect() {},
          fillText() {},
          measureText: (text: string) => ({ width: text.length * 10, actualBoundingBoxAscent: 14 }),
        }),
      }),
    });
    try {
      const { renderer, gl, drawn } = fakeRenderer({}, { maxTexture: 1024 });
      renderer.root.insert(renderer.createNode({ text: "x".repeat(300), fontSize: 20 }));
      renderer.flush();
      for (const [w, h] of made(gl)) expect(Math.max(w!, h!)).toBeLessThanOrEqual(1024);
      expect(drawn().map((q) => q.x1 - q.x0)).toEqual([1024]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("without OES_element_index_uint, the quads past 16384 are left out (said once), and the rest is drawn", () => {
    fakeImages({});
    const thrown: unknown[] = [];
    const { renderer, gl, drawn } = fakeRenderer({ onError: (e) => thrown.push(e) }, { noUint: true });
    for (let i = 0; i < 16500; i++)
      renderer.root.insert(
        renderer.createNode({ x: i % 1900, y: Math.floor(i / 1900), w: 1, h: 1, color: 0xff0000ff }),
      );
    expect(() => renderer.flush()).not.toThrow();
    expect(gl.frames).toBe(1);
    expect(drawn()).toHaveLength(16384);
    renderer.root.children[0]!.x = 5;
    renderer.root.insert(renderer.createNode({ w: 1, h: 1, color: 0xff0000ff }));
    renderer.flush();
    expect(gl.frames).toBe(2);
    expect(thrown).toHaveLength(1);
    expect((thrown[0] as Error).message).toMatch(/OES_element_index_uint/);
  });
});

describe("the uploads of a frame", () => {
  // How many of the pictures went up in each frame that uploaded one, until each of `n` nodes shows its picture.
  const frames = async (n: number, w: number, h: number, options = {}) => {
    const files: Record<string, [number, number]> = {};
    for (let i = 0; i < n; i++) files[`p${i}.png`] = [w, h];
    fakeImages(files);
    const r = fakeRenderer(options);
    const counts: number[] = [];
    const ours = () => r.uploads().filter(([a, b]) => a === w && b === h).length;
    let seen = 0;
    r.renderer.onFrame(() => {
      const now = ours();
      if (now > seen) counts.push(now - seen);
      seen = now;
    });
    for (let i = 0; i < n; i++)
      r.renderer.root.insert(
        r.renderer.createNode({ x: (i % 4) * w, y: Math.floor(i / 4) * h, w, h, src: `p${i}.png` }),
      );
    await vi.waitFor(() => expect(ours()).toBe(n), { interval: 5 });
    return counts;
  };

  test("pictures that come together go up a few megabytes a frame, the first of a frame always", async () => {
    // Large landscape pictures (1.3 MB each): one a frame, as many frames as pictures.
    expect(await frames(4, 800, 400)).toEqual([1, 1, 1, 1]);
    // Posters (0.5 MB each): three a frame, under the 2 MB a frame takes by default.
    expect(Math.max(...(await frames(8, 300, 450)))).toBe(3);
    // A picture of exactly the budget goes whole, alone.
    expect(await frames(2, 1024, 512)).toEqual([1, 1]);
  });

  test("uploadByteBudget sets the bytes a frame takes", async () => {
    expect(await frames(4, 800, 400, { uploadByteBudget: 8 * 1024 * 1024 })).toEqual([4]);
  });

  test("a picture past the budget goes up in bands, one a frame, and shows with its last", async () => {
    fakeImages({ "a.png": [800, 400], "b.png": [300, 100] });
    const r = fakeRenderer({ uploadByteBudget: 512 * 1024 });
    // Per frame that uploaded: the sizes it uploaded, and whether the picture was drawn.
    const log: [string[], boolean][] = [];
    let seen = 0;
    r.renderer.onFrame(() => {
      const all = r.uploads();
      if (all.length > seen) log.push([all.slice(seen).map(([w, h]) => w + "x" + h), r.quads().some((q) => q.u1 > 0)]);
      seen = all.length;
    });
    const loads: string[] = [];
    r.renderer.root.insert(r.renderer.createNode({ w: 800, h: 400, src: "a.png", onLoad: () => loads.push("a") }));
    await vi.waitFor(() => expect(loads).toEqual(["a"]), { interval: 5 });
    // 512 KB is 163 rows of 800: 163, 163 and the 74 left, in three frames; drawn after the last.
    expect(log).toEqual([
      [["800x163"], false],
      [["800x163"], false],
      [["800x74"], true],
    ]);
    // The bands lie one under the other on the page.
    const ys = r.gl.texSubImage2D.slice(-3).map((c) => c.args[3] as number);
    expect([ys[1]! - ys[0]!, ys[2]! - ys[1]!]).toEqual([163, 163]);
    // A picture within the budget goes whole.
    r.renderer.root.insert(
      r.renderer.createNode({ y: 500, w: 300, h: 100, src: "b.png", onLoad: () => loads.push("b") }),
    );
    await vi.waitFor(() => expect(loads).toEqual(["a", "b"]), { interval: 5 });
    expect(log.at(-1)![0]).toEqual(["300x100"]);
  });

  test("by default a picture past 2 MB goes up in bands of 2 MB at most (a full HD backdrop in four frames)", async () => {
    fakeImages({ "hd.png": [1920, 1080] });
    const r = fakeRenderer();
    const perFrame: string[][] = [];
    let seen = 0;
    r.renderer.onFrame(() => {
      const all = r.uploads();
      if (all.length > seen) perFrame.push(all.slice(seen).map(([w, h]) => w + "x" + h));
      seen = all.length;
    });
    const loads: string[] = [];
    r.renderer.root.insert(r.renderer.createNode({ w: 1920, h: 1080, src: "hd.png", onLoad: () => loads.push("hd") }));
    await vi.waitFor(() => expect(loads).toEqual(["hd"]), { interval: 5 });
    expect(perFrame).toEqual([["1920x273"], ["1920x273"], ["1920x273"], ["1920x261"]]);
  });

  test("a node that lets its picture go while its bands go up frees its place", async () => {
    fakeImages({ "a.png": [800, 400] });
    const r = fakeRenderer({ uploadByteBudget: 512 * 1024 });
    const node = r.renderer.createNode({ w: 800, h: 400, src: "a.png" });
    // Let go in the frame of its first band.
    const off = r.renderer.onFrame(() => {
      if (!r.uploads().length) return;
      off();
      node.src = null;
    });
    r.renderer.root.insert(node);
    await vi.waitFor(() => expect(r.uploads()).toHaveLength(1), { interval: 5 });
    await r.settle();
    await r.settle();
    // The frame after it sees the node only once it uploaded (the node is written after the uploads):
    // one band more at most, never the last, nothing drawn, and the picture's place is free again.
    expect(r.uploads().length).toBeLessThanOrEqual(2);
    expect(r.quads().some((q) => q.u1 > 0)).toBe(false);
    expect(r.renderer.stats.imageBytes).toBe(0);
    expect(r.renderer.stats.pendingUploads).toBe(0);
  });
});

describe("decoded size", () => {
  test("a picture drawn larger than its file is decoded at the file's size, its shape kept, and fills its box", async () => {
    const calls = fakeImages({ "small.png": [200, 100], "tall.png": [100, 400] });
    const r = fakeRenderer();
    r.renderer.root.insert(r.renderer.createNode({ w: 400, h: 200, src: "small.png" }));
    await r.settle();
    expect(calls.at(-1)).toMatchObject({ width: 200, height: 100 });
    expect(
      r
        .quads()
        .filter((q) => q.u1 > 0)
        .map((q) => [q.x0, q.y0, q.x1, q.y1]),
    ).toEqual([[0, 0, 400, 200]]);
    // Cover: the middle 100 x 50 of the file, larger on both sides, at its own pixels.
    r.renderer.root.insert(r.renderer.createNode({ x: 500, w: 400, h: 200, src: "tall.png", fit: "cover" }));
    await r.settle();
    expect(calls.at(-1)).toMatchObject({ crop: [0, 175, 100, 50], width: 100, height: 50 });
  });

  test("a picture larger than its file on one side only keeps the drawn size", async () => {
    const calls = fakeImages({ "wide.png": [1000, 100] });
    const r = fakeRenderer();
    r.renderer.root.insert(r.renderer.createNode({ w: 500, h: 200, src: "wide.png" }));
    await r.settle();
    expect(calls.at(-1)).toMatchObject({ width: 500, height: 200 });
  });
});

describe("callbacks that throw", () => {
  test("an onLoad that throws goes to onError, and the next events are still sent, once", async () => {
    fakeImages({ "a.png": [10, 10], "b.png": [10, 10] });
    const thrown: unknown[] = [];
    const { renderer, settle } = fakeRenderer({ onError: (e) => thrown.push(e) });
    const bad = new Error("app bug");
    const got: string[] = [];
    renderer.root.insert(
      renderer.createNode({
        w: 100,
        h: 100,
        src: "a.png",
        onLoad: () => {
          got.push("a");
          throw bad;
        },
      }),
    );
    await settle();
    renderer.root.insert(renderer.createNode({ x: 200, w: 100, h: 100, src: "b.png", onLoad: () => got.push("b") }));
    await settle();
    renderer.root.mark(1);
    renderer.flush();
    expect(got).toEqual(["a", "b"]);
    expect(thrown).toEqual([bad]);
  });

  test("an onLayout or onFrame listener that throws does not stop the frames that follow", async () => {
    fakeImages({});
    const thrown: unknown[] = [];
    const { renderer, gl } = fakeRenderer({ onError: (e) => thrown.push(e) });
    const seen: number[] = [];
    renderer.onFrame(() => {
      throw new Error("listener");
    });
    renderer.onFrame((s) => seen.push(s.frames));
    const node = renderer.createNode({
      w: 10,
      h: 10,
      color: 0xff0000ff,
      onLayout: () => {
        throw new Error("layout");
      },
    });
    renderer.root.insert(node);
    renderer.flush();
    node.x = 20;
    renderer.flush();
    expect(gl.frames).toBe(2);
    expect(seen).toHaveLength(2);
    expect(thrown.map((e) => (e as Error).message)).toEqual(["layout", "listener", "layout", "listener"]);
  });

  test("a ticker that throws is taken out and the frames go on", () => {
    fakeImages({});
    const thrown: unknown[] = [];
    const { renderer, gl } = fakeRenderer({ onError: (e) => thrown.push(e) });
    let ticks = 0;
    renderer.addTicker(() => {
      ticks++;
      throw new Error("tick");
    });
    const node = renderer.createNode({ w: 10, h: 10, color: 0xff0000ff });
    renderer.root.insert(node);
    for (let i = 0; i < 3; i++) {
      node.x = i * 10;
      renderer.flush();
    }
    expect(gl.frames).toBe(3);
    expect(ticks).toBe(1);
    expect(thrown).toHaveLength(1);
  });

  test("without onError, what a callback threw is thrown again outside the frame", () => {
    vi.useFakeTimers();
    try {
      fakeImages({});
      const { renderer, gl } = fakeRenderer();
      renderer.onFrame(() => {
        throw new Error("listener");
      });
      renderer.root.insert(renderer.createNode({ w: 10, h: 10, color: 0xff0000ff }));
      expect(() => renderer.flush()).not.toThrow();
      expect(gl.frames).toBe(1);
      expect(() => vi.runOnlyPendingTimers()).toThrow("listener");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("onLayout", () => {
  test("called after the frame with the place in the parent (layout included) and size, only on change", async () => {
    fakeImages({});
    const { renderer, settle } = fakeRenderer();
    const row = renderer.createNode({ layout: "row", gap: 10, x: 50 });
    const a = renderer.createNode({ w: 100, h: 40 });
    const calls: unknown[] = [];
    const b = renderer.createNode({ w: 60, h: 40, y: 5, onLayout: (_n, l) => calls.push(l) });
    row.insert(a);
    row.insert(b);
    renderer.root.insert(row);
    await settle();
    expect(calls).toEqual([{ x: 110, y: 5, w: 60, h: 40 }]);
    // Its parent moved: its place in the parent did not, so no call.
    row.x = 80;
    await settle();
    expect(calls).toHaveLength(1);
    a.w = 150;
    await settle();
    expect(calls.at(-1)).toEqual({ x: 160, y: 5, w: 60, h: 40 });
    b.h = 50;
    await settle();
    expect(calls.at(-1)).toEqual({ x: 160, y: 5, w: 60, h: 50 });
    expect(calls).toHaveLength(3);
  });
});

describe("onLayout callbacks that change the tree", () => {
  test("a callback that removes another node with onLayout: that one is not called", async () => {
    fakeImages({});
    const { renderer, settle } = fakeRenderer();
    const calls: string[] = [];
    const b = renderer.createNode({ w: 10, h: 10, onLayout: () => calls.push("b") });
    const a = renderer.createNode({
      w: 10,
      h: 10,
      onLayout: () => {
        calls.push("a");
        renderer.root.remove(b);
      },
    });
    renderer.root.insert(a);
    renderer.root.insert(b);
    await settle();
    expect(calls).toEqual(["a"]);
  });
});

describe("imageSize", () => {
  test("PNG, GIF, JPEG and WebP headers", () => {
    expect(imageSize(pngHeader(1920, 1080))).toEqual([1920, 1080]);
    expect(imageSize(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x01, 0xf0, 0x00]))).toEqual([320, 240]);
    // SOI, an APP0 of 16 bytes, then SOF0: height 480, width 640.
    const jpeg = new Uint8Array([
      0xff,
      0xd8,
      0xff,
      0xe0,
      0x00,
      0x10,
      ...Array.from({ length: 14 }, () => 0),
      0xff,
      0xc0,
      0x00,
      0x11,
      0x08,
      0x01,
      0xe0,
      0x02,
      0x80,
      0x03,
    ]);
    expect(imageSize(jpeg)).toEqual([640, 480]);
    const riff = (kind: string, body: number[]) =>
      new Uint8Array([
        ...Buffer.from("RIFF"),
        0,
        0,
        0,
        0,
        ...Buffer.from("WEBP"),
        ...Buffer.from(kind),
        0,
        0,
        0,
        0,
        ...body,
      ]);
    // VP8X: canvas width - 1 and height - 1 in 24 bits.
    expect(imageSize(riff("VP8X", [0, 0, 0, 0, 0x7f, 0x07, 0x00, 0x37, 0x04, 0x00]))).toEqual([1920, 1080]);
    // VP8 (lossy): frame tag, start code, 14-bit width and height.
    expect(imageSize(riff("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, 0x80, 0x07, 0x38, 0x04]))).toEqual([1920, 1080]);
    // VP8L: signature, then width - 1 and height - 1 in 14 bits each.
    const v = (1920 - 1) | ((1080 - 1) << 14);
    expect(imageSize(riff("VP8L", [0x2f, v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255]))).toEqual([
      1920, 1080,
    ]);
    expect(imageSize(new Uint8Array([1, 2, 3]))).toEqual([0, 0]);
  });
});

describe("text groups", () => {
  test("a card's year shows only with its title", () => {
    vi.stubGlobal("document", {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          font: "",
          clearRect() {},
          fillText() {},
          measureText: (text: string) => ({ width: text.length * 10, actualBoundingBoxAscent: 14 }),
        }),
      }),
    });
    const r = fakeRenderer();
    const R = r.renderer;
    // "2005" is on the atlas already: another card drew it.
    R.root.insert(R.createNode({ text: "2005", fontSize: 20 }));
    R.flush();
    const card = (x: number, group: boolean) => {
      const c = R.createNode({ x, y: 100, w: 300, h: 100 });
      c.textGroup = group;
      c.insert(R.createNode({ text: "Kamen Rider " + x, fontSize: 20 }));
      c.insert(R.createNode({ y: 40, text: "2005", fontSize: 20 }));
      R.root.insert(c);
    };
    card(0, false);
    card(500, true);
    const at = (x: number) => r.drawn().filter((q) => q.y0 >= 100 && q.x0 >= x - 2 && q.x0 < x + 300).length;
    // Past the upload budget: the new titles wait for the next frame (the first line on the screen never does).
    const first = R.createNode({ text: "first", fontSize: 20 });
    R.root.insert(first, R.root.children[0]);
    let t = 0;
    const spy = vi.spyOn(performance, "now").mockImplementation(() => (t += 5000));
    R.flush();
    spy.mockRestore();
    // Without a group the year shows alone; in one, it waits for its title.
    expect(at(0)).toBe(1);
    expect(at(500)).toBe(0);
    R.flush();
    expect(at(0)).toBe(2);
    expect(at(500)).toBe(2);
    // A new title that waits takes the year away with it until it comes.
    const title = R.root.children[3]!.children[0]!;
    const again = vi.spyOn(performance, "now").mockImplementation(() => (t += 5000));
    first.text = "another first";
    title.text = "Kamen Rider Black";
    R.flush();
    again.mockRestore();
    expect(at(500)).toBe(0);
    R.flush();
    expect(at(500)).toBe(2);
  });
});

describe("translate layers", () => {
  // A layer with one box in it, and the box's quad where the layer's offset puts it.
  const scene = () => {
    const r = fakeRenderer();
    const layer = r.renderer.createNode({ x: 0, y: 0, w: 1000, h: 100 });
    layer.layer = true;
    layer.insert(r.renderer.createNode({ x: 10, y: 10, w: 50, h: 50, color: 0xff0000ff }));
    r.renderer.root.insert(layer);
    r.renderer.flush();
    return { ...r, layer, x: () => r.offsets()[0] };
  };

  test("what waited in a layer until it came near is drawn wherever the layer's move ends, also while something else animates", async () => {
    // The move ends on each of four frames in turn: only one of them looks at once.
    for (let start = 0; start < 4; start++) {
      fakeImages({ "a.png": [100, 100] });
      const { renderer, drawn, settle } = fakeRenderer();
      const sheet = renderer.createNode({ x: 0, y: 9000, w: 1000, h: 100, layer: true });
      sheet.insert(renderer.createNode({ w: 100, h: 100, src: "a.png" }));
      const other = renderer.createNode({ w: 10, h: 10, color: 0xff0000ff });
      renderer.root.insert(sheet);
      renderer.root.insert(other);
      // A spinner elsewhere, on every frame.
      const stop = renderer.addTicker(() => true);
      await settle();
      expect(drawn().filter((q) => q.u1 > 0)).toHaveLength(0);
      for (let i = 0; i < start; i++) {
        other.x = i + 1;
        renderer.flush();
      }
      sheet.y = 100;
      renderer.flush();
      for (let i = 0; i < 3; i++) await settle();
      expect(drawn().filter((q) => q.u1 > 0)).toHaveLength(1);
      stop();
    }
  });

  test("a layer that moves by a fraction of a pixel is drawn where it is, by even steps", () => {
    const { renderer, layer, x } = scene();
    expect(x()).toBe(0);
    const drawn: number[] = [];
    for (let i = 1; i <= 8; i++) {
      layer.x = -0.4 * i;
      renderer.flush();
      drawn.push(x()!);
    }
    // Not 0, -1, -1, -2, -2, -2, -3, -3 (whole pixels): each frame moves 0.4.
    for (let i = 1; i < drawn.length; i++) expect(drawn[i]! - drawn[i - 1]!).toBeCloseTo(-0.4, 5);
  });

  test("a layer that stops between pixels is put on the nearest whole pixel the next frame", () => {
    const { renderer, layer, x } = scene();
    layer.x = -10.4;
    renderer.flush();
    layer.x = -10.7;
    renderer.flush();
    expect(x()).toBeCloseTo(-10.7, 5);
    // It holds still: the next frame draws it on whole pixels, so its text is sharp.
    renderer.flush();
    expect(x()).toBe(-11);
    renderer.flush();
    expect(x()).toBe(-11);
  });

  test("a layer that gets its index late draws what it holds where it is", () => {
    // Every layer index taken: the row is made without one, its box written on the screen. When an
    // index comes free, the row takes it and the box goes into the row's space. Shifted there and not
    // written, its quad kept layer 0 and drew at the row's coordinates (a row's titles over another
    // row on a webOS 4.5 TV, after many pages had made their rails).
    const r = fakeRenderer();
    const others = [];
    for (let i = 1; i < MAX_LAYERS; i++) {
      const n = r.renderer.createNode({ w: 10, h: 10 });
      n.layer = true;
      r.renderer.root.insert(n);
      others.push(n);
    }
    const row = r.renderer.createNode({ x: 500, y: 600, w: 400, h: 100 });
    row.layer = true;
    row.insert(r.renderer.createNode({ x: 10, y: 10, w: 50, h: 50, color: 0xff0000ff }));
    r.renderer.root.insert(row);
    r.renderer.flush();
    expect(row.layerIndex).toBe(0);
    expect(r.onScreen()).toEqual([{ x: 510, y: 610 }]);
    r.renderer.root.remove(others[0]!);
    row.y = 700;
    r.renderer.flush();
    expect(row.layerIndex).toBeGreaterThan(0);
    expect(r.onScreen()).toEqual([{ x: 510, y: 710 }]);
  });

  test("a layer that moves along one axis stays on whole pixels across it", () => {
    const { renderer, layer, x, offsets } = scene();
    layer.y = 10.4;
    renderer.flush();
    renderer.flush();
    expect(offsets()[1]).toBe(10);
    // A line of text that runs sideways: no blur and no shift of its height.
    for (let i = 1; i <= 4; i++) {
      layer.x = -0.4 * i;
      renderer.flush();
      expect(x()).toBeCloseTo(-0.4 * i, 5);
      expect(offsets()[1]).toBe(10);
    }
  });

  test("a new layer is on whole pixels from its first frame", () => {
    const { renderer, offsets } = scene();
    const late = renderer.createNode({ x: 5.4, y: 20.6, layer: true });
    late.insert(renderer.createNode({ w: 10, h: 10, color: 0xffffffff }));
    renderer.root.insert(late);
    renderer.flush();
    expect([offsets()[2], offsets()[3]]).toEqual([5, 21]);
  });

  test("a layer that starts to move in a still one goes on from where its content rested", () => {
    const { renderer, layer, offsets } = scene();
    layer.y = 10.4;
    const inner = renderer.createNode({ x: 0, y: 0.4, layer: true });
    inner.insert(renderer.createNode({ w: 10, h: 10, color: 0xffffffff }));
    layer.insert(inner);
    renderer.flush();
    renderer.flush();
    // As a text at 0.4 in the outer layer is drawn: 10 + 0, not 10.4 + 0.4 rounded.
    expect(offsets()[3]).toBe(10);
    inner.x = -0.6;
    renderer.flush();
    expect(offsets()[2]).toBeCloseTo(-0.6, 5);
    expect(offsets()[3]).toBe(10);
  });

  test("a layer that jumps between pixels is on whole pixels once it holds still", () => {
    const { renderer, layer, x } = scene();
    // The first frame placed it at 0: a jump to a new place is one move, then it holds still.
    layer.x = -20.3;
    renderer.flush();
    renderer.flush();
    expect(x()).toBe(-20);
  });
});

describe("a subtree that leaves the tree and comes back", () => {
  // A card (red) with a title bar (green) and an icon in the bar (blue), drawn once.
  const scene = (layer = false) => {
    const r = fakeRenderer();
    const card = r.renderer.createNode({ x: 100, y: 100, w: 200, h: 200, color: 0xff0000ff });
    card.layer = layer;
    const bar = r.renderer.createNode({ x: 0, y: 150, w: 200, h: 50, color: 0x00ff00ff });
    const icon = r.renderer.createNode({ x: 10, y: 10, w: 30, h: 30, color: 0x0000ffff });
    bar.insert(icon);
    card.insert(bar);
    r.renderer.root.insert(card);
    r.renderer.flush();
    expect(r.drawn()).toHaveLength(3);
    return { ...r, card, bar, icon };
  };
  const boxes = (quads: ReturnType<ReturnType<typeof fakeRenderer>["quads"]>) =>
    quads.map((q) => [q.x0, q.y0, q.x1, q.y1]).sort((a, b) => a[1]! - b[1]! || a[0]! - b[0]!);

  test("inserted again in the same place, all of it is drawn", () => {
    const { renderer, drawn, card } = scene();
    const before = boxes(drawn());
    renderer.root.remove(card);
    renderer.flush();
    expect(drawn()).toHaveLength(0);
    renderer.root.insert(card);
    renderer.flush();
    expect(boxes(drawn())).toEqual(before);
  });

  test("inserted again elsewhere, all of it is drawn at the new place", () => {
    const { renderer, drawn, card } = scene();
    renderer.root.remove(card);
    renderer.flush();
    const holder = renderer.createNode({ x: 500, y: 0, w: 400, h: 400 });
    renderer.root.insert(holder);
    holder.insert(card);
    renderer.flush();
    expect(boxes(drawn())).toEqual([
      [600, 100, 800, 300],
      [600, 250, 800, 300],
      [610, 260, 640, 290],
    ]);
  });

  test("a layer inserted again draws its children", () => {
    const { renderer, drawn, card } = scene(true);
    const before = boxes(drawn());
    renderer.root.remove(card);
    renderer.flush();
    renderer.root.insert(card);
    renderer.flush();
    expect(boxes(drawn())).toEqual(before);
  });

  test("a child removed and inserted again in the same frame is drawn", () => {
    const { renderer, drawn, card, bar } = scene();
    const before = boxes(drawn());
    card.remove(bar);
    card.insert(bar);
    renderer.flush();
    expect(boxes(drawn())).toEqual(before);
  });

  test("changes made while out of the tree are drawn when it comes back", () => {
    const { renderer, drawn, card, icon } = scene();
    renderer.root.remove(card);
    renderer.flush();
    icon.x = 100;
    icon.w = 40;
    renderer.root.insert(card);
    renderer.flush();
    expect(boxes(drawn())).toEqual([
      [100, 100, 300, 300],
      [100, 250, 300, 300],
      [200, 260, 240, 290],
    ]);
  });

  test("inserted again, a child whose place did not change gets no onLayout call", () => {
    const { renderer, card, bar, icon } = scene();
    const calls: string[] = [];
    bar.onLayout = () => calls.push("bar");
    icon.onLayout = () => calls.push("icon");
    renderer.flush();
    calls.length = 0;
    renderer.root.remove(card);
    renderer.flush();
    renderer.root.insert(card);
    renderer.flush();
    expect(calls).toEqual([]);
    icon.x = 20;
    renderer.flush();
    expect(calls).toEqual(["icon"]);
  });

  test("moved straight to another parent, all of it is drawn there", () => {
    const { renderer, drawn, card } = scene();
    const holder = renderer.createNode({ x: 0, y: 400, w: 400, h: 400 });
    renderer.root.insert(holder);
    renderer.flush();
    holder.insert(card);
    renderer.flush();
    expect(boxes(drawn())).toEqual([
      [100, 500, 300, 700],
      [100, 650, 300, 700],
      [110, 660, 140, 690],
    ]);
  });

  test("reordered among its siblings, all of it is still drawn", () => {
    const { renderer, drawn, card } = scene();
    const other = renderer.createNode({ x: 400, y: 100, w: 50, h: 50, color: 0xffffffff });
    renderer.root.insert(other);
    renderer.flush();
    const before = boxes(drawn());
    expect(before).toHaveLength(4);
    renderer.root.insert(card, other);
    renderer.flush();
    expect(boxes(drawn())).toEqual(before);
    renderer.root.insert(card);
    renderer.flush();
    expect(boxes(drawn())).toEqual(before);
  });

  test("hidden and shown again, or faded out and in, all of it is drawn", () => {
    for (const layer of [false, true]) {
      const { renderer, drawn, card } = scene(layer);
      const before = boxes(drawn());
      card.hidden = true;
      renderer.flush();
      expect(drawn()).toHaveLength(0);
      card.hidden = false;
      renderer.flush();
      expect(boxes(drawn())).toEqual(before);
      card.alpha = 0;
      renderer.flush();
      card.alpha = 1;
      renderer.flush();
      expect(boxes(drawn())).toEqual(before);
    }
  });
});

describe("what builds the draw order again", () => {
  const counted = (r: ReturnType<typeof fakeRenderer>) => {
    let rebuilds = 0;
    r.renderer.onFrame((s) => {
      if (s.rebuilt) rebuilds++;
    });
    return () => rebuilds;
  };

  test("a node given another image, loaded or not, draws it without a new order", async () => {
    fakeImages({ "a.png": [100, 100], "b.png": [100, 100], "c.png": [100, 100] });
    const r = fakeRenderer();
    const a = r.renderer.createNode({ x: 0, y: 0, w: 100, h: 100, src: "a.png" });
    const b = r.renderer.createNode({ x: 200, y: 0, w: 100, h: 100, src: "b.png" });
    r.renderer.root.insert(a);
    r.renderer.root.insert(b);
    await r.settle();
    const rebuilds = counted(r);
    const uvOfB = imageQuad(r.quads().filter((q) => q.x0 === 200)).u0;
    // A card a rail reuses: it takes the other card's image.
    a.src = "b.png";
    r.renderer.flush();
    expect(rebuilds()).toBe(0);
    expect(r.drawn().find((q) => q.x0 === 0)!.u0).toBe(uvOfB);
    // An image not loaded yet: its quad waits empty, and the image is drawn in it once it comes.
    a.src = "c.png";
    r.renderer.flush();
    expect(r.drawn().filter((q) => q.x0 === 0)).toEqual([]);
    await r.settle();
    expect(r.drawn().filter((q) => q.x0 === 0)).toHaveLength(1);
    expect(rebuilds()).toBe(0);
  });

  test("an image that comes after its node took another one is not uploaded", async () => {
    fakeImages({ "a.png": [100, 100], "b.png": [50, 50] });
    const r = fakeRenderer();
    const a = r.renderer.createNode({ x: 0, y: 0, w: 100, h: 100, src: "a.png" });
    r.renderer.root.insert(a);
    r.renderer.flush();
    // A card a rail reuses moves on before its image comes.
    a.src = "b.png";
    r.renderer.flush();
    await r.settle();
    // Uploaded: b.png alone (both are decoded at the node's size).
    expect(r.uploads()).toHaveLength(1);
    expect(r.drawn().filter((q) => q.u1 > 0)).toHaveLength(1);
  });

  test("at most 6 pictures load at once, the newest first; one no node wants by its turn is never loaded", async () => {
    // A row of 7 cards a held key reuses 20 times before any picture comes.
    const files: Record<string, [number, number]> = {};
    for (let s = 0; s < 20; s++) for (let c = 0; c < 7; c++) files[`${s}-${c}.png`] = [100, 100];
    const loads = fakeImages(files).loads;
    const r = fakeRenderer();
    const cards = [0, 1, 2, 3, 4, 5, 6].map((c) =>
      r.renderer.createNode({ x: c * 110, y: 0, w: 100, h: 100, src: `0-${c}.png` }),
    );
    for (const n of cards) r.renderer.root.insert(n);
    r.renderer.flush();
    for (let s = 1; s < 20; s++) {
      cards.forEach((n, c) => (n.src = `${s}-${c}.png`));
      r.renderer.flush();
    }
    await r.settle();
    // The first 6, then the last row's 7: the 126 pictures of the rows in between are never asked for.
    expect(loads.length).toBe(13);
    expect(
      loads
        .slice(6)
        .map((u) => u.split("/").pop())
        .sort(),
    ).toEqual(cards.map((_, c) => `19-${c}.png`));
    expect(r.drawn().filter((q) => q.u1 > 0)).toHaveLength(7);
  });

  test("with loadAll every picture loads as soon as it is asked for, in the order asked", async () => {
    const files: Record<string, [number, number]> = {};
    for (let c = 0; c < 10; c++) files[`${c}.png`] = [100, 100];
    const loads = fakeImages(files).loads;
    const r = fakeRenderer({ loadAll: true });
    for (let c = 0; c < 10; c++)
      r.renderer.root.insert(r.renderer.createNode({ x: c * 110, w: 100, h: 100, src: `${c}.png` }));
    r.renderer.flush();
    // All sent at once, none waiting for another to end.
    expect(loads.map((u) => u.split("/").pop())).toEqual(Object.keys(files));
    await r.settle();
    expect(r.drawn().filter((q) => q.u1 > 0)).toHaveLength(10);
  });

  test("with loadAll a picture whose node took another src before it came is uploaded all the same", async () => {
    fakeImages({ "a.png": [100, 100], "b.png": [50, 50] });
    const { renderer, uploads, drawn, settle } = fakeRenderer({ loadAll: true });
    const n = renderer.createNode({ w: 100, h: 100, src: "a.png" });
    renderer.root.insert(n);
    renderer.flush();
    n.src = "b.png";
    n.w = n.h = 50;
    renderer.flush();
    await settle();
    expect(uploads()).toEqual([
      [100, 100],
      [50, 50],
    ]);
    expect(drawn().filter((q) => q.u1 > 0)).toHaveLength(1);
  });

  test("with loadAll a hidden node loads its picture, and a restored context puts every picture back where it was", async () => {
    fakeImages({ "a.png": [100, 100], "b.png": [200, 100], "c.png": [50, 50] });
    const { renderer, gl, drawn, uploads, settle } = fakeRenderer({ loadAll: true });
    const a = renderer.createNode({ x: 0, w: 100, h: 100, src: "a.png" });
    const b = renderer.createNode({ x: 0, w: 200, h: 100, src: "b.png", hidden: true });
    const page = renderer.createNode({ w: 1920, h: 1080, alpha: 0 });
    page.insert(renderer.createNode({ x: 300, w: 50, h: 50, src: "c.png" }));
    renderer.root.insert(a);
    renderer.root.insert(b);
    renderer.root.insert(page);
    await settle();
    // Each one, shown or not, in the order of the tree.
    expect(uploads()).toEqual([
      [100, 100],
      [200, 100],
      [50, 50],
    ]);
    expect(drawn().filter((q) => q.u1 > 0)).toHaveLength(1);
    const places = () => gl.texSubImage2D.slice(-3).map((u) => u.args.slice(2, 4));
    const before = places();
    // Other frames, then the context lost: only b shows when it comes back.
    a.hidden = true;
    b.hidden = false;
    await settle();
    expect(uploads()).toHaveLength(3);
    gl.loseContext();
    gl.restoreContext();
    await settle();
    expect(uploads().slice(3)).toEqual(uploads().slice(0, 3));
    expect(places()).toEqual(before);
    expect(drawn().filter((q) => q.u1 > 0)).toHaveLength(1);
  });

  test("a leaf at alpha 0 draws nothing and is drawn again without a new order", () => {
    const r = fakeRenderer();
    const page = r.renderer.createNode({ x: 0, y: 0, w: 1000, h: 1000 });
    page.insert(r.renderer.createNode({ x: 0, y: 0, w: 100, h: 100, color: 0xff0000ff }));
    const ring = r.renderer.createNode({ x: 300, y: 0, w: 100, h: 100, color: 0x00ff00ff });
    page.insert(ring);
    r.renderer.root.insert(page);
    r.renderer.flush();
    const rebuilds = counted(r);
    const before = r.drawn().map((q) => [q.x0, q.y0, q.x1, q.y1]);
    ring.alpha = 0;
    r.renderer.flush();
    expect(r.drawn().map((q) => q.x0)).toEqual([0]);
    ring.alpha = 1;
    r.renderer.flush();
    expect(r.drawn().map((q) => [q.x0, q.y0, q.x1, q.y1])).toEqual(before);
    expect(rebuilds()).toBe(0);
    // A parent at alpha 0 still leaves its children out: the order is built again.
    page.alpha = 0;
    r.renderer.flush();
    expect(r.drawn()).toEqual([]);
    expect(rebuilds()).toBe(1);
  });

  test("a card moved to another place of its row keeps its quads and the order, unless it then overlaps another", () => {
    const r = fakeRenderer();
    const row = r.renderer.createNode({ x: 0, y: 0, w: 2000, h: 300 });
    row.layer = true;
    // A backdrop under every card, before and after the move.
    row.insert(r.renderer.createNode({ x: 0, y: 0, w: 2000, h: 300, color: 0x202020ff }));
    const places = [0, 1, 2, 3].map((i) => r.renderer.createNode({ x: i * 300, y: 0, w: 250, h: 300 }));
    for (const p of places) row.insert(p);
    const card = r.renderer.createNode({ x: 0, y: 0, w: 250, h: 300, color: 0xff0000ff });
    card.insert(r.renderer.createNode({ x: 10, y: 250, w: 100, h: 40, color: 0x00ff00ff }));
    places[0]!.insert(card);
    places[1]!.insert(r.renderer.createNode({ x: 0, y: 0, w: 250, h: 300, color: 0x0000ffff }));
    r.renderer.root.insert(row);
    r.renderer.flush();
    const rebuilds = counted(r);
    // A rail reuses it for its fourth place.
    places[3]!.insert(card);
    r.renderer.flush();
    expect(rebuilds()).toBe(0);
    expect(r.drawn().map((q) => [q.x0, q.y0, q.x1, q.y1])).toEqual(
      expect.arrayContaining([
        [900, 0, 1150, 300],
        [910, 250, 1010, 290],
      ]),
    );
    expect(r.drawn()).toHaveLength(4);
    // Onto the card of the second place: which is drawn on top matters, the order is built again.
    places[1]!.insert(card);
    r.renderer.flush();
    expect(rebuilds()).toBe(1);
  });

  test("a fill that turns transparent and comes back draws without a new order", () => {
    const r = fakeRenderer();
    const box = r.renderer.createNode({ x: 0, y: 0, w: 100, h: 100, color: 0xff0000ff });
    r.renderer.root.insert(box);
    r.renderer.flush();
    const rebuilds = counted(r);
    box.color = 0x00000000;
    r.renderer.flush();
    expect(r.drawn()).toEqual([]);
    // The order is built while it is empty (another node comes): it keeps its place in it.
    r.renderer.root.insert(r.renderer.createNode({ x: 200, y: 0, w: 50, h: 50, color: 0x00ff00ff }));
    r.renderer.flush();
    expect(rebuilds()).toBe(1);
    box.color = 0x0000ffff;
    r.renderer.flush();
    expect(r.drawn().map((q) => [q.x0, q.y0, q.x1, q.y1])).toEqual([
      [0, 0, 100, 100],
      [200, 0, 250, 50],
    ]);
    expect(rebuilds()).toBe(1);
  });
});

describe("clips in translate layers", () => {
  // A home screen: a page layer with rails, each a clip around a layer of cards. `rebuild` builds
  // the draw order again every frame (the old way), to compare with.
  const scene = (rebuild = false) => {
    const r = fakeRenderer();
    const page = r.renderer.createNode({ x: 0, y: 0, w: 1920, h: 2000 });
    page.layer = true;
    const rails: {
      clip: ReturnType<typeof r.renderer.createNode>;
      content: ReturnType<typeof r.renderer.createNode>;
    }[] = [];
    for (let i = 0; i < 4; i++) {
      const clip = r.renderer.createNode({ x: 100, y: 50 + i * 300, w: 1700, h: 260, clip: true });
      const content = r.renderer.createNode({ x: 0, y: 0, w: 4000, h: 260 });
      content.layer = true;
      for (let c = 0; c < 12; c++)
        content.insert(r.renderer.createNode({ x: c * 320, y: 0, w: 300, h: 260, color: 0x336699ff + c }));
      clip.insert(content);
      page.insert(clip);
      rails.push({ clip, content });
    }
    r.renderer.root.insert(page);
    r.renderer.flush();
    let rebuilds = 0;
    r.renderer.onFrame((s) => {
      if (s.rebuilt) rebuilds++;
    });
    const flush = () => {
      if (rebuild) page.owner!.invalidateDisplay();
      r.renderer.flush();
    };
    return { ...r, page, rails, flush, rebuilds: () => rebuilds };
  };

  test("a page layer that scrolls moves the rails' scissors without building the draw order again", () => {
    const { page, flush, rebuilds, scissors } = scene();
    for (let i = 1; i <= 30; i++) {
      page.y = -10 * i;
      flush();
    }
    expect(rebuilds()).toBe(0);
    // The first rail's scissor where the page put it: 50 - 300.
    expect(scissors()).toContainEqual([100, -250, 1700, 260]);
    expect(scissors()).toContainEqual([100, 50, 1700, 260]);
  });

  test("a rail's layer that scrolls builds no draw order and keeps its scissor", () => {
    const { rails, flush, rebuilds, scissors } = scene();
    const before = scissors().slice();
    for (let i = 1; i <= 30; i++) {
      rails[1]!.content.x = -12 * i;
      flush();
    }
    expect(rebuilds()).toBe(0);
    expect(scissors()).toEqual(before);
  });

  test("a clip node in a layer that moves or grows moves its scissor without a rebuild", () => {
    const { rails, flush, rebuilds, scissors } = scene();
    rails[2]!.clip.x = 140;
    rails[2]!.clip.w = 1600;
    flush();
    expect(rebuilds()).toBe(0);
    expect(scissors()).toContainEqual([140, 650, 1600, 260]);
  });

  test("draws the same quads with the same scissors as a draw order built every frame", () => {
    const a = scene();
    const b = scene(true);
    for (let i = 1; i <= 24; i++) {
      for (const s of [a, b]) {
        s.page.y = -13.5 * i;
        s.rails[i % 4]!.content.x = -21.25 * i;
        if (i === 12) s.rails[3]!.clip.h = 200;
        s.flush();
      }
      expect(a.drawn()).toEqual(b.drawn());
      expect(a.scissors()).toEqual(b.scissors());
      expect(a.offsets()).toEqual(b.offsets());
    }
    expect(a.rebuilds()).toBe(0);
    expect(b.rebuilds()).toBe(24);
  });
});

describe("a GPU short of memory", () => {
  // One image page holds 4 pictures of 900x900. A row (a translate layer) of 8 cards, 1000 apart.
  const scene = async () => {
    const files: Record<string, [number, number]> = {};
    for (let i = 0; i < 8; i++) files[`${i}.png`] = [900, 900];
    fakeImages(files);
    const r = fakeRenderer({}, { imagePages: 1 });
    const row = r.renderer.createNode({ x: 0, y: 0, w: 8000, h: 900 });
    row.layer = true;
    for (let i = 0; i < 8; i++)
      row.insert(r.renderer.createNode({ x: i * 1000, y: 0, w: 900, h: 900, src: `${i}.png` }));
    r.renderer.root.insert(row);
    await r.settle();
    // The pictures drawn, by the card's place in the row; the screen is 1920 wide.
    const placed = () =>
      r
        .drawn()
        .filter((q) => q.u1 > 0)
        .map((q) => q.x0 / 1000)
        .sort((a, b) => a - b);
    const shown = () =>
      placed().filter((i) => i * 1000 + 900 + (r.offsets()[0] || 0) > 0 && i * 1000 + (r.offsets()[0] || 0) < 1920);
    return { ...r, row, shown, placed };
  };

  test("cards of a layer far off the screen give their pictures up for those that come into view", async () => {
    const { renderer, row, shown, placed, settle } = await scene();
    expect(shown()).toEqual([0, 1]);
    // Cards 5 to 7 come; 0 to 2 (loaded) are far off the screen and still in the draw order.
    row.x = -5000;
    renderer.flush();
    await settle();
    await settle();
    expect(shown()).toEqual([5, 6]);
    // The cards far off the screen draw no picture: their place on the page went to the others.
    expect(placed().filter((i) => i < 3)).toEqual([]);
    expect(renderer.stats.imageBytes).toBeLessThanOrEqual(2048 * 2048 * 4);
    // The stats say the GPU refused a page and the budget came down to the page it has.
    expect(renderer.stats.imageRefused).toBeGreaterThan(0);
    expect(renderer.stats.imageBudget).toBe(2048 * 2048 * 4);
    expect(renderer.stats.textRefused).toBe(0);
    expect(renderer.stats.textBudget).toBe(16 * 1024 * 1024);
    // Back: the cards near the screen ask for their pictures again.
    row.x = 0;
    renderer.flush();
    await settle();
    await settle();
    expect(shown()).toEqual([0, 1]);
  });
});

describe("a GPU short of memory: what waits comes back by itself", () => {
  test("quads written before the GPU had no memory for a larger vertex buffer are drawn again once it has", async () => {
    const r = fakeRenderer();
    const add = (from: number, n: number) => {
      for (let i = from; i < from + n; i++)
        r.renderer.root.insert(
          r.renderer.createNode({ x: (i % 40) * 40, y: Math.floor(i / 40) * 20, w: 30, h: 10, color: 0xff0000ff }),
        );
    };
    add(0, 600);
    r.renderer.flush();
    expect(r.drawn()).toHaveLength(600);
    // A buffer for 1024 quads is all the GPU holds: the store for 2048 comes with nothing in it.
    r.gpu.bufferBytes = r.gl.vertexBytes();
    add(600, 600);
    r.renderer.flush();
    expect(r.drawn().length).toBeLessThan(1200);
    // Memory again (pages let go elsewhere): every quad comes back with no change to any node.
    r.gpu.bufferBytes = undefined;
    const frames = r.gl.frames;
    await new Promise((done) => setTimeout(done, 300));
    r.renderer.flush();
    expect(r.gl.frames).toBeGreaterThan(frames);
    expect(r.drawn()).toHaveLength(1200);
  });

  test("text lines of a layer far off the screen give their place up for those that come into view", async () => {
    vi.stubGlobal("document", {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          font: "",
          clearRect() {},
          fillText() {},
          measureText: (text: string) => ({ width: text.length * 10, actualBoundingBoxAscent: 140 }),
        }),
      }),
    });
    // One text page (2048 x 512) holds 4 lines of 900 x 240. A row (a translate layer) of 8 lines, 1000 apart.
    const r = fakeRenderer({}, { textPages: 1 });
    const row = r.renderer.createNode({ x: 0, y: 0, w: 8000, h: 240 });
    row.layer = true;
    for (let i = 0; i < 8; i++)
      row.insert(
        r.renderer.createNode({ x: i * 1000, y: 0, text: String(i).repeat(88), fontSize: 200, lineHeight: 240 }),
      );
    r.renderer.root.insert(row);
    await r.settle();
    const shown = () =>
      r
        .drawn()
        .filter((q) => q.u1 > 0)
        .map((q) => Math.round((q.x0 + (r.offsets()[0] || 0)) / 1000) + 0)
        .filter((i) => i >= 0 && i < 2)
        .sort((a, b) => a - b);
    expect(shown()).toEqual([0, 1]);
    row.x = -5000;
    r.renderer.flush();
    for (let i = 0; i < 3; i++) await r.settle();
    expect(shown()).toEqual([0, 1]);
    vi.unstubAllGlobals();
  });
});

describe("a deleted texture page", () => {
  test("a quad kept empty while its next picture loads never binds its last picture's page once that page is deleted", async () => {
    fakeImages({ "a.png": [100, 100] });
    // No byte to spare: a picture no quad drew for 2 frames is evicted, and its page with it. The
    // missing picture is not tried again (it would be, in a later test's files).
    const { renderer, gl, settle } = fakeRenderer({ imageBudget: 0, imageRetry: [] });
    const card = renderer.createNode({ x: 20, y: 20, w: 100, h: 100, src: "a.png" });
    const other = renderer.createNode({ x: 200, w: 50, h: 50, color: 0xff0000ff });
    renderer.root.insert(card);
    renderer.root.insert(other);
    await settle();
    expect(gl.drawTextures.filter(Boolean)).not.toHaveLength(0);
    // The card's next picture never comes (a reused card on a slow network): its quad waits, empty.
    card.set({ src: "missing.png" });
    renderer.flush();
    // Each frame's draw calls bind no texture deleted by then.
    const boundDeleted: object[] = [];
    const check = () => {
      for (const t of gl.drawTextures) if (t && gl.deletedTextures.includes(t)) boundDeleted.push(t);
    };
    for (let i = 0; i < 8; i++) {
      // Frames that draw: a node that moves, and one that comes (the draw order built again).
      other.set({ x: 200 + i });
      if (i === 2) renderer.root.insert(renderer.createNode({ x: 400, w: 10, h: 10, color: 0x00ff00ff }));
      renderer.flush();
      check();
    }
    await settle();
    check();
    expect(gl.deletedTextures).toHaveLength(1);
    expect(boundDeleted).toEqual([]);
  });

  test("after a context loss the lost pages are let go without a call to the new context, and the pictures come back", async () => {
    fakeImages({ "a.png": [100, 100] });
    const { renderer, gl, drawn, settle } = fakeRenderer();
    renderer.root.insert(renderer.createNode({ x: 20, y: 20, w: 100, h: 100, src: "a.png" }));
    await settle();
    expect(drawn()).toHaveLength(1);
    const old = gl.createdTextures.slice();
    gl.loseContext();
    gl.restoreContext();
    await settle();
    expect(gl.deletedTextures.filter((t) => old.includes(t))).toEqual([]);
    expect(gl.drawTextures.filter((t) => t && old.includes(t))).toEqual([]);
    expect(drawn()).toHaveLength(1);
  });

  test("a context loss calls onContextLost; the restore draws everything again, where it was", async () => {
    fakeImages({ "a.png": [100, 100] });
    let losses = 0;
    const { renderer, gl, drawn, onScreen, settle } = fakeRenderer({ onContextLost: () => losses++ });
    const rail = renderer.createNode({ y: 200, w: 1920, h: 300, layer: true });
    rail.insert(renderer.createNode({ x: 20, w: 100, h: 100, src: "a.png" }));
    rail.insert(renderer.createNode({ x: 200, w: 300, h: 40, color: 0x00ff00ff }));
    rail.insert(renderer.createNode({ x: 600, w: 100, h: 100, color: 0xff0000ff, radius: 8 }));
    renderer.root.insert(rail);
    await settle();
    rail.x = -10;
    await settle();
    const before = onScreen();
    expect(drawn()).toHaveLength(3);
    gl.loseContext();
    expect(losses).toBe(1);
    // Nothing is drawn while it is lost.
    const frames = gl.frames;
    rail.x = -20;
    renderer.flush();
    expect(gl.frames).toBe(frames);
    rail.x = -10;
    gl.restoreContext();
    await settle();
    await settle();
    expect(drawn()).toHaveLength(3);
    expect(onScreen()).toEqual(before);
  });
});

describe("each picture is downloaded once", () => {
  // One image page holds 4 pictures of 900x900. Two pages of 4 cards each (translate layers, as a
  // page that scrolls; plain boxes with `layered` false), at the same place: one shown, the other
  // kept hidden behind it.
  const scene = (layered = true) => {
    const files: Record<string, [number, number]> = {};
    for (let i = 0; i < 8; i++) files[`${i}.png`] = [900, 900];
    const images = fakeImages(files);
    const r = fakeRenderer({}, { imagePages: 1 });
    const page = (from: number) => {
      const p = r.renderer.createNode({ x: 0, y: 0, w: 1920, h: 1080 });
      p.layer = layered;
      for (let i = 0; i < 4; i++)
        p.insert(
          r.renderer.createNode({ x: (i % 2) * 950, y: (i >> 1) * 950, w: 900, h: 900, src: `${from + i}.png` }),
        );
      r.renderer.root.insert(p);
      return p;
    };
    const a = page(0);
    const b = page(4);
    b.hidden = true;
    const rest = async () => {
      for (let i = 0; i < 3; i++) {
        await new Promise((done) => setTimeout(done, 300));
        await r.settle();
      }
    };
    const pictures = () => r.drawn().filter((q) => q.u1 > 0).length;
    return { ...r, images, a, b, rest, pictures };
  };

  test("a page kept hidden loads no picture, so it never evicts what shows nor asks again and again", async () => {
    const { images, rest, pictures, renderer } = scene();
    const decodes = () => images.filter((c) => !c.band).length;
    await rest();
    expect(pictures()).toBe(4);
    expect([...images.loads].sort()).toEqual(["0.png", "1.png", "2.png", "3.png"]);
    expect(decodes()).toBe(4);
    const cuts = images.length;
    const frames = renderer.stats.frames;
    await rest();
    // Nothing left to do: no decode, no band cut, no frame.
    expect(decodes()).toBe(4);
    expect(images).toHaveLength(cuts);
    expect(renderer.stats.frames).toBe(frames);
  });

  test("pages shown in turn decode their pictures again from the files kept, never downloading one twice", async () => {
    const { images, a, b, rest, pictures, renderer } = scene();
    await rest();
    for (let round = 0; round < 3; round++) {
      a.hidden = true;
      b.hidden = false;
      renderer.flush();
      await rest();
      expect(pictures()).toBe(4);
      a.hidden = false;
      b.hidden = true;
      renderer.flush();
      await rest();
      expect(pictures()).toBe(4);
    }
    // Only 4 pictures fit: each page's were evicted for the other's and decoded again each time.
    expect(images.filter((c) => !c.band).length).toBeGreaterThan(8);
    expect(images.loads).toHaveLength(8);
    expect(new Set(images.loads).size).toBe(8);
  }, 20000);

  // A page shown again where it was moves nothing: its cards are written again for what they lost
  // while hidden, not only moved by nothing (a genre grid blank after Back, on an LG webOS 4.5 TV).
  test.each([
    ["boxes", false, false],
    ["layers, while something animates", true, true],
  ])(
    "a page shown again asks for the pictures it lost while hidden (%s)",
    async (_, layered, animating) => {
      const { images, a, b, rest, pictures, renderer } = scene(layered);
      if (animating) renderer.addTicker(() => true);
      await rest();
      expect(pictures()).toBe(4);
      for (let round = 0; round < 3; round++) {
        a.hidden = true;
        b.hidden = false;
        renderer.flush();
        await rest();
        expect(pictures()).toBe(4);
        a.hidden = false;
        b.hidden = true;
        renderer.flush();
        await rest();
        expect(pictures()).toBe(4);
      }
      expect(new Set(images.loads).size).toBe(8);
    },
    20000,
  );

  test("with imageFiles 0 the files are not kept: a picture decoded again is downloaded again", async () => {
    const files: Record<string, [number, number]> = { "a.png": [100, 100] };
    const images = fakeImages(files);
    const r = fakeRenderer({ imageFiles: 0 });
    const node = r.renderer.createNode({ x: 0, y: 0, w: 100, h: 100, src: "a.png" });
    r.renderer.root.insert(node);
    await r.settle();
    node.w = 50;
    await r.settle();
    expect(images.loads).toEqual(["a.png", "a.png"]);
  });
});
