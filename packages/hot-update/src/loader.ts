import { HotUpdateError } from "./errors";
import type { Link, ReleaseFile } from "./signed-types";

/** The global the rewritten modules read their file URLs from: `self.__tvHotUpdate[key]`. */
export const REGISTRY = "__tvHotUpdate";

/** What a rewritten module calls when it runs (see {@link Link}). */
export interface Registry {
  /** The `blob:` URL of a file of the release, by path (dynamic imports). */
  u(path: string): string;
  /** Resolves `spec` from the file `from`: a file of the release gives its `blob:` URL, anything else its absolute URL. */
  r(from: string, spec: unknown): string;
  /** `import.meta` of the file `from`: its virtual `url` and a `resolve` like `r`. */
  m(from: string): { url: string; resolve(spec: string): string };
}

/**
 * Rewrites a file's text at its links (pure). `url(path)` gives the `blob:` URL of a file already
 * made (static imports and CSS `url()` need it now); `global` is the expression of the file's
 * {@link Registry} (`self.__tvHotUpdate["..."]`), for what is resolved when the code runs.
 */
export function rewrite(text: string, path: string, links: Link[], url: (path: string) => string, global: string) {
  const sorted = links.slice().sort((a, b) => b[1] - a[1]);
  let out = text;
  let limit = Infinity;
  for (const link of sorted) {
    const [kind, start, end] = link;
    if (end > limit || start < 0 || end > text.length || start > end) {
      throw new Error(`overlapping or out-of-range link at ${start} in "${path}"`);
    }
    limit = start;
    let by: string;
    if (kind === "s") by = JSON.stringify(url(link[3]));
    else if (kind === "c") by = `url(${JSON.stringify(url(link[3]))})`;
    else if (kind === "d") by = `${global}.u(${JSON.stringify(link[3])})`;
    else if (kind === "u") by = `new URL(${global}.r(${JSON.stringify(path)},(${text.slice(link[4], link[5])})))`;
    else if (kind === "m") by = `${global}.m(${JSON.stringify(path)})`;
    else throw new Error(`unknown link kind ${JSON.stringify(kind)} in "${path}"`);
    out = out.slice(0, start) + by + out.slice(end);
  }
  return out;
}

/**
 * The order to make files in: a file's static imports and CSS `url()` targets come before it (its
 * text needs their URLs). Throws when they form a cycle: the release must have none (the CLI
 * refuses one when it builds it).
 */
export function loadOrder(files: ReleaseFile[]): ReleaseFile[] {
  const byPath: Record<string, ReleaseFile> = {};
  for (const f of files) byPath[f.path] = f;
  const out: ReleaseFile[] = [];
  const mark: Record<string, 1 | 2> = {};
  const visit = (f: ReleaseFile, chain: string[]) => {
    if (mark[f.path] === 2) return;
    if (mark[f.path] === 1) {
      throw new Error(`static import cycle: ${chain.slice(chain.indexOf(f.path)).concat(f.path).join(" -> ")}`);
    }
    mark[f.path] = 1;
    for (const link of f.links || []) {
      if (link[0] !== "s" && link[0] !== "c") continue;
      const target = byPath[link[3]];
      if (target) visit(target, chain.concat(f.path));
    }
    mark[f.path] = 2;
    out.push(f);
  };
  for (const f of files) visit(f, []);
  return out;
}

/** What {@link createModules} needs from the page. Tests replace them. */
export interface ModuleEnv {
  /** Makes a URL for the bytes or text (default `URL.createObjectURL(new Blob(...))`). */
  createUrl(data: Uint8Array | string, type: string): string;
  /**
   * Runs the remote entry `release` names, from its URL (default `import()`), and gives its container.
   * `resolve` gives the `blob:` URL of a file of the release (see {@link Registry}'s `r`).
   */
  importModule(url: string, release: LoadableRelease, resolve: Registry["r"]): Promise<unknown>;
  /** The `format` of the manifests whose releases it runs. Default `MANIFEST_FORMAT`. */
  format?: string;
  /** Where the registry lives (default `self`). */
  global: Record<string, unknown>;
}

