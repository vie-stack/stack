// Runs grid.html (1000 posters, 6 per line, D-pad focus) in headless Chrome, with every card made
// (?mode=all) and with @js-stack/renderer/virtual (?mode=virtual), and writes results/grid.json and
// results/grid.md: JS heap after a garbage collection (after the grid is up, and after the run),
// nodes and cards in the tree, quads in the draw order, texture memory, first frame, and frame times while the focus moves
// down 40 lines and back (a key every 120 ms, scrolls of 200 ms), the median of the runs.
//
//   pnpm --filter example-renderer-bench build
//   pnpm --filter example-renderer-bench grid -- --throttle 1,4,6 --runs 3
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { preview } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const rates = arg("throttle", "1,4,6").split(",").map(Number);
const runs = Number(arg("runs", "3"));
const port = Number(arg("port", "5193"));
const lines = Number(arg("lines", "40"));
const count = Number(arg("count", "1000"));
if (!existsSync(root + "dist/grid.html")) {
  console.error("No build: run `pnpm --filter example-renderer-bench build` first.");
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

const server = await preview({ root, logLevel: "silent", preview: { port, strictPort: true } });
const browser = await chromium.launch({ executablePath, headless: true });
const median = (xs) => {
  const s = xs.slice().sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

async function once(mode, rate) {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  await page.goto(`http://localhost:${port}/grid.html?mode=${mode}&count=${count}`);
  await page.waitForFunction(() => window.__grid && window.__grid.ready(), null, { timeout: 120000, polling: 100 });
  await cdp.send("HeapProfiler.collectGarbage");
  const heapUp = (await cdp.send("Runtime.getHeapUsage")).usedSize;
  const result = await page.evaluate(([l]) => window.__grid.run(l, 120), [lines]);
  await cdp.send("HeapProfiler.collectGarbage");
  result.heapUpMB = heapUp / 1048576;
  result.heapAfterMB = (await cdp.send("Runtime.getHeapUsage")).usedSize / 1048576;
  await context.close();
  if (errors.length) throw new Error(`${mode}: ${errors.join("; ")}`);
  return result;
}

const results = [];
for (const rate of rates)
  for (const mode of ["all", "virtual"]) {
    const all = [];
    for (let r = 0; r < runs; r++) all.push(await once(mode, rate));
    const m = { mode, rate, runs: all };
    for (const k of Object.keys(all[0])) if (typeof all[0][k] === "number") m[k] = median(all.map((x) => x[k]));
    results.push(m);
    console.log(`${mode} ${rate}x: heap ${m.heapUpMB.toFixed(1)} MB, nodes ${m.nodes}, p95 ${m.gapP95.toFixed(1)} ms`);
  }
await browser.close();
await server.close();

const f = (n, d = 1) => n.toFixed(d);
const rows = results.map(
  (r) =>
    `| ${r.mode === "all" ? "every card made" : "./virtual (reuse)"} | ${r.rate}x | ${f(r.heapUpMB)} / ${f(r.heapAfterMB)} | ${r.nodes} (${r.cards} cards) | ${r.quads} | ${f(r.textureMB)} | ${f(r.firstFrameMs, 0)} | ${f(r.gapP50)} / ${f(r.gapP95)} / ${f(r.gapMax)} | ${r.long} | ${f(r.workP50, 2)} / ${f(r.workP95, 2)} / ${f(r.workMax, 2)} |`,
);
const md = `${count} posters, 6 per line, focus moved down ${lines} lines and back (a key every 120 ms, scrolls of 200 ms), headless Chrome ${browser.version()}, median of ${runs} runs.

| Grid | CPU | JS heap MB (up / after the run) | Nodes in the tree | Quads drawn | Textures MB | First frame ms | Frame gap p50 / p95 / max ms | Gaps > 25 ms | Renderer work p50 / p95 / max ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
${rows.join("\n")}
`;
mkdirSync(root + "results", { recursive: true });
writeFileSync(root + "results/grid.json", JSON.stringify(results, null, 2) + "\n");
writeFileSync(root + "results/grid.md", md);
console.log(md);
