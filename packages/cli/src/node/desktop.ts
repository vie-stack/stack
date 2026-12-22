import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, relative, resolve, sep } from "node:path";
import type { DesktopBundle, DesktopPlatformName, TvsConfig } from "../config";
import { TvsError } from "./errors";
import type { ResolvedConfig } from "./load-config";
import type { Device, Platform, PlatformContext } from "./platform";
import { type Host, type ToolSpec, requireTool, runTool } from "./runner";
import {
  CARGO_TOOL,
  checkSrcTauri,
  hotUpdatePluginConfig,
  makeIcons,
  mergeJson,
  projectPlugins,
  RUSTC_TOOL,
  tauriScaffold,
  tauriTool,
  writeScaffold,
  writeTauriPlugins,
} from "./tauri";

export { CARGO_TOOL, crateName, mergeJson, RUSTC_TOOL, tauriTool } from "./tauri";

/** The default folder of the Tauri project, beside `src/`. */
export const DESKTOP_PROJECT = "desktop";

/** The dev server `tvs run` starts for a desktop app when the config names none. */
export const DESKTOP_DEV_URL = "http://localhost:1420";

/** The command that serves the web app for `tvs run` when the config names none. */
export const DESKTOP_DEV_COMMAND = "vite --port 1420 --strictPort";

/** The operating system each desktop platform builds on (`process.platform`). */
export const DESKTOP_OS: Record<DesktopPlatformName, NodeJS.Platform> = {
  mac: "darwin",
  windows: "win32",
  linux: "linux",
};

const OS_TITLE: Record<DesktopPlatformName, string> = { mac: "macOS", windows: "Windows", linux: "Linux" };

/** The packages each desktop platform can make: Tauri makes each one only on its own OS. */
export const DESKTOP_BUNDLES: Record<DesktopPlatformName, DesktopBundle[]> = {
  mac: ["app", "dmg"],
  windows: ["msi", "nsis"],
  linux: ["appimage", "deb", "rpm"],
};

/** The packages a desktop platform makes when `desktop.bundle` is not set. */
export const DEFAULT_DESKTOP_BUNDLES: Record<DesktopPlatformName, DesktopBundle[]> = {
  mac: ["app", "dmg"],
  windows: ["nsis"],
  linux: ["deb", "appimage"],
};

// Where Tauri writes each package under target/release/bundle, and the file it makes there.
const BUNDLE_OUTPUT: Record<DesktopBundle, { folder: string; test: RegExp }> = {
  app: { folder: "macos", test: /\.app$/ },
  dmg: { folder: "dmg", test: /\.dmg$/ },
  msi: { folder: "msi", test: /\.msi$/ },
  nsis: { folder: "nsis", test: /\.exe$/ },
  appimage: { folder: "appimage", test: /\.AppImage$/ },
  deb: { folder: "deb", test: /\.deb$/ },
  rpm: { folder: "rpm", test: /\.rpm$/ },
};

/** The desktop platform of the OS `tvs` runs on, or `undefined` on another OS. */
export function hostDesktop(os: NodeJS.Platform): DesktopPlatformName | undefined {
  return (Object.keys(DESKTOP_OS) as DesktopPlatformName[]).find((name) => DESKTOP_OS[name] === os);
}

/** The Tauri project of the app: `desktop.project` (default `desktop`) in the config's folder. */
export function desktopProjectDir(app: ResolvedConfig): string {
  return resolve(app.root, app.config.desktop?.project ?? DESKTOP_PROJECT);
}

/** The packages `tvs build <platform>` makes: those of `desktop.bundle` its OS can make, or its defaults. */
export function desktopBundles(config: TvsConfig, platform: DesktopPlatformName): DesktopBundle[] {
  const wanted = config.desktop?.bundle;
  if (!wanted) return DEFAULT_DESKTOP_BUNDLES[platform];
  const list = wanted.filter((b) => DESKTOP_BUNDLES[platform].includes(b));
  if (!list.length) {
    throw new TvsError(
      "BAD_CONFIG",
      `desktop.bundle (${wanted.join(", ")}) has no package ${OS_TITLE[platform]} makes: add one of ` +
        `${DESKTOP_BUNDLES[platform].join(", ")}. Each package is made on its own OS only.`,
    );
  }
  return list;
}

const ICONS = ["icons/32x32.png", "icons/128x128.png", "icons/128x128@2x.png", "icons/icon.icns", "icons/icon.ico"];

