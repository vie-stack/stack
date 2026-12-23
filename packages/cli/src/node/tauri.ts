import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { HotUpdateConfig, NativePluginName, TvsConfig } from "../config";
import { TvsError } from "./errors";
import { placeholderPng } from "./files";
import type { PlatformContext } from "./platform";
import { type ToolSpec, runTool } from "./runner";

// What the desktop and the mobile platforms share: the Tauri project template (one Rust package
// that is both the desktop binary and the phone library), the plugins tvs wires into it, the
// tools, the icons.

/** Merges `over` into `base`: objects merge key by key, every other value replaces. */
export function mergeJson(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(over)) {
    out[key] = isObject(value) && isObject(out[key]) ? mergeJson(out[key], value) : value;
  }
  return out;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The Rust package name of the app: its name in lowercase letters, digits and `-`. */
export function crateName(config: TvsConfig): string {
  const name = config.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return /^[a-z]/.test(name) ? name : `app${name ? "-" + name : ""}`;
}

/** The Rust library of the app (what a phone loads): the package name with `_`, and `_lib`. */
export function libName(config: TvsConfig): string {
  return crateName(config).replace(/-/g, "_") + "_lib";
}

/** The line in `Cargo.toml` after which `tvs` keeps the plugins, and the line that ends them. */
export const CARGO_PLUGINS_BEGIN = "# tvs: plugins (written by tvs from tvs.config.ts on every build and run)";
/** The line that ends the plugins `tvs` keeps in `Cargo.toml`. */
export const CARGO_PLUGINS_END = "# tvs: end of plugins";

/**
 * The files of a new Tauri project, by path relative to the project folder: a Rust package that is
 * both the desktop binary (`main.rs`) and the library a phone loads (`lib.rs`, the app's `run`),
 * its build script, and a `.gitignore` for Cargo's output and the generated Android and Xcode
 * projects. `lib.rs` opens the window `tauri.conf.json` describes with the plugins of
 * `src/plugins.rs`; `tvs` writes both from tvs.config.ts, so app authors write no Rust. The desktop
 * and the mobile projects are made from this same template.
 */
export function tauriScaffold(config: TvsConfig): Record<string, string> {
  const crate = crateName(config);
  const lib = libName(config);
  return {
    "src-tauri/Cargo.toml": `[package]
name = ${JSON.stringify(crate)}
# The app's version is the one of tvs.config.ts, written into tauri.conf.json.
version = ${JSON.stringify(config.version)}
edition = "2021"
publish = false

[lib]
# The app as a library: phones load it, and the desktop binary (src/main.rs) calls it.
name = ${JSON.stringify(lib)}
crate-type = ["staticlib", "cdylib", "rlib"]

[build-dependencies]
tauri-build = { version = "2", features = [] }

[dependencies]
tauri = { version = "2", features = [] }
# tauri::generate_context! reads the plugins' settings of tauri.conf.json with it.
serde_json = "1"
${CARGO_PLUGINS_BEGIN}
${CARGO_PLUGINS_END}
`,
    "src-tauri/build.rs": `fn main() {
    tauri_build::build()
}
`,
    "src-tauri/src/lib.rs": `// The app: the web build in the window of tauri.conf.json, with the plugins of src/plugins.rs.
// tvs writes both from tvs.config.ts.
mod plugins;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    plugins::add(tauri::Builder::default())
        .run(plugins::context(tauri::generate_context!()))
        .expect("the app could not start");
}
`,
    "src-tauri/src/main.rs": `// The desktop app's binary: the app of lib.rs.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    ${lib}::run();
}
`,
    "src-tauri/.gitignore": `# Cargo's output, the schemas the Tauri build writes, and the Android and Xcode projects tvs
# makes with the Tauri CLI on the first mobile build.
/target/
/gen/
`,
  };
}

