import { readFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * The JavaScript the packages ship: syntax that Chromium 68 (older webOS and Tizen TVs)
 * runs. Newer syntax in the sources (optional chaining, `??`, class fields) is lowered.
 */
export const PACKAGE_TARGET = "chrome68";

// Rolldown config for one workspace package: ESM in dist, its deps, peers, Node built-ins and own
// subpaths external. Every entry point is an export of package.json (`./dist/<path>.js` built from
// `src/<path>.ts`), and modules are kept one file each, so an app's bundler drops what the app does
// not import (opt-in subpaths such as `@js-stack/micro/solid` cost nothing until imported).
export function packageConfig(dir) {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const deps = [...Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies }), pkg.name];
  const source = (built) => {
    const path = built.replace(/^\.\/dist\//, "src/").replace(/\.js$/, "");
    return [".ts", ".tsx"].map((ext) => path + ext).find((f) => existsSync(join(dir, f)));
  };
  // An export that is a plain file (a stylesheet) is not an entry point.
  const input = Object.values(pkg.exports)
    .map((e) => typeof e === "object" && e.import && source(e.import))
    .filter(Boolean);
  return {
    input: input.map((f) => join(dir, f)),
    platform: "neutral",
    transform: { target: PACKAGE_TARGET },
    output: {
      dir: join(dir, "dist"),
      format: "esm",
      sourcemap: true,
      preserveModules: true,
      preserveModulesRoot: join(dir, "src"),
    },
    external: (id) => id.startsWith("node:") || deps.some((d) => id === d || id.startsWith(d + "/")),
  };
}

// Compiles .tsx/.jsx for Solid 2 on the DOM (@solidjs/web). The examples' Vite configs use it.
export function solidJsx(id = /\.[jt]sx$/) {
  return {
    name: "solid-jsx",
    enforce: "pre",
    transform: {
      filter: { id },
      async handler(code, id) {
        const { transformAsync } = await import("@solidjs/compiler");
        const out = await transformAsync(code, { filename: id, generate: "dom", sourceMap: true });
        return { code: out.code, map: out.map };
      },
    },
  };
}
