// Builds the glide test page (glide.html) for old TV engines: one classic script (iife, no module
// scripts, no chunks) lowered to Chrome 53 syntax (webOS 4.5 class engines), with the page's
// polyfills first, into dist-glide/ with the bench's images and font (public/, including
// public/tmdb/ when downloaded). A plain static folder: open dist-glide/glide.html from any web
// server or from a packaged TV app; no dev server.
//
//   pnpm build                                              # the packages
//   pnpm --filter example-renderer-bench tmdb download       # the movie images (once)
//   pnpm --filter example-renderer-bench glide-build
//
// Then it checks the script: it must parse as ES2016 (Chrome 53 has no async functions, object
// spread, optional catch binding, ...) and call no built-in Chrome 53 lacks beyond those
// LEGACY_POLYFILLS (from @js-stack/micro/polyfills) or GLIDE_POLYFILLS below define. A text scan,
// like scripts/legacy-check.mjs: it may miss a use.
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parse } from "acorn";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "dist-glide");
rmSync(out, { recursive: true, force: true });
const r = spawnSync("node", ["scripts/mixed-images.mjs"], { cwd: root, stdio: "inherit" });
if (r.status !== 0) process.exit(r.status || 1);
const b = spawnSync("npx", ["vite", "build", "--logLevel", "warn"], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, BENCH_TIZEN: "glide", BENCH_TARGET: "chrome53", BENCH_OUT: "dist-glide" },
});
if (b.status !== 0) process.exit(b.status || 1);

// Built-ins newer than Chrome 53 that the page's code (Solid 2, the renderer, the focus engine)
// might call, with the version that added them.
const APIS = [
  [/\bObject\.values\b/, "Object.values (54)"],
  [/\bObject\.entries\b/, "Object.entries (54)"],
  // The object spread helper checks for it first (`Object.getOwnPropertyDescriptors ? ... : ...`).
  [
    /\bObject\.getOwnPropertyDescriptors\b(?!\?)(?<!Object\.getOwnPropertyDescriptors\?Object\.defineProperties\(\w+,Object\.getOwnPropertyDescriptors)/,
    "Object.getOwnPropertyDescriptors (54)",
  ],
  [/\.padStart\(|\.padEnd\(/, "String.prototype.padStart/padEnd (57)"],
  [/\.finally\(/, "Promise.prototype.finally (63)"],
  [/\bAbortController\b/, "AbortController (66)"],
  [/\.trimStart\(|\.trimEnd\(/, "String.prototype.trimStart/trimEnd (66)"],
  [/\bResizeObserver\b/, "ResizeObserver (64)"],
  // Not listed: Symbol.asyncIterator (63). Solid reads `x[Symbol.asyncIterator]` to tell an async
  // iterable, which on Chrome 53 reads x[undefined]: undefined, not an async iterable.
  [/\.matchAll\(/, "String.prototype.matchAll (73)"],
  [/\.replaceAll\(/, "String.prototype.replaceAll (85)"],
  [/\bPromise\.allSettled\b/, "Promise.allSettled (76)"],
  [/\bstructuredClone\b/, "structuredClone (98)"],
  [/\bObject\.hasOwn\b/, "Object.hasOwn (93)"],
];
const html = readFileSync(join(out, "glide.html"), "utf8");
const scripts = [...html.matchAll(/<script[^>]*src="\.\/([^"]+)"/g)].map((m) => m[1]);
const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n");
const errors = [];
if (/type="module"/.test(html)) errors.push("glide.html loads a module script");
for (const file of scripts) {
  const code = readFileSync(join(out, file), "utf8");
  try {
    parse(code, { ecmaVersion: 2016, sourceType: "script" });
  } catch (e) {
    errors.push(`${file}: syntax Chrome 53 cannot run (${e.message})`);
  }
  for (const [re, what] of APIS) if (re.test(code) && !re.test(inline)) errors.push(`${file}: ${what}`);
}
for (const f of readdirSync(join(out, "assets")))
  if (f.endsWith(".js") && !scripts.includes("assets/" + f)) errors.push(`assets/${f} is not loaded by glide.html`);
if (errors.length) {
  console.error(`Glide build check failed (Chrome 53):\n  ${errors.join("\n  ")}`);
  process.exit(1);
}
writeFileSync(
  join(out, "README.txt"),
  "The glide test page as static files: open glide.html (scripts/glide-build.mjs).\n",
);
console.log(
  `Glide build: ${out}/glide.html (classic script ${scripts.join(", ")}): parses as ES2016, no built-in newer than Chrome 53 beyond the polyfilled ones.`,
);
