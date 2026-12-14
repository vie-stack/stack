// Runs the glide test page's self-check (window.__glide.check in src/glide/main.tsx) in headless
// Chrome: holds the arrows on every layout in every mode and writes results/glide.{json,md}.
//
//   pnpm build
//   pnpm --filter example-renderer-bench glide -- [--throttle 4] [--repeat 100] [--hold 2500]
//   [--dist dist-glide] [--screenshot <file.png>] [--modes eased,catchup] [--layouts posters,long]
//   [--query catch=2]
//
// --throttle slows the main thread (Emulation.setCPUThrottlingRate), --repeat is the time between
// the key repeats of a held arrow (the first repeat comes 400 ms after the press), --hold how long
// each arrow is held. --dist serves another build of the page (dist-glide/ from
// scripts/glide-build.mjs, the Chrome 53 build). Chrome: CHROME_PATH, else the usual install paths.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { format } from "prettier";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2).filter((a) => a !== "--");
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const throttle = Number(opt("throttle", "1"));
const repeat = Number(opt("repeat", "100"));
const holdMs = Number(opt("hold", "2500"));
const dist = join(root, opt("dist", "dist"));
const shot = opt("screenshot");
const modes = opt("modes") ? opt("modes").split(",") : undefined;
const layouts = opt("layouts") ? opt("layouts").split(",") : undefined;
const query = opt("query") ? "?" + opt("query") : "";
if (!existsSync(join(dist, "glide.html"))) {
  console.error(`No ${dist}/glide.html: run \`pnpm build\` (or scripts/glide-build.mjs for dist-glide) first.`);
  process.exit(1);
}
const executablePath = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
]
  .filter(Boolean)
  .find((p) => existsSync(p));
if (!executablePath) {
  console.error("No Chrome found: set CHROME_PATH.");
  process.exit(1);
}

// A plain static server: the page needs nothing more (it also runs from file: URLs on a TV).
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff": "font/woff",
  ".json": "application/json",
  ".css": "text/css",
};
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  try {
    const body = await readFile(join(dist, path));
    res.writeHead(200, { "content-type": TYPES[extname(path)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const cdp = await context.newCDPSession(page);
await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
await page.goto(`http://127.0.0.1:${port}/glide.html${query}`);
await page.waitForFunction(() => window.__glide && window.__focus.focused(), null, { timeout: 60000 });
await page.waitForTimeout(3000);
if (shot) await page.screenshot({ path: shot });
const results = await page.evaluate((o) => window.__glide.check(o), { hold: holdMs, repeat, modes, layouts });
await browser.close();
server.close();
if (errors.length) console.error("Page errors:\n  " + errors.join("\n  "));

const head = `Headless Chrome ${browser.version()}, CPU ${throttle}x, arrows held ${holdMs} ms, a repeat every ${repeat} ms after 400 ms.`;
let md = `${head}\n\n| Layout | Mode | Key | presses | moves | out (px / frames) | gone frames | behind at release (items) | moving after release (ms) | blank frames (max cards) | fps | slow frames | worst gap (ms) |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n`;
for (const r of results)
  md += `| ${r.layout} | ${r.mode} | ${r.key.replace("Arrow", "")}${r.left ? " (left it)" : ""} | ${r.presses} | ${r.moves} | ${r.outPx} / ${r.outFrames} | ${r.goneFrames} | ${r.behindItems} | ${r.afterMs} | ${r.blankFrames} (${r.blankMax}) | ${r.fps} | ${r.slow} | ${r.worstMs} |\n`;
mkdirSync(join(root, "results"), { recursive: true });
const name = `glide${opt("dist") ? "-" + opt("dist") : ""}${throttle > 1 ? "-x" + throttle : ""}${repeat !== 100 ? "-r" + repeat : ""}${modes || layouts || query ? "-part" : ""}`;
writeFileSync(join(root, `results/${name}.json`), JSON.stringify({ head, results }, null, 2));
writeFileSync(join(root, `results/${name}.md`), await format(md, { parser: "markdown", printWidth: 120 }));
console.log(md);
console.log(`Written: results/${name}.{json,md}`);