/** A Rust plugin crate `tvs` can wire into the app's Tauri project. */
export interface TauriPluginCrate {
  /** The crate's name in `Cargo.toml`. */
  crate: string;
  /** The npm package that ships it. */
  pkg: string;
  /** Its folder in that package. */
  dir: string;
  /** The permission set the app's capability grants; none for a plugin without commands. */
  permission?: string;
  /** Only on phones (`#[cfg(mobile)]`). */
  mobileOnly?: boolean;
  /** It also wraps the app's context (`<crate>::context`): the hot-update plugin serves the app's assets. */
  wrapsContext?: boolean;
}

/** The plugins of `@vie-stack/native`, by name. */
export const NATIVE_PLUGINS: Record<NativePluginName, TauriPluginCrate> = {
  photos: {
    crate: "tauri-plugin-tvs-photos",
    pkg: "@vie-stack/native",
    dir: "tauri/photos",
    permission: "tvs-photos:default",
  },
  share: {
    crate: "tauri-plugin-tvs-share",
    pkg: "@vie-stack/native",
    dir: "tauri/share",
    permission: "tvs-share:default",
  },
  pick: { crate: "tauri-plugin-tvs-pick", pkg: "@vie-stack/native", dir: "tauri/pick", permission: "tvs-pick:default" },
  open: { crate: "tauri-plugin-tvs-open", pkg: "@vie-stack/native", dir: "tauri/open", permission: "tvs-open:default" },
  notifications: {
    crate: "tauri-plugin-tvs-notifications",
    pkg: "@vie-stack/native",
    dir: "tauri/notifications",
    permission: "tvs-notifications:default",
  },
};

/**
 * One copy of a desktop app at a time (`desktop.singleInstance`, on by default): a second launch
 * focuses the window already open, over Tauri's single-instance plugin. Registered first.
 */
export const DESKTOP_SINGLE_INSTANCE: TauriPluginCrate = {
  crate: "tauri-plugin-tvs-single-instance",
  pkg: "@vie-stack/cli",
  dir: "tauri/single-instance",
};

/**
 * The mobile shell of `@vie-stack/cli`, in every phone app: safe areas, the status bar in the app's
 * theme color, the orientation, and Android's Back button sent to the page as a key.
 */
export const MOBILE_SHELL: TauriPluginCrate = {
  crate: "tauri-plugin-tvs-mobile",
  pkg: "@vie-stack/cli",
  dir: "tauri/mobile",
  permission: "tvs-mobile:default",
  mobileOnly: true,
};

/**
 * The native piece of `@js-stack/hot-update/tauri`, in the app when tvs.config.ts has `hotUpdate`:
 * it serves the verified bundle from the app's data folder and rolls back one that does not start.
 */
export const HOT_UPDATE_PLUGIN: TauriPluginCrate = {
  crate: "tauri-plugin-hot-update",
  pkg: "@js-stack/hot-update",
  dir: "tauri",
  permission: "hot-update:default",
  wrapsContext: true,
};

/** The `hotUpdate` settings of the config, or `undefined` when hot updates are off. */
export function hotUpdateConfig(config: TvsConfig): HotUpdateConfig | undefined {
  const h = config.hotUpdate;
  if (!h) return undefined;
  return h === true ? {} : h;
}

/** The hot-update plugin's settings in `tauri.conf.json` (`plugins["hot-update"]`), or `undefined` without it. */
export function hotUpdatePluginConfig(config: TvsConfig): Record<string, unknown> | undefined {
  const h = hotUpdateConfig(config);
  if (!h) return undefined;
  return { readyTimeout: h.readyTimeout ?? 15000, maxStarts: h.maxStarts ?? 2 };
}

/** The folder of `@vie-stack/cli` itself (it holds `tauri/mobile`). */
export function cliPackageDir(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const file = join(dir, "package.json");
    if (existsSync(file) && JSON.parse(readFileSync(file, "utf8")).name === "@vie-stack/cli") return dir;
    const up = dirname(dir);
    if (up === dir) throw new TvsError("BAD_CONFIG", "The folder of @vie-stack/cli was not found.");
    dir = up;
  }
}

