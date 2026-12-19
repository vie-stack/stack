// Captures the exact pixels of the @js-stack/renderer page at fixed focus states in headless
// Chrome, and compares two captures pixel by pixel: the proof that a change draws the same picture.
//
//   pnpm build && pnpm --filter example-renderer-bench build
//   pnpm --filter example-renderer-bench capture -- --out <dir>              # this build
//   pnpm --filter example-renderer-bench capture -- --diff <dirA> <dirB>     # compare two captures
//
// For each state (and each page query of --query, default "" and "virtual=0"), the page opens in a
// fresh context, the state's first keys are pressed, the images load, then its last key is pressed
// and every drawn frame is read back with readPixels right after its draw calls; the last one
// drawn once nothing is left to load is kept as <dir>/<query>-<state>.rgba (raw RGBA, bottom row
// first) and a .png to look at. --diff prints, per state, the pixels that differ and the largest
// channel difference, and writes <dirB>/<name>-diff.png (differing pixels in red) when any do.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { png } from "./images.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2).filter((a) => a !== "--");
const opt = (name, fallback) => (args.indexOf(`--${name}`) >= 0 ? args[args.indexOf(`--${name}`) + 1] : fallback);
const W = 1920;
const H = 1080;

// RGB rows top first, from raw RGBA bottom row first (readPixels).
const toPng = (rgba) =>
  png(W, H, (x, y) => {
    const o = ((H - 1 - y) * W + x) * 4;
    return [rgba[o], rgba[o + 1], rgba[o + 2]];
  });

const diffAt = args.indexOf("--diff");
if (diffAt >= 0) {
  const [a, b] = [args[diffAt + 1], args[diffAt + 2]];
  let failed = false;
  for (const f of readdirSync(a).filter((f) => f.endsWith(".rgba"))) {
    if (!existsSync(`${b}/${f}`)) {
      console.log(`${f}: missing in ${b}`);
      failed = true;
      continue;
    }
    const pa = readFileSync(`${a}/${f}`);
    const pb = readFileSync(`${b}/${f}`);
    let n = 0;
    let max = 0;
    const mask = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) {
      const o = i * 4;
      const d = Math.max(
        Math.abs(pa[o] - pb[o]),
        Math.abs(pa[o + 1] - pb[o + 1]),
        Math.abs(pa[o + 2] - pb[o + 2]),
        Math.abs(pa[o + 3] - pb[o + 3]),
      );
      if (d) {
        n++;
        mask[i] = 1;
        if (d > max) max = d;
      }
    }
    console.log(
      `${f.replace(".rgba", "")}: ${n} of ${W * H} pixels differ${n ? `, max channel difference ${max}` : ""}`,
    );
    if (n) {
      failed = true;
      writeFileSync(
        `${b}/${f.replace(".rgba", "-diff.png")}`,
        png(W, H, (x, y) => {
          const i = (H - 1 - y) * W + x;
          return mask[i] ? [255, 0, 0] : [pb[i * 4] >> 2, pb[i * 4 + 1] >> 2, pb[i * 4 + 2] >> 2];
        }),
      );
    }
  }
  process.exit(failed ? 1 : 0);
}

const out = opt("out");
if (!out) {
  console.error("Usage: capture -- --out <dir> [--query <q1,q2>] | --diff <dirA> <dirB>");
  process.exit(1);
}
mkdirSync(out, { recursive: true });
const queries = opt("query", ",virtual=0").split(",");
// Hero: "Play" focused. Rail: the third card of the first rail focused (scaled, border, shadow,
// the image at its drawn size). Down: the fourth rail focused, the page scrolled.
const STATES = [
  { name: "hero", before: [], last: ["ArrowRight", "ArrowLeft"] },
  { name: "rail", before: ["ArrowDown", "ArrowRight"], last: ["ArrowRight"] },
  { name: "down", before: ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowRight"], last: ["ArrowDown"] },
];
const CHROME = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((p) => p && existsSync(p));
const port = Number(opt("port", "5193"));
const server = await preview({ root, logLevel: "silent", preview: { port, strictPort: true } });
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
// Each drawn frame is read back right after its draw calls (before the browser shows it).
const ARM = () => {
  const canvas = document.querySelector("canvas");
  const gl = canvas.getContext("webgl");
  const draw = gl.drawElements;
  let queued = false;
  window.__shots = 0;
  gl.drawElements = function () {
    if (!queued) {
      queued = true;
      Promise.resolve().then(() => {
        queued = false;
        const px = new Uint8Array(canvas.width * canvas.height * 4);
        gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
        window.__px = px;
        window.__shots++;
      });
    }
    return draw.apply(this, arguments);
  };
};
const idle = () => {
  const s = window.__renderer.stats;
  return s.pendingUploads === 0 && s.preloads === 0;
};
for (const q of queries)
  for (const state of STATES) {
    const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`http://localhost:${port}/viestack.html?${q}`);
    await page.waitForFunction(() => window.__renderer, null, { timeout: 60000 });
    for (const k of state.before) {
      await page.keyboard.press(k);
      await page.waitForTimeout(600);
    }
    await page.waitForFunction(idle, null, { timeout: 30000 });
    await page.evaluate(ARM);
    for (const k of state.last) {
      await page.keyboard.press(k);
      await page.waitForTimeout(600);
    }
    await page.waitForFunction(idle, null, { timeout: 30000 });
    await page.waitForTimeout(1500);
    const b64 = await page.evaluate(() => {
      let s = "";
      const px = window.__px;
      for (let i = 0; i < px.length; i += 0x8000) s += String.fromCharCode.apply(null, px.subarray(i, i + 0x8000));
      return btoa(s);
    });
    const stats = await page.evaluate(() => ({ ...window.__renderer.stats }));
    if (errors.length) throw new Error(`${q} ${state.name}: ${errors.join("; ")}`);
    const name = `${q || "default"}-${state.name}`.replace(/[^\w-]/g, "_");
    const px = Buffer.from(b64, "base64");
    writeFileSync(`${out}/${name}.rgba`, px);
    writeFileSync(`${out}/${name}.png`, toPng(px));
    console.log(
      `${name}: ${stats.drawCalls} draw calls, ${stats.quads} quads, textures ${(stats.textureBytes / 1048576).toFixed(1)} MB (images ${(stats.imageBytes / 1048576).toFixed(1)}, text ${(stats.textBytes / 1048576).toFixed(1)})`,
    );
    await context.close();
  }
await browser.close();
await new Promise((r) => server.httpServer.close(r));
