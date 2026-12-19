// Checks the pixels of @js-stack/renderer/backdrop in headless Chrome: what is behind a backdrop node is
// blurred and tinted, its children are drawn sharp over it, the blur is drawn again only when what is
// behind it changes (not for its children, nor for what moves elsewhere), a quad that leaves it leaves no
// trace, a layer that scrolls under it is followed, and turned off it draws its fill. Run `pnpm build`
// first (CHROME_PATH if Chrome is not in a usual place). `--cost` also measures what a frame costs, with
// a backdrop over moving content and without (not checked: it depends on the machine).
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { rolldown } from "rolldown";

const CHROME = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((p) => p && existsSync(p));

const entry = "\0backdrop-check";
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
        id === entry ? 'export { createRenderer } from "index"; export { createBackdrop } from "backdrop";' : null,
    },
  ],
});
const { output } = await bundle.generate({ format: "iife", name: "R" });
await bundle.close();

// In the page: `make(w, h)` is a renderer with its nodes and its pixels (RGBA, top row first).
const HELPERS = `
window.make = (w, h, o) => {
  const canvas = document.createElement("canvas");
  const renderer = R.createRenderer(Object.assign({
    canvas, width: w, height: h, uploadBudget: 1e6, clearColor: "#000000",
    contextAttributes: { preserveDrawingBuffer: true },
  }, o));
  const gl = canvas.getContext("webgl");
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
  // Mean and spread (standard deviation, of the green channel) of a box of pixels.
  const box = (px, x0, y0, x1, y1) => {
    let n = 0, s = 0, ss = 0;
    const m = [0, 0, 0];
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const i = (y * canvas.width + x) * 4;
        for (let c = 0; c < 3; c++) m[c] += px[i + c];
        s += px[i + 1];
        ss += px[i + 1] * px[i + 1];
        n++;
      }
    return { mean: m.map((v) => v / n), spread: Math.sqrt(Math.max(0, ss / n - (s / n) * (s / n))) };
  };
  return { renderer, canvas, add, pixels, box, glError: () => gl.getError() };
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

const res = await page.evaluate(() => {
  const out = {};
  const r = make(800, 480);
  // Behind: white and blue stripes 8 px wide, a red box that moves, a layer of green boxes.
  for (let i = 0; i < 100; i++) r.add({ x: i * 8, y: 0, w: 8, h: 480, color: i % 2 ? "#ffffff" : "#0000ff" });
  const red = r.add({ x: 100, y: 300, w: 80, h: 80, color: "#ff0000" });
  const far = r.add({ x: 600, y: 300, w: 80, h: 80, color: "#00ff00" });
  const layer = r.add({ x: 0, y: 400, w: 800, h: 80, layer: true });
  for (let i = 0; i < 10; i++) r.add({ x: i * 160, y: 0, w: 80, h: 80, color: "#00ff00" }, layer);
  // The panel: 300 wide, its fill the fallback, a tint of half black, and a child drawn over it.
  const bd = R.createBackdrop({ blur: 12, tint: "#00000080" });
  const panel = r.add({ x: 0, y: 0, w: 300, h: 480, color: "#ff00ff", clip: true });
  panel.texture = bd;
  const child = r.add({ x: 20, y: 20, w: 40, h: 40, color: "#ffff00" }, panel);
  r.renderer.flush();
  let px = r.pixels();
  out.behind = r.box(px, 400, 40, 560, 200);
  out.inside = r.box(px, 100, 40, 260, 200);
  out.child = r.box(px, 25, 25, 55, 55);
  out.first = bd.stats.updates;
  // A child changes: nothing behind did.
  child.color = "#00ffff";
  r.renderer.flush();
  out.afterChild = bd.stats.updates;
  out.childNow = r.box(r.pixels(), 25, 25, 55, 55);
  // Something moves outside the panel.
  far.x = 620;
  r.renderer.flush();
  out.afterFar = bd.stats.updates;
  // The red box behind the panel: seen blurred, then gone with no trace when it leaves.
  px = r.pixels();
  out.redIn = r.box(px, 120, 320, 160, 360);
  red.x = 420;
  r.renderer.flush();
  out.afterRed = bd.stats.updates;
  px = r.pixels();
  out.redOut = r.box(px, 120, 320, 160, 360);
  out.redGone = out.redOut.mean[0] < out.redIn.mean[0] - 30;
  // The layer scrolls under it.
  layer.x = -40;
  r.renderer.flush();
  out.afterLayer = bd.stats.updates;
  // The panel opens wider: drawn again, and the stripes it now covers are blurred.
  panel.w = 400;
  r.renderer.flush();
  out.afterWider = bd.stats.updates;
  out.wider = r.box(r.pixels(), 310, 40, 380, 200);
  // Off: its fill.
  bd.enabled = false;
  r.renderer.flush();
  out.off = r.box(r.pixels(), 100, 100, 200, 200);
  bd.enabled = true;
  r.renderer.flush();
  out.on = r.box(r.pixels(), 100, 100, 200, 200);
  out.fallback = bd.fallback;
  out.probeMs = bd.stats.probeMs;
  out.glError = r.glError();
  r.renderer.destroy();
  return out;
});

// Stripes of 0 and 255 green: the mean is 127.5. Blurred (sigma 12 over a period of 16 px) they are flat.
check(res.behind.spread > 100, `the stripes outside the panel are sharp (spread ${res.behind.spread.toFixed(1)})`);
check(res.inside.spread < 4, `the stripes behind the panel are blurred (spread ${res.inside.spread.toFixed(1)})`);
const want = [127.5 / 2, 127.5 / 2, 255 / 2];
const off = Math.max(...res.inside.mean.map((v, i) => Math.abs(v - want[i])));
check(
  off < 4,
  `the tint (half black) is mixed over the blur (off by ${off.toFixed(1)}: ${res.inside.mean.map(Math.round)})`,
);
check(
  res.child.spread < 1 && res.child.mean[0] > 250 && res.child.mean[1] > 250 && res.child.mean[2] < 5,
  "the panel's child is drawn sharp over the blur",
);
check(res.first === 1, `one blur for the first frame (${res.first})`);
check(res.afterChild === res.first && res.childNow.mean[2] > 250, "a child that changes draws no blur again");
check(res.afterFar === res.afterChild, "a quad that moves outside the panel draws no blur again");
check(res.redIn.mean[0] > res.redIn.mean[2] - 40, `the red box behind the panel shows in the blur`);
check(
  res.afterRed === res.afterFar + 1 && res.redGone,
  "a quad that leaves the panel is blurred again and leaves no trace",
);
check(res.afterLayer === res.afterRed + 1, "a layer that scrolls under the panel is blurred again");
check(
  res.afterWider === res.afterLayer + 1 && res.wider.spread < 4,
  "a wider panel is blurred again over its new part",
);
check(
  Math.abs(res.off.mean[0] - 255) < 1 && res.off.mean[1] < 1 && Math.abs(res.off.mean[2] - 255) < 1,
  "turned off, the panel draws its fill",
);
check(res.on.spread < 4 && res.on.mean[0] < 100, "turned on again, the blur");
check(res.fallback === null, `no fallback (${res.fallback}; a blur took ${res.probeMs.toFixed(2)} ms)`);
check(res.glError === 0, `no WebGL error (${res.glError})`);

if (process.argv.includes("--cost")) {
  const cost = await page.evaluate(async () => {
    const out = [];
    for (const on of [false, true, false, true]) {
      const r = make(1920, 1080);
      const layer = r.add({ x: 0, y: 0, w: 1920, h: 1080, layer: true });
      for (let i = 0; i < 300; i++) {
        const n = r.add({ x: (i % 20) * 95, y: Math.floor(i / 20) * 70, w: 90, h: 64, color: "#334455" }, layer);
        r.add({ x: 4, y: 46, text: "Card " + i, fontSize: 14 }, n);
      }
      const panel = r.add({ x: 0, y: 0, w: 360, h: 1080, color: "#1b1d22" });
      if (on) panel.texture = R.createBackdrop({ blur: 28, tint: "#1b1d22a6" });
      for (let i = 0; i < 8; i++) r.add({ x: 24, y: 200 + i * 64, text: "Item " + i, fontSize: 28 }, panel);
      r.renderer.flush();
      const one = new Uint8Array(4);
      const gl = r.canvas.getContext("webgl");
      let all = 0;
      const frames = 300;
      for (let f = -30; f < frames; f++) {
        layer.x = -(f % 200);
        const t = performance.now();
        r.renderer.flush();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one);
        if (f >= 0) all += performance.now() - t;
      }
      out.push([on ? "backdrop" : "solid", (all / frames).toFixed(3)]);
      r.renderer.destroy();
    }
    return out;
  });
  console.log("Frame cost while a layer scrolls under the panel, mean ms of 300 frames (with the GPU's work):");
  for (const c of cost) console.log("  " + c.join("  "));
}

await browser.close();
for (const p of problems) errors.push(p);
if (errors.length) {
  console.error(`Backdrop check failed:\n  ${errors.join("\n  ")}`);
  process.exit(1);
}
console.log("Backdrop check passed.");