/**
 * The folder of a package the app depends on, as `node_modules/<pkg>` in the app's folder or one
 * above it (not resolved through links, so the path stays the same on every machine).
 */
export function findPackageDir(root: string, pkg: string): string | undefined {
  let dir = root;
  for (;;) {
    const candidate = join(dir, "node_modules", ...pkg.split("/"));
    if (existsSync(join(candidate, "package.json"))) return candidate;
    const up = dirname(dir);
    if (up === dir) return undefined;
    dir = up;
  }
}

function crateDir(root: string, plugin: TauriPluginCrate): string {
  const pkg = findPackageDir(root, plugin.pkg) ?? (plugin.pkg === "@vie-stack/cli" ? cliPackageDir() : undefined);
  if (!pkg) {
    throw new TvsError(
      "BAD_CONFIG",
      `The plugin ${plugin.crate} comes from ${plugin.pkg}, which is not installed: add it to the app's dependencies ` +
        `(pnpm add ${plugin.pkg}), or remove the plugin from plugins in tvs.config.ts.`,
    );
  }
  return join(pkg, plugin.dir);
}

/**
 * The plugin crates of an app's Tauri project: the shell on phones, the single-instance lock on
 * desktops (unless `desktop.singleInstance` is `false`), those of `plugins`, and the hot-update
 * plugin with `hotUpdate`.
 */
export function projectPlugins(config: TvsConfig, mobile: boolean): TauriPluginCrate[] {
  const list = (config.plugins ?? []).map((name) => NATIVE_PLUGINS[name]);
  if (hotUpdateConfig(config)) list.push(HOT_UPDATE_PLUGIN);
  if (mobile) return [MOBILE_SHELL, ...list];
  return config.desktop?.singleInstance === false ? list : [DESKTOP_SINGLE_INSTANCE, ...list];
}

/**
 * The text of `src/plugins.rs`: `add` adds each plugin to the Tauri builder, and `context` gives
 * the app's context to the plugins that serve its assets (hot-update), or returns it as it is.
 */
export function pluginsRs(plugins: TauriPluginCrate[]): string {
  const lines = plugins.map((p) => {
    const call = `.plugin(${p.crate.replace(/-/g, "_")}::init())`;
    return p.mobileOnly ? `    #[cfg(mobile)]\n    let builder = builder${call};` : `    let builder = builder${call};`;
  });
  const wraps = plugins
    .filter((p) => p.wrapsContext)
    .map((p) => `    let context = ${p.crate.replace(/-/g, "_")}::context(context);`);
  return `// Written by tvs from tvs.config.ts (plugins, hotUpdate) on every build and run: do not edit.
#[allow(clippy::let_and_return)]
pub fn add<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
${lines.join("\n")}${lines.length ? "\n" : ""}    builder
}

#[allow(dead_code, clippy::let_and_return)]
pub fn context<R: tauri::Runtime>(context: tauri::Context<R>) -> tauri::Context<R> {
${wraps.join("\n")}${wraps.length ? "\n" : ""}    context
}
`;
}

/** The call in the template's `lib.rs` that runs the app, before and after it passes through `plugins::context`. */
const RUN_PLAIN = ".run(tauri::generate_context!())";
const RUN_WRAPPED = ".run(plugins::context(tauri::generate_context!()))";

/**
 * `lib.rs` with the app's context passed through `plugins::context` (a project of an older
 * template runs `tauri::generate_context!()` directly), or `undefined` when it cannot be changed
 * safely (the app wrote its own).
 */
export function libRsWithContext(text: string): string | undefined {
  if (text.includes("plugins::context(")) return text;
  const at = text.indexOf(RUN_PLAIN);
  if (at < 0 || text.indexOf(RUN_PLAIN, at + 1) >= 0) return undefined;
  return text.slice(0, at) + RUN_WRAPPED + text.slice(at + RUN_PLAIN.length);
}

