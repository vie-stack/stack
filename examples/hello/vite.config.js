import { defineConfig } from "vite";
import { microFederation } from "@js-stack/micro/vite";
import { solidJsx } from "../../rolldown.shared.js";

// The mini app: exposes ./entry, shares solid-js and @solidjs/web with the host (the preset's
// singletons), and emits mf-manifest.json. CORS on, so the host at another port can fetch it.
// EXAMPLE_PRESET=webos4 builds it for Chrome 53 instead, as one script, or as several with EXAMPLE_SPLIT=1
// (scripts/webos4-check.mjs).
export default defineConfig({
  // solidJsx compiles the JSX; Vite's own transform keeps its hands off (and the federation plugin
  // then does not look for a React-style jsx-dev-runtime to share).
  oxc: { jsx: "preserve" },
  base: process.env.HELLO_BASE || "http://localhost:5181/",
  plugins: [
    solidJsx(),
    microFederation({
      name: "hello",
      root: import.meta.dirname,
      preset: process.env.EXAMPLE_PRESET || "tv",
      split: process.env.EXAMPLE_SPLIT === "1",
      exposes: { "./entry": "./src/entry.tsx" },
    }),
  ],
  server: { port: 5181, cors: true, origin: "http://localhost:5181" },
  preview: { port: 5181, cors: true },
});
