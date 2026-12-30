// Bundle-size check for the packages (@js-stack/micro, @js-stack/hot-update, @js-stack/api,
// @js-stack/renderer, @vie-stack/focus, @js-stack/player, @vie-stack/native, @js-stack/debug). Each app in scripts/size is bundled the way an app would
// be (rolldown, minified, the built packages' dist) and gzipped. The Module Federation runtime and
// solid-js are left out (external): the federation build plugin puts the runtime in every host
// anyway, and the check is about what the packages add. @tanstack/* is left out too (an app that
// uses @js-stack/api/solid has it already).
//
// - The plain apps (plain-*.ts) must not contain any module of an opt-in subpath they do not
//   import (OPT_IN), and must not grow past scripts/size-baseline.json by more than noise.
//   plain-remote (a mini app's entry) must not contain the host side either. plain-api (the fetch
//   client alone) must hold nothing of micro or hot-update, and the other plain apps nothing of api.
//   plain-renderer holds nothing of focus, and plain-focus nothing of the renderer.
//   Each plain-player-<provider> (youtube, tiktok, mp4, hls, shaka) holds no module of another
//   provider nor of ads (./ima), only the <video> ones hold the <video> base, and only hls and
//   shaka the script loader; the player apps
//   hold nothing of the other packages, and the other apps nothing of the player. hls.js, Shaka
//   Player and the IMA SDK load from their URLs at run time: they are in no bundle.
//   No app holds anything of @vie-stack/nativescript (the Apple TV host, imported only
//   by an app's nativescript/ project).
//   plain-native (@vie-stack/native's root: isNativeApp, the errors) holds none of its plugins'
//   subpaths, and no other plain app holds anything of it.
//   plain-hot-update-tauri (@js-stack/hot-update/tauri, a desktop or phone app's whole bundle) holds
//   nothing of micro nor of hot-update's mini app side (the loader, the IndexedDB store), and no
//   other plain app holds its module. hot-update-tauri-indexeddb shows what the IndexedDB fallback
//   (@js-stack/hot-update/app-indexeddb, with the loader and its localStorage fallback) adds to it.
//   No app but dom holds @js-stack/renderer/dom, plain or not, and dom holds none of the WebGL modules
//   and no StyleX code.
//   plain-debug (@js-stack/debug's recorder) holds none of its subpaths (the report, the exports, the
//   overlay) and of the other packages only the key names of @vie-stack/focus. No app but the debug ones
//   holds anything of it, and no app at all its receiver (./node).
//   No app holds anything of @vie-stack/cli (a devDependency: tvs.config.ts and the tvs binary run
//   in Node, never in the app).
// - Every other app shows what one subpath costs on top of the plain app its first comment names
//   (`// vs: plain-remote`), or plain-host.
// - Every app, plain or not, has a budget: its size in scripts/size-baseline.json plus noise. An
//   opt-in part that grows fails the check like the plain apps do.
//
// Run `pnpm build` first. `--write` records the current sizes of every app as the baseline.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const dir = fileURLToPath(new URL("./size/", import.meta.url));
const baselineFile = fileURLToPath(new URL("./size-baseline.json", import.meta.url));
const write = process.argv.includes("--write");
// Modules of the opt-in subpaths, in the packages' dist.
const OPT_IN =
  /\/(micro\/dist\/(solid|vite|polyfills)|hot-update\/dist\/(js-crypto|tauri|app-indexeddb|node|node\/[\w-]+)|api\/dist\/(auth|solid)|renderer\/dist\/(animation|glide|virtual|stats|image-url|dynamic-texture|backdrop|resize|text-skeleton|subpixel|dom|solid|solid\/jsx-runtime|solid\/nav)|focus\/dist\/(repeat|memory)|native\/dist\/(photos|share|pick|open|notifications)|debug\/dist\/(report|export|overlay|node|node\/[\w-]+))\.js$/;
