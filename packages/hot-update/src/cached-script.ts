// Mini apps built as plain scripts whose compiled code the engine keeps between launches:
//
//   import { cachedScripts } from "@js-stack/hot-update/cached-script";
//   createHotUpdate({ app, url, ..., ...cachedScripts({ url }) });
//
// Chromium stores the compiled code of a script beside its entry in the HTTP cache, so only of one with an
// http(s) URL: never of a `blob:` or `file:` URL, `eval` or a script's own text. Here the remote entry runs from
// its URL on the CDN, out of the HTTP cache, with the signed SHA-256 as its `integrity`: the engine runs
// those bytes or none. The stored copy, checked as ever, is what runs in every other case.
import { readUrl, type HotUpdateOptions } from "./hot-update";
import { runScript, scriptRemotes, type Container } from "./script";
import { storedName } from "./manifest";
import { filesFolder } from "./signed";

/** Options of {@link cachedScripts}. */
export interface CachedScriptsOptions {
  /**
   * The release folder on the CDN: the `url` of `createHotUpdate`. Its `files/` must be served with
   * `Access-Control-Allow-Origin` and a `Cache-Control` whose `max-age` is a day or more (they never change:
   * `public, max-age=31536000, immutable`). With a shorter one the stored copy runs, as in `scriptRemotes()`.
   */
  url: string;
  /** The name of its folder of files: the `filesDir` of `createHotUpdate`. Default `"files"`. */
  filesDir?: string;
  /**
   * Milliseconds the script has to come from the HTTP cache at a launch. When it does not (the engine dropped
   * it, and the network is slow) the stored copy runs. Default `500`.
   */
  timeout?: number;
  /** Milliseconds after a stored copy ran at which its file is put in the HTTP cache, for the next launch. Default `10000`. */
  warmAfter?: number;
}

const DAY = 86400;
const base64 = (hex: string) => btoa(hex.replace(/../g, (h) => String.fromCharCode(parseInt(h, 16))));
/** How many files' names are kept: the versions of a few releases. */
const NAMES = 6;

/**
 * The `moduleEnv` and `read` of `createHotUpdate` for mini apps built as plain scripts, with which the engine
 * keeps their compiled code: from the third launch of a version on, Chromium does not compile its script again.
 *
 * ```ts
 * const url = "https://cdn.example.com/news/";
 * const updates = createHotUpdate({ app: "news", url, ...cachedScripts({ url }), ... });
 * ```
 *
 * The checks do not change: the signature of the manifest, the size and SHA-256 of every file before it is
 * stored and at each launch, and the engine's own check of the script it runs (`integrity`). An engine
 * without that check, a release whose script does not find its files by itself (built with an older
 * `@js-stack/micro`) and a file that is not in the HTTP cache run from the stored copy. A page with a
 * Content-Security-Policy must allow the CDN in `script-src`, beside `blob:`.
 */
export function cachedScripts(options: CachedScriptsOptions): Required<Pick<HotUpdateOptions, "moduleEnv" | "read">> {
  const env = scriptRemotes();
  const timeout = options.timeout === undefined ? 500 : options.timeout;
  const warmAfter = options.warmAfter === undefined ? 10000 : options.warmAfter;
  const files = new URL(options.url.replace(/\/?$/, "/") + filesFolder(options.filesDir), location.href).href;
  const key = "js-stack-hot-update:scripts:" + files;

  // The files that are in the HTTP cache (1), or that the server does not let it keep (0), the newest last.
  type Names = [name: string, kept: 0 | 1][];
  function names(): Names {
    try {
      return JSON.parse(localStorage.getItem(key) || "[]");
    } catch {
      return [];
    }
  }
  function known(name: string): 0 | 1 | undefined {
    for (const [n, kept] of names()) if (n === name) return kept;
  }
  function note(name: string, kept?: 0 | 1) {
    const list = names().filter(([n]) => n !== name);
    if (kept !== undefined) list.push([name, kept]);
    try {
      localStorage.setItem(key, JSON.stringify(list.slice(-NAMES)));
    } catch {
      // Not kept: the stored copy runs.
    }
  }

  const read = (url: string, fresh?: boolean) => get(url, fresh);
  async function get(url: string, fresh?: boolean, sha256?: string): Promise<Uint8Array> {
    const { href } = new URL(url, location.href);
    if (href.indexOf(files) !== 0 || !/^http.*\.js$/.test(href)) return readUrl(url, fresh);
    const name = href.slice(files.length);
    // What the HTTP cache has under the script's own URL was refused: the script does not run from there.
    if (fresh) {
      note(name);
      return readUrl(url, true);
    }
    // "reload" asks the server, and puts what it gives in the HTTP cache (Chromium before 64 has no such option,
    // and does both by itself for a file it does not have). Where the hash is known (it is the name, or a launch
    // asks) other bytes are refused, so that they are not taken for the script. Else the check of a download
    // refuses them, and asks again with `fresh`.
    const hash = sha256 || (/^[0-9a-f]{64}\./.test(name) ? name.slice(0, 64) : "");
    const response = await fetch(url, { cache: "reload", ...(hash ? { integrity: "sha256-" + base64(hash) } : {}) });
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
    const data = new Uint8Array(await response.arrayBuffer());
    const control = response.headers.get("cache-control") || "";
    const age = /max-age=(\d+)/.exec(control);
    note(name, age && Number(age[1]) >= DAY && !/no-store|no-cache/.test(control) ? 1 : 0);
    return data;
  }

  const byUrl = (name: string, sha256: string, args: Parameters<typeof runScript>) =>
    new Promise<Container>((resolve, reject) => {
      // One that comes after this runs too, and only makes a container nobody asks for.
      const timer = setTimeout(() => reject(new Error("late")), timeout);
      runScript(files + name, args[1], args[2], (script) => {
        script.integrity = "sha256-" + base64(sha256);
        script.crossOrigin = "anonymous";
        // Chromium parses an async script while it loads, and then keeps no compiled code of it.
        script.async = false;
      })
        .then(resolve, reject)
        .then(() => clearTimeout(timer));
    });

  return {
    read,
    moduleEnv: {
      ...env,
      async importModule(url, release, resolve) {
        const entry = release.files.filter((f) => f.path === release.remoteEntry)[0];
        // Links were found in it: it runs only with the `blob:` URLs written into its text.
        if (!entry || (entry.links && entry.links.length)) return env.importModule(url, release, resolve);
        const name = storedName(entry);
        if (known(name) && "integrity" in document.createElement("script")) {
          try {
            return await byUrl(name, entry.sha256, [url, release, resolve]);
          } catch (error) {
            // It ran, and threw: the stored copy is the same script.
            if ((error as { ran?: boolean }).ran) throw error;
            note(name);
          }
        }
        if (known(name) === undefined)
          setTimeout(() => get(files + name, false, entry.sha256).catch(() => undefined), warmAfter);
        return env.importModule(url, release, resolve);
      },
    },
  };
}
