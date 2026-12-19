// Checks the pixels of @js-stack/renderer/subpixel in headless Chrome: things that move 0.3 px a frame
// move by even steps, what is on whole pixels is drawn as without the option, boxes that share an edge
// show no seam, a frame drawn after others is the frame drawn first, and (with the option and without)
// an icon put where a freed picture was in the atlas shows nothing of it at its edges. Run `pnpm build` first
// (CHROME_PATH if Chrome is not in a usual place). `--cost` also measures what a frame costs, with the
// option and without (not checked: it depends on the machine).
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { rolldown } from "rolldown";

const CHROME = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((p) => p && existsSync(p));
/** The most the step of a frame may deviate (RMS, pixels). */
const DEVIATION = 0.02;

const entry = "\0subpixel-check";
const bundle = await rolldown({
  input: entry,
  logLevel: "silent",
  plugins: [
    {
      name: "entry",
      resolveId: (id, from) =>
        id === entry
          ? id
          : from === entry
            ? new URL(`../packages/renderer/dist/${id}.js`, import.meta.url).pathname
            : null,
      load: (id) =>
        id === entry
          ? 'export { createRenderer } from "index"; export { subpixel } from "subpixel"; export { resize } from "resize";'
          : null,
    },
  ],
});
const { output } = await bundle.generate({ format: "iife", name: "R" });
await bundle.close();

// In the page: `make(on, w, h)` is a renderer with its nodes and its pixels (RGBA, top row first).
const HELPERS = `
const decoder = {
  worker: false,
  decode(url, w, h) {
    // "flat" is white; "photo" has a pattern of its own in each texel.
    const size = url === "flat" ? 40 : 60;
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const x = c.getContext("2d");
    x.fillStyle = "#fff";
    x.fillRect(0, 0, size, size);
    if (url !== "flat")
      for (let i = 0; i < size; i++)
        for (let j = 0; j < size; j++) {
          x.fillStyle = "rgb(" + ((i * 37 + j * 91) % 256) + "," + ((i * 11) % 256) + "," + ((j * 53) % 256) + ")";
          x.fillRect(j, i, 1, 1);
        }
    return Promise.resolve({ source: c, width: size, height: size, opaque: true, nw: size, nh: size, close() {} });
  },
  destroy() {},
};
window.make = (on, w, h, o) => {
  const canvas = document.createElement("canvas");
  const renderer = R.createRenderer(Object.assign({
    canvas, width: w, height: h, uploadBudget: 1e6, resizeImages: false, imageDecoder: decoder,
    subpixel: on ? R.subpixel : undefined, contextAttributes: { preserveDrawingBuffer: true },
  }, o));
  const gl = canvas.getContext(o && o.webgl2 ? "webgl2" : "webgl");
  const add = (props, parent) => {
    const n = renderer.createNode(props);
    (parent || renderer.root).insert(n);
    return n;
  };
  const pixels = () => {
    const px = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const row = canvas.width * 4;
    const out = new Uint8Array(px.length);
    for (let y = 0; y < canvas.height; y++) out.set(px.subarray(y * row, (y + 1) * row), (canvas.height - 1 - y) * row);
    return out;
  };
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      renderer.flush();
      await new Promise((r) => setTimeout(r, 2));
    }
    renderer.flush();
  };
  const glError = () => gl.getError();
  return { renderer, canvas, add, pixels, settle, glError };
};
// The center of what is drawn in white on black (its green channel).
window.center = (px, w) => {
  let s = 0, sx = 0, sy = 0;
  for (let i = 0; i < px.length; i += 4) {
    const p = i / 4;
    s += px[i + 1];
    sx += px[i + 1] * (p % w);
    sy += px[i + 1] * Math.floor(p / w);
  }
  return [sx / s, sy / s];
};
// Pixels that differ between two pictures, and the largest difference of a channel.
window.diff = (a, b) => {
  let n = 0, max = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d) n++;
    if (d > max) max = d;
  }
  return [n, max];
};`;

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(e.message));
page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
await page.evaluate(output[0].code.replace(/^(var|let|const) R\b/, "window.R") + HELPERS);
const errors = [];
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) errors.push(message);
};

