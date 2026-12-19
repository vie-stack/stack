// Captures the canvas of both renderers on a Tizen TV at the same focus states, as PNG files of
// the canvas's own pixels (results/tv-<app>-<state>.png), to compare sharpness.
//
//   pnpm --filter example-renderer-bench tizen -- <TV_IP>     # installs the app (once)
//   pnpm --filter example-renderer-bench tv-capture -- <TV_IP>
//
// It starts the installed app in debug mode (sdb shell 0 debug), forwards its inspector to a
// local port (--port, default 9471), and over the DevTools protocol opens each page, presses the
// keys of a state, waits for the images, presses the state's last key and reads the canvas back
// right after the next frame's draw calls (toDataURL in a microtask after drawElements, before
// the browser shows the frame). Options: --apps viestack,solidtv (default both), --suffix <s>
// (results/tv-<app>-<state>-<s>.png, for a capture of another build). SDB as in tizen.mjs.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2).filter((a) => a !== "--");
const tvIp = args.find((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a));
const opt = (name, fallback) => (args.indexOf(`--${name}`) >= 0 ? args[args.indexOf(`--${name}`) + 1] : fallback);
const port = Number(opt("port", "9471"));
const apps = opt("apps", "viestack,solidtv").split(",");
const suffix = opt("suffix", "") ? "-" + opt("suffix") : "";
if (!tvIp) {
  console.error(
    "Usage: pnpm --filter example-renderer-bench tv-capture -- <TV_IP> [--port <n>] [--apps <a,b>] [--suffix <s>]",
  );
  process.exit(1);
}
const home = homedir();
const sdb =
  process.env.SDB ||
  [`${home}/tizen-studio/tools/sdb`, `${home}/.tizen-extension-platform/server/sdktools/data/tools/sdb`].find((p) =>
    existsSync(p),
  );
if (!sdb) throw new Error("No sdb found (set SDB).");
const APP_ID = "tvstkbench.RendererBench";
const serial = `${tvIp}:26101`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The states: keys pressed first (then the images load), and the last keys, after which the
// frame is read back. Hero: "Play" focused. Rail: the third card of the first rail focused (its
// border, shadow and scale, the rail scrolled).
const STATES = [
  { name: "hero", before: [], last: ["ArrowRight", "ArrowLeft"] },
  { name: "rail", before: ["ArrowDown", "ArrowRight"], last: ["ArrowRight"] },
];

// 1. The app in debug mode, its inspector on 127.0.0.1:<port>.
execFileSync(sdb, ["connect", serial], { stdio: "ignore" });
spawnSync(sdb, ["-s", serial, "forward", "--remove", `tcp:${port}`], { stdio: "ignore" });
spawnSync(sdb, ["-s", serial, "shell", "0", "was_kill", APP_ID], { stdio: "ignore" });
await sleep(2000);
const debug = spawn(sdb, ["-s", serial, "shell", "0", "debug", APP_ID]);
const remote = await new Promise((resolve, reject) => {
  let out = "";
  const timer = setTimeout(() => reject(new Error(`sdb debug printed no port: ${out}`)), 60000);
  debug.stdout.on("data", (d) => {
    out += d;
    const m = /port:\s*(\d+)/.exec(out);
    if (m) {
      clearTimeout(timer);
      resolve(m[1]);
    }
  });
});
execFileSync(sdb, ["-s", serial, "forward", `tcp:${port}`, `tcp:${remote}`]);
await sleep(2000);

// 2. The DevTools protocol.
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const ws = new WebSocket(list.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) {
    pending.get(d.id)(d);
    pending.delete(d.id);
  }
};
const send = (method, params = {}) =>
  new Promise((r) => {
    const n = ++id;
    pending.set(n, r);
    ws.send(JSON.stringify({ id: n, method, params }));
  });
const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  return r.result.result && r.result.result.value;
};
const CODES = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
const press = (keys) =>
  evaluate(`(async () => {
    for (const k of ${JSON.stringify(keys)}) {
      const e = new KeyboardEvent("keydown", { key: k, code: k, bubbles: true, cancelable: true });
      Object.defineProperty(e, "keyCode", { get: () => (${JSON.stringify(CODES)})[k] });
      Object.defineProperty(e, "which", { get: () => (${JSON.stringify(CODES)})[k] });
      (document.activeElement || document.body).dispatchEvent(e);
      await new Promise((r) => setTimeout(r, 600));
    }
  })()`);
// Every drawn frame is read back; the last one is kept.
const ARM = `(() => {
  const canvas = [...document.querySelectorAll("canvas")].sort((a, b) => b.width * b.height - a.width * a.height)[0];
  const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
  const draw = gl.drawElements;
  let queued = false;
  gl.drawElements = function () {
    if (!queued) {
      queued = true;
      Promise.resolve().then(() => {
        queued = false;
        window.__shot = canvas.toDataURL("image/png");
        window.__shotSize = canvas.width + "x" + canvas.height;
      });
    }
    return draw.apply(this, arguments);
  };
})()`;

mkdirSync(root + "results", { recursive: true });
await send("Page.enable");
for (const app of apps)
  for (const state of STATES) {
    await send("Page.navigate", { url: `file:///${app}.html` });
    await sleep(6000);
    await press(state.before);
    await sleep(5000);
    await evaluate(ARM);
    await press(state.last);
    await sleep(5000);
    const url = await evaluate("window.__shot || ''");
    if (!url) throw new Error(`${app} ${state.name}: no frame was drawn after the last keys.`);
    const file = `results/tv-${app}-${state.name}${suffix}.png`;
    writeFileSync(root + file, Buffer.from(url.split(",")[1], "base64"));
    console.log(`${file}: ${await evaluate("window.__shotSize")}, ${Math.round((url.length * 0.75) / 1024)} KB`);
  }
ws.close();
debug.kill();
spawnSync(sdb, ["-s", serial, "forward", "--remove", `tcp:${port}`], { stdio: "ignore" });
spawnSync(sdb, ["-s", serial, "shell", "0", "was_kill", APP_ID], { stdio: "ignore" });
