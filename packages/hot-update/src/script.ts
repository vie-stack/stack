// Mini apps built as plain scripts, for engines without import() (webOS 4: Chrome 53):
//
//   import { scriptRemotes } from "@js-stack/hot-update/script";
//   createHotUpdate({ ..., moduleEnv: scriptRemotes() });
//
// Build the mini app with `microFederation({ preset: "webos4" })` of @js-stack/micro/vite. The checks
// are those of an ES module release: the signature of the manifest, then the size and SHA-256 of every
// file, and only then a script tag runs the remote entry from a `blob:` URL of those bytes.
import { HotUpdateError } from "./errors";
import type { ModuleEnv } from "./loader";
import { SCRIPT_MANIFEST_FORMAT } from "./signed-types";

interface Container {
  init?: unknown;
  get?: unknown;
}

/**
 * The `moduleEnv` of {@link createHotUpdate} for mini apps built as plain scripts (`hot-update build`
 * says which: the `remoteType` of the release). It runs these only: a channel that serves an ES module
 * release is refused (`BAD_MANIFEST`) and the current version stays.
 */
export function scriptRemotes(): ModuleEnv {
  const global = self as unknown as Record<string, unknown>;
  return {
    format: SCRIPT_MANIFEST_FORMAT,
    global,
    createUrl: (data, type) => URL.createObjectURL(new Blob([data as BlobPart], { type })),
    importModule: (url, { app, version, globalName: name }) =>
      new Promise((resolve, reject) => {
        const fail = (what: string) =>
          reject(new HotUpdateError("LOAD_FAILED", `Mini app "${app}" version ${version}: ${what}`, app));
        if (!name) return fail("its manifest names no global for the remote entry.");
        // What another version of it left there must not pass for this one.
        global[name] = undefined;
        const script = document.createElement("script");
        const end = () => {
          if (script.parentNode) script.parentNode.removeChild(script);
        };
        script.onload = () => {
          end();
          const container = global[name] as Container | undefined;
          if (container && typeof container.init === "function" && typeof container.get === "function")
            resolve(container);
          else fail(`its remote entry ran, but set no federation container as "${name}".`);
        };
        script.onerror = () => {
          end();
          fail("its remote entry did not run (does the page's Content-Security-Policy allow blob: scripts?).");
        };
        script.src = url;
        (document.head || document.documentElement).appendChild(script);
      }),
  };
}