// --- even steps ---
const SCENES = {
  text: { text: "Slow motion 24", fontSize: 32 },
  "centered text": { text: "Slow motion 24", fontSize: 32, w: 301, textAlign: "center" },
  "square box": { w: 40, h: 40, color: "#ffffff" },
  "thin box": { w: 60, h: 1, color: "#ffffff" },
  "square image": { w: 40, h: 40, src: "flat" },
  "box, radius 8": { w: 40, h: 40, color: "#ffffff", radius: 8 },
  "image, radius 8": { w: 40, h: 40, src: "flat", radius: 8 },
  "box with a border": { w: 40, h: 40, color: "#ffffff", border: { width: 3, color: "#ffffff" } },
  "clip of a still box": { w: 40, h: 40, clip: true, still: true },
  "clip in a layer": { w: 40, h: 40, clip: true, layer: true },
  "text in a layer": { text: "Slow motion 24", fontSize: 32, layer: true },
};
const steps = (on) =>
  page.evaluate(
    async ([scenes, on]) => {
      const out = {};
      for (const name in scenes) {
        const { still, layer, ...props } = scenes[name];
        const r = make(on, 400, 120);
        const holder = layer ? r.add({ layer: true, w: 400, h: 120 }) : undefined;
        const n = r.add(props, holder);
        const inner = props.clip ? r.add({ x: -200, y: -200, w: 800, h: 600, color: "#ffffff" }, n) : null;
        const moves = holder || n;
        const place = (f) => {
          moves.x = 20.15 + 0.3 * f;
          moves.y = 15.05 + 0.3 * f;
          // The box under a moving clip keeps its place on the stage.
          if (still) inner.set({ x: -200 - moves.x, y: -200 - moves.y });
        };
        place(0);
        await r.settle();
        const at = [];
        for (let f = 0; f < 50; f++) {
          place(f);
          r.renderer.flush();
          at.push(center(r.pixels(), 400));
        }
        const rms = (k) => {
          let s = 0;
          for (let f = 1; f < at.length; f++) s += (at[f][k] - at[f - 1][k] - 0.3) ** 2;
          return Math.sqrt(s / (at.length - 1));
        };
        out[name] = [rms(0), rms(1), r.glError()];
        r.renderer.destroy();
      }
      return out;
    },
    [SCENES, on],
  );
const off = await steps(false);
const on = await steps(true);
for (const name in SCENES)
  check(
    on[name][0] < DEVIATION && on[name][1] < DEVIATION && !on[name][2],
    `${name}: steps of 0.3 px deviate by ${on[name][0].toFixed(4)} px across, ${on[name][1].toFixed(4)} down (without the option ${off[name][0].toFixed(2)}, ${off[name][1].toFixed(2)})`,
  );

// --- on whole pixels: the same picture as without the option ---
const whole = await page.evaluate(async () => {
  const scene = async (on) => {
    const r = make(on, 640, 360, { clearColor: "#204060" });
    const row = r.add({ x: 10, y: 10, w: 600, h: 60, color: "#111111", layout: "row", gap: 10, align: "center" });
    for (const text of ["Home", "Movies", "Series"]) r.add({ text, w: 120, fontSize: 24, lineHeight: 30 }, row);
    r.add({ x: 10, y: 80, w: 60, h: 60, src: "photo" });
    r.add({ x: 80, y: 80, w: 60, h: 60, src: "photo", radius: 12, border: { width: 3, color: "#ff8800" } });
    r.add({ x: 150, y: 80, w: 60, h: 60, color: "#ff0000", colorEnd: "#0000ff88", gradient: "vertical" });
    r.add({ x: 150, y: 150, w: 60, h: 8, color: "#00ff00", colorEnd: "#ff00ff", gradient: "horizontal" });
    r.add({ x: 220, y: 80, w: 60, h: 60, color: "#00aa00", radius: 60 });
    r.add({ x: 300, y: 80, w: 60, h: 60, color: "#ffffff", shadow: { color: "#000000cc", blur: 12, y: 4 } });
    const clip = r.add({ x: 380, y: 80, w: 50, h: 50, clip: true });
    r.add({ x: -10, y: -10, w: 60, h: 60, src: "photo" }, clip);
    const layer = r.add({ x: 10, y: 160, w: 600, h: 60, layer: true });
    r.add({ x: 5, y: 5, text: "A line in a layer", fontSize: 32 }, layer);
    r.add({ x: 10, y: 240, w: 300, text: "Two lines of text that wrap at the box", fontSize: 20, alpha: 0.6 });
    await r.settle();
    const px = r.pixels();
    r.renderer.destroy();
    return px;
  };
  return diff(await scene(false), await scene(true));
});
check(
  whole[1] === 0,
  `on whole pixels: ${whole[0]} channels differ from the picture without the option (max ${whole[1]})`,
);

