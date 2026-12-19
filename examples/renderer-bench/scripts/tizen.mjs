// Builds the benchmark as a Tizen TV web app (.wgt), signs it, installs it on a TV and starts it,
// then collects the results the TV sends back.
//
//   pnpm build                                                   # the packages
//   pnpm --filter example-renderer-bench tizen -- <TV_IP>        # build, sign, install, launch
//   pnpm --filter example-renderer-bench tizen -- --package-only # build and sign only
//
// Options: --apps <list> (the pages each launch runs, default viestack,solidtv,lightning),
// --manual (the launcher waits for a pick instead of starting the run by itself),
// --runs <n> (start the app n times; each launch runs every page of --apps, a different one first in turn, and
// results/tv-<app>.json gets the median of each number and every run; default 1), --warm (each
// page runs the key script twice without a reload; the second pass goes to results/tv-<app>-warm.json),
// --focus (the focus run instead: key-to-frame latency of taps and held keys, on ours, ours with
// ?repeat and @solidtv; results/tv-<app>-focus.json, then `node scripts/focus.mjs --tv` makes the table),
// --damage (our page redraws only what changed: the renderer's `damage` option),
// --profile <name> (the Tizen Studio security profile; default: the active one in
// ~/tizen-studio-data/profile/profiles.xml), --profiles <profiles.xml> (where the profile is
// listed; default: the Tizen CLI's file, else the VS Code Tizen extension's when only it lists the
// profile; the CLI is pointed at it for the signing step and set back after), --host <this computer's address as the TV sees it>
// (default: the first LAN address on the TV's subnet), --port <collector port> (default 5191),
// --scene mixed (the pages draw the mixed scene of src/mixed/scene.ts, with --rows rows, default
// 30; results go to results/tv-<app>-mixed.json and results/tv-<app>-mixed-warm.json; with
// --vvirtual 0 every row is made, into results/tv-<app>-mixed-allrows.json).
//
// The TV must be in Developer Mode with this computer's address as the Host PC IP (Apps, type
// 12345 on the remote, Developer Mode on, the IP, then restart the TV), on the same network. The
// app opens a launcher; "Run all" runs one renderer after the other, and each POSTs its result
// to http://<host>:<port>/results, which this script prints and writes to results/tv-<app>.json.
// It keeps listening until every result is in (Ctrl-C to stop earlier).
//
// Tools: TIZEN_CLI (default ~/tizen-studio/tools/ide/bin/tizen) and SDB (default
// ~/tizen-studio/tools/sdb, else the VS Code Tizen extension's copy).
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import { createServer } from "node:http";
import { homedir, networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { format } from "prettier";
import { png } from "./images.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2).filter((a) => a !== "--");
const flag = (name) => args.includes(`--${name}`);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const tvIp = args.find((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a) && args[args.indexOf(a) - 1] !== "--host");
const packageOnly = flag("package-only");
if (!tvIp && !packageOnly) {
  console.error("Usage: pnpm --filter example-renderer-bench tizen -- <TV_IP> [--profile <name>] [--host <ip>]");
  process.exit(1);
}

const PACKAGE = "tvstkbench";
const APP_ID = `${PACKAGE}.RendererBench`;
const port = Number(opt("port", "5191"));
const home = homedir();
const tizenCli = process.env.TIZEN_CLI || `${home}/tizen-studio/tools/ide/bin/tizen`;
const sdb =
  process.env.SDB ||
  [`${home}/tizen-studio/tools/sdb`, `${home}/.tizen-extension-platform/server/sdktools/data/tools/sdb`].find((p) =>
    existsSync(p),
  );
const cliProfiles = `${home}/tizen-studio-data/profile/profiles.xml`;
const read = (p) => (existsSync(p) ? readFileSync(p, "utf8") : "");
const profile = opt("profile") || (/<profiles active="([^"]+)"/.exec(read(cliProfiles)) || [])[1];
if (!existsSync(tizenCli)) throw new Error(`No Tizen CLI at ${tizenCli} (set TIZEN_CLI).`);
if (!profile)
  throw new Error("No security profile: make one in Tizen Studio's Certificate Manager, or pass --profile.");
