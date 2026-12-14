// Runs the scripted remote-key session on each app (viestack, viestack-all, solidtv, lightning) in headless Chrome and writes the results
// (results/results.json and results/results.md).
//
//   pnpm --filter example-renderer-bench build
//   pnpm --filter example-renderer-bench bench -- --throttle 1,4,6 --runs 3
//
// For each app and CPU throttling rate (Emulation.setCPUThrottlingRate: 4 means the main thread runs
// 4 times slower), each run opens the page in a fresh browser context (a cold cache) with a
// 1920x1080 viewport, waits until the first screen's images are uploaded, then calls
// window.__bench.run() (src/bench.ts) and reads the JS heap after a garbage collection. The table
// has the median of the runs. CPU profiles of as many more runs at the first rate above 1 tell
// where the main thread's time goes, by chunk (vite.config.js puts each library in its own chunk).
//
// Chrome: CHROME_PATH, else the usual install paths. Headless Chrome draws with the machine's GPU
// when it has one (the results name it); the GPU is not throttled, only the main thread.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { format } from "prettier";

const root = fileURLToPath(new URL("..", import.meta.url));
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const rates = arg("throttle", "1,4,6").split(",").map(Number);
const runs = Number(arg("runs", "3"));
// Main-thread time is noisier than frame times (anything else running on the machine shows up in
// it): more profiled runs give a steadier median.
const profileRuns = Number(arg("profile-runs", String(runs)));
const port = Number(arg("port", "5192"));
// --apps <ids>: the apps to run (default all four). --merge: keep the other apps' results, profiles
// and sizes from the file this run writes, and replace only those of --apps.
const only = arg("apps", "viestack,viestack-all,solidtv,lightning").split(",");
const merge = process.argv.includes("--merge");
// --scene mixed: the mixed scene (src/mixed/scene.ts) with --rows rows (default 30), written to
// results/mixed.json and results/mixed.md.
// --vvirtual 0: every row of the mixed scene is made (results/mixed-allrows.*). --images real or
// real-local: movie images (src/images.ts; `node scripts/tmdb.mjs download` first for real-local),
// results/<name>-<images>.*.
const mixed = arg("scene", "home") === "mixed";
const rows = Number(arg("rows", "30"));
const allRows = mixed && arg("vvirtual", "1") === "0";
const images = arg("images", "generated");
const query = [
  mixed ? `scene=mixed&rows=${rows}` : "",
  allRows ? "vvirtual=0" : "",
  images !== "generated" ? `images=${images}` : "",
]
  .filter(Boolean)
  .join("&");
const APPS = [
  { id: "viestack", name: "@js-stack/renderer", path: "viestack.html" },
  { id: "viestack-all", name: "@js-stack/renderer, no virtual rails", path: "viestack.html?virtual=0" },
  // Not in the default list: the rails of the mixed scene at a constant speed (?glide: an item per 90 ms).
  { id: "viestack-glide", name: "@js-stack/renderer, constant-speed rails", path: "viestack.html?glide" },
  { id: "solidtv", name: "@solidtv/renderer", path: "solidtv.html" },
  { id: "lightning", name: "@lightningjs/renderer", path: "lightning.html" },
]
  .filter((a) => only.includes(a.id))
  .map((a) => (query ? { ...a, path: a.path + (a.path.includes("?") ? "&" : "?") + query } : a));

if (!existsSync(root + "dist/.vite/manifest.json")) {
  console.error("No build: run `pnpm --filter example-renderer-bench build` first.");
  process.exit(1);
}
const CHROMES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
].filter(Boolean);
const executablePath = CHROMES.find((p) => existsSync(p));
if (!executablePath) {
  console.error(`No Chrome found: set CHROME_PATH (looked in ${CHROMES.join(", ")}).`);
  process.exit(1);
}

