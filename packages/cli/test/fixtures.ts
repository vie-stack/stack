import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunOptions, RunResult, ToolRunner } from "@vie-stack/cli/node";

/** One call the fake runner saw. */
export interface Call {
  command: string;
  args: string[];
  options: RunOptions;
}

/**
 * A runner with no SDK: `tools` are the tools "on the PATH" (name -> path), `respond` answers each
 * call (default: exit 0, no output) and may write files as the real tool would.
 */
export function fakeRunner(
  tools: Record<string, string>,
  respond: (call: Call) => Partial<RunResult> | void = () => {},
): ToolRunner & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    async run(command, args, options = {}) {
      const call = { command, args, options };
      calls.push(call);
      return { code: 0, stdout: "", stderr: "", ...respond(call) };
    },
    which: (name) => tools[name],
    // The real file system: tests make temp folders (a project's node_modules/.bin/ns); their home is /nohome.
    exists: existsSync,
  };
}

/** The usual tools at fake paths. */
export const ALL_TOOLS = {
  tizen: "/sdk/tizen",
  sdb: "/sdk/sdb",
  "ares-package": "/sdk/ares-package",
  "ares-install": "/sdk/ares-install",
  "ares-launch": "/sdk/ares-launch",
  "ares-setup-device": "/sdk/ares-setup-device",
  pnpm: "/sdk/pnpm",
  xcodebuild: "/sdk/xcodebuild",
  xcrun: "/sdk/xcrun",
  rustc: "/sdk/rustc",
  cargo: "/sdk/cargo",
  "xcode-select": "/sdk/xcode-select",
  "pkg-config": "/sdk/pkg-config",
  reg: "/sdk/reg",
};

/** A temp app folder with a built web app in dist/ and `config` as tvs.config.mjs. */
export function makeApp(config: Record<string, unknown>, file = "tvs.config.mjs"): string {
  const dir = mkdtempSync(join(tmpdir(), "tvs-"));
  mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "dist/index.html"), "<!doctype html><title>app</title>");
  writeFileSync(join(dir, "dist/app.js"), "console.log(1)");
  writeFileSync(join(dir, file), `export default ${JSON.stringify(config, null, 2)};\n`);
  return dir;
}

/** A NativeScript project with its own CLI installed, in `dir/<folder>`, as @vie-stack/nativescript lays it out. */
export function makeNativeScriptProject(dir: string, folder = "nativescript", withCli = true): string {
  const project = join(dir, folder);
  mkdirSync(join(project, "node_modules/.bin"), { recursive: true });
  writeFileSync(join(project, "nativescript.config.ts"), "export default {}");
  if (withCli) writeFileSync(join(project, "node_modules/.bin/ns"), "");
  return project;
}

/**
 * A Tauri project in `dir/<folder>/src-tauri` as tvs init desktop writes it, with the app's own
 * Tauri CLI in `dir/node_modules/.bin` and, with `icons`, the icons `tauri icon` makes.
 */
export function makeTauriProject(dir: string, options: { folder?: string; cli?: boolean; icons?: boolean } = {}) {
  const srcTauri = join(dir, options.folder ?? "desktop", "src-tauri");
  mkdirSync(join(srcTauri, "src"), { recursive: true });
  writeFileSync(join(srcTauri, "Cargo.toml"), '[package]\nname = "news"\n');
  if (options.icons !== false) {
    mkdirSync(join(srcTauri, "icons"));
    writeFileSync(join(srcTauri, "icons/icon.png"), "png");
  }
  if (options.cli !== false) {
    mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
    writeFileSync(join(dir, "node_modules/.bin/tauri"), "");
  }
  return srcTauri;
}

/** A config with every platform. */
export const CONFIG = {
  id: "com.example.news",
  name: "News & More",
  version: "1.2.3",
  web: { command: "vite build" },
  tizen: { packageId: "AbCdE12345", profile: "tv-profile" },
  webos: { packager: "builtin" },
};

/** Collects lines printed by `main`. */
export function output() {
  const lines: string[] = [];
  const errors: string[] = [];
  return { lines, errors, log: (l: string) => lines.push(l), error: (l: string) => errors.push(l) };
}