// --- text that rests ---
const rest = await page.evaluate(async () => {
  // Where centering puts it depends on the text's odd size; its fraction must not.
  const draw = async (on, build) => {
    const r = make(on, 400, 100);
    build(r);
    await r.settle();
    const px = r.pixels();
    r.renderer.destroy();
    return px;
  };
  // How sharp: the squared differences between neighbors.
  const sharp = (px) => {
    let g = 0;
    for (let i = 4; i < px.length; i += 4)
      g += (px[i + 1] - px[i - 3]) ** 2 + (i >= 1600 ? (px[i + 1] - px[i - 1599]) ** 2 : 0);
    return g;
  };
  let worst = 1;
  for (const text of ["Play", "Plays", "Watch it", "Settings", "Search"])
    for (const build of [
      (r) => r.add({ text, fontSize: 24, w: 400, textAlign: "center", y: 10 }),
      (r) => r.add({ text, fontSize: 24, w: 300, textAlign: "right", y: 10 }),
      (r) =>
        r.add({ text, fontSize: 24 }, r.add({ w: 400, h: 100, layout: "row", justify: "center", align: "center" })),
    ])
      worst = Math.min(worst, sharp(await draw(true, build)) / sharp(await draw(false, build)));
  return worst;
});
check(rest > 0.999, `text at rest, aligned or centered: ${(rest * 100).toFixed(1)}% as sharp as without the option`);

// --- seams ---
const seams = await page.evaluate(async () => {
  const out = {};
  // Every pixel inside the joined shape must be the color of one box alone.
  const run = async (name, build, want) => {
    let worst = 0;
    for (const f of [0.1, 0.3, 0.5, 0.75, 0.9]) {
      const r = make(true, 120, 120, { clearColor: "#000000" });
      build(r, 10 + f);
      await r.settle();
      const px = r.pixels();
      for (let y = 14; y < 66; y++)
        for (let x = 14; x < 66; x++)
          for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(px[(y * 120 + x) * 4 + c] - want));
      r.renderer.destroy();
    }
    out[name] = worst;
  };
  const grid =
    (props, size = 20) =>
    (r, at) => {
      for (let i = 0; i < 3; i++)
        for (let j = 0; j < 3; j++) r.add({ x: at + j * size, y: at + i * size, w: size, h: size, ...props });
    };
  await run("boxes", grid({ color: "#ffffff" }), 255);
  await run("half transparent boxes", grid({ color: "#ffffff80" }), 128);
  await run(
    "boxes at alpha 0.3",
    grid({ color: "#ffffff", alpha: 0.3 }),
    Math.round((255 * Math.round(0.3 * 255)) / 255),
  );
  await run("images", grid({ src: "flat" }), 255);
  await run("boxes of fractional sizes", grid({ color: "#ffffff" }, 20.4), 255);
  await run(
    "boxes and images in turn",
    (r, at) => {
      for (let i = 0; i < 9; i++)
        r.add({
          x: at + (i % 3) * 20,
          y: at + Math.floor(i / 3) * 20,
          w: 20,
          h: 20,
          ...(i % 2 ? { src: "flat" } : { color: "#ffffff" }),
        });
    },
    255,
  );
  await run(
    "a tall box and short ones",
    (r, at) => {
      r.add({ x: at, y: at, w: 20, h: 60, color: "#ffffff" });
      for (let i = 0; i < 3; i++) r.add({ x: at + 20, y: at + i * 20, w: 40, h: 20, color: "#ffffff" });
    },
    255,
  );
  await run(
    "two clips of one box",
    (r, at) => {
      for (let i = 0; i < 2; i++)
        r.add(
          { x: -20, y: -20, w: 100, h: 100, color: "#ffffff" },
          r.add({ x: at + i * 30, y: at, w: 30, h: 60, clip: true }),
        );
    },
    255,
  );
  await run(
    "a layer beside a box",
    (r, at) => {
      r.add({ x: at, y: at, w: 30, h: 60, color: "#ffffff" });
      r.add({ w: 30, h: 60, color: "#ffffff" }, r.add({ x: at + 30, y: at, w: 30, h: 60, layer: true }));
    },
    255,
  );
  return out;
});
// Half transparent, the pixel where four boxes meet is a little off (3%).
for (const name in seams)
  check(
    seams[name] <= (name === "half transparent boxes" ? 8 : 2),
    `no seam between ${name}: off by ${seams[name]} of 255 at most`,
  );