// Bundle sizes: the JavaScript each page loads, gzipped.
const manifest = JSON.parse(readFileSync(root + "dist/.vite/manifest.json", "utf8"));
function bundle(entry) {
  const seen = new Set();
  const visit = (key) => {
    if (seen.has(key)) return;
    seen.add(key);
    for (const k of manifest[key].imports || []) visit(k);
  };
  visit(entry);
  let min = 0;
  let gzip = 0;
  const chunks = {};
  for (const k of seen) {
    const code = readFileSync(root + "dist/" + manifest[k].file);
    const z = gzipSync(code, { level: 9 }).length;
    min += code.length;
    gzip += z;
    chunks[manifest[k].file.replace(/^assets\//, "").replace(/-[\w-]{8}\.js$/, "")] = z;
  }
  return { min, gzip, chunks };
}
const sizes = {
  viestack: bundle("viestack.html"),
  solidtv: bundle("solidtv.html"),
  lightning: bundle("lightning.html"),
};

const server = await preview({ root, logLevel: "silent", preview: { port, strictPort: true } });
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-precise-memory-info"] });
const chromeVersion = browser.version();
const median = (xs) => {
  const s = xs.slice().sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

async function once(app, rate, profile) {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  await page.goto(`http://localhost:${port}/${app.path}`);
  await page.waitForFunction(() => window.__bench && window.__bench.counters.mounted > 0, null, { timeout: 60000 });
  await page.evaluate(() => window.__bench.settled(1000, 30000));
  await cdp.send("HeapProfiler.collectGarbage");
  if (profile) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
    await cdp.send("Profiler.start");
  }
  const result = await page.evaluate(
    ([name, m]) => (m ? window.__mixed.run(name) : window.__bench.run(name)),
    [app.name, mixed],
  );
  let cpu;
  if (profile) cpu = summarize((await cdp.send("Profiler.stop")).profile);
  await cdp.send("HeapProfiler.collectGarbage");
  const heap = await cdp.send("Runtime.getHeapUsage");
  result.heapBytes = heap.usedSize;
  await context.close();
  if (errors.length) throw new Error(`${app.name}: ${errors.join("; ")}`);
  return { result, cpu };
}

// Self time of the profile by chunk (and V8's own entries), in ms and in % of the busy time.
function summarize(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const time = new Map();
  const fns = new Map();
  for (let i = 0; i < profile.samples.length; i++) {
    const node = byId.get(profile.samples[i]);
    const dt = (profile.timeDeltas[i + 1] || 0) / 1000;
    const { url, functionName } = node.callFrame;
    let bucket;
    if (!url) bucket = functionName || "(native)";
    else {
      const m = /assets\/(.+?)-[\w-]{8}\.js/.exec(url);
      bucket = m ? m[1] : url.replace(/^.*\//, "");
    }
    if (bucket === "data") bucket = "bench harness and scene data";
    time.set(bucket, (time.get(bucket) || 0) + dt);
    if (url) {
      const fn = `${bucket}:${functionName || "(anonymous)"}:${node.callFrame.lineNumber}`;
      fns.set(fn, (fns.get(fn) || 0) + dt);
    }
  }
  const idle = time.get("(idle)") || 0;
  let total = 0;
  time.forEach((v) => (total += v));
  const busy = total - idle;
  const rows = [...time.entries()]
    .filter(([k]) => k !== "(idle)")
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => ({ bucket: k, ms: Math.round(v), share: Math.round((v / busy) * 1000) / 10 }));
  const functions = [...fns.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([k, v]) => ({ fn: k, ms: Math.round(v * 10) / 10 }));
  return { totalMs: Math.round(total), busyMs: Math.round(busy), rows, functions };
}

const medians = (list) => {
  const out = {};
  for (const k of Object.keys(list[0])) if (typeof list[0][k] === "number") out[k] = median(list.map((x) => x[k]));
  return out;
};

const results = [];
const blankRuns = [];
for (const app of APPS) {
  for (const rate of rates) {
    const list = [];
    for (let r = 0; r < runs; r++) {
      const { result } = await once(app, rate, false);
      list.push(result);
      console.log(
        `${app.name} x${rate} run ${r + 1}: ${result.fpsAvg} fps, 1% low ${result.fpsP1Low}, dropped ${result.dropped}, p95 ${result.frameP95} ms`,
      );
    }
    const med = { app: app.id, renderer: app.name, throttle: rate, runs, gl: list[0].gl, ...medians(list) };
    if (mixed) {
      // The parts by name, each number the median of the runs.
      for (const key of ["phases", "kinds"])
        med[key] = list[0][key].map((p) => ({
          name: p.name,
          ...medians(list.map((x) => x[key].find((q) => q.name === p.name))),
        }));
      med.mismatches = Math.max(...list.map((x) => x.mismatches));
      med.firstMismatch = list.map((x) => x.firstMismatch).find(Boolean) || "";
      if (med.mismatches) console.log(`  focus differs from the script: ${med.firstMismatch}`);
      // The content area drew nothing after some Up or Down keys (src/mixed/run.ts): the run fails.
      med.blank = Math.max(...list.map((x) => x.blank));
      med.firstBlank = list.map((x) => x.firstBlank).find(Boolean) || "";
      if (med.blank) {
        blankRuns.push(`${app.name} at ${rate}x`);
        console.log(`  the content area drew nothing after ${med.blank} keys, first ${med.firstBlank}`);
      }
    }
    results.push(med);
  }
}
// Profiles: `--profile-runs` per app (default `--runs`), the apps taking turns (so a busier machine for a while hits them
// all); the median run by busy time is kept.
const profileRate = rates.find((r) => r > 1) || rates[0];
const profiles = {};
const profiled = {};
for (let r = 0; r < profileRuns; r++)
  for (const app of APPS) {
    const cpu = (await once(app, profileRate, true)).cpu;
    (profiled[app.id] ||= []).push(cpu);
    console.log(`${app.name} profile x${profileRate} run ${r + 1}: main thread busy ${cpu.busyMs} ms`);
  }
for (const [id, list] of Object.entries(profiled)) {
  list.sort((a, b) => a.busyMs - b.busyMs);
  profiles[id] = { ...list[Math.floor((list.length - 1) / 2)], busyRuns: list.map((p) => p.busyMs) };
}
await browser.close();
await new Promise((r) => server.httpServer.close(r));

const out = root + "results/";
mkdirSync(out, { recursive: true });
const meta = {
  date: new Date().toISOString().slice(0, 10),
  chrome: chromeVersion,
  gl: results[0] && results[0].gl,
  platform: `${process.platform} ${process.arch}`,
};
const name = (mixed ? "mixed" : "results") + (allRows ? "-allrows" : "") + (images !== "generated" ? `-${images}` : "");
let finalResults = results;
let finalProfiles = profiles;
let finalSizes = sizes;
if (merge && existsSync(out + name + ".json")) {
  const prev = JSON.parse(readFileSync(out + name + ".json", "utf8"));
  const replaced = new Set(APPS.map((a) => a.id));
  const kept = (prev.results || []).filter((r) => !replaced.has(r.app));
  finalResults = [...kept, ...results];
  finalProfiles = { ...prev.profiles, ...profiles };
  finalSizes = { ...prev.sizes, ...sizes };
}
writeFileSync(
  out + name + ".json",
  await format(
    JSON.stringify({
      meta,
      scene: mixed ? { name: "mixed", rows, virtualRows: !allRows } : { name: "home" },
      images,
      sizes: finalSizes,
      results: finalResults,
      profiles: finalProfiles,
      profileRate,
    }),
    {
      parser: "json",
      printWidth: 120,
    },
  ),
);

const kb = (b) => (b / 1024).toFixed(1);
const mb = (b) => (b / 1048576).toFixed(1);
let md = `Headless Chrome ${meta.chrome}, ${meta.platform}, GPU: ${meta.gl}. Canvas 1920x1080, median of ${runs} runs.${mixed ? ` Mixed scene, ${rows} rows${allRows ? ", every row made" : ", rows made around the screen"}.` : ""} Images: ${images}.\n\n`;
md +=
  "| Renderer | CPU | fps avg | fps 1% low | dropped | frame p95 (ms) | rAF work avg / p95 (ms) | key handler avg / max (ms) | draw calls / frame (max) | textures (MB) | JS heap (MB) | first frame (ms) |\n";
md += "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n";
for (const r of finalResults)
  md += `| ${r.renderer} | ${r.throttle}x | ${r.fpsAvg.toFixed(1)} | ${r.fpsP1Low.toFixed(1)} | ${r.dropped} | ${r.frameP95.toFixed(1)} | ${r.rafMsAvg.toFixed(2)} / ${r.rafMsP95.toFixed(2)} | ${r.keyMsAvg.toFixed(2)} / ${r.keyMsMax.toFixed(1)} | ${r.drawCallsAvg.toFixed(1)} (${r.drawCallsMax}) | ${mb(r.textureBytes)} | ${mb(r.heapBytes)} | ${Math.round(r.firstFrameMs)} |\n`;
if (mixed) md += mixedTables(finalResults);
md += `\n| App | JavaScript (min) | gzip | by chunk (gzip) |\n| --- | --- | --- | --- |\n`;
for (const [k, s] of Object.entries(finalSizes))
  md += `| ${k} | ${kb(s.min)} KB | ${kb(s.gzip)} KB | ${Object.entries(s.chunks)
    .map(([c, z]) => `${c} ${kb(z)}`)
    .join(", ")} |\n`;
for (const [k, p] of Object.entries(finalProfiles)) {
  md += `\nMain thread at ${profileRate}x, ${k} (busy ${p.busyMs} of ${p.totalMs} ms, median of ${p.busyRuns.join(" / ")}): `;
  md += p.rows
    .slice(0, 8)
    .map((r) => `${r.bucket} ${r.share}%`)
    .join(", ");
  md += "\n";
}
// Formatted like the repo (aligned tables), so it can be pasted into the README as it is.
writeFileSync(out + name + ".md", await format(md, { parser: "markdown", printWidth: 120 }));
if (blankRuns.length) {
  console.error(
    `The content area drew nothing after some keys (${blankRuns.join(", ")}): these numbers are not of the whole screen.`,
  );
  process.exitCode = 1;
}
console.log("\n" + md);

// The mixed scene's tables: latency and upload of the whole run, then each part of the script and
// the scroll keys by the kind of row they land in, the apps side by side per throttling rate.
function mixedTables(list) {
  let t =
    "\n| Renderer | CPU | frame p50 (ms) | key to frame p50 / p95 / max (ms) | uploads (MB) | nodes | first screen images in (ms) | upload ms load / run | decode ms per image | keys not drawn | focus off the script | content blank |\n";
  t += "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n";
  for (const r of list)
    t += `| ${r.renderer} | ${r.throttle}x | ${r.frameP50.toFixed(1)} | ${r.latencyP50.toFixed(1)} / ${r.latencyP95.toFixed(1)} / ${r.latencyMax.toFixed(1)} | ${mb(r.uploadBytes)} | ${r.nodes} | ${Math.round(r.imagesInMs)} | ${r.uploadMsLoad.toFixed(0)} / ${r.uploadMsRun.toFixed(0)} | ${r.decodeMsAvg.toFixed(1)} | ${r.undrawn} | ${r.mismatches} | ${r.blank} of ${r.probes} |\n`;
  for (const [key, title] of [
    ["phases", "By part of the script"],
    ["kinds", "Scroll keys (down, then up) by the kind of row they land in"],
  ]) {
    t += `\n${title}: dropped frames, frame p50 / p95 (ms), key to frame p50 / p95 (ms), draw calls per drawn frame, uploads (MB).\n\n`;
    t += "| Part | keys | " + list.map((r) => `${r.app} ${r.throttle}x`).join(" | ") + " |\n";
    t += "| --- | --- | " + list.map(() => "---").join(" | ") + " |\n";
    for (const p of list[0][key])
      t +=
        `| ${p.name} | ${p.presses} | ` +
        list
          .map((r) => {
            const q = r[key].find((x) => x.name === p.name);
            return q
              ? `${q.dropped}, ${q.frameP50.toFixed(1)} / ${q.frameP95.toFixed(1)}, ${q.latencyP50.toFixed(1)} / ${q.latencyP95.toFixed(1)}, ${q.drawCallsAvg.toFixed(0)}, ${mb(q.uploadBytes)}`
              : "";
          })
          .join(" | ") +
        " |\n";
  }
  return t;
}
