// What the TV scripts share (scripts/tizen.mjs, scripts/webos.mjs): the flags, the build of the
// packaged pages into dist-tv/, and the collector that takes the results the TV POSTs back and
// starts the app again for each run.
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { format } from "prettier";
import { png } from "./images.mjs";

export const root = fileURLToPath(new URL("..", import.meta.url));
export const out = root + "dist-tv/";
export const args = process.argv.slice(2).filter((a) => a !== "--");
export const flag = (name) => args.includes(`--${name}`);
export const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
// The first argument that is not a flag or a flag's value: the TV.
const valued = /^--(host|port|apps|runs|scene|rows|vvirtual|images|profile|profiles)$/;
export const target = args.find((a, i) => !a.startsWith("--") && !valued.test(args[i - 1]));
export const packageOnly = flag("package-only");
export const port = Number(opt("port", "5191"));
export const runs = Math.max(1, Number(opt("runs", "1")));
export const mixed = opt("scene", "home") === "mixed";
// --vvirtual 0: the mixed scene makes every row (results/tv-<app>-mixed-allrows.json).
const allRows = mixed && opt("vvirtual", "1") === "0";
// --images real or real-local (src/images.ts; `node scripts/tmdb.mjs download` first for
// real-local, whose JPEGs go into the package): results/tv-<app>-mixed-<images>.json.
const images = opt("images", "generated");
export const apps = opt("apps", "viestack,solidtv,lightning")
  .split(",")
  .filter((a) => ["viestack", "solidtv", "lightning"].includes(a));
if (!apps.length) throw new Error("No valid apps in --apps (use viestack, solidtv, lightning).");
// The mixed scene's results are named tv-<app>-mixed[-allrows][-<images>][-warm].
const suffix = mixed ? "-mixed" + (allRows ? "-allrows" : "") + (images === "generated" ? "" : "-" + images) : "";

export const run = (cmd, list, options = {}) => {
  console.log(`$ ${[cmd, ...list].join(" ")}`);
  // shell on Windows: npx and the webOS CLI are .cmd files there.
  const r = spawnSync(cmd, list, { stdio: "inherit", shell: process.platform === "win32", ...options });
  if (r.status !== 0) throw new Error(`${cmd} ${list[0]} failed (exit ${r.status}).`);
};

// This computer's address on the TV's network.
export const hostFor = (tvIp) => {
  if (opt("host")) return opt("host");
  const all = Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && a.family === "IPv4" && !a.internal)
    .map((a) => a.address);
  const prefix = tvIp ? tvIp.split(".").slice(0, 3).join(".") + "." : "";
  return all.find((a) => prefix && a.startsWith(prefix)) || all[0];
};

// Builds one classic-script page per build (vite.config.js, BENCH_TV) into dist-tv/, with
// bench-config.js (where to send results, what to run) and a square icon of `icon` px.
export function build(report, icon, env = {}) {
  rmSync(out, { recursive: true, force: true });
  run("node", ["scripts/mixed-images.mjs"], { cwd: root });
  for (const page of ["index", "viestack", "solidtv", "lightning"])
    run("npx", ["vite", "build", "--logLevel", "warn"], { cwd: root, env: { ...process.env, ...env, BENCH_TV: page } });
  // The launcher starts the configured apps by itself once per launch, unless --manual.
  writeFileSync(
    out + "bench-config.js",
    `window.BENCH_REPORT = ${JSON.stringify(report)};\nwindow.BENCH_AUTO = ${!flag("manual")};\nwindow.BENCH_APPS = ${JSON.stringify(apps)};\nwindow.BENCH_WARM = ${flag("warm")};\nwindow.BENCH_FOCUS = ${flag("focus")};\nwindow.BENCH_DAMAGE = ${flag("damage")};\nwindow.BENCH_SCENE = ${JSON.stringify(mixed ? `&scene=mixed&rows=${Number(opt("rows", "30"))}${allRows ? "&vvirtual=0" : ""}${images === "generated" ? "" : "&images=" + images}` : "")};\n`,
  );
  const c = icon / 2;
  writeFileSync(
    out + "icon.png",
    png(icon, icon, (x, y) => (Math.hypot(x - c, y - c) < icon / 3 ? [124, 255, 124] : [11, 11, 15])),
  );
}