// --- a gradient between pixels: each pixel inside has the color of its place ---
const gradient = await page.evaluate(async () => {
  let worst = 0;
  for (const f of [0, 0.2, 0.5, 0.8])
    for (const down of [false, true]) {
      const r = make(true, 120, 120);
      r.add({
        x: 10 + f,
        y: 10 + f,
        w: 100,
        h: 100,
        color: "#000000",
        colorEnd: "#ffffff",
        gradient: down ? "vertical" : "horizontal",
      });
      await r.settle();
      const px = r.pixels();
      for (let p = 11; p < 110; p++)
        worst = Math.max(worst, Math.abs(px[(down ? p * 120 + 60 : 60 * 120 + p) * 4] - 2.55 * (p + 0.5 - 10 - f)));
      r.renderer.destroy();
    }
  return worst;
});
check(gradient < 1, `a gradient between pixels: off by ${gradient.toFixed(2)} of 255 at most`);

// --- a frame is a function of the scene ---
const pure = await page.evaluate(async () => {
  const scene = async () => {
    const r = make(true, 640, 200);
    const title = r.add({ text: "Frame by frame", fontSize: 40 });
    const count = r.add({ text: "0", fontSize: 24, y: 60.5 });
    const photo = r.add({ src: "photo", w: 60, h: 60, y: 100.3 });
    const clip = r.add({ x: 300, y: 80, w: 90, h: 70, clip: true });
    const card = r.add({ src: "photo", w: 120, h: 120, color: "#555555" }, clip);
    const layer = r.add({ layer: true });
    const label = r.add({ text: "In a layer", fontSize: 28, y: 150 }, layer);
    const pair = [r.add({ w: 30, h: 30, color: "#00ff00" }), r.add({ w: 30, h: 30, color: "#0000ff" })];
    await r.settle();
    return {
      draw(f) {
        title.x = 20 + 0.3 * f;
        title.scale = f > 20 ? 1 + (f - 20) * 0.003 : 1;
        count.text = String(f * 7);
        count.x = 400 - 0.17 * f;
        photo.x = 10 + 1.3 * f;
        clip.x = 300 + 0.21 * f;
        card.x = -0.3 * f;
        layer.x = 0.07 * f;
        label.x = f;
        pair[0].x = 500 - 0.4 * f;
        pair[1].x = 530 - 0.4 * f;
        r.renderer.flush();
        return r.pixels();
      },
      end: () => r.renderer.destroy(),
    };
  };
  const played = await scene();
  let worst = [0, 0];
  for (let f = 0; f <= 60; f++) {
    const px = played.draw(f);
    if (f % 12) continue;
    const sought = await scene();
    const d = diff(px, sought.draw(f));
    sought.end();
    if (d[1] > worst[1]) worst = d;
    // Drawn again, holding still: the same.
    const again = diff(px, played.draw(f));
    if (again[1] > worst[1]) worst = again;
  }
  played.end();
  return worst;
});
check(pure[1] === 0, `played to a frame or drawn first, it is the same: ${pure[0]} channels differ (max ${pure[1]})`);