const lists = (p) => read(p).includes(`<profile name="${profile}"`);
const profiles =
  opt("profiles") ||
  [cliProfiles, `${home}/.tizen-extension-platform/server/sdktools/sdk-data/profile/profiles.xml`].find(lists);
if (!profiles || !lists(profiles)) throw new Error(`No profiles.xml lists the profile "${profile}" (pass --profiles).`);

// This computer's address on the TV's network.
const host =
  opt("host") ||
  (() => {
    const all = Object.values(networkInterfaces())
      .flat()
      .filter((a) => a && a.family === "IPv4" && !a.internal)
      .map((a) => a.address);
    const prefix = tvIp ? tvIp.split(".").slice(0, 3).join(".") + "." : "";
    return all.find((a) => prefix && a.startsWith(prefix)) || all[0];
  })();
const report = `http://${host}:${port}/results`;
const mixed = opt("scene", "home") === "mixed";
// --vvirtual 0: the mixed scene makes every row (results/tv-<app>-mixed-allrows.json).
const allRows = mixed && opt("vvirtual", "1") === "0";
// --images real or real-local (src/images.ts; `node scripts/tmdb.mjs download` first for
// real-local, whose JPEGs go into the package): results/tv-<app>-mixed-<images>.json.
const images = opt("images", "generated");
const apps = opt("apps", "viestack,solidtv,lightning")
  .split(",")
  .filter((a) => ["viestack", "solidtv", "lightning"].includes(a));
if (!apps.length) throw new Error("No valid apps in --apps (use viestack, solidtv, lightning).");
const suffix = mixed ? "-mixed" + (allRows ? "-allrows" : "") + (images === "generated" ? "" : "-" + images) : "";

const run = (cmd, list, options = {}) => {
  console.log(`$ ${[cmd, ...list].join(" ")}`);
  const r = spawnSync(cmd, list, { stdio: "inherit", ...options });
  if (r.status !== 0) throw new Error(`${cmd} ${list[0]} failed (exit ${r.status}).`);
};

// 1. Build: one classic-script page per build (vite.config.js, BENCH_TIZEN).
const out = root + "dist-tizen/";
rmSync(out, { recursive: true, force: true });
run("node", ["scripts/mixed-images.mjs"], { cwd: root });
for (const page of ["index", "viestack", "solidtv", "lightning"])
  run("npx", ["vite", "build", "--logLevel", "warn"], { cwd: root, env: { ...process.env, BENCH_TIZEN: page } });

// 2. The app: config.xml, an icon, where to send results.
// The launcher starts the configured apps by itself once per launch, unless --manual.
writeFileSync(
  out + "bench-config.js",
  `window.BENCH_REPORT = ${JSON.stringify(packageOnly && !tvIp ? "" : report)};\nwindow.BENCH_AUTO = ${!flag("manual")};\nwindow.BENCH_APPS = ${JSON.stringify(apps)};\nwindow.BENCH_WARM = ${flag("warm")};\nwindow.BENCH_FOCUS = ${flag("focus")};\nwindow.BENCH_DAMAGE = ${flag("damage")};\nwindow.BENCH_SCENE = ${JSON.stringify(mixed ? `&scene=mixed&rows=${Number(opt("rows", "30"))}${allRows ? "&vvirtual=0" : ""}${images === "generated" ? "" : "&images=" + images}` : "")};\n`,
);
writeFileSync(
  out + "icon.png",
  png(117, 117, (x, y) => (Math.hypot(x - 58, y - 58) < 40 ? [124, 255, 124] : [11, 11, 15])),
);
writeFileSync(
  out + "config.xml",
  `<?xml version="1.0" encoding="UTF-8"?>
<widget xmlns="http://www.w3.org/ns/widgets" xmlns:tizen="http://tizen.org/ns/widgets" id="http://vie-stack.github.io/renderer-bench" version="1.0.0" viewmodes="maximized">
  <tizen:application id="${APP_ID}" package="${PACKAGE}" required_version="2.3"/>
  <content src="index.html"/>
  <feature name="http://tizen.org/feature/screen.size.all"/>
  <icon src="icon.png"/>
  <name>Renderer bench</name>
  <access origin="*" subdomains="true"/>
  <tizen:privilege name="http://tizen.org/privilege/internet"/>
  <tizen:profile name="tv-samsung"/>
  <tizen:setting screen-orientation="landscape" context-menu="disable" background-support="disable" encryption="disable" install-location="auto" hwkey-event="enable"/>
</widget>
`,
);