/** The default {@link ModuleEnv}: `blob:` URLs, `import()` and `self`. */
export function browserEnv(): ModuleEnv {
  return {
    createUrl: (data, type) => URL.createObjectURL(new Blob([data as BlobPart], { type })),
    importModule: (url) => import(/* @vite-ignore */ url),
    global: (typeof self !== "undefined" ? self : globalThis) as unknown as Record<string, unknown>,
  };
}

/** What {@link createModules} reads of a release: a mini app's, or an app bundle's (`remoteEntry`: its entry). */
export interface LoadableRelease {
  app: string;
  version: string;
  files: ReleaseFile[];
  remoteEntry: string;
  globalName?: string;
}

/** The modules of one release, made from verified bytes. */
export interface ReleaseModules {
  /** The `blob:` URL of each file, by path. */
  urls: Record<string, string>;
  /** Imports the release's remote entry (what the federation runtime's `loadEntry` returns). */
  importEntry(): Promise<unknown>;
}

let loads = 0;

/**
 * Turns the verified files of a release into `blob:` URLs: plain files as they are, JavaScript
 * and CSS rewritten at their links so that every import, `import.meta.url` and CSS `url()` of the
 * release leads to another verified `blob:` URL. `base` is the release's virtual URL (a host on
 * `.invalid`, so that a URL the CLI could not rewrite fails instead of loading an unverified copy).
 */
export function createModules(
  release: LoadableRelease,
  bytes: (path: string) => Uint8Array,
  base: string,
  env: ModuleEnv,
): ReleaseModules {
  const app = release.app;
  const key = `${app}@${release.version}#${++loads}`;
  const global = `self[${JSON.stringify(REGISTRY)}][${JSON.stringify(key)}]`;
  const urls: Record<string, string> = {};
  const fail = (what: string, cause?: unknown) =>
    new HotUpdateError("LOAD_FAILED", `Mini app "${app}" version ${release.version}: ${what}`, app, cause);

  const resolve = (from: string, spec: unknown) => {
    const abs = new URL(String(spec), base + from).href;
    if (abs.indexOf(base) !== 0) return abs;
    const path = abs.slice(base.length).split(/[?#]/)[0];
    return Object.prototype.hasOwnProperty.call(urls, path) ? urls[path] + abs.slice(base.length + path.length) : abs;
  };
  const registry: Registry = {
    u(path) {
      if (!Object.prototype.hasOwnProperty.call(urls, path)) throw fail(`"${path}" is not a file of the release`);
      return urls[path];
    },
    r: resolve,
    m: (from) => ({ url: base + from, resolve: (spec: string) => resolve(from, spec) }),
  };
  const all = (env.global[REGISTRY] = (env.global[REGISTRY] as Record<string, Registry>) || {}) as Record<
    string,
    Registry
  >;
  all[key] = registry;

  let order: ReleaseFile[];
  try {
    order = loadOrder(release.files);
  } catch (error) {
    throw fail(error instanceof Error ? error.message : String(error), error);
  }
  for (const file of order) {
    const data = bytes(file.path);
    if (!file.links || file.links.length === 0) {
      urls[file.path] = env.createUrl(data, file.type);
      continue;
    }
    let text: string;
    try {
      text = rewrite(
        new TextDecoder("utf-8", { ignoreBOM: true }).decode(data),
        file.path,
        file.links,
        (p) => urls[p],
        global,
      );
    } catch (error) {
      throw fail(error instanceof Error ? error.message : String(error), error);
    }
    urls[file.path] = env.createUrl(text, file.type);
  }
  return {
    urls,
    importEntry: () => env.importModule(urls[release.remoteEntry], release, resolve),
  };
}