// --- an image in an atlas place another image had: nothing of the old one at its edges ---
// The atlas's padding around an entry is not written by its upload: a place a freed picture left still
// held its texels, and bilinear filtering reads that padding at the edges of a quad at a fractional
// place, which drew a thin line or box of the old picture around a transparent logo or icon (an icon
// in a white or dark button, focused or not). Icons here take that place on a white and on a dark
// fill, at fractional places and scaled, with WebGL 1 and 2: every pixel around them is the fill.
const reused = await page.evaluate(async () => {
  const sizes = { k1: [10, 100], k2: [120, 100], k3: [254, 100], old: [120, 100], dot: [1, 100], icon: [117, 100] };
  const decoder = {
    worker: false,
    decode(url) {
      const [w, h] = sizes[url];
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const x = c.getContext("2d");
      // The old picture is yellow, the others blue; the icon is a gray square, transparent around it.
      if (url === "icon") {
        x.fillStyle = "#808080";
        x.fillRect(40, 30, 37, 40);
      } else if (url !== "dot") {
        x.fillStyle = url === "old" ? "#ffff00" : "#0000ff";
        x.fillRect(0, 0, w, h);
      }
      const opaque = url !== "icon" && url !== "dot";
      return Promise.resolve({ source: c, width: w, height: h, opaque, nw: w, nh: h, close() {} });
    },
    destroy() {},
  };
  const out = {};
  for (const webgl2 of [false, true])
    for (const on of [false, true]) {
      // One page of 256: k1, old and k2 fill its first shelf, k3 its second.
      const r = make(on, 600, 300, {
        imageDecoder: decoder,
        atlasSize: 256,
        imageBudget: 256 * 256 * 4,
        clearColor: "#000000",
        webgl2,
      });
      for (const src of ["k1", "old", "k2", "k3"]) {
        const n = r.add({ x: 590, y: 290, w: 10, h: 10, src });
        await r.settle();
        if (src === "old") n.src = null;
      }
      await r.settle();
      // The dot and the icon take the old picture's place (evicted: not drawn lately). On each fill, one
      // icon reads its left and top padding (.3), one its right and bottom (.7), one is scaled.
      r.add({ x: 580, y: 0, w: 1, h: 100, src: "dot" });
      const fills = ["#ffffff", "#222222"];
      const icons = [];
      for (let f = 0; f < 2; f++) {
        const fill = r.add({ x: 0, y: f * 140, w: 570, h: 140, color: fills[f] });
        for (const [x, y, scale] of [
          [10.3, 20.3, 1],
          [150.7, 20.7, 1],
          [300.4, 20.6, 1.13],
          [440.6, 20.2, 0.91],
        ]) {
          r.add({ x, y, w: 117, h: 100, src: "icon", scale }, fill);
          icons.push([x, y + f * 140, scale]);
        }
      }
      await r.settle();
      await r.settle();
      const px = r.pixels();
      let worst = 0;
      for (let y = 0; y < 280; y++)
        for (let x = 0; x < 570; x++) {
          // The gray square of each icon (scaled about its center), with a pixel around it.
          const inSquare = icons.some(([ix, iy, k]) => {
            const lx = (x + 0.5 - ix - 58.5) / k + 58.5;
            const ly = (y + 0.5 - iy - 50) / k + 50;
            return lx > 38 && lx < 79 && ly > 28 && ly < 72;
          });
          if (inSquare) continue;
          const want = y < 140 ? 255 : 0x22;
          const i = (y * 600 + x) * 4;
          for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(px[i + c] - want));
        }
      out[(webgl2 ? "WebGL 2" : "WebGL 1") + (on ? " with the option" : "")] = worst;
      r.renderer.destroy();
    }
  return out;
});
for (const k in reused)
  check(
    reused[k] === 0,
    `icons in a reused atlas place (${k}): the fill around them is off by ${reused[k]} of 255 at most`,
  );

if (process.argv.includes("--cost")) {
  const cost = await page.evaluate(async () => {
    const out = [];
    for (const moving of [true, false])
      for (const on of [false, true, false, true]) {
        const r = make(on, 1920, 1080);
        const nodes = [];
        for (let i = 0; i < 300; i++) {
          const n = r.add({ x: (i % 20) * 95, y: Math.floor(i / 20) * 70, w: 90, h: 64, color: "#334455" });
          r.add({ x: 4, y: 4, w: 40, h: 40, src: "photo" }, n);
          r.add({ x: 4, y: 46, text: "Card " + i, fontSize: 14 }, n);
          nodes.push(n);
        }
        await r.settle();
        const one = new Uint8Array(4);
        const gl = r.canvas.getContext("webgl");
        let js = 0;
        let all = 0;
        const frames = 600;
        for (let f = -60; f < frames; f++) {
          if (moving) for (let i = 0; i < nodes.length; i++) nodes[i].x = (i % 20) * 95 + 0.05 * f;
          else nodes[0].x = 0.05 * f;
          const t = performance.now();
          r.renderer.flush();
          const drawn = performance.now();
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one);
          if (f < 0) continue;
          js += drawn - t;
          all += performance.now() - t;
        }
        out.push([
          moving ? "300 cards move" : "1 of 300 cards moves",
          on ? "on" : "off",
          (js / frames).toFixed(3),
          (all / frames).toFixed(3),
          r.renderer.stats.drawCalls,
        ]);
        r.renderer.destroy();
      }
    return out;
  });
  console.log("Frame cost, mean ms of 600 frames (option, JavaScript and GL calls, with the GPU's work, draw calls):");
  for (const c of cost) console.log("  " + c.join("  "));
}

await browser.close();
for (const p of problems) errors.push(p);
if (errors.length) {
  console.error(`Subpixel check failed:\n  ${errors.join("\n  ")}`);
  process.exit(1);
}
console.log("Subpixel check passed.");