// 3. Sign and package.
for (const f of readdirSync(out)) if (f.endsWith(".wgt")) rmSync(out + f);
// The CLI reads profiles from its "profiles.path" setting: point it at the file that lists the
// profile for this step only.
const setPath = (p) => run(tizenCli, ["cli-config", `default.profiles.path=${p}`]);
const before =
  (/default\.profiles\.path=(.*)/.exec(execFileSync(tizenCli, ["cli-config", "-l"], { encoding: "utf8" })) || [])[1] ||
  cliProfiles;
const otherFile = profiles !== before.trim();
if (otherFile) setPath(profiles);
try {
  run(tizenCli, ["package", "-t", "wgt", "-s", profile, "--", out]);
} finally {
  if (otherFile) setPath(before.trim());
}
const made = readdirSync(out).find((f) => f.endsWith(".wgt"));
if (!made) throw new Error("tizen package made no .wgt (see its output above).");
// A file name without spaces, for the tools.
const wgt = "RendererBench.wgt";
renameSync(out + made, out + wgt);
console.log(`Package: ${out}${wgt}`);
if (packageOnly) process.exit(0);

// 4. Connect, install, launch.
if (!sdb) throw new Error("No sdb found (set SDB).");
const connect = execFileSync(sdb, ["connect", `${tvIp}:26101`], { encoding: "utf8" });
console.log(connect.trim());
if (!/connected/.test(connect) || /failed|unable|error/i.test(connect))
  throw new Error(
    `sdb could not connect to ${tvIp}:26101. On the TV: Developer Mode on, Host PC IP ${host}, then restart the TV.`,
  );
const devices = execFileSync(sdb, ["devices"], { encoding: "utf8" });
const serial = (devices.split("\n").find((l) => l.startsWith(`${tvIp}:`)) || "").split(/\s+/)[0] || `${tvIp}:26101`;

// A Samsung distributor certificate installs only on the TVs whose DUIDs it lists: check before
// the TV refuses with "Check certificate error".
const duid = execFileSync(sdb, ["-s", serial, "shell", "0", "getduid"], { encoding: "utf8" }).trim();
const signature = readFileSync(out + "signature1.xml", "utf8");
const cert = (/<X509Certificate>([^<]+)<\/X509Certificate>/.exec(signature) || [])[1] || "";
const names = cert ? new X509Certificate(Buffer.from(cert.replace(/\s/g, ""), "base64")).subjectAltName || "" : "";
const listed = [...names.matchAll(/URN:tizen:deviceid=([^,\s]+)/g)].map((m) => m[1]);
console.log(
  `TV DUID: ${duid}; the distributor certificate of profile "${profile}" lists: ${listed.join(", ") || "none"}`,
);
if (duid && listed.length && !listed.includes(duid))
  throw new Error(
    `The profile "${profile}" cannot install on this TV: its distributor certificate does not list the TV's DUID ${duid}. ` +
      "In Tizen Studio's Certificate Manager, make a Samsung certificate profile (TV) with this DUID (the TV connected in " +
      "Device Manager adds it), then run again with --profile <that profile>.",
  );
