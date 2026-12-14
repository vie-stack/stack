import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { LEGACY_POLYFILLS } from "@js-stack/micro/polyfills";

const page = (name) => fileURLToPath(new URL(`./${name}.html`, import.meta.url));

// Solid JSX in universal mode, for the runtime of each app: src/solidtv (and @solidtv/solid's own
// .jsx files) on @solidtv/solid, the rest on @js-stack/renderer/solid.
const universalJsx = {
  name: "solid-universal-jsx",
  enforce: "pre",
  transform: {
    filter: { id: /\.[jt]sx$/ },
    async handler(code, id) {
      const { transformAsync } = await import("@solidjs/compiler");
      const moduleName = /\/src\/solidtv\/|\/@solidtv\/solid\//.test(id)
        ? "@solidtv/solid"
        : "@js-stack/renderer/solid";
      const out = await transformAsync(code, { filename: id, moduleName, generate: "universal", sourceMap: true });
      return { code: out.code, map: out.map };
    },
  },
};

// The polyfills Solid 2 needs on Chromium 68 (globalThis, queueMicrotask, ...), first in every page.
const polyfills = {
  name: "legacy-polyfills",
  transformIndexHtml: () => [{ tag: "script", children: LEGACY_POLYFILLS, injectTo: "head-prepend" }],
};

// Each renderer and its framework in a chunk of its own, so a CPU profile (scripts/bench.mjs)
// tells where the time goes. The sizes of each app add up its chunks.
const groups = [
  { name: "helpers", test: /defineProperty|toPropertyKey|toPrimitive|@babel[\\/]runtime|@oxc-project/, priority: 7 },
  { name: "solid", test: /[\\/]node_modules[\\/](solid-js|@solidjs)[\\/]/, priority: 6 },
  { name: "viestack-renderer", test: /packages[\\/]renderer[\\/]dist[\\/]/, priority: 5 },
  { name: "viestack-focus", test: /packages[\\/]focus[\\/]dist[\\/]/, priority: 4 },
  { name: "solidtv-renderer", test: /@solidtv[\\/]renderer/, priority: 3 },
  { name: "solidtv-solid", test: /@solidtv[\\/]solid/, priority: 2 },
  { name: "lightning-renderer", test: /@lightningjs[\\/]renderer/, priority: 1 },
];

// BENCH_TV=<page>: the build of one page for the packaged TV app (scripts/tizen.mjs,
// scripts/webos.mjs). Its files load from file: URLs, where module scripts may be refused: one
// classic script per page (iife, no chunks), into dist-tv/. BENCH_TARGET lowers the syntax for
// older engines (chrome53 for webOS 4).
const tvPage = process.env.BENCH_TV;
const classicScripts = {
  name: "classic-scripts",
  transformIndexHtml: {
    order: "post",
    handler: (html) =>
      html
        .replace(/<script (async )?type="module" crossorigin/g, "<script defer")
        .replace(/<link rel="modulepreload"[^>]*>/g, ""),
  },
};

export default defineConfig({
  base: "./",
  oxc: { jsx: "preserve" },
  plugins: tvPage ? [universalJsx, polyfills, classicScripts] : [universalJsx, polyfills],
  // @solidtv/solid ships .jsx that the plugin above compiles: keep it out of the pre-bundle.
  optimizeDeps: { exclude: ["@solidtv/solid"] },
  build: {
    target: process.env.BENCH_TARGET || "chrome68",
    manifest: !tvPage,
    outDir: tvPage ? "dist-tv" : "dist",
    emptyOutDir: !tvPage,
    // BENCH_PROFILE=1: readable function names in CPU profiles (sizes are measured without it).
    minify: !process.env.BENCH_PROFILE,
    rolldownOptions: {
      input: tvPage
        ? { [tvPage]: page(tvPage) }
        : {
            index: page("index"),
            viestack: page("viestack"),
            solidtv: page("solidtv"),
            lightning: page("lightning"),
            grid: page("grid"),
          },
      output: tvPage ? { format: "iife", codeSplitting: false } : { codeSplitting: { groups } },
    },
  },
  server: { port: 5190 },
  preview: { port: 5190 },
});