// Modules of the host side, which a mini app's entry must not pull in.
const HOST_SIDE = /\/(micro\/dist\/(host|compat|errors|index)|hot-update\/dist\/[\w/-]+)\.js$/;
// Modules of @vie-stack/nativescript, the Apple TV host, which no size app (no web app) may hold.
const NATIVESCRIPT = /\/nativescript\/dist\//;
// Growth of a plain app that still counts as noise: 1% of its baseline, at least 8 bytes.
const NOISE = 0.01;
const EXTERNAL = /^(solid-js|@solidjs|@module-federation|@tanstack)(\/|$)/;
// A module of another player provider (or of ads, the <video> base or the script loader) than `provider`'s own.
const playerLeak = (provider, m) => {
  const hit = /\/player\/dist\/(youtube|tiktok|mp4|hls|shaka|ima|video|script)\.js$/.exec(m);
  return (
    !!hit &&
    hit[1] !== provider &&
    !(hit[1] === "video" && /^(mp4|hls|shaka)$/.test(provider)) &&
    !(hit[1] === "script" && /^(hls|shaka)$/.test(provider))
  );
};

async function measure(file) {
  const bundle = await rolldown({ input: dir + file, external: (id) => EXTERNAL.test(id), logLevel: "silent" });
  const { output } = await bundle.generate({ format: "esm", minify: true });
  await bundle.close();
  const chunks = output.filter((o) => o.type === "chunk");
  const code = chunks.map((o) => o.code).join("\n");
  const modules = chunks
    .flatMap((o) => o.moduleIds ?? Object.keys(o.modules ?? {}))
    .map((m) => m.replaceAll("\\", "/"));
  return { min: Buffer.byteLength(code), gzip: gzipSync(code, { level: 9 }).length, modules };
}

const apps = readdirSync(dir)
  .filter((f) => /\.[jt]sx?$/.test(f))
  .sort((a, b) => Number(!a.startsWith("plain-")) - Number(!b.startsWith("plain-")) || a.localeCompare(b));
