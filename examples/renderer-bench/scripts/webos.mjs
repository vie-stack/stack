// Builds the benchmark as an LG webOS TV app (.ipk), installs it on a TV and starts it, then
// collects the results the TV sends back: the same pages, flags and results as scripts/tizen.mjs,
// into results/webos-<app>*.json.
//
//   pnpm build                                                     # the packages
//   pnpm --filter example-renderer-bench webos -- <DEVICE>         # build, package, install, launch
//   pnpm --filter example-renderer-bench webos -- --package-only   # build and package only
//
// <DEVICE> is a TV registered with the webOS CLI (`ares-setup-device --list`; default: the CLI's
// default device). The options are tizen.mjs's: --apps, --runs, --warm, --manual, --focus,
// --damage, --scene mixed (--rows, --vvirtual 0, --images real|real-local), --host, --port.
// --target <esbuild target> sets the syntax of the build (default chrome53, the engine of webOS
// 4.x; webOS 5 runs Chromium 68). --inspect prints the Web Inspector address of the app on the TV
// (ares-inspect) once it starts, to read its console while it runs.
//
// The TV must be in Developer Mode (the Developer Mode app from the LG Content Store, signed in
// with an LG developer account, Dev Mode Status on, Key Server on) and registered with
// `ares-setup-device` (its IP, port 9922, user prisoner), then `ares-novacom --device <DEVICE>
// --getkey` with the passphrase the Developer Mode app shows. The session ends after the hours it
// shows unless it is extended there. The TV posts its results to http://<host>:<port>/results:
// this computer must accept connections on that port (on Windows, allow node through the firewall).
//
// Tools: the webOS CLI (`npm install -g @webos-tools/cli`: ares-package, ares-install, ares-launch,
// ares-inspect) on the PATH.
import { execFileSync, spawn } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { build, collect, flag, hostFor, opt, out, packageOnly, port, root, run, target } from "./tv.mjs";

const APP_ID = "io.github.viestack.rendererbench";
const shell = process.platform === "win32";
const ares = (cmd, list) => execFileSync(cmd, list, { encoding: "utf8", shell });

// The TV's address, from the CLI's device list.
const devices = JSON.parse(ares("ares-setup-device", ["--listfull"]));
const device = packageOnly && !target ? undefined : devices.find((d) => (target ? d.name === target : d.default));
if (!device && !packageOnly)
  throw new Error(
    `No webOS device ${target || "set as default"} (ares-setup-device --list; register it with ares-setup-device).`,
  );
const report = device ? `http://${hostFor(device.deviceinfo.ip)}:${port}/results` : "";

// 1. Build (scripts/tv.mjs), then the app's appinfo.json.
build(report, 80, { BENCH_TARGET: opt("target", "chrome53") });
writeFileSync(
  out + "appinfo.json",
  JSON.stringify(
    {
      id: APP_ID,
      version: "1.0.0",
      vendor: "vie-stack",
      type: "web",
      main: "index.html",
      title: "Renderer bench",
      icon: "icon.png",
      resolution: "1920x1080",
    },
    null,
    2,
  ),
);

// 2. Package: dist-tv-ipk/<id>_1.0.0_all.ipk.
const ipkDir = root + "dist-tv-ipk/";
run("ares-package", ["-o", ipkDir, out]);
const ipk = ipkDir + readdirSync(ipkDir).find((f) => f.startsWith(APP_ID) && f.endsWith(".ipk"));
console.log(`Package: ${ipk}`);
if (packageOnly) process.exit(0);

// 3. Install, then the collector (scripts/tv.mjs) and the app.
run("ares-install", ["-d", device.name, ipk]);
let inspecting = !flag("inspect");
collect(
  "webos",
  report,
  () => {
    run("ares-launch", ["-d", device.name, APP_ID]);
    if (inspecting) return;
    inspecting = true;
    spawn("ares-inspect", ["-d", device.name, "-a", APP_ID], { stdio: "inherit", shell });
  },
  () => {
    try {
      ares("ares-launch", ["-d", device.name, "--close", APP_ID]);
    } catch {
      // Not running.
    }
  },
);
