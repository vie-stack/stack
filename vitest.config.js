import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { domStyles } from "./packages/renderer/dom-stylex.js";

const src = (path) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  // `@js-stack/renderer/dom` writes its fixed CSS with StyleX, compiled as the package's build does.
  plugins: [domStyles()],
  resolve: {
    // Client builds of solid-js; the default node condition picks its server (non-reactive) build.
    conditions: ["browser", "development"],
    // The workspace packages run from source: `@<scope>/<pkg>` -> `packages/<pkg>/src/index.ts`,
    // a subpath `@<scope>/<pkg>/<sub>` -> `packages/<pkg>/src/<sub>.ts` (scopes `@vie-stack`, `@js-stack`).
    alias: [
      { find: /^@(?:tv|vie|js)-stack\/([^/]+)$/, replacement: src("packages/$1/src/index.ts") },
      { find: /^@(?:tv|vie|js)-stack\/([^/]+)\/(.+)$/, replacement: src("packages/$1/src/$2.ts") },
    ],
  },
  ssr: { resolve: { conditions: ["browser", "development"] } },
  test: {
    include: ["packages/*/{src,test}/**/*.test.ts"],
    server: { deps: { inline: [/solid-js/] } },
  },
});
