// The focus run (src/bench.ts, runFocus) in headless Chrome, and the table of its results.
//
//   pnpm --filter example-renderer-bench build
//   pnpm --filter example-renderer-bench focus -- --throttle 1,6 --runs 5
//   pnpm --filter example-renderer-bench focus -- --tv     # the table of results/tv-*-focus.json
//
// Each run opens the page in a fresh browser context with the CPU throttled
// (Emulation.setCPUThrottlingRate), waits until the first screen's images are uploaded, then runs
// the focus script: taps 400 ms apart, then held keys at the repeat rate. Pages: ours, ours with
// ?repeat (@vie-stack/focus/repeat), @solidtv. Writes results/focus.{json,md} (with --tv:
// results/focus-tv.md, from the TV's results that `tizen -- <TV_IP> --focus` collected).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { format } from "prettier";

const root = fileURLToPath(new URL("..", import.meta.url));
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const PAGES = [
  { id: "viestack-focus", name: "@vie-stack/focus", path: "viestack.html?run&focus" },
  { id: "viestack-repeat-focus", name: "@vie-stack/focus + ./repeat", path: "viestack.html?run&focus&repeat" },
  { id: "solidtv-focus", name: "@solidtv/solid", path: "solidtv.html?run&focus" },
  { id: "lightning-focus", name: "@lightningjs/renderer", path: "lightning.html?run&focus" },
];

const median = (xs) => {
  const s = xs.slice().sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : Math.round(((s[s.length / 2 - 1] + s[s.length / 2]) / 2) * 100) / 100;
};
// The median of each number, also inside objects (sections, bursts).
const medianOf = (list) => {
  const out = Array.isArray(list[0]) ? [...list[0]] : { ...list[0] };
  for (const k in out)
    if (typeof out[k] === "number") out[k] = median(list.map((r) => r[k]));
    else if (out[k] && typeof out[k] === "object") out[k] = medianOf(list.map((r) => r[k]));
  return out;
};

function table(rows, title) {
  let md = `${title}\n\n`;
  md +=
    "| Focus | CPU | taps: latency p50 / p95 / max (ms) | held: latency p50 / p95 / max (ms) | held: moves / presses | held: dropped frames | held: coalesced moves | held: last move to frame (ms) | ends where it should | engine JS per move avg / p95 / max (ms) |\n";
  md += "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n";
  for (const r of rows) {
    const lag = r.bursts.map((b) => b.lagMs).join(" / ");
    const ok = r.bursts.every((b) => b.final === b.expect) ? "yes" : r.bursts.map((b) => b.final).join(" ");
    md += `| ${r.name} | ${r.throttle} | ${r.tap.latencyP50} / ${r.tap.latencyP95} / ${r.tap.latencyMax} | ${r.hold.latencyP50} / ${r.hold.latencyP95} / ${r.hold.latencyMax} | ${r.hold.moves} / ${r.hold.presses} | ${r.hold.dropped} | ${r.hold.coalesced} | ${lag} | ${ok} | ${r.engineMsAvg} / ${r.engineMsP95} / ${r.engineMsMax} |\n`;
  }
  md += `\nWhere a tap's latency goes, p50 / p95 of each part (ms; the parts add up to each key's latency).\n\n`;
  md +=
    "| Focus | CPU | key due to handler | key JS (focus, app, Solid) | to the frame's start | frame start to draw call |\n";
  md += "| --- | --- | --- | --- | --- | --- |\n";
  for (const r of rows) {
    const p = r.tap.parts;
    if (!p) continue;
    const cell = (k) => `${p.p50[k]} / ${p.p95[k]}`;
    md += `| ${r.name} | ${r.throttle} | ${cell("input")} | ${cell("js")} | ${cell("wait")} | ${cell("frame")} |\n`;
  }
  return md;
}

const out = root + "results/";
mkdirSync(out, { recursive: true });

if (process.argv.includes("--tv")) {
  const rows = [];
  let ua = "";
  for (const p of PAGES) {
    const file = out + `tv-${p.id}.json`;
    if (!existsSync(file)) continue;
    const r = JSON.parse(readFileSync(file, "utf8"));
    ua = r.userAgent;
    rows.push({ ...r, name: p.name, throttle: "TV" });
  }
  const runs = rows[0] && rows[0].runs ? rows[0].runs.length : 1;
  const md = table(rows, `On the TV (${ua}), median of ${runs} launches.`);
  writeFileSync(out + "focus-tv.md", await format(md, { parser: "markdown", printWidth: 120 }));
  console.log(md);
  process.exit(0);
}

const { chromium } = await import("playwright-core");
const { preview } = await import("vite");
const rates = arg("throttle", "1,6").split(",").map(Number);
const runs = Number(arg("runs", "5"));
const port = Number(arg("port", "5193"));
if (!existsSync(root + "dist/.vite/manifest.json")) {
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
const chrome = browser.version();

async function once(page, rate) {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (e) => errors.push(e.message));
  const cdp = await context.newCDPSession(tab);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  // Without ?run the page waits; the script below runs the focus script.
  await tab.goto(`http://localhost:${port}/${page.path.replace("run&", "")}`);
  await tab.waitForFunction(() => window.__bench && window.__bench.counters.mounted > 0, null, { timeout: 60000 });
  await tab.evaluate(() => window.__bench.settled(1000, 30000));
  const result = await tab.evaluate((name) => window.__bench.runFocus(name), page.name);
  await context.close();
  if (errors.length) throw new Error(`${page.name}: ${errors.join("; ")}`);
  return result;
}

const results = [];
for (const rate of rates)
  for (let r = 0; r < runs; r++)
    for (const page of PAGES) {
      const result = await once(page, rate);
      (
        results.find((x) => x.id === page.id && x.throttle === `${rate}x`) ||
        results[results.push({ id: page.id, name: page.name, throttle: `${rate}x`, list: [] }) - 1]
      ).list.push(result);
      console.log(
        `${page.name} x${rate} run ${r + 1}: taps p95 ${result.tap.latencyP95} ms, held p95 ${result.hold.latencyP95} ms, engine ${result.engineMsAvg} ms`,
      );
    }
await browser.close();
await new Promise((r) => server.httpServer.close(r));

const rows = results.map((x) => ({ ...medianOf(x.list), id: x.id, name: x.name, throttle: x.throttle }));
writeFileSync(
  out + "focus.json",
  await format(JSON.stringify({ chrome, runs, rows }), { parser: "json", printWidth: 120 }),
);
const md = table(rows, `Headless Chrome ${chrome}, ${process.platform} ${process.arch}, median of ${runs} runs.`);
writeFileSync(out + "focus.md", await format(md, { parser: "markdown", printWidth: 120 }));
console.log("\n" + md);