run(tizenCli, ["install", "-n", wgt, "-s", serial, "--", out]);

// 5. The collector, then the app. With --runs N the app is started again until each renderer has
// N results; results/tv-<app>.json holds the median of each number and every run.
const runs = Math.max(1, Number(opt("runs", "1")));
// The mixed scene's results are named tv-<app>-mixed[-allrows][-<images>][-warm].
const got = {};
if (flag("focus")) {
  for (const app of apps) {
    got[app + "-focus"] = [];
    if (app === "viestack") got["viestack-repeat-focus"] = [];
  }
} else for (const app of apps) for (const pass of flag("warm") ? ["", "-warm"] : [""]) got[app + suffix + pass] = [];
// The median of each number, also inside objects and arrays (the focus run's sections and bursts,
// the mixed scene's phases and kinds, which every run lists in the same order).
const medianOf = (list) => {
  const out = Array.isArray(list[list.length - 1]) ? [...list[list.length - 1]] : { ...list[list.length - 1] };
  for (const k in out)
    if (typeof out[k] === "number") {
      const v = list.map((r) => r[k]).sort((a, b) => a - b);
      out[k] = v.length % 2 ? v[v.length >> 1] : Math.round(((v[v.length / 2 - 1] + v[v.length / 2]) / 2) * 100) / 100;
    } else if (out[k] && typeof out[k] === "object") out[k] = medianOf(list.map((r) => r[k]));
  return out;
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
// `tizen run` sometimes fails right after the app was closed: try again once, 5 s later. A page
// that stalls on the TV sends nothing: with no result for 5 minutes, the app is started again.
let watchdog;
const launch = () => {
  clearTimeout(watchdog);
  watchdog = setTimeout(() => {
    console.log("No result for 5 minutes: starting the app again.");
    spawnSync(sdb, ["-s", serial, "shell", "0", "was_kill", APP_ID], { stdio: "ignore" });
    setTimeout(launch, 3000);
  }, 300000);
  try {
    run(tizenCli, ["run", "-p", APP_ID, "-s", serial]);
  } catch {
    spawnSync("sleep", ["5"]);
    run(tizenCli, ["run", "-p", APP_ID, "-s", serial]);
  }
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
    const list = got[r.app];
    mkdirSync(root + "results", { recursive: true });
    writeFileSync(
      root + `results/tv-${r.app}.json`,
      await format(JSON.stringify(median(list)), { parser: "json", printWidth: 120 }),
    );
    const left = Object.keys(got).filter((a) => got[a].length < runs);
    if (!left.length) {
      for (const a in got) {
        const m = median(got[a]);
        console.log((m.tap ? focusLine : line)(m, runs > 1 ? `, median of ${runs} runs` : ""));
      }
      console.log(
        `All results are in: ${Object.keys(got)
          .map((a) => `results/tv-${a}.json`)
          .join(", ")}.`,
      );
      server.close();
      clearTimeout(watchdog);
    } else if (
      Object.keys(got).every((a) => got[a].length === got[Object.keys(got)[0]].length || got[a].length >= runs)
    ) {
      // Both are in for this round: start the app again for the next one.
      spawnSync(sdb, ["-s", serial, "shell", "0", "was_kill", APP_ID], { stdio: "ignore" });
      setTimeout(launch, 3000);
    }
  });
});
server.listen(port, "0.0.0.0", () => {
  console.log(`Listening for results on ${report}`);
  // A copy left open by an earlier run would only come to the front, without its auto-run.
  spawnSync(sdb, ["-s", serial, "shell", "0", "was_kill", APP_ID], { stdio: "ignore" });
  launch();
  console.log(
    flag("manual")
      ? 'On the TV: pick "Run all" and press Enter; do not touch the remote until the launcher shows again.'
      : "The TV runs the renderers by itself in a few seconds; do not touch the remote until the launcher shows again.",
  );
});