/** `Cargo.toml` with the plugin lines between {@link CARGO_PLUGINS_BEGIN} and {@link CARGO_PLUGINS_END}. */
export function cargoWithPlugins(cargo: string, srcTauri: string, deps: { crate: string; dir: string }[]): string {
  const lines = deps.map((d) => {
    const path = relative(srcTauri, d.dir).split(sep).join("/");
    return `${d.crate} = { path = ${JSON.stringify(path)} }`;
  });
  const block = [CARGO_PLUGINS_BEGIN, ...lines, CARGO_PLUGINS_END].join("\n");
  const eol = cargo.includes("\r\n") ? "\r\n" : "\n";
  const text = cargo.replace(/\r\n/g, "\n");
  const begin = text.indexOf(CARGO_PLUGINS_BEGIN);
  const end = text.indexOf(CARGO_PLUGINS_END);
  let out: string;
  if (begin >= 0 && end > begin) {
    out = text.slice(0, begin) + block + text.slice(end + CARGO_PLUGINS_END.length);
  } else {
    // A project of an older template: the block goes after the tauri dependency.
    const m = /^tauri\s*=.*$/m.exec(text);
    if (!m) throw new TvsError("BAD_CONFIG", "Cargo.toml has no tauri dependency to add the plugins after.");
    const at = m.index + m[0].length;
    out = text.slice(0, at) + "\n" + block + text.slice(at);
  }
  return out.replace(/\n/g, eol);
}

/** The capability `tvs` writes for the plugins (`capabilities/tvs.json`), or `undefined` with none. */
export function pluginCapability(plugins: TauriPluginCrate[]): Record<string, unknown> | undefined {
  if (!plugins.some((p) => p.permission)) return undefined;
  return {
    identifier: "tvs-plugins",
    description: "Written by tvs from tvs.config.ts (plugins) on every build and run: do not edit.",
    windows: ["*"],
    permissions: plugins.filter((p) => p.permission).map((p) => p.permission),
  };
}

