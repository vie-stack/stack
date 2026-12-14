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
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import { homedir } from "node:os";
import { build, collect, hostFor, opt, out, packageOnly, port, run, target as tvIp } from "./tv.mjs";

if (!tvIp && !packageOnly) {
  console.error("Usage: pnpm --filter example-renderer-bench tizen -- <TV_IP> [--profile <name>] [--host <ip>]");
  process.exit(1);
}

const PACKAGE = "tvstkbench";
const APP_ID = `${PACKAGE}.RendererBench`;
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

const report = `http://${hostFor(tvIp)}:${port}/results`;

// 1. Build (scripts/tv.mjs), then the app's config.xml.
build(packageOnly && !tvIp ? "" : report, 117);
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

// 2. Sign and package.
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

// 3. Connect, install, launch.
if (!sdb) throw new Error("No sdb found (set SDB).");
const connect = execFileSync(sdb, ["connect", `${tvIp}:26101`], { encoding: "utf8" });
console.log(connect.trim());
if (!/connected/.test(connect) || /failed|unable|error/i.test(connect))
  throw new Error(
    `sdb could not connect to ${tvIp}:26101. On the TV: Developer Mode on, Host PC IP ${hostFor(tvIp)}, then restart the TV.`,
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

// 4. The collector (scripts/tv.mjs), then the app. `tizen run` sometimes fails right after the app
// was closed: try again once, 5 s later.
const close = () => spawnSync(sdb, ["-s", serial, "shell", "0", "was_kill", APP_ID], { stdio: "ignore" });
collect(
  "tv",
  report,
  () => {
    try {
      run(tizenCli, ["run", "-p", APP_ID, "-s", serial]);
    } catch {
      spawnSync("sleep", ["5"]);
      run(tizenCli, ["run", "-p", APP_ID, "-s", serial]);
    }
  },
  close,
);
