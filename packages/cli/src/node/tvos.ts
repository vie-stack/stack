import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { TvsError } from "./errors";
import type { ResolvedConfig } from "./load-config";
import type { Device, Platform, PlatformContext } from "./platform";
import { type Host, type ToolSpec, requireTool, runTool } from "./runner";

const XCODE_HINT =
  "Install Xcode, select it (sudo xcode-select -s /Applications/Xcode.app) and add its tvOS platform: xcodebuild -downloadPlatform tvOS";

/** The environment the NativeScript CLI needs: it merges xcconfig files with Ruby's xcodeproj gem, which fails without a UTF-8 locale. */
export const NS_ENV = { LC_ALL: "en_US.UTF-8" };

/** The default folder of the NativeScript project, beside `src/`. */
export const TVOS_PROJECT = "nativescript";

/** pnpm, which runs the project's own NativeScript CLI (`pnpm exec ns`). */
export const PNPM_TOOL: ToolSpec = {
  name: "pnpm",
  role: "run the project's NativeScript CLI (pnpm exec ns)",
  hint: "Install pnpm: corepack enable (or npm install -g pnpm).",
};

/** The NativeScript project of the app: `tvos.project` (default `nativescript`) in the config's folder. */
export function tvosProjectDir(app: ResolvedConfig): string {
  return resolve(app.root, app.config.tvos?.project ?? TVOS_PROJECT);
}

/**
 * The project's own NativeScript CLI (`<project>/node_modules/.bin/ns`, from `nativescript@9.2.0-tvos.0`
 * in its devDependencies): the stable CLI has no tvOS, so a global `ns` is not used.
 */
export function nsTool(project: string): ToolSpec {
  return {
    name: "ns",
    role: `the NativeScript CLI of ${project}`,
    hint: `Install the project's dependencies: cd ${project} && pnpm install (nativescript 9.2.0-tvos.0 in its devDependencies; see @vie-stack/nativescript).`,
    find: (host) => {
      const file = join(project, "node_modules", ".bin", host.os === "win32" ? "ns.cmd" : "ns");
      return host.runner.exists(file) ? file : undefined;
    },
  };
}

/** xcodebuild, Xcode's build tool. */
export const XCODEBUILD_TOOL: ToolSpec = {
  name: "xcodebuild",
  role: "build for tvOS",
  hint: XCODE_HINT,
  // /usr/bin/xcodebuild exists with the Command Line Tools alone, and fails without Xcode.
  async verify(path, host) {
    const r = await host.runner.run(path, ["-version"], { env: host.env });
    return r.code === 0 ? undefined : `it needs Xcode, not only the Command Line Tools. ${XCODE_HINT}`;
  },
};

/** xcrun, Xcode's tool runner (simulators). */
export const XCRUN_TOOL: ToolSpec = { name: "xcrun", role: "Apple TV simulators", hint: XCODE_HINT };

/** The NativeScript project of the Apple TV app, checked: it must hold `nativescript.config.ts` (or `.js`). */
export function tvosProject(ctx: PlatformContext): string {
  const dir = tvosProjectDir(ctx.app);
  if (!["nativescript.config.ts", "nativescript.config.js"].some((f) => existsSync(join(dir, f)))) {
    throw new TvsError(
      "BAD_CONFIG",
      `There is no NativeScript project in ${dir}. Apple TV has no WebView, so the app runs in a ` +
        "NativeScript project beside src/ that boots it with @vie-stack/nativescript (see its README), " +
        "or set tvos.project to its folder.",
    );
  }
  return dir;
}

/** Runs the project's NativeScript CLI through `pnpm exec ns` in the project, with {@link NS_ENV}. */
async function ns(ctx: PlatformContext, args: string[]): Promise<void> {
  checkHost(ctx);
  const project = tvosProject(ctx);
  requireTool(XCODEBUILD_TOOL, ctx);
  requireTool(nsTool(project), ctx);
  const pnpm = requireTool(PNPM_TOOL, ctx);
  await runTool({ ...ctx, env: { ...ctx.env, ...NS_ENV } }, pnpm, ["exec", "ns", ...args], {
    label: `ns ${args.slice(0, 2).join(" ")}`,
    cwd: project,
    stream: true,
    hint: () =>
      "Check Xcode's tvOS platform (tvs doctor) and Ruby's xcodeproj gem (gem install --user-install xcodeproj).",
  });
}

/** Reads `xcrun simctl list devices available --json`: the simulators of `os` (default the Apple TV ones). */
export function parseSimctlDevices(json: string, os: "tvOS" | "iOS" = "tvOS"): Device[] {
  let data: { devices?: Record<string, { udid: string; name: string; state: string }[]> };
  try {
    data = JSON.parse(json);
  } catch {
    return [];
  }
  const out: Device[] = [];
  for (const [runtime, list] of Object.entries(data.devices ?? {})) {
    if (!new RegExp(`[.-]${os}[-.]`, "i").test(runtime)) continue;
    const version = new RegExp(`${os}[-.](\\d+)[-.](\\d+)`, "i").exec(runtime);
    for (const d of list)
      out.push({
        id: d.udid,
        name: version ? `${d.name} (${os} ${version[1]}.${version[2]})` : d.name,
        state: d.state,
      });
  }
  return out;
}

function checkHost(host: Host): void {
  const why = tvosPlatform.unavailable?.(host);
  if (why) throw new TvsError("UNSUPPORTED", why);
}

/**
 * Apple TV, experimental: tvOS has no WebView, so the app runs in the NativeScript project beside its
 * `src/` (booted by `@vie-stack/nativescript`, whose webpack build compiles `src/` itself: no web
 * build first). `tvs` runs that project's NativeScript CLI.
 */
export const tvosPlatform: Platform = {
  name: "tvos",
  title: "Apple TV (tvOS, experimental)",
  usesWebBuild: false,
  launchInstalls: true,
  tools: (host, app) => [
    PNPM_TOOL,
    nsTool(app ? tvosProjectDir(app) : resolve(TVOS_PROJECT)),
    XCODEBUILD_TOOL,
    XCRUN_TOOL,
  ],
  unavailable: (host) => (host.os === "darwin" ? undefined : "Apple TV apps build only on macOS with Xcode."),
  notInAll: () => "run tvs build tvos on a Mac",

  async build(ctx) {
    await ns(ctx, ["build", "tvos"]);
    return join(tvosProject(ctx), "platforms", "tvos", "build");
  },

  async install() {
    throw new TvsError(
      "UNSUPPORTED",
      "The NativeScript CLI installs an Apple TV app only as part of a run: use tvs run tvos [--device <id>].",
    );
  },

  async launch(ctx, options) {
    const target = options.device ? ["--device", options.device] : ["--emulator"];
    await ns(ctx, ["run", "tvos", ...target, "--no-hmr"]);
  },

  async devices(host) {
    checkHost(host);
    const xcrun = requireTool(XCRUN_TOOL, host);
    const r = await runTool(host, xcrun, ["simctl", "list", "devices", "available", "--json"], {
      label: "xcrun simctl",
      hint: () => `Apple TV simulators need Xcode. ${XCODE_HINT}`,
    });
    return parseSimctlDevices(r.stdout);
  },
};
