import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { RemoteShared } from "@js-stack/micro";
import { loadOrder } from "../loader";
import { checkRelease, storedName } from "../manifest";
import { filesFolder, hashName } from "../signed";
import {
  APP_MANIFEST_FORMAT,
  MANIFEST_FORMAT,
  SCRIPT_MANIFEST_FORMAT,
  type AppChannelRelease,
  type AppRelease,
  type ChannelRelease,
  type PublicKeyJwk,
  type Release,
  type ReleaseFile,
  type SignedManifest,
} from "../types";
import { SCRIPT_META, chunkErrors, findLinks } from "./links";

/** Files of a built mini app that are not part of a release: its own page, build stats, source maps. */
export const SKIPPED = [/^index\.html$/, /^mf-stats\.json$/, /^\.vite\//, /\.map$/, /(^|\/)\./];

const TYPES: Record<string, string> = {
  js: "text/javascript",
  mjs: "text/javascript",
  css: "text/css",
  json: "application/json",
  html: "text/html",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  webm: "video/webm",
  txt: "text/plain",
  wasm: "application/wasm",
};

/** The `remoteEntry.type`s of `mf-manifest.json` that are plain scripts which set a global. */
const SCRIPT_TYPES = ["global", "var", "window", "self"];

/** The MIME type of a path, by its extension. */
export function mimeType(path: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(path);
  return (m && TYPES[m[1].toLowerCase()]) || "application/octet-stream";
}

/** Options of {@link buildRelease}. */
export interface BuildReleaseOptions {
  /** The built mini app (Vite's `dist`, with `mf-manifest.json`). */
  dir: string;
  /** The release folder to write into (kept between builds: files already there are not written again). */
  out: string;
  /** The name of the folder in `out` the files go to: the `filesDir` of `createHotUpdate`. Default `"files"`. */
  filesDir?: string;
  /**
   * Name the files in that folder as the build did (`hls-3aY0_cgp.js`), in place of by their SHA-256. A file whose
   * name has no hash of its content gets a short one (`remoteEntry-1f0c2a9b.js`). An installed app of a version of
   * this package without such names cannot download the release. Default `false`.
   */
  readableNames?: boolean;
  /** Put the signed channel manifest in that folder too (see {@link publishChannel}). Default `false`. */
  channelInFiles?: boolean;
  /** The release's version. */
  version: string;
  /** The mini app's name. Default: `name` of its `mf-manifest.json` (they must match when both are given). */
  app?: string;
  /** The lowest shell version that can run it. */
  minShell?: string;
  /** Also publish it on this channel (see {@link publishChannel}). */
  channel?: string;
  /** Rollout percent when publishing. Default `100`. */
  rollout?: number;
  /** The kill switch when publishing. Default `false`. */
  killSwitch?: boolean;
  /** The private key to sign with (when publishing). */
  privateKey?: KeyObject | string;
  /** The id of that key, as the apps know it. */
  keyId?: string;
}

/** What {@link buildRelease} made. */
export interface BuiltRelease {
  release: Release;
  /** Files written to `files/` (or `filesDir`; the others were there already). */
  written: string[];
  /** Notes that did not stop the build. */
  warnings: string[];
  /** The signed channel manifest, when a channel was given. */
  signed?: SignedManifest;
}

/**
 * Builds a release from a built mini app: hashes every file, finds the links of its JavaScript
 * and CSS, checks that it can be loaded from verified files (an ES module remote with no static import
 * cycle and no import outside the release, or a remote of plain scripts: one, or those of the `split` option of
 * `@js-stack/micro/vite`), and writes the release folder:
 *
 * ```text
 * <out>/files/<sha256>.<ext>     every file, by content (upload once, cache forever; `filesDir` names the folder)
 * <out>/versions/<version>.json  the release (unsigned; `publishChannel` signs it for a channel)
 * <out>/<channel>.json           the signed channel manifest, when `channel` is given
 * ```
 *
 * With `readableNames` the files keep the names the build gave them.
 *
 * Throws with every problem found when the release is not safe to load.
 */
export function buildRelease(options: BuildReleaseOptions): BuiltRelease {
  const folder = join(options.out, filesFolder(options.filesDir));
  const dir = options.dir;
  const manifestPath = join(dir, "mf-manifest.json");
  if (!existsSync(manifestPath)) {
    throw new Error(`${dir} has no mf-manifest.json: build the mini app with microFederation (manifest: true) first.`);
  }
  const mf = JSON.parse(readFileSync(manifestPath, "utf8"));
  const app = options.app || mf.name;
  if (options.app && mf.name && options.app !== mf.name) {
    throw new Error(`--app is "${options.app}" but the mini app in ${dir} is named "${mf.name}".`);
  }
  const remote = (mf.metaData && mf.metaData.remoteEntry) || {};
  const script = SCRIPT_TYPES.indexOf(remote.type) >= 0;
  if (!script && remote.type !== "module") {
    throw new Error(
      `The remote entry of "${app}" is of type ${JSON.stringify(remote.type)}: hot-update loads ES modules ` +
        `("module", the default of the Vite build) and plain scripts that set a global ` +
        `(${SCRIPT_TYPES.map((t) => `"${t}"`).join(", ")}; preset "webos4" of @js-stack/micro/vite).`,
    );
  }
  const remoteEntry = [remote.path, remote.name]
    .filter(Boolean)
    .join("/")
    .replace(/^\.?\//, "");
  const publicPath: string | undefined =
    mf.metaData && /^[a-z][a-z0-9+.-]*:\/\//i.test(mf.metaData.publicPath || "") ? mf.metaData.publicPath : undefined;

  const paths = listFiles(dir).filter((p) => !SKIPPED.some((re) => re.test(p)));
  const pathSet = new Set(paths);
  const errors: string[] = [];
  const warnings: string[] = [];
  if (publicPath) {
    warnings.push(
      `"${app}" was built with the absolute base ${publicPath}. Imports under it are rewritten, but ` +
        `preloads Vite computes at runtime would go there; build releases with base "./", ` +
        `build.modulePreload false and build.cssCodeSplit false.`,
    );
  }
  const files: ReleaseFile[] = [];
  const data: Record<string, Buffer> = {};
  /** The plain scripts of a remote of that kind, by path. */
  const scripts: Record<string, string> = {};
  for (const path of paths) {
    const bytes = readFileSync(join(dir, path));
    data[path] = bytes;
    const file: ReleaseFile = {
      path,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.length,
      type: mimeType(path),
    };
    if (/\.(m?js|css)$/i.test(path)) {
      const code = bytes.toString("utf8");
      const isEntry = script && path === remoteEntry;
      const isScript = script && !/\.css$/i.test(path);
      if (isScript) scripts[path] = code;
      if (isEntry && /\bcurrentScript\b/.test(code) && !code.includes(SCRIPT_META))
        warnings.push(
          `${path} reads its own address (document.currentScript), which is a blob: URL here: images and ` +
            `styles it loads next to it will not be found.`,
        );
      const found = findLinks(path, code, { paths: pathSet, publicPath, script: isScript });
      errors.push(...found.errors);
      warnings.push(...found.warnings);
      if (found.links.length) file.links = found.links;
    }
    files.push(file);
  }
  if (scripts[remoteEntry] !== undefined) errors.push(...chunkErrors(remoteEntry, scripts));
  if (!pathSet.has(remoteEntry)) errors.push(`the remote entry "${remoteEntry}" is not in ${dir}`);
  try {
    loadOrder(files);
  } catch (error) {
    errors.push(
      `${(error as Error).message}. Modules made from verified bytes cannot import each other in a ` +
        `cycle; change the chunking (build.rollupOptions.output.manualChunks / advancedChunks) to break it.`,
    );
  }
  if (errors.length) throw new Error(`The release of "${app}" cannot be verified:\n  ${errors.join("\n  ")}`);

  const shared: RemoteShared[] = (mf.shared || []).map((s: RemoteShared & { version?: string }) => ({
    name: s.name,
    requiredVersion: s.requiredVersion,
    singleton: s.singleton,
  }));
  const release: Release = {
    app,
    version: options.version,
    builtAt: new Date().toISOString(),
    entry: "mf-manifest.json",
    remoteEntry,
    ...(script ? { remoteType: "script" as const, globalName: mf.metaData.globalName || app } : {}),
    ...(options.minShell ? { minShell: options.minShell } : {}),
    shared,
    files,
  };
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(options.out, "versions"), { recursive: true });
  if (options.readableNames) nameFiles(files, folder);
  // What the client checks, before anything is written.
  checkRelease({ ...release, channel: "-", seq: 0, rollout: 0, killSwitch: false }, app);
  const written: string[] = [];
  for (const f of files) {
    const target = join(folder, storedName(f));
    if (existsSync(target)) continue;
    writeFileSync(target, data[f.path]);
    written.push(storedName(f));
  }
  writeFileSync(
    join(options.out, "versions", `${safe(options.version)}.json`),
    JSON.stringify(release, null, 2) + "\n",
  );
  const out: BuiltRelease = { release, written, warnings };
  if (options.channel) {
    out.signed = publishChannel({
      out: options.out,
      filesDir: options.filesDir,
      channelInFiles: options.channelInFiles,
      channel: options.channel,
      version: options.version,
      rollout: options.rollout,
      killSwitch: options.killSwitch,
      privateKey: need(options.privateKey),
      keyId: options.keyId,
    });
  }
  return out;
}

/** A word, or words, or a number with or without its unit: `registry`, `MyWidget`, `version2`, `1080p`, `64x64`. */
const WORD = /^([A-Z]?[a-z]*([A-Z][a-z]+)*\d*|\d+[a-z]*\d*)$/;

/**
 * Whether the build put a hash of the file's content in `name`, as Vite does: 8 characters after a `-` or a `.`.
 * Characters that may be words are not taken for one: such a file gets a hash more, never one too few.
 */
export function hasContentHash(name: string): boolean {
  const m = /[-.]([\w-]{8})\.[A-Za-z0-9]+$/.exec(name);
  return !!m && !m[1].split(/[-_]+/).every((part) => WORD.test(part));
}

/** Gives each file its name in `folder`: the last part of its path. A name is that of one content, in the folder too. */
function nameFiles(files: ReleaseFile[], folder: string): void {
  const taken: Record<string, string> = {};
  for (const f of files) {
    const written = f.path.replace(/^.*\//, "");
    const plain = written.replace(/[^\w.~$@+-]/g, "_").replace(/\.{2,}/g, ".");
    const [, base, ext] = /^(.*?)(\.[A-Za-z0-9]{1,8})?$/.exec(plain)!;
    const free = (name: string) => {
      const known = taken[name.toLowerCase()];
      if (known) return known === f.sha256;
      const at = join(folder, name);
      return !existsSync(at) || createHash("sha256").update(readFileSync(at)).digest("hex") === f.sha256;
    };
    f.name = plain === written && hasContentHash(plain) && free(plain) ? plain : undefined;
    // 8 characters of the SHA-256; more where another content has that name.
    for (let n = 8; !f.name; n += 8) {
      const name = `${base}-${f.sha256.slice(0, n)}${ext || ""}`;
      if (n > 64) throw new Error(`"${name}" in ${folder} is not the file its name says.`);
      if (free(name)) f.name = name;
    }
    taken[f.name.toLowerCase()] = f.sha256;
  }
}

/** Files of an app's web build that are not part of its bundle: source maps, dot files, the hot-update release folder. */
export const APP_SKIPPED = [/\.map$/, /(^|\/)\./];

/** Options of {@link buildAppRelease}. */
export interface BuildAppReleaseOptions {
  /** The app's web build (Vite's `dist`), as the desktop and phone apps serve it. */
  dir: string;
  /** The release folder to write into (kept between builds: files already there are not written again). */
  out: string;
  /** The bundle's version (a git tag without its `v`: `1.4.2`). */
  version: string;
  /** The app's identifier (`tvs.config.ts`'s `id`, Tauri's `identifier`). */
  app: string;
  /** The page the app opens. Default `"index.html"`. */
  entry?: string;
  /** The lowest native app version that can run it. */
  minShell?: string;
  /** Paths (relative to `dir`, with `/`) to leave out, besides {@link APP_SKIPPED}. */
  skip?: RegExp[];
  /** Also publish it on this channel (see {@link publishChannel}). */
  channel?: string;
  /** Rollout percent when publishing. Default `100`. */
  rollout?: number;
  /** The kill switch when publishing. Default `false`. */
  killSwitch?: boolean;
  /** The private key to sign with (when publishing). */
  privateKey?: KeyObject | string;
  /** The id of that key, as the apps know it. */
  keyId?: string;
}

/** What {@link buildAppRelease} made. */
export interface BuiltAppRelease {
  release: AppRelease;
  /** Files written to `files/` (the others were there already). */
  written: string[];
  /** The signed channel manifest, when a channel was given. */
  signed?: SignedManifest;
  /**
   * Why the bundle cannot run from IndexedDB (`./app-indexeddb`): links of its JavaScript or CSS
   * that could not be resolved to its files. Empty when it can (`blob: true` in the release).
   */
  warnings: string[];
}

/**
 * Builds the release of a whole app's web bundle (for `@js-stack/hot-update/tauri`): hashes every
 * file of the web build and writes the same release folder as {@link buildRelease}:
 * `<out>/files/<sha256>.<ext>`, `<out>/versions/<version>.json` and, with `channel`, the signed
 * `<out>/<channel>.json`. Nothing is rewritten: the app serves the files at its own origin.
 */
export function buildAppRelease(options: BuildAppReleaseOptions): BuiltAppRelease {
  const dir = options.dir;
  const entry = options.entry || "index.html";
  if (!existsSync(join(dir, entry))) throw new Error(`${dir} has no ${entry}: build the web app first.`);
  const skip = APP_SKIPPED.concat(options.skip || []);
  const outRel = relative(dir, options.out).split(sep).join("/");
  const inside = outRel && !outRel.startsWith("..") ? outRel + "/" : undefined;
  const paths = listFiles(dir).filter((p) => !skip.some((re) => re.test(p)) && !(inside && p.startsWith(inside)));
  const files: ReleaseFile[] = [];
  const data: Record<string, Buffer> = {};
  const pathSet = new Set(paths);
  const warnings: string[] = [];
  for (const path of paths) {
    if (/:|\\/.test(path)) throw new Error(`"${path}" in ${dir} cannot be a file of a bundle (":" or "\\").`);
    const bytes = readFileSync(join(dir, path));
    data[path] = bytes;
    const file: ReleaseFile = {
      path,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.length,
      type: mimeType(path),
    };
    // The links the IndexedDB path (`./app-indexeddb`) rewrites to run the bundle from `blob:` URLs.
    if (/\.(m?js|css)$/i.test(path)) {
      const found = findLinks(path, bytes.toString("utf8"), { paths: pathSet });
      warnings.push(...found.errors);
      if (found.links.length) file.links = found.links;
    }
    files.push(file);
  }
  try {
    loadOrder(files);
  } catch (error) {
    warnings.push((error as Error).message);
  }
  // A style sheet named by its path in a script is added to the page by URL (Vite's preload helper
  // does so for the CSS of a lazy chunk): from blob: URLs it would load from the app as installed.
  const sheets = paths.filter((p) => /\.css$/i.test(p));
  for (const path of paths)
    if (/\.m?js$/i.test(path))
      for (const sheet of sheets)
        if (data[path].includes(`"${sheet}"`) || data[path].includes(`"/${sheet}"`))
          warnings.push(`${path} names ${sheet} by its path (a lazy chunk's CSS?): set build.cssCodeSplit to false.`);
  const release: AppRelease = {
    kind: "app",
    app: options.app,
    version: safe(options.version),
    builtAt: new Date().toISOString(),
    entry,
    ...(options.minShell ? { minShell: options.minShell } : {}),
    ...(warnings.length ? {} : { blob: true as const }),
    files,
  };
  mkdirSync(join(options.out, "files"), { recursive: true });
  mkdirSync(join(options.out, "versions"), { recursive: true });
  const written: string[] = [];
  for (const f of files) {
    const target = join(options.out, "files", hashName(f));
    if (existsSync(target)) continue;
    writeFileSync(target, data[f.path]);
    written.push(hashName(f));
  }
  writeFileSync(join(options.out, "versions", `${options.version}.json`), JSON.stringify(release, null, 2) + "\n");
  const out: BuiltAppRelease = { release, written, warnings };
  if (options.channel) {
    out.signed = publishChannel({
      out: options.out,
      channel: options.channel,
      version: options.version,
      rollout: options.rollout,
      killSwitch: options.killSwitch,
      privateKey: need(options.privateKey),
      keyId: options.keyId,
    });
  }
  return out;
}

/** The public key (a JWK) of a private key, so a build can get it from the same secret that signs. */
export function publicKeyOf(privateKey: KeyObject | string): PublicKeyJwk {
  const key = typeof privateKey === "string" ? createPrivateKey(privateKey) : privateKey;
  const jwk = createPublicKey(key).export({ format: "jwk" }) as { x: string; y: string; crv: string };
  if (jwk.crv !== "P-256")
    throw new Error("The private key is not an ECDSA P-256 key: make one with `hot-update keygen`.");
  return { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y };
}

/** Options of {@link publishChannel}. */
export interface PublishChannelOptions {
  /** The release folder. */
  out: string;
  /** The name of its folder of files. Default `"files"`. */
  filesDir?: string;
  /**
   * Write `<channel>.json` into the folder of files, for a host that serves that folder alone. `createHotUpdate`
   * reads it beside that folder: the host has to map it there. Default `false`.
   */
  channelInFiles?: boolean;
  /** The channel to publish on (`production`, `beta`; `builtin` for the copy in the store package). */
  channel: string;
  /** A version built into this folder (`versions/<version>.json`). */
  version: string;
  /** Percent of devices that take it. Default `100`. */
  rollout?: number;
  /** The kill switch. Default `false`. */
  killSwitch?: boolean;
  /** The private key to sign with. */
  privateKey: KeyObject | string;
  /** The id of that key, as the apps know it. Default `"default"`. */
  keyId?: string;
}

/**
 * Signs a built version for a channel and writes `<out>/<channel>.json`. Use it to promote a
 * version (beta to production), change its rollout percent, or turn the kill switch on or off,
 * without building again. Its `seq` is the time in milliseconds, and always above the channel's
 * previous one.
 */
export function publishChannel(options: PublishChannelOptions): SignedManifest {
  const versionFile = join(options.out, "versions", `${safe(options.version)}.json`);
  if (!existsSync(versionFile)) throw new Error(`Version ${options.version} is not built in ${options.out}.`);
  const release: Release | AppRelease = JSON.parse(readFileSync(versionFile, "utf8"));
  const rollout = options.rollout === undefined ? 100 : options.rollout;
  if (!(rollout >= 0 && rollout <= 100)) throw new Error(`The rollout must be 0 to 100 (got ${options.rollout}).`);
  const channelFile = join(
    options.out,
    options.channelInFiles ? filesFolder(options.filesDir) : "",
    `${safe(options.channel)}.json`,
  );
  let seq = Date.now();
  if (existsSync(channelFile)) {
    try {
      const previous = JSON.parse(JSON.parse(readFileSync(channelFile, "utf8")).payload) as { seq: number };
      if (previous.seq >= seq) seq = previous.seq + 1;
    } catch {}
  }
  const payload: ChannelRelease | AppChannelRelease = {
    ...release,
    channel: options.channel,
    seq,
    rollout: Math.round(rollout * 100) / 100,
    killSwitch: !!options.killSwitch,
  };
  const format =
    "kind" in release && release.kind === "app"
      ? APP_MANIFEST_FORMAT
      : "remoteType" in release && release.remoteType === "script"
        ? SCRIPT_MANIFEST_FORMAT
        : MANIFEST_FORMAT;
  // What a device would refuse is not signed (`buildAppRelease` made the files of a whole app).
  if (format !== APP_MANIFEST_FORMAT) checkRelease(payload, release.app);
  const signed = signPayload(JSON.stringify(payload), options.privateKey, options.keyId || "default", format);
  writeFileSync(channelFile, JSON.stringify(signed, null, 2) + "\n");
  return signed;
}

/**
 * Signs a payload (a JSON string) into a {@link SignedManifest}: ECDSA P-256 / SHA-256, `r` and `s`
 * in base64url. `format` is `MANIFEST_FORMAT` (a mini app, the default), `SCRIPT_MANIFEST_FORMAT` (a
 * mini app that is a plain script) or `APP_MANIFEST_FORMAT` (an app's web bundle).
 */
export function signPayload(
  payload: string,
  privateKey: KeyObject | string,
  keyId: string,
  format: string = MANIFEST_FORMAT,
): SignedManifest {
  const key = typeof privateKey === "string" ? createPrivateKey(privateKey) : privateKey;
  if (
    key.asymmetricKeyType !== "ec" ||
    (key.asymmetricKeyDetails && key.asymmetricKeyDetails.namedCurve !== "prime256v1")
  ) {
    throw new Error("The private key is not an ECDSA P-256 key: make one with `hot-update keygen`.");
  }
  const signature = sign("sha256", Buffer.from(payload, "utf8"), { key, dsaEncoding: "ieee-p1363" });
  return { format, keyId, signature: signature.toString("base64url"), payload };
}

/** A new ECDSA P-256 key pair: the private key as PKCS#8 PEM (keep it secret), the public one as a JWK (ship it in the app). */
export function generateKeys(): { privateKey: string; publicKey: PublicKeyJwk } {
  const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = pair.publicKey.export({ format: "jwk" }) as { x: string; y: string };
  return {
    privateKey: pair.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    publicKey: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y },
  };
}

/**
 * Writes a new key pair into `dir`: `<keyId>.private.pem` (file mode 600) and
 * `<keyId>.public.json` (`{ keyId, jwk }`). Refuses to overwrite a private key.
 */
export function writeKeys(
  dir: string,
  keyId: string,
): { privateFile: string; publicFile: string; publicKey: PublicKeyJwk } {
  const privateFile = join(dir, `${safe(keyId)}.private.pem`);
  const publicFile = join(dir, `${safe(keyId)}.public.json`);
  if (existsSync(privateFile)) throw new Error(`${privateFile} exists: pick another --key-id, or move it away first.`);
  mkdirSync(dir, { recursive: true });
  const { privateKey, publicKey } = generateKeys();
  writeFileSync(privateFile, privateKey, { mode: 0o600 });
  chmodSync(privateFile, 0o600);
  writeFileSync(publicFile, JSON.stringify({ keyId, jwk: publicKey }, null, 2) + "\n");
  return { privateFile, publicFile, publicKey };
}

/**
 * The private key to sign with: the PEM in the environment variable `HOT_UPDATE_PRIVATE_KEY`, else
 * the file `file` (or the one named by `HOT_UPDATE_PRIVATE_KEY_FILE`). Never commit either.
 */
export function loadPrivateKey(file?: string, env: NodeJS.ProcessEnv = process.env): KeyObject {
  const pem = env.HOT_UPDATE_PRIVATE_KEY;
  if (pem) return createPrivateKey(pem.indexOf("-----BEGIN") >= 0 ? pem : Buffer.from(pem, "base64").toString());
  const path = file || env.HOT_UPDATE_PRIVATE_KEY_FILE;
  if (!path) {
    throw new Error(
      "No private key: set HOT_UPDATE_PRIVATE_KEY (PEM), or pass --key-file (or HOT_UPDATE_PRIVATE_KEY_FILE).",
    );
  }
  return createPrivateKey(readFileSync(path, "utf8"));
}

/**
 * The Content-Security-Policy a shell with hot updates needs: `connect-src` the CDN (manifests
 * and files are fetched), `blob:` for scripts, styles, images, fonts and media (verified files
 * run from `blob:` URLs), and the hash of each inline script of the shell's built `index.html`
 * (the legacy polyfills of the TV preset of @js-stack/micro/vite). `cdn` is an origin (`https://cdn.example.com`).
 * `cachedScripts`: for an app with `@js-stack/hot-update/cached-script`, whose scripts run from the CDN's URL.
 */
export function contentSecurityPolicy(cdn: string, html?: string, cachedScripts?: boolean): string {
  const origin = new URL(cdn).origin;
  const hashes: string[] = [];
  const inline = /<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html ? html.matchAll(inline) : []) {
    if (m[1].trim()) hashes.push(`'sha256-${createHash("sha256").update(m[1], "utf8").digest("base64")}'`);
  }
  return [
    "default-src 'self'",
    ["script-src 'self' blob:", ...(cachedScripts ? [origin] : []), ...hashes].join(" "),
    "style-src 'self' 'unsafe-inline' blob:",
    "img-src 'self' blob: data:",
    "font-src 'self' blob: data:",
    "media-src 'self' blob:",
    `connect-src 'self' ${origin}`,
  ].join("; ");
}

function need(key: KeyObject | string | undefined): KeyObject | string {
  if (!key) throw new Error("A channel was given but no private key to sign it with.");
  return key;
}

function safe(name: string): string {
  if (!/^[A-Za-z0-9._+-]+$/.test(name) || name === "." || name === "..") {
    throw new Error(`"${name}" cannot be used in a file name (letters, digits, . _ + - only).`);
  }
  return name;
}

function listFiles(dir: string, root = dir): string[] {
  let out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out = out.concat(listFiles(path, root));
    else out.push(relative(root, path).split(sep).join("/"));
  }
  return out;
}