function writeIfChanged(file: string, text: string): void {
  if (existsSync(file) && readFileSync(file, "utf8") === text) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/**
 * Wires the plugins into the Tauri project in `srcTauri`: their lines in `Cargo.toml`,
 * `src/plugins.rs` and `capabilities/tvs.json`. A project of the first desktop template (a
 * `main.rs` and no `lib.rs`) is left as it is when it needs no plugin.
 */
export function writeTauriPlugins(root: string, srcTauri: string, plugins: TauriPluginCrate[]): void {
  if (!existsSync(join(srcTauri, "src", "lib.rs"))) {
    // The single-instance lock is on by default: a project of the first template goes on without it.
    if (!plugins.some((p) => p !== DESKTOP_SINGLE_INSTANCE)) return;
    throw new TvsError(
      "BAD_CONFIG",
      `The Tauri project in ${dirname(srcTauri)} has no src/lib.rs, so it cannot take plugins: write the current ` +
        "template with tvs init desktop --force (or tvs init mobile --force), which keeps tauri.conf.json in step.",
    );
  }
  if (plugins.some((p) => p.wrapsContext)) {
    const libFile = join(srcTauri, "src", "lib.rs");
    const lib = readFileSync(libFile, "utf8");
    const wrapped = libRsWithContext(lib);
    if (wrapped === undefined) {
      throw new TvsError(
        "BAD_CONFIG",
        `hotUpdate needs the app's context to pass through plugins::context: in ${libFile}, run the app with ` +
          `${RUN_WRAPPED} (tvs writes it in a project of the template).`,
      );
    }
    writeIfChanged(libFile, wrapped);
  }
  const cargoFile = join(srcTauri, "Cargo.toml");
  const deps = plugins.map((p) => ({ crate: p.crate, dir: crateDir(root, p) }));
  writeIfChanged(cargoFile, cargoWithPlugins(readFileSync(cargoFile, "utf8"), srcTauri, deps));
  writeIfChanged(join(srcTauri, "src", "plugins.rs"), pluginsRs(plugins));
  const capability = pluginCapability(plugins);
  const capFile = join(srcTauri, "capabilities", "tvs.json");
  if (capability) writeIfChanged(capFile, JSON.stringify(capability, null, 2) + "\n");
  else rmSync(capFile, { force: true });
}

/** Writes the files of {@link tauriScaffold} into `dir`, keeping those that exist unless `force`. */
export function writeScaffold(dir: string, config: TvsConfig, force: boolean): string[] {
  const written: string[] = [];
  for (const [rel, text] of Object.entries(tauriScaffold(config))) {
    const file = join(dir, rel);
    if (existsSync(file) && !force) continue;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    written.push(file);
  }
  return written;
}

/** The Tauri project's `src-tauri/` folder in `project`, checked: it must hold `Cargo.toml`. */
export function checkSrcTauri(project: string, init: string, option: string): string {
  const dir = join(project, "src-tauri");
  if (!existsSync(join(dir, "Cargo.toml"))) {
    throw new TvsError(
      "BAD_CONFIG",
      `There is no Tauri project in ${project} (src-tauri/Cargo.toml). Run tvs init ${init} to write one, ` +
        `or set ${option} to its folder.`,
    );
  }
  return dir;
}

/** rustc, the Rust compiler. */
export const RUSTC_TOOL: ToolSpec = {
  name: "rustc",
  role: "compile the app's Rust shell",
  env: "RUSTC",
  homePaths: [".cargo/bin/rustc"],
  hint: "Install Rust with rustup, the Rust toolchain installer (on Windows, its MSVC toolchain), then open a new terminal.",
};

/** cargo, Rust's build tool, which the Tauri CLI runs. */
export const CARGO_TOOL: ToolSpec = {
  name: "cargo",
  role: "build the app (the Tauri CLI runs it)",
  env: "CARGO",
  homePaths: [".cargo/bin/cargo"],
  hint: RUSTC_TOOL.hint,
};

/**
 * The Tauri 2 CLI: the app's own (`node_modules/.bin/tauri` from `@tauri-apps/cli` in its
 * devDependencies), else a `tauri` on the `PATH`.
 */
export function tauriTool(root: string): ToolSpec {
  return {
    name: "tauri",
    role: "the Tauri 2 CLI (@tauri-apps/cli)",
    hint: "Add the Tauri CLI to the app: pnpm add -D @tauri-apps/cli@^2",
    find: (host) => {
      const file = join(root, "node_modules", ".bin", host.os === "win32" ? "tauri.cmd" : "tauri");
      return host.runner.exists(file) ? file : host.runner.which("tauri", host.env);
    },
  };
}

/**
 * Makes the icons of the project with `tauri icon` when `icons/icon.png` is missing: from the
 * config's `icon`, or a placeholder. `phone`: keep the Android and iOS icons it also writes.
 */
export async function makeIcons(
  ctx: PlatformContext,
  tauri: string,
  srcTauri: string,
  env: NodeJS.ProcessEnv,
  label: string,
  phone: boolean,
): Promise<void> {
  const icons = join(srcTauri, "icons");
  const phoneIcons = existsSync(join(icons, "android")) && existsSync(join(icons, "ios"));
  if (existsSync(join(icons, "icon.png")) && (!phone || phoneIcons)) return;
  let source = ctx.app.icon;
  if (source && !existsSync(source)) throw new TvsError("BAD_CONFIG", `The icon ${source} does not exist.`);
  if (!source) {
    ctx.log(`No icon in the config: ${label} gets a plain placeholder icon (set icon to a square PNG).`);
    source = join(ctx.app.outDir, "app-icon.png");
    mkdirSync(dirname(source), { recursive: true });
    writeFileSync(source, placeholderPng(1024));
  }
  await runTool({ ...ctx, env }, tauri, ["icon", source, "--output", icons], { label: "tauri icon", cwd: srcTauri });
  // tauri icon writes the phone icons too; a desktop app has no use for them.
  if (!phone) for (const p of ["android", "ios"]) rmSync(join(icons, p), { recursive: true, force: true });
}