/**
 * The contents of `src-tauri/tauri.conf.json` for the app: name, version, identifier, the window
 * (opening `web.entry`), the built web app as the frontend (`web.dir`, relative to `src-tauri`),
 * the dev server's address, the icons, and the hot-update plugin's settings with `hotUpdate`
 * (`plugins["hot-update"]`), with `desktop.tauri` merged over them. `tvs` writes it
 * on every desktop build and run, so tvs.config.ts stays the one place to change.
 */
export function tauriConfig(app: ResolvedConfig): Record<string, unknown> {
  const { config } = app;
  const desktop = config.desktop ?? {};
  const window = desktop.window ?? {};
  const srcTauri = join(desktopProjectDir(app), "src-tauri");
  const frontendDist = relative(srcTauri, app.webDir).split(sep).join("/") || ".";
  const bundle: Record<string, unknown> = { active: true, targets: "all", icon: ICONS };
  if (config.description) bundle.shortDescription = config.description;
  if (config.vendor) bundle.publisher = config.vendor;
  const generated = {
    productName: config.name,
    version: config.version,
    identifier: desktop.identifier ?? config.id,
    build: { frontendDist, devUrl: desktop.devUrl ?? DESKTOP_DEV_URL },
    app: {
      windows: [
        {
          title: window.title ?? config.name,
          url: config.web?.entry ?? "index.html",
          width: window.width ?? 1280,
          height: window.height ?? 720,
          resizable: window.resizable ?? true,
          fullscreen: window.fullscreen ?? false,
        },
      ],
    },
    bundle,
  };
  const hot = hotUpdatePluginConfig(config);
  const withPlugins = hot ? { ...generated, plugins: { "hot-update": hot } } : generated;
  return desktop.tauri ? mergeJson(withPlugins, desktop.tauri) : withPlugins;
}