// The median of each number, also inside objects and arrays (the focus run's sections and bursts,
// the mixed scene's phases and kinds, which every run lists in the same order).
export const medianOf = (list) => {
  const m = Array.isArray(list[list.length - 1]) ? [...list[list.length - 1]] : { ...list[list.length - 1] };
  for (const k in m)
    if (typeof m[k] === "number") {
      const v = list.map((r) => r[k]).sort((a, b) => a - b);
      m[k] = v.length % 2 ? v[v.length >> 1] : Math.round(((v[v.length / 2 - 1] + v[v.length / 2]) / 2) * 100) / 100;
    } else if (m[k] && typeof m[k] === "object") m[k] = medianOf(list.map((r) => r[k]));
  return m;
};
const median = (list) => ({ ...medianOf(list), runs: list });
const line = (r, label) =>
  `${r.renderer}${r.app.endsWith("-warm") ? " (second pass)" : ""} on the TV${label}: ${r.fpsAvg} fps (1% low ${r.fpsP1Low}), dropped ${r.dropped}, frame p50/p95/max ` +
  `${r.frameP50}/${r.frameP95}/${r.frameMax} ms, rAF work ${r.rafMsAvg} ms (p95 ${r.rafMsP95}), draw calls ` +
  `${r.drawCallsAvg}, textures ${(r.textureBytes / 1048576).toFixed(1)} MB, first frame ${r.firstFrameMs} ms` +
  (r.scene === "mixed"
    ? `, key to frame p50/p95 ${r.latencyP50}/${r.latencyP95} ms${r.mismatches ? `, focus off the script ${r.mismatches} times (${r.firstMismatch})` : ""}` +
      (r.blank ? `, CONTENT AREA BLANK after ${r.blank} of ${r.probes} keys (${r.firstBlank})` : "")
    : "");
const focusLine = (r, label) =>
  `${r.renderer}${r.app.includes("repeat") ? " with @vie-stack/focus/repeat" : ""} focus on the TV${label}: taps p50/p95/max ` +
  `${r.tap.latencyP50}/${r.tap.latencyP95}/${r.tap.latencyMax} ms, held ${r.hold.latencyP50}/${r.hold.latencyP95}/${r.hold.latencyMax} ms, ` +
  `dropped ${r.tap.dropped}+${r.hold.dropped}, engine ${r.engineMsAvg} ms (max ${r.engineMsMax}), ends ${r.bursts.map((b) => b.final).join(" ")}` +
  (r.tap.parts
    ? `, tap parts p50 input/js/wait/frame ${["input", "js", "wait", "frame"].map((k) => r.tap.parts.p50[k]).join("/")}`
    : "");

// Listens for results on `report`, starts the app with `launch()` and, with --runs N, closes it
// with `close()` and starts it again until each page has N results; results/<prefix>-<app>.json
// (tv- for Tizen, webos- for webOS) holds
// the median of each number and every run. A page that stalls on the TV sends nothing: with no
// result for 5 minutes, the app is started again.
export function collect(prefix, report, launch, close) {
  const got = {};
  if (flag("focus")) {
    for (const app of apps) {
      got[app + "-focus"] = [];
      if (app === "viestack") got["viestack-repeat-focus"] = [];
    }
  } else for (const app of apps) for (const pass of flag("warm") ? ["", "-warm"] : [""]) got[app + suffix + pass] = [];
  let watchdog;
  const start = () => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      console.log("No result for 5 minutes: starting the app again.");
      close();
      setTimeout(start, 3000);
    }, 300000);
    launch();
  };
  const server = createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (req.method !== "POST" || !req.url.startsWith("/results")) return res.end();
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", async () => {
      res.end("ok");
      let r;
      try {
        r = JSON.parse(body);
      } catch {
        return console.log("A result that is not JSON:", body.slice(0, 200));
      }
      // Past --runs (after a restart by the watchdog), a renderer's results are not kept.
      if (!got[r.app] || got[r.app].length >= runs) return;
      clearTimeout(watchdog);
      got[r.app].push(r);
      console.log(
        `\n${r.tap ? focusLine(r, ` (run ${got[r.app].length} of ${runs})`) : line(r, ` (run ${got[r.app].length} of ${runs})`)}\n  ${r.userAgent}`,
      );
      mkdirSync(root + "results", { recursive: true });
      writeFileSync(
        root + `results/${prefix}-${r.app}.json`,
        await format(JSON.stringify(median(got[r.app])), { parser: "json", printWidth: 120 }),
      );
      const left = Object.keys(got).filter((a) => got[a].length < runs);
      if (!left.length) {
        for (const a in got) {
          const m = median(got[a]);
          console.log((m.tap ? focusLine : line)(m, runs > 1 ? `, median of ${runs} runs` : ""));
        }
        console.log(
          `All results are in: ${Object.keys(got)
            .map((a) => `results/${prefix}-${a}.json`)
            .join(", ")}.`,
        );
        server.close();
        clearTimeout(watchdog);
      } else if (
        Object.keys(got).every((a) => got[a].length === got[Object.keys(got)[0]].length || got[a].length >= runs)
      ) {
        // Every page is in for this round: start the app again for the next one.
        close();
        setTimeout(start, 3000);
      }
    });
  });
  server.listen(port, "0.0.0.0", () => {
    console.log(`Listening for results on ${report}`);
    // A copy left open by an earlier run would only come to the front, without its auto-run.
    close();
    start();
    console.log(
      flag("manual")
        ? 'On the TV: pick "Run all" and press Enter; do not touch the remote until the launcher shows again.'
        : "The TV runs the renderers by itself in a few seconds; do not touch the remote until the launcher shows again.",
    );
  });
}