const baseline = (() => {
  try {
    return JSON.parse(readFileSync(baselineFile, "utf8"));
  } catch {
    return {};
  }
})();
const results = {};
const errors = [];
for (const file of apps) {
  const name = file.replace(/\.[jt]sx?$/, "");
  const r = await measure(file);
  results[name] = r;
  if (!r.modules.some((m) => /\/packages\/[\w-]+\/dist\//.test(m)))
    errors.push(`${name} contains no module of a package's dist: are the packages built?`);
  // @vie-stack/nativescript is for an app's nativescript/ project only: nothing of it in a web app.
  const host = r.modules.filter((m) => NATIVESCRIPT.test(m));
  if (host.length) errors.push(`${name} contains @vie-stack/nativescript:\n    ${host.join("\n    ")}`);
  const cli = r.modules.filter((m) => /\/cli\/dist\//.test(m));
  if (cli.length)
    errors.push(`${name} contains @vie-stack/cli, which must never ship in an app:\n    ${cli.join("\n    ")}`);
  // @js-stack/renderer/dom is in no app but its own: an app on the WebGL renderer (the root or any other
  // subpath) holds not a byte of it. And the DOM renderer holds none of the WebGL one, nor StyleX code
  // (its CSS is compiled at the package's build).
  const domModule = r.modules.filter((m) => m.endsWith("/renderer/dist/dom.js"));
  if (name !== "dom" && domModule.length)
    errors.push(`${name} contains @js-stack/renderer/dom, which it does not import:\n    ${domModule.join("\n    ")}`);
  if (name === "dom") {
    const gl = r.modules.filter(
      (m) => /\/renderer\/dist\/(renderer|gl|atlas|images)\.js$/.test(m) || /stylex/i.test(m),
    );
    if (gl.length) errors.push(`dom contains the WebGL renderer or StyleX:\n    ${gl.join("\n    ")}`);
  }
  // @js-stack/debug is a development tool: only an app that imports it may hold a byte of it, and never its
  // receiver.
  const debug = r.modules.filter(
    (m) => /\/debug\/dist\/node(\.js$|\/)/.test(m) || (!/^(plain-)?debug/.test(name) && /\/debug\/dist\//.test(m)),
  );
  if (debug.length) errors.push(`${name} contains @js-stack/debug:\n    ${debug.join("\n    ")}`);
  if (name.startsWith("plain-")) {
    const leaked = r.modules.filter(
      (m) =>
        (OPT_IN.test(m) && !(name === "plain-hot-update-tauri" && m.endsWith("/hot-update/dist/tauri.js"))) ||
        (name === "plain-hot-update-tauri" &&
          /\/(micro\/dist\/|hot-update\/dist\/(hot-update|loader|store|select|index)\.js$)/.test(m)) ||
        (name === "plain-remote" && HOST_SIDE.test(m)) ||
        (name === "plain-host" && /\/hot-update\/dist\//.test(m)) ||
        (name !== "plain-api" && /\/api\/dist\//.test(m)) ||
        (name === "plain-api" && /\/(micro|hot-update)\/dist\//.test(m)) ||
        (name === "plain-renderer" && /\/focus\/dist\//.test(m)) ||
        (name === "plain-debug" &&
          /\/packages\//.test(m) &&
          !/\/(debug\/dist\/|focus\/dist\/(index|keys)\.js$)/.test(m)) ||
        (name === "plain-focus" && /\/renderer\/dist\//.test(m)) ||
        (name.startsWith("plain-player-") && playerLeak(name.slice("plain-player-".length), m)) ||
        (name !== "plain-native" && /\/native\/dist\//.test(m)) ||
        (name.startsWith("plain-player") !== /\/player\/dist\//.test(m) && /\/packages\/[\w-]+\/dist\//.test(m)),
    );
    if (leaked.length) errors.push(`${name} contains modules it does not import:\n    ${leaked.join("\n    ")}`);
  }
  const base = baseline[name];
  const budget = base && Math.max(8, Math.round(base.gzip * NOISE));
  if (base && !write && r.gzip > base.gzip + budget)
    errors.push(`${name} grew from ${base.gzip} to ${r.gzip} bytes gzipped (noise is ${budget})`);
  if (!base && !write) errors.push(`${name} has no baseline: run node scripts/size-check.mjs --write`);
}

const against = (file) => /\/\/ vs: (plain-[\w-]+)/.exec(readFileSync(dir + file, "utf8"))?.[1] ?? "plain-host";
const files = Object.fromEntries(apps.map((f) => [f.replace(/\.[jt]sx?$/, ""), f]));
const rows = Object.entries(results).map(([name, r]) => {
  const base = baseline[name];
  const vsBase = base ? `${r.gzip - base.gzip >= 0 ? "+" : ""}${r.gzip - base.gzip} vs baseline ${base.gzip}` : "";
  const vs = against(files[name]);
  const cost = !name.startsWith("plain-") && results[vs] ? `+${r.gzip - results[vs].gzip} over ${vs}` : "";
  return `${name.padEnd(20)} ${String(r.min).padStart(6)} B min ${String(r.gzip).padStart(5)} B gzip   ${[cost, vsBase].filter(Boolean).join(", ")}`;
});
console.log(`Bundle sizes (package code only; solid-js and the federation runtime external):\n  ${rows.join("\n  ")}`);

if (write) {
  const out = Object.fromEntries(Object.entries(results).map(([n, r]) => [n, { min: r.min, gzip: r.gzip }]));
  writeFileSync(baselineFile, JSON.stringify(out, null, 2) + "\n");
  console.log(`Baseline written to ${baselineFile}`);
}
if (errors.length) {
  console.error(`Size check failed:\n  ${errors.join("\n  ")}`);
  process.exit(1);
}
console.log("Size check passed: the plain apps hold no opt-in module, and the mini app entry none of the host.");
