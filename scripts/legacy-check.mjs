// Old-TV check: the built JavaScript must run on Chromium 68 (older webOS and Tizen TVs). It reads
// every .js file the browser gets: the packages' dist (not their Node-only modules) and the built
// examples (host and mini app, Module Federation runtime and shared chunks included).
//
// - Syntax: each file must parse as ES2020 modules without the parts Chromium 68 lacks: optional
//   chaining, `??`, and (rejected by the ES2020 parser itself) top-level await, class fields,
//   logical assignment and numeric separators. Dynamic import() and import.meta (Chromium 63/64)
//   are allowed.
// - APIs: no call of a built-in added after Chromium 68 (String.prototype.replaceAll,
//   Promise.allSettled, ...), except those LEGACY_POLYFILLS of @js-stack/micro/polyfills defines
//   (globalThis, queueMicrotask, Array.prototype.flat/flatMap, Object.fromEntries): Solid 2 and the
//   federation runtime call them, so every built index.html must start with that script (the examples
//   build with microFederation({ preset: "tv" }), which puts it there). A text
//   scan: it may miss a use, and a method of the same name on another object fails it too.
//
// Run `pnpm build` first.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "acorn";
import { simple } from "acorn-walk";

const root = fileURLToPath(new URL("..", import.meta.url));
// Modules that run in Node only (the Vite preset, the hot-update CLI and release tooling, the
// Apple TV host's webpack helper and loader, the tvs CLI).
const NODE_ONLY = /\/packages\/[^/]+\/dist\/(vite\.js|node\.js|node\/|webpack\.js|webpack-loader\.js)/;
// Built-ins newer than Chromium 68, with the version that added them.
const APIS = [
  [/\.matchAll\(/, "String.prototype.matchAll (Chromium 73)"],
  [/\.replaceAll\(/, "String.prototype.replaceAll (Chromium 85)"],
  [/\bPromise\.allSettled\b/, "Promise.allSettled (Chromium 76)"],
  [/\bPromise\.any\b/, "Promise.any (Chromium 85)"],
  [/\bstructuredClone\b/, "structuredClone (Chromium 98)"],
  [/\.at\(-?\d/, "Array.prototype.at (Chromium 92)"],
  [/\bObject\.hasOwn\b/, "Object.hasOwn (Chromium 93)"],
  [/\bWeakRef\b|\bFinalizationRegistry\b/, "WeakRef (Chromium 84)"],
];
// The first script of every built index.html: the polyfills of @js-stack/micro/polyfills.
const POLYFILL_MARK = 'if (typeof globalThis === "undefined") g.globalThis = g;';

function files(dir) {
  let out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out = out.concat(files(path));
    else if (name.endsWith(".js")) out.push(path);
  }
  return out;
}

const dists = [];
for (const group of ["packages", "examples"]) {
  for (const name of readdirSync(join(root, group))) {
    const dist = join(root, group, name, "dist");
    try {
      if (statSync(dist).isDirectory()) dists.push(dist);
    } catch {}
  }
}
if (dists.length === 0) {
  console.error("No dist folder: run `pnpm build` first.");
  process.exit(1);
}

const errors = [];
let count = 0;
for (const dist of dists) {
  const html = join(dist, "index.html");
  let page;
  try {
    page = readFileSync(html, "utf8");
  } catch {
    continue;
  }
  const first = /<script\b[^>]*>([\s\S]*?)<\/script>/.exec(page);
  if (!first || !first[1].includes(POLYFILL_MARK)) {
    errors.push(
      `${relative(root, html)}: the first script is not the legacy polyfills (microFederation({ preset: "tv" }) adds them)`,
    );
  }
}
for (const file of dists.flatMap(files)) {
  if (NODE_ONLY.test(file.replaceAll("\\", "/"))) continue;
  count++;
  const code = readFileSync(file, "utf8");
  const where = relative(root, file);
  let ast;
  try {
    ast = parse(code, { ecmaVersion: 2020, sourceType: "module", locations: true });
  } catch (e) {
    errors.push(`${where}: syntax Chromium 68 cannot run (${e.message})`);
    continue;
  }
  simple(ast, {
    ChainExpression(n) {
      errors.push(`${where}:${n.loc.start.line}: optional chaining (Chromium 80)`);
    },
    LogicalExpression(n) {
      if (n.operator === "??") errors.push(`${where}:${n.loc.start.line}: ?? (Chromium 80)`);
    },
  });
  for (const [re, what] of APIS) if (re.test(code)) errors.push(`${where}: ${what}`);
}

if (errors.length) {
  console.error(`Legacy check failed (Chromium 68):\n  ${errors.join("\n  ")}`);
  process.exit(1);
}
console.log(
  `Legacy check passed: ${count} built files parse for Chromium 68 and call no built-in it lacks beyond the polyfilled ones; every index.html loads the polyfills first.`,
);