/** Writes `tauri.conf.json` into the project's `src-tauri/` when it differs, and returns its path. */
export function writeTauriConfig(app: ResolvedConfig): string {
  const file = join(desktopProjectDir(app), "src-tauri", "tauri.conf.json");
  const text = JSON.stringify(tauriConfig(app), null, 2) + "\n";
  if (!existsSync(file) || readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  return file;
}

/** The files of a new desktop project: the Tauri project template the mobile apps share (`tauriScaffold`). */
export function desktopScaffold(config: TvsConfig): Record<string, string> {
  return tauriScaffold(config);
}

/**
 * Writes a new Tauri project into the app's `desktop.project` folder (default `desktop/`), with its
 * `tauri.conf.json`. Files that exist are kept unless `force`. Returns the files written.
 */
export function initDesktop(app: ResolvedConfig, force = false): string[] {
  const dir = desktopProjectDir(app);
  const written = writeScaffold(dir, app.config, force);
  writeTauriPlugins(app.root, join(dir, "src-tauri"), projectPlugins(app.config, false));
  written.push(writeTauriConfig(app));
  return written;
}

/** The Xcode Command Line Tools (clang and the macOS SDK), which Rust links with on macOS. */
export const XCODE_CLT_TOOL: ToolSpec = {
  name: "xcode-select",
  role: "the Xcode Command Line Tools (clang, the macOS SDK)",
  hint: "Install the Xcode Command Line Tools: xcode-select --install",
  async verify(path, host) {
    const r = await host.runner.run(path, ["-p"], { env: host.env });
    return r.code === 0 ? undefined : "the Command Line Tools are not installed: run xcode-select --install";
  },
};

const MSVC_HINT =
  "Install the Visual Studio Build Tools with the workload Desktop development with C++, then open a new terminal.";

/** The MSVC C++ build tools, found through `vswhere`, which Rust links with on Windows. */
export const MSVC_TOOL: ToolSpec = {
  name: "vswhere",
  role: "find the MSVC C++ build tools Rust links with",
  hint: MSVC_HINT,
  find: (host) => {
    const base = host.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
    const file = join(base, "Microsoft Visual Studio", "Installer", "vswhere.exe");
    return host.runner.exists(file) ? file : undefined;
  },
  async verify(path, host) {
    const args = ["-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64"];
    const r = await host.runner.run(path, [...args, "-property", "installationPath"], { env: host.env });
    return r.code === 0 && r.stdout.trim() ? undefined : `the C++ build tools are missing. ${MSVC_HINT}`;
  },
};

// The WebView2 runtime's registry keys (per machine, then per user).
const WEBVIEW2_KEYS = [
  "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
  "HKLM\\SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
  "HKCU\\SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
];

/** The WebView2 runtime, the web engine of desktop apps on Windows, found in the registry. */
export const WEBVIEW2_TOOL: ToolSpec = {
  name: "reg",
  role: "find the WebView2 runtime (the web engine of Windows apps)",
  hint: "reg.exe is part of Windows: check that C:\\Windows\\System32 is on the PATH.",
  async verify(path, host) {
    for (const key of WEBVIEW2_KEYS) {
      const r = await host.runner.run(path, ["query", key, "/v", "pv"], { env: host.env });
      if (r.code === 0 && !/0\.0\.0\.0/.test(r.stdout)) return undefined;
    }
    return "the WebView2 runtime is not installed: install the Evergreen WebView2 Runtime from Microsoft (Windows 11 ships it).";
  },
};

const WEBKIT_HINT =
  "Install WebKitGTK 4.1 and the build tools; on Debian or Ubuntu: sudo apt install libwebkit2gtk-4.1-dev " +
  "build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev " +
  "(on Fedora: sudo dnf install webkit2gtk4.1-devel openssl-devel libappindicator-gtk3-devel librsvg2-devel).";

/** WebKitGTK 4.1, the web engine of desktop apps on Linux, found through `pkg-config`. */
export const WEBKITGTK_TOOL: ToolSpec = {
  name: "pkg-config",
  role: "find WebKitGTK 4.1 (the web engine of Linux apps)",
  hint: WEBKIT_HINT,
  async verify(path, host) {
    const r = await host.runner.run(path, ["--exists", "webkit2gtk-4.1"], { env: host.env });
    return r.code === 0 ? undefined : `webkit2gtk-4.1 is not installed. ${WEBKIT_HINT}`;
  },
};

/** The tools a desktop platform needs on its OS, for `tvs doctor` and before a build. */
export function desktopTools(platform: DesktopPlatformName, root: string): ToolSpec[] {
  const system = { mac: [XCODE_CLT_TOOL], windows: [MSVC_TOOL, WEBVIEW2_TOOL], linux: [WEBKITGTK_TOOL] }[platform];
  return [RUSTC_TOOL, CARGO_TOOL, tauriTool(root), ...system];
}

/** The Tauri project's `src-tauri/` folder, checked: it must hold `Cargo.toml`. */
export function srcTauriDir(app: ResolvedConfig): string {
  return checkSrcTauri(desktopProjectDir(app), "desktop", "desktop.project");
}

/**
 * Gets a desktop build ready: checks the OS, the project and the tools, writes `tauri.conf.json`,
 * and makes the icons from `icon` (or a placeholder) with `tauri icon` when there are none. Returns
 * the Tauri CLI, the `src-tauri` folder and the environment to run it with (cargo's folder on the
 * `PATH`, then the app's `node_modules/.bin`).
 */
async function prepare(
  ctx: PlatformContext,
  platform: DesktopPlatformName,
): Promise<{ tauri: string; srcTauri: string; env: NodeJS.ProcessEnv }> {
  const why = unavailable(platform, ctx);
  if (why) throw new TvsError("UNSUPPORTED", why);
  const srcTauri = srcTauriDir(ctx.app);
  const tools = desktopTools(platform, ctx.app.root);
  const [, cargo, tauri] = tools.map((t) => requireTool(t, ctx));
  const bin = join(ctx.app.root, "node_modules", ".bin");
  const env = {
    ...ctx.env,
    PATH: [dirname(cargo), bin, ctx.env.PATH ?? ""].join(delimiter),
    // The Tauri CLI looks for its project from the app's folder, which may hold another (mobile/).
    TAURI_APP_PATH: srcTauri,
    TAURI_FRONTEND_PATH: ctx.app.root,
  };
  writeTauriConfig(ctx.app);
  writeTauriPlugins(ctx.app.root, srcTauri, projectPlugins(ctx.app.config, false));
  await makeIcons({ ...ctx }, tauri, srcTauri, env, platform, false);
  return { tauri, srcTauri, env };
}

function unavailable(platform: DesktopPlatformName, host: Host): string | undefined {
  if (host.os === DESKTOP_OS[platform]) return undefined;
  const here = hostDesktop(host.os);
  return (
    `${OS_TITLE[platform]} apps build only on ${OS_TITLE[platform]}: Tauri does not build for another OS. ` +
    `Run tvs build ${platform} on ${OS_TITLE[platform]} (or a CI runner of that OS)` +
    (here ? `; on this machine, tvs build ${here}.` : ".")
  );
}

function hint(output: string): string | undefined {
  if (/webkit2gtk|javascriptcoregtk|libsoup/i.test(output)) return WEBKIT_HINT;
  if (/link\.exe|msvc/i.test(output)) return MSVC_HINT;
  if (/xcrun: error|xcode-select/i.test(output)) return XCODE_CLT_TOOL.hint;
  return "Check the desktop tools with tvs doctor.";
}

/** A desktop platform (`mac`, `windows` or `linux`): the app's web build in a Tauri 2 window. */
export function desktopPlatform(platform: DesktopPlatformName): Platform {
  return {
    name: platform,
    title: `${OS_TITLE[platform]} desktop`,
    usesWebBuild: true,
    launchInstalls: true,
    tools: (_host, app) => desktopTools(platform, app ? app.root : resolve(".")),
    unavailable: (host) => unavailable(platform, host),
    notInAll(ctx) {
      const why = unavailable(platform, ctx);
      if (why) return `it builds only on ${OS_TITLE[platform]}`;
      if (!existsSync(join(desktopProjectDir(ctx.app), "src-tauri", "Cargo.toml")))
        return "the app has no Tauri project (tvs init desktop writes one)";
      return undefined;
    },

    async build(ctx) {
      const why = unavailable(platform, ctx);
      if (why) throw new TvsError("UNSUPPORTED", why);
      const bundles = desktopBundles(ctx.app.config, platform);
      const { tauri, srcTauri, env } = await prepare(ctx, platform);
      const entry = ctx.app.config.web?.entry ?? "index.html";
      if (!existsSync(join(ctx.app.webDir, entry))) {
        throw new TvsError(
          "NOT_BUILT",
          `There is no ${entry} in ${ctx.app.webDir}. Build the web app first (web.command), or set web.dir to its output.`,
        );
      }
      await runTool({ ...ctx, env }, tauri, ["build", "--bundles", bundles.join(",")], {
        label: "tauri build",
        cwd: srcTauri,
        stream: true,
        hint,
      });
      const target = ctx.env.CARGO_TARGET_DIR ? resolve(srcTauri, ctx.env.CARGO_TARGET_DIR) : join(srcTauri, "target");
      const out = join(ctx.app.outDir, platform);
      rmSync(out, { recursive: true, force: true });
      mkdirSync(out, { recursive: true });
      let count = 0;
      for (const b of bundles) {
        const dir = join(target, "release", "bundle", BUNDLE_OUTPUT[b].folder);
        if (!existsSync(dir)) continue;
        for (const name of readdirSync(dir).filter((n) => BUNDLE_OUTPUT[b].test.test(n))) {
          cpSync(join(dir, name), join(out, name), { recursive: true, verbatimSymlinks: true });
          count++;
        }
      }
      if (!count)
        throw new TvsError("TOOL_FAILED", `tauri build made no package in ${join(target, "release", "bundle")}.`);
      return out;
    },

    async install(ctx) {
      throw new TvsError(
        "UNSUPPORTED",
        `A desktop app is installed from its package: tvs build ${platform} writes it to ${join(ctx.app.outDir, platform)}. ` +
          `tvs run ${platform} starts it from the dev server.`,
      );
    },

    async launch(ctx) {
      const { tauri, srcTauri, env } = await prepare(ctx, platform);
      const devCommand = ctx.app.config.desktop?.devCommand ?? DESKTOP_DEV_COMMAND;
      // Tauri starts the dev server in the app's root, waits for devUrl and opens the window on it.
      const before = devCommand === false ? "" : { script: devCommand, cwd: ctx.app.root, wait: false };
      const overlay = join(ctx.app.outDir, platform, "tauri.dev.json");
      mkdirSync(dirname(overlay), { recursive: true });
      writeFileSync(overlay, JSON.stringify({ build: { beforeDevCommand: before } }, null, 2) + "\n");
      await runTool({ ...ctx, env }, tauri, ["dev", "--config", overlay], {
        label: "tauri dev",
        cwd: srcTauri,
        stream: true,
        hint,
      });
    },

    async devices(host): Promise<Device[]> {
      return unavailable(platform, host) ? [] : [{ id: "local", name: `this computer (${OS_TITLE[platform]})` }];
    },
  };
}

/** macOS: a `.app` and a `.dmg`, built on a Mac. */
export const macPlatform = desktopPlatform("mac");
/** Windows: an NSIS setup `.exe` or an `.msi`, built on Windows. */
export const windowsPlatform = desktopPlatform("windows");
/** Linux: a `.deb`, an `.AppImage` or an `.rpm`, built on Linux. */
export const linuxPlatform = desktopPlatform("linux");
