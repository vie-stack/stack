import { existsSync, readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { microFederation } from "@js-stack/micro/vite";
import { solidJsx } from "../../rolldown.shared.js";
import { serveCdn } from "./scripts/cdn.mjs";

// The public key the example's releases are signed with (made by scripts/release.mjs). A real app
// puts its public keys in its code the same way: they ship in the store package.
const keyFile = new URL("./.keys/example.public.json", import.meta.url);
const keys = existsSync(keyFile) ? JSON.parse(readFileSync(keyFile, "utf8")) : undefined;

// The example "CDN" (cdn/ on port 5182) runs next to the dev and preview servers.
const cdn = {
  name: "example-cdn",
  configureServer: (server) => start(server),
  configurePreviewServer: (server) => start(server),
};
async function start(server) {
  // A second server of the example (the CSP check of scripts/example-check.mjs) shares the first's CDN.
  const http = await serveCdn(5182).catch((error) => {
    if (error.code !== "EADDRINUSE") throw error;
  });
  if (http) server.httpServer?.once("close", () => http.close());
}

// The host: no remotes at build time. It registers the mini app at runtime (src/main.tsx): through
// hot-update (the built-in copy, then releases from the CDN), or with ?direct from the hello
// example's own server (VITE_HELLO_MANIFEST, else http://localhost:5181/mf-manifest.json).
// EXAMPLE_PRESET=webos4 builds it for Chrome 53 instead (scripts/webos4-check.mjs).
export default defineConfig({
  // solidJsx compiles the JSX; Vite's own transform keeps its hands off (and the federation plugin
  // then does not look for a React-style jsx-dev-runtime to share).
  oxc: { jsx: "preserve" },
  define: {
    __HOT_UPDATE_KEYS__: JSON.stringify(keys ? { [keys.keyId]: keys.jwk } : {}),
  },
  plugins: [
    solidJsx(),
    microFederation({ name: "shell", root: import.meta.dirname, preset: process.env.EXAMPLE_PRESET || "tv" }),
    cdn,
  ],
  server: { port: 5180 },
  preview: { port: 5180 },
});
