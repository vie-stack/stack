import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { TvsError } from "./errors";
import type { ResolvedConfig } from "./load-config";
import { findPackageDir, hotUpdateConfig } from "./tauri";

/** Options of {@link releaseHotUpdate}. */
export interface HotUpdateReleaseOptions {
  /** The bundle's version. Default: the config's `version`. A git tag's leading `v` is dropped. */
  version?: string;
  /** Also sign `<channel>.json` for it (needs the private key in `HOT_UPDATE_PRIVATE_KEY`). */
  channel?: string;
  /** Rollout percent when signing a channel. Default `100`. */
  rollout?: number;
  /** The kill switch when signing a channel. Default off. */
  killSwitch?: boolean;
  /** The key id. Default: `HOT_UPDATE_KEY_ID`, else `"default"`. */
  keyId?: string;
}

/** What {@link releaseHotUpdate} wrote. */
export interface HotUpdateReleaseResult {
  /** The release folder. */
  out: string;
  /** The bundle's version. */
  version: string;
  /** Its files and their bytes. */
  files: number;
  bytes: number;
  /** Files written to `files/` (the others were there already). */
  written: number;
  /** The channel signed, when one was given. */
  channel?: string;
  /** Links that could not be recorded: the bundle cannot run from IndexedDB (`./app-indexeddb`). */
  warnings: string[];
}

interface HotUpdateNode {
  buildAppRelease(options: Record<string, unknown>): {
    release: { version: string; files: { size: number }[] };
    written: string[];
    warnings?: string[];
  };
  loadPrivateKey(file?: string, env?: NodeJS.ProcessEnv): unknown;
}

/** The folder `tvs release` writes into: `hotUpdate.out`, else `<outDir>/updates`. */
export function hotUpdateOutDir(app: ResolvedConfig): string {
  const h = hotUpdateConfig(app.config);
  return h?.out ? resolve(app.root, h.out) : join(app.outDir, "updates");
}

/**
 * Writes the hot-update release of the app's web build (already built in `web.dir`): every file
 * by its SHA-256 in `files/`, `versions/<version>.json` and, with `channel`, the signed
 * `<channel>.json`, through `@js-stack/hot-update/node` from the app's dependencies.
 */
export async function releaseHotUpdate(
  app: ResolvedConfig,
  options: HotUpdateReleaseOptions,
  env: NodeJS.ProcessEnv,
): Promise<HotUpdateReleaseResult> {
  const h = hotUpdateConfig(app.config);
  if (!h) {
    throw new TvsError(
      "BAD_CONFIG",
      "tvs release builds hot updates of the desktop and phone apps: set hotUpdate in tvs.config.ts first.",
    );
  }
  const pkg = findPackageDir(app.root, "@js-stack/hot-update");
  const file = pkg && join(pkg, "dist", "node.js");
  if (!file || !existsSync(file)) {
    throw new TvsError(
      "BAD_CONFIG",
      "tvs release needs @js-stack/hot-update in the app's dependencies (pnpm add @js-stack/hot-update), built.",
    );
  }
  const node = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as HotUpdateNode;
  const version = (options.version ?? app.config.version).replace(/^v(?=\d)/, "");
  const entry = app.config.web?.entry ?? "index.html";
  if (!existsSync(join(app.webDir, entry))) {
    throw new TvsError(
      "NOT_BUILT",
      `There is no ${entry} in ${app.webDir}. Build the web app first (web.command), or set web.dir to its output.`,
    );
  }
  let privateKey: unknown;
  if (options.channel) {
    try {
      privateKey = node.loadPrivateKey(undefined, env);
    } catch (error) {
      throw new TvsError(
        "BAD_CONFIG",
        `Signing ${options.channel}.json needs the private key: ${(error as Error).message}`,
        error,
      );
    }
  }
  const out = hotUpdateOutDir(app);
  let built;
  try {
    built = node.buildAppRelease({
      dir: app.webDir,
      out,
      version,
      app: h.app ?? app.config.id,
      entry,
      minShell: h.minShell,
      channel: options.channel,
      rollout: options.rollout,
      killSwitch: options.killSwitch,
      privateKey,
      keyId: options.keyId ?? env.HOT_UPDATE_KEY_ID ?? "default",
    });
  } catch (error) {
    if (error instanceof TvsError) throw error;
    throw new TvsError("BAD_CONFIG", `The hot-update release failed: ${(error as Error).message}`, error);
  }
  return {
    out,
    version,
    files: built.release.files.length,
    bytes: built.release.files.reduce((n, f) => n + f.size, 0),
    written: built.written.length,
    warnings: built.warnings ?? [],
    ...(options.channel ? { channel: options.channel } : {}),
  };
}
