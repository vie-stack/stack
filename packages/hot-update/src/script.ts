// Mini apps built as plain scripts, for engines without import() (webOS 4: Chrome 53):
//
//   import { scriptRemotes } from "@js-stack/hot-update/script";
//   createHotUpdate({ ..., moduleEnv: scriptRemotes() });
//
// Build the mini app with `microFederation({ preset: "webos4" })` of @js-stack/micro/vite. The checks
// are those of an ES module release: the signature of the manifest, then the size and SHA-256 of every
// file, and only then a script tag runs the remote entry from a `blob:` URL of those bytes.
import { HotUpdateError } from "./errors";
import type { LoadableRelease, ModuleEnv } from "./loader";
import { SCRIPT_MANIFEST_FORMAT } from "./signed-types";

/** A federation container. */
export interface Container {
  init?: unknown;
  get?: unknown;
}

/**
 * Where a running script tag finds the release's files: `document.currentScript[SCRIPT_FILES](path)` gives a
 * file's `blob:` URL. What `@js-stack/micro/vite` builds asks there first (its `src/node/classic.ts`), so
 * the script is the same text wherever it is loaded from.
 */
export const SCRIPT_FILES = "__jsStackFile";

/**
 * Runs a plain script remote by a script tag and gives the container it sets. `setup` changes the tag before it
 * is added. Rejects with `LOAD_FAILED`, with `ran` set when the script was there (and threw, or set none).
 */
export function runScript(
  url: string,
  { app, version, globalName: name }: LoadableRelease,
  resolve: (from: string, spec: unknown) => string,
  setup?: (script: HTMLScriptElement) => void,
): Promise<Container> {
  const global = self as unknown as Record<string, unknown>;
  return new Promise((done, reject) => {
    const fail = (what: string, ran?: boolean) =>
      reject(
        Object.assign(new HotUpdateError("LOAD_FAILED", `Mini app "${app}" version ${version}: ${what}`, app), { ran }),
      );
    if (!name) return fail("its manifest names no global for the remote entry.", true);
    // What another version of it left there must not pass for this one.
    global[name] = undefined;
    const script = document.createElement("script");
    const end = () => {
      if (script.parentNode) script.parentNode.removeChild(script);
    };
    script.onload = () => {
      end();
      const container = global[name] as Container | undefined;
      if (container && typeof container.init === "function" && typeof container.get === "function") done(container);
      else fail(`its remote entry ran, but set no federation container as "${name}".`, true);
    };
    script.onerror = () => {
      end();
      fail("its remote entry did not run (does the page's Content-Security-Policy allow blob: scripts?).");
    };
    (script as unknown as Record<string, unknown>)[SCRIPT_FILES] = (path: string) => resolve("", path);
    if (setup) setup(script);
    script.src = url;
    (document.head || document.documentElement).appendChild(script);
  });
}

/**
 * The `moduleEnv` of {@link createHotUpdate} for mini apps built as plain scripts (`hot-update build`
 * says which: the `remoteType` of the release). It runs these only: a channel that serves an ES module
 * release is refused (`BAD_MANIFEST`) and the current version stays.
 */
export function scriptRemotes(): ModuleEnv {
  return {
    format: SCRIPT_MANIFEST_FORMAT,
    global: self as unknown as Record<string, unknown>,
    createUrl: (data, type) => URL.createObjectURL(new Blob([data as BlobPart], { type })),
    importModule: (url, release, resolve) => runScript(url, release, resolve),
  };
}
