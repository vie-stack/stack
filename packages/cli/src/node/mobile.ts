import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, delimiter, dirname, join, relative, resolve, sep } from "node:path";
import type { MobilePlatformName, TvsConfig } from "../config";
import { TvsError } from "./errors";
import type { ResolvedConfig } from "./load-config";
import type { BuildOptions, Device, DeviceOptions, Platform, PlatformContext } from "./platform";
import { type Host, type ToolSpec, findTool, requireTool, runTool } from "./runner";
import {
  CARGO_TOOL,
  checkSrcTauri,
  crateName,
  hotUpdatePluginConfig,
  libName,
  makeIcons,
  mergeJson,
  projectPlugins,
  RUSTC_TOOL,
  tauriTool,
  writeScaffold,
  writeTauriPlugins,
} from "./tauri";
import { parseSimctlDevices } from "./tvos";

/** The default folder of the phone apps' Tauri project, beside `src/`. */
export const MOBILE_PROJECT = "mobile";

/** The dev server `tvs run` starts for a phone app when the config names none. */
export const MOBILE_DEV_URL = "http://localhost:1420";

/** The command that serves the web app for `tvs run android|ios` when the config names none. */
export const MOBILE_DEV_COMMAND = "vite --port 1420 --strictPort --host";

/** The Rust targets each mobile platform builds for (`rustup target add` names). */
export const MOBILE_RUST_TARGETS: Record<MobilePlatformName, string[]> = {
  android: ["aarch64-linux-android", "armv7-linux-androideabi", "i686-linux-android", "x86_64-linux-android"],
  ios: ["aarch64-apple-ios", "aarch64-apple-ios-sim", "x86_64-apple-ios"],
};

/** The Android ABIs `tauri android build --target` takes. */
export const ANDROID_TARGETS = ["aarch64", "armv7", "i686", "x86_64"];

/** The iOS targets `tauri ios build --target` takes (`aarch64-sim` and `x86_64` are simulators). */
export const IOS_TARGETS = ["aarch64", "aarch64-sim", "x86_64"];

/** The env variables that hold the Android release signing passwords (never the config, never a command line). */
export const ANDROID_SIGNING_ENV = {
  keystore: "TVS_ANDROID_KEYSTORE",
  alias: "TVS_ANDROID_KEY_ALIAS",
  storePassword: "TVS_ANDROID_KEYSTORE_PASSWORD",
  keyPassword: "TVS_ANDROID_KEY_PASSWORD",
};

const TITLE: Record<MobilePlatformName, string> = { android: "Android", ios: "iOS" };

const ICONS = ["icons/32x32.png", "icons/128x128.png", "icons/128x128@2x.png", "icons/icon.icns", "icons/icon.ico"];

/** The Tauri project of the phone apps: `mobile.project` (default `mobile`) in the config's folder. */
export function mobileProjectDir(app: ResolvedConfig): string {
  return resolve(app.root, app.config.mobile?.project ?? MOBILE_PROJECT);
}

/** The Tauri project's `src-tauri/` folder of the phone apps, checked. */
export function mobileSrcTauri(app: ResolvedConfig): string {
  return checkSrcTauri(mobileProjectDir(app), "mobile", "mobile.project");
}

/** The app identifier of the phone apps: `mobile.identifier`, else `id`. */
export function mobileIdentifier(config: TvsConfig): string {
  return config.mobile?.identifier ?? config.id;
}

/**
 * The contents of the mobile project's `src-tauri/tauri.conf.json`: name, version, identifier, the
 * window (opening `web.entry`), the built web app as the frontend, the dev server, the icons, the
 * Android and iOS settings, and the settings of the mobile shell (`plugins.tvs-mobile`: theme color,
 * orientation) and, with `hotUpdate`, of the hot-update plugin (`plugins["hot-update"]`), with
 * `mobile.tauri` merged over them. `tvs` writes it on every mobile build and
 * run, so tvs.config.ts stays the one place to change.
 */
export function mobileTauriConfig(app: ResolvedConfig): Record<string, unknown> {
  const { config } = app;
  const mobile = config.mobile ?? {};
  const srcTauri = join(mobileProjectDir(app), "src-tauri");
  const frontendDist = relative(srcTauri, app.webDir).split(sep).join("/") || ".";
  const android: Record<string, unknown> = { minSdkVersion: config.android?.minSdk ?? 24 };
  if (config.android?.versionCode !== undefined) android.versionCode = config.android.versionCode;
  const ios: Record<string, unknown> = { minimumSystemVersion: config.ios?.minimumSystemVersion ?? "15.0" };
  if (config.ios?.developmentTeam) ios.developmentTeam = config.ios.developmentTeam;
  const bundle: Record<string, unknown> = { active: true, targets: "all", icon: ICONS, android, iOS: ios };
  if (config.description) bundle.shortDescription = config.description;
  if (config.vendor) bundle.publisher = config.vendor;
  const shell: Record<string, unknown> = { orientation: mobile.orientation ?? "any" };
  const hot = hotUpdatePluginConfig(config);
  if (mobile.themeColor) shell.themeColor = mobile.themeColor;
  const generated = {
    productName: config.name,
    version: config.version,
    identifier: mobileIdentifier(config),
    build: { frontendDist, devUrl: mobile.devUrl ?? MOBILE_DEV_URL },
    app: { windows: [{ title: config.name, url: config.web?.entry ?? "index.html" }] },
    bundle,
    plugins: { "tvs-mobile": shell, ...(hot ? { "hot-update": hot } : {}) },
  };
  return mobile.tauri ? mergeJson(generated, mobile.tauri) : generated;
}

function plistValue(value: unknown, indent: string): string {
  if (Array.isArray(value))
    return `${indent}<array>\n${value.map((v) => plistValue(v, indent + "  ")).join("")}${indent}</array>\n`;
  if (typeof value === "boolean") return `${indent}<${value}/>\n`;
  const text = String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `${indent}<string>${text}</string>\n`;
}

/**
 * The keys `tvs` adds to the iOS app's `Info.plist` (`src-tauri/Info.ios.plist`, which Tauri merges):
 * the orientations, the photo library text when the app has the `photos` plugin, and the file
 * sharing of the files the app saves.
 */
export function iosInfoPlist(config: TvsConfig): string {
  const orientation = config.mobile?.orientation ?? "any";
  const portrait = ["UIInterfaceOrientationPortrait"];
  const landscape = ["UIInterfaceOrientationLandscapeLeft", "UIInterfaceOrientationLandscapeRight"];
  const phone =
    orientation === "portrait" ? portrait : orientation === "landscape" ? landscape : [...portrait, ...landscape];
  const pad =
    orientation === "portrait"
      ? [...portrait, "UIInterfaceOrientationPortraitUpsideDown"]
      : orientation === "landscape"
        ? landscape
        : [...portrait, "UIInterfaceOrientationPortraitUpsideDown", ...landscape];
  const keys: Record<string, unknown> = {
    UISupportedInterfaceOrientations: phone,
    "UISupportedInterfaceOrientations~ipad": pad,
  };
  if (config.plugins?.includes("photos")) {
    keys.NSPhotoLibraryAddUsageDescription =
      config.ios?.photoLibraryUsage ?? `${config.name} saves pictures and videos to your photo library.`;
  }
  const body = Object.entries(keys)
    .map(([k, v]) => `  <key>${k}</key>\n${plistValue(v, "  ")}`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- Written by tvs from tvs.config.ts on every iOS build and run: do not edit. -->
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${body}</dict>
</plist>
`;
}

function writeIfChanged(file: string, text: string): string {
  if (!existsSync(file) || readFileSync(file, "utf8") !== text) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return file;
}

/**
 * Writes what `tvs` generates in the mobile project: `tauri.conf.json`, `Info.ios.plist`, and the
 * plugins (`Cargo.toml`, `src/plugins.rs`, `capabilities/tvs.json`). Returns the files.
 */
export function writeMobileProject(app: ResolvedConfig): string[] {
  const srcTauri = join(mobileProjectDir(app), "src-tauri");
  const files = [
    writeIfChanged(join(srcTauri, "tauri.conf.json"), JSON.stringify(mobileTauriConfig(app), null, 2) + "\n"),
    writeIfChanged(join(srcTauri, "Info.ios.plist"), iosInfoPlist(app.config)),
  ];
  writeTauriPlugins(app.root, srcTauri, projectPlugins(app.config, true));
  return files;
}

/**
 * Writes a new Tauri project for the phone apps into `mobile.project` (default `mobile/`): the
 * template the desktop apps share, its `tauri.conf.json`, `Info.ios.plist` and plugins. Files that
 * exist are kept unless `force`. The Android Studio and Xcode projects (`src-tauri/gen/`) are made
 * by the Tauri CLI on the first build of each platform. Returns the files written.
 */
export function initMobile(app: ResolvedConfig, force = false): string[] {
  const written = writeScaffold(mobileProjectDir(app), app.config, force);
  return [...written, ...writeMobileProject(app)];
}

// --- Tools ---------------------------------------------------------------------------------------

const SDK_HINT =
  "Install the Android SDK (Android Studio's SDK Manager, or the command-line tools: sdkmanager " +
  '"platform-tools" "platforms;android-35" "build-tools;35.0.0"), then set ANDROID_HOME to its folder.';

/** The Android SDK's folder: `ANDROID_HOME`, `ANDROID_SDK_ROOT`, else where Android Studio puts it. */
export function androidSdkDir(host: Host): string | undefined {
  const fromEnv = host.env.ANDROID_HOME || host.env.ANDROID_SDK_ROOT;
  if (fromEnv) return fromEnv;
  const candidates = [
    join(host.home, "Library", "Android", "sdk"),
    join(host.home, "Android", "Sdk"),
    join(host.env.LOCALAPPDATA ?? join(host.home, "AppData", "Local"), "Android", "Sdk"),
  ];
  return candidates.find((dir) => host.runner.exists(join(dir, "platform-tools")));
}

function newestDir(parent: string): string | undefined {
  if (!existsSync(parent)) return undefined;
  const names = readdirSync(parent).filter((n) => /^\d+(\.\d+)*/.test(n));
  names.sort((a, b) => {
    const x = a.split(/[.-]/).map(Number);
    const y = b.split(/[.-]/).map(Number);
    for (let i = 0; i < Math.max(x.length, y.length); i++)
      if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
    return 0;
  });
  const last = names[names.length - 1];
  return last ? join(parent, last) : undefined;
}

/** The Android SDK (platform-tools, a platform, build-tools). */
export const ANDROID_SDK_TOOL: ToolSpec = {
  name: "android-sdk",
  role: "the Android SDK (ANDROID_HOME)",
  hint: SDK_HINT,
  find: androidSdkDir,
  async verify(path, host) {
    const missing: string[] = [];
    if (!host.runner.exists(join(path, "platform-tools"))) missing.push('"platform-tools"');
    if (!host.runner.exists(join(path, "platforms"))) missing.push('"platforms;android-35"');
    if (!host.runner.exists(join(path, "build-tools"))) missing.push('"build-tools;35.0.0"');
    return missing.length
      ? `the SDK in ${path} has no ${missing.join(", ")}: run sdkmanager ${missing.join(" ")} (Android Studio: SDK Manager).`
      : undefined;
  },
};

/** The Android NDK, which compiles the Rust library: `NDK_HOME`, else the newest in `<sdk>/ndk/`. */
export const ANDROID_NDK_TOOL: ToolSpec = {
  name: "android-ndk",
  role: "the Android NDK (NDK_HOME), which compiles the Rust library",
  hint: `Install the NDK: sdkmanager "ndk;27.2.12479018" (Android Studio: SDK Manager, SDK Tools, NDK), then set NDK_HOME to its folder.`,
  find: (host) => {
    const fromEnv = host.env.NDK_HOME || host.env.ANDROID_NDK_HOME || host.env.ANDROID_NDK_ROOT;
    if (fromEnv) return fromEnv;
    const sdk = androidSdkDir(host);
    return sdk ? newestDir(join(sdk, "ndk")) : undefined;
  },
  async verify(path, host) {
    return host.runner.exists(join(path, "source.properties"))
      ? undefined
      : `${path} is not an NDK (it has no source.properties): set NDK_HOME to the folder of one, such as <sdk>/ndk/27.2.12479018.`;
  },
};

const JDK_HINT = "Install a JDK 17 or later (Android Studio ships one: its jbr folder), then set JAVA_HOME to it.";

/** Where Android Studio keeps its JDK, by OS. */
function studioJdks(host: Host): string[] {
  if (host.os === "darwin") return ["/Applications/Android Studio.app/Contents/jbr/Contents/Home"];
  if (host.os === "win32") return ["C:\\Program Files\\Android\\Android Studio\\jbr"];
  return [join(host.home, "android-studio", "jbr"), "/opt/android-studio/jbr", "/snap/android-studio/current/jbr"];
}

/** java of a JDK 17 or later, which runs Gradle: `JAVA_HOME`, Android Studio's, else the `PATH`'s. */
export const JAVA_TOOL: ToolSpec = {
  name: "java",
  role: "the JDK 17+ that runs Gradle (JAVA_HOME)",
  hint: JDK_HINT,
  find: (host) => {
    const exe = host.os === "win32" ? "java.exe" : "java";
    const homes = [host.env.JAVA_HOME, ...studioJdks(host)].filter((h): h is string => !!h);
    for (const home of homes) {
      const file = join(home, "bin", exe);
      if (host.runner.exists(file)) return file;
    }
    return host.runner.which("java", host.env);
  },
  async verify(path, host) {
    const r = await host.runner.run(path, ["-version"], { env: host.env });
    const m = /version "(\d+)(?:\.(\d+))?/.exec(r.stdout + r.stderr);
    if (r.code !== 0 || !m) return `${path} does not run (no Java runtime). ${JDK_HINT}`;
    const major = m[1] === "1" ? Number(m[2]) : Number(m[1]);
    return major >= 17 ? undefined : `it is Java ${major}; Gradle needs 17 or later. ${JDK_HINT}`;
  },
};

/** rustup, with the Rust targets of a mobile platform installed. */
export function rustTargetsTool(platform: MobilePlatformName): ToolSpec {
  const targets = MOBILE_RUST_TARGETS[platform];
  const fix = `rustup target add ${targets.join(" ")}`;
  return {
    name: "rustup",
    role: `the Rust targets of ${TITLE[platform]} (${targets.join(", ")})`,
    env: "RUSTUP",
    homePaths: [".cargo/bin/rustup"],
    hint: `${RUSTC_TOOL.hint} Then: ${fix}`,
    async verify(path, host) {
      const r = await host.runner.run(path, ["target", "list", "--installed"], { env: host.env });
      const have = r.stdout.split(/\s+/);
      const missing = targets.filter((t) => !have.includes(t));
      return missing.length ? `the Rust targets ${missing.join(", ")} are missing: run ${fix}` : undefined;
    },
  };
}

function sdkTool(name: string, role: string, rel: (sdk: string) => string | undefined, optional = false): ToolSpec {
  return {
    name,
    role,
    hint: SDK_HINT,
    optional,
    find: (host) => {
      const sdk = androidSdkDir(host);
      const file = sdk ? rel(sdk) : undefined;
      const exe = host.os === "win32" ? [".exe", ".bat", ""] : [""];
      for (const e of exe) if (file && host.runner.exists(file + e)) return file + e;
      return sdk ? undefined : host.runner.which(name, host.env);
    },
  };
}

/** adb, which lists, installs on and talks to Android devices and emulators. */
export const ADB_TOOL = sdkTool("adb", "Android devices and emulators", (sdk) => join(sdk, "platform-tools", "adb"));

/** The Android emulator (optional: `tvs run android` on a phone needs none). */
export const EMULATOR_TOOL: ToolSpec = {
  ...sdkTool("emulator", "run Android virtual devices (optional)", (sdk) => join(sdk, "emulator", "emulator"), true),
  hint: 'Install the emulator and a system image: sdkmanager "emulator" "system-images;android-35;google_apis;arm64-v8a" (x86_64 on Intel), then avdmanager create avd.',
};

/** apksigner of the newest build-tools, which signs the release APK (optional: needed only to sign). */
export const APKSIGNER_TOOL = sdkTool(
  "apksigner",
  "sign the release APK (optional)",
  (sdk) => {
    const bt = newestDir(join(sdk, "build-tools"));
    return bt && join(bt, "apksigner");
  },
  true,
);

/** zipalign of the newest build-tools, which aligns the release APK before it is signed. */
export const ZIPALIGN_TOOL = sdkTool(
  "zipalign",
  "align the release APK before signing (optional)",
  (sdk) => {
    const bt = newestDir(join(sdk, "build-tools"));
    return bt && join(bt, "zipalign");
  },
  true,
);

const XCODE_HINT =
  "Install Xcode from the App Store, open it once, then: sudo xcode-select -s /Applications/Xcode.app && xcodebuild -runFirstLaunch.";

/** xcodebuild, which builds the iOS app (the Tauri CLI runs it); needs Xcode, not only its command-line tools. */
export const IOS_XCODEBUILD_TOOL: ToolSpec = {
  name: "xcodebuild",
  role: "build for iOS (Xcode)",
  hint: XCODE_HINT,
  // /usr/bin/xcodebuild exists with the Command Line Tools alone, and fails without Xcode.
  async verify(path, host) {
    const r = await host.runner.run(path, ["-version"], { env: host.env });
    return r.code === 0 ? undefined : `it needs Xcode, not only the Command Line Tools. ${XCODE_HINT}`;
  },
};

/** xcrun simctl, the iOS simulators. */
export const SIMCTL_TOOL: ToolSpec = {
  name: "xcrun",
  role: "iOS simulators and devices (xcrun simctl, devicectl)",
  hint: XCODE_HINT,
  async verify(path, host) {
    const r = await host.runner.run(path, ["simctl", "help"], { env: host.env });
    return r.code === 0 ? undefined : `xcrun has no simctl: it needs Xcode. ${XCODE_HINT}`;
  },
};

/** XcodeGen, which the Tauri CLI runs to make the Xcode project. */
export const XCODEGEN_TOOL: ToolSpec = {
  name: "xcodegen",
  role: "make the Xcode project (the Tauri CLI runs it)",
  hint: "Install XcodeGen: brew install xcodegen",
  find: (host) =>
    host.runner.which("xcodegen", host.env) ??
    ["/opt/homebrew/bin/xcodegen", "/usr/local/bin/xcodegen"].find((f) => host.runner.exists(f)),
};

/** The tools a mobile platform needs, for `tvs doctor` and before a build. */
export function mobileTools(platform: MobilePlatformName, root: string): ToolSpec[] {
  const common = [RUSTC_TOOL, CARGO_TOOL, rustTargetsTool(platform), tauriTool(root)];
  if (platform === "android")
    return [
      ...common,
      JAVA_TOOL,
      ANDROID_SDK_TOOL,
      ANDROID_NDK_TOOL,
      ADB_TOOL,
      EMULATOR_TOOL,
      APKSIGNER_TOOL,
      ZIPALIGN_TOOL,
    ];
  return [...common, IOS_XCODEBUILD_TOOL, SIMCTL_TOOL, XCODEGEN_TOOL];
}

// --- Devices -------------------------------------------------------------------------------------

/** Reads `adb devices -l`: the Android phones and running emulators. */
export function parseAdbDevices(text: string): Device[] {
  const out: Device[] = [];
  for (const line of text.split("\n")) {
    const m = /^(\S+)\s+(device|offline|unauthorized|recovery|bootloader|sideload|no permissions)\b(.*)$/.exec(
      line.trim(),
    );
    if (!m) continue;
    const model = /model:(\S+)/.exec(m[3])?.[1]?.replace(/_/g, " ");
    out.push({ id: m[1], name: model, state: m[2] });
  }
  return out;
}

/** The iOS simulators of `xcrun simctl list devices available --json`. */
export function parseIosSimulators(json: string): Device[] {
  return parseSimctlDevices(json, "iOS");
}

async function androidDevices(host: Host): Promise<Device[]> {
  const adb = findTool(ADB_TOOL, host);
  if (!adb) throw new TvsError("TOOL_MISSING", `adb was not found. ${SDK_HINT}`);
  const r = await host.runner.run(adb, ["devices", "-l"], { env: host.env });
  const list = parseAdbDevices(r.stdout);
  const emulator = findTool(EMULATOR_TOOL, host);
  if (emulator) {
    const avds = await host.runner.run(emulator, ["-list-avds"], { env: host.env });
    for (const name of avds.stdout.split("\n").map((l) => l.trim())) {
      if (name && !/^(INFO|WARNING|ERROR)\b/.test(name))
        list.push({ id: name, name: "virtual device", state: "not running" });
    }
  }
  return list;
}

async function iosDevices(host: Host): Promise<Device[]> {
  if (host.os !== "darwin") return [];
  const xcrun = requireTool(SIMCTL_TOOL, host);
  const r = await host.runner.run(xcrun, ["simctl", "list", "devices", "available", "--json"], { env: host.env });
  return parseIosSimulators(r.stdout);
}

// --- Build and run -------------------------------------------------------------------------------

function unavailable(platform: MobilePlatformName, host: Host): string | undefined {
  if (platform === "ios" && host.os !== "darwin")
    return "iOS apps build only on macOS with Xcode: run tvs build ios on a Mac (or a macOS CI runner).";
  return undefined;
}

/**
 * The environment the Tauri CLI runs with: cargo's folder and the app's `node_modules/.bin` first on
 * the `PATH`; on Android, `ANDROID_HOME`, `NDK_HOME` and `JAVA_HOME` set to what `tvs` found.
 */
function toolEnv(ctx: PlatformContext, platform: MobilePlatformName, cargo: string): NodeJS.ProcessEnv {
  const bin = join(ctx.app.root, "node_modules", ".bin");
  const env: NodeJS.ProcessEnv = {
    ...ctx.env,
    PATH: [dirname(cargo), bin, ctx.env.PATH ?? ""].join(delimiter),
    // Gradle and Xcode run the Tauri CLI again from the app's folder, which may hold other Tauri
    // projects (desktop/): these name the right one.
    TAURI_APP_PATH: join(mobileProjectDir(ctx.app), "src-tauri"),
    TAURI_FRONTEND_PATH: ctx.app.root,
  };
  if (platform === "android") {
    const sdk = requireTool(ANDROID_SDK_TOOL, ctx);
    const ndk = requireTool(ANDROID_NDK_TOOL, ctx);
    const java = requireTool(JAVA_TOOL, ctx);
    env.ANDROID_HOME = sdk;
    env.NDK_HOME = ndk;
    // java is <home>/bin/java; a java on the PATH may be a launcher (/usr/bin/java) with no home of its own.
    if (!env.JAVA_HOME && !java.startsWith("/usr/bin/")) env.JAVA_HOME = dirname(dirname(java));
  }
  return env;
}

function hint(output: string): string | undefined {
  if (/NDK_HOME|ndk/i.test(output) && /not set|not found|missing/i.test(output)) return ANDROID_NDK_TOOL.hint;
  if (/JAVA_HOME|Unsupported class file major version|requires Java 17/i.test(output)) return JDK_HINT;
  if (/ANDROID_HOME|SDK location not found/i.test(output)) return SDK_HINT;
  if (/target may not be installed|can't find crate for `core`/i.test(output))
    return "A Rust target is missing: run tvs doctor, it says which to add with rustup.";
  if (/xcodegen/i.test(output)) return XCODEGEN_TOOL.hint;
  if (/development team|DEVELOPMENT_TEAM|Signing for/i.test(output))
    return "Set ios.developmentTeam in tvs.config.ts (or APPLE_DEVELOPMENT_TEAM) to your Apple team id.";
  return "Check the mobile tools with tvs doctor.";
}

/** The stamp that says for which identifier and library `src-tauri/gen/<platform>` was made. */
function genStamp(app: ResolvedConfig): string {
  return `${mobileIdentifier(app.config)}\n${libName(app.config)}\n`;
}

/**
 * Gets a mobile build or run ready: checks the project and the tools, writes the generated files,
 * makes the icons (phone ones included) and, when `gen/<android|apple>` is missing or was made for
 * another identifier, runs `tauri android init` or `tauri ios init`.
 */
async function prepare(
  ctx: PlatformContext,
  platform: MobilePlatformName,
): Promise<{ tauri: string; srcTauri: string; env: NodeJS.ProcessEnv }> {
  const why = unavailable(platform, ctx);
  if (why) throw new TvsError("UNSUPPORTED", why);
  const srcTauri = mobileSrcTauri(ctx.app);
  requireTool(RUSTC_TOOL, ctx);
  const cargo = requireTool(CARGO_TOOL, ctx);
  const tauri = requireTool(tauriTool(ctx.app.root), ctx);
  if (platform === "ios") {
    requireTool(IOS_XCODEBUILD_TOOL, ctx);
    requireTool(XCODEGEN_TOOL, ctx);
  }
  const env = toolEnv(ctx, platform, cargo);
  writeMobileProject(ctx.app);
  await makeIcons(ctx, tauri, srcTauri, env, platform, true);
  const gen = join(srcTauri, "gen", platform === "android" ? "android" : "apple");
  const stamp = join(gen, ".tvs-stamp");
  if (!existsSync(stamp) || readFileSync(stamp, "utf8") !== genStamp(ctx.app)) {
    if (existsSync(gen))
      ctx.log(`The ${TITLE[platform]} project in ${gen} was made for another app id: making it again.`);
    rmSync(gen, { recursive: true, force: true });
    await runTool({ ...ctx, env }, tauri, [platform, "init", "--ci", "--skip-targets-install"], {
      label: `tauri ${platform} init`,
      cwd: srcTauri,
      stream: true,
      hint,
    });
    writeFileSync(stamp, genStamp(ctx.app));
  }
  return { tauri, srcTauri, env };
}

function checkWeb(app: ResolvedConfig): void {
  const entry = app.config.web?.entry ?? "index.html";
  if (!existsSync(join(app.webDir, entry))) {
    throw new TvsError(
      "NOT_BUILT",
      `There is no ${entry} in ${app.webDir}. Build the web app first (web.command), or set web.dir to its output.`,
    );
  }
}

/** Every file under `dir` whose name passes `test`, newest first. */
function findFiles(dir: string, test: (path: string) => boolean): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    if (!existsSync(d)) return;
    for (const name of readdirSync(d)) {
      const path = join(d, name);
      const st = statSync(path);
      if (test(path)) out.push(path);
      else if (st.isDirectory()) walk(path);
    }
  };
  walk(dir);
  return out.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
}

function checkTargets(list: string[] | undefined, known: string[], platform: MobilePlatformName): void {
  const bad = (list ?? []).filter((t) => !known.includes(t));
  if (bad.length)
    throw new TvsError(
      "BAD_ARGS",
      `--target ${bad.join(",")} is not a ${TITLE[platform]} target: use ${known.join(", ")}.`,
    );
}

/** The keystore, alias and passwords of the Android release signing, or `undefined` when none is set. */
export function androidSigning(
  app: ResolvedConfig,
  env: NodeJS.ProcessEnv,
): { keystore: string; alias: string; env: NodeJS.ProcessEnv } | undefined {
  const s = app.config.android?.signing ?? {};
  const keystore = s.keystore ? resolve(app.root, s.keystore) : env[ANDROID_SIGNING_ENV.keystore];
  const alias = s.alias ?? env[ANDROID_SIGNING_ENV.alias];
  if (!keystore && !alias) return undefined;
  const problems: string[] = [];
  if (!keystore) problems.push(`the keystore (android.signing.keystore or ${ANDROID_SIGNING_ENV.keystore})`);
  else if (!existsSync(keystore)) problems.push(`the keystore ${keystore}, which does not exist`);
  if (!alias) problems.push(`the key alias (android.signing.alias or ${ANDROID_SIGNING_ENV.alias})`);
  if (!env[ANDROID_SIGNING_ENV.storePassword])
    problems.push(`the keystore password in ${ANDROID_SIGNING_ENV.storePassword}`);
  if (problems.length)
    throw new TvsError(
      "BAD_CONFIG",
      `The Android release signing needs ${problems.join(", ")}. Passwords come only from the environment.`,
    );
  const keyPassword = env[ANDROID_SIGNING_ENV.keyPassword] ?? env[ANDROID_SIGNING_ENV.storePassword];
  return { keystore: keystore!, alias: alias!, env: { ...env, [ANDROID_SIGNING_ENV.keyPassword]: keyPassword } };
}

async function signAndroid(
  ctx: PlatformContext,
  env: NodeJS.ProcessEnv,
  files: { apk?: string; aab?: string },
  out: string,
  base: string,
): Promise<string[]> {
  const signing = androidSigning(ctx.app, env);
  const written: string[] = [];
  if (!signing) {
    ctx.log(
      "The release APK and AAB are unsigned: set android.signing (keystore, alias) and " +
        `${ANDROID_SIGNING_ENV.storePassword} to sign them for a store or a phone.`,
    );
    if (files.apk) written.push(copy(files.apk, join(out, `${base}-unsigned.apk`)));
    if (files.aab) written.push(copy(files.aab, join(out, `${base}-unsigned.aab`)));
    return written;
  }
  const signEnv = signing.env;
  const s = { ...ctx, env: signEnv };
  if (files.apk) {
    const zipalign = requireTool(ZIPALIGN_TOOL, ctx);
    const apksigner = requireTool(APKSIGNER_TOOL, ctx);
    const aligned = join(out, `${base}-aligned.apk`);
    const signed = join(out, `${base}.apk`);
    // 16 KB pages (Android 15): -P 16 aligns the native libraries for them.
    await runTool(s, zipalign, ["-P", "16", "-f", "4", files.apk, aligned], { label: "zipalign" });
    await runTool(
      s,
      apksigner,
      [
        "sign",
        "--ks",
        signing.keystore,
        "--ks-key-alias",
        signing.alias,
        "--ks-pass",
        `env:${ANDROID_SIGNING_ENV.storePassword}`,
        "--key-pass",
        `env:${ANDROID_SIGNING_ENV.keyPassword}`,
        "--out",
        signed,
        aligned,
      ],
      { label: "apksigner sign" },
    );
    rmSync(aligned, { force: true });
    written.push(signed);
  }
  if (files.aab) {
    const java = requireTool(JAVA_TOOL, ctx);
    const jarsigner = join(dirname(java), ctx.os === "win32" ? "jarsigner.exe" : "jarsigner");
    const signed = join(out, `${base}.aab`);
    await runTool(
      s,
      ctx.runner.exists(jarsigner) ? jarsigner : "jarsigner",
      [
        "-keystore",
        signing.keystore,
        "-storepass:env",
        ANDROID_SIGNING_ENV.storePassword,
        "-keypass:env",
        ANDROID_SIGNING_ENV.keyPassword,
        "-sigalg",
        "SHA256withRSA",
        "-digestalg",
        "SHA-256",
        "-signedjar",
        signed,
        files.aab,
        signing.alias,
      ],
      { label: "jarsigner" },
    );
    written.push(signed);
  }
  return written;
}

function copy(from: string, to: string): string {
  cpSync(from, to, { recursive: true, verbatimSymlinks: true });
  return to;
}

async function buildAndroid(ctx: PlatformContext, options: BuildOptions): Promise<string> {
  checkTargets(options.targets, ANDROID_TARGETS, "android");
  const { tauri, srcTauri, env } = await prepare(ctx, "android");
  checkWeb(ctx.app);
  const debug = !!options.debug;
  const kinds = debug ? ["apk"] : (ctx.app.config.android?.release ?? ["aab", "apk"]);
  const args = ["android", "build", ...kinds.map((k) => `--${k}`)];
  if (debug) args.push("--debug");
  if (options.targets?.length) args.push("--target", ...options.targets);
  args.push("--ci");
  await runTool({ ...ctx, env }, tauri, args, { label: "tauri android build", cwd: srcTauri, stream: true, hint });
  const outputs = join(srcTauri, "gen", "android", "app", "build", "outputs");
  const mode = debug ? "debug" : "release";
  const pick = (ext: string) =>
    findFiles(
      outputs,
      (p) => p.endsWith(ext) && p.toLowerCase().includes(mode) && !/split|[\\/]intermediates/.test(p),
    )[0];
  const out = join(ctx.app.outDir, "android");
  mkdirSync(out, { recursive: true });
  const base = `${crateName(ctx.app.config)}-${ctx.app.config.version}`;
  const apk = kinds.includes("apk") ? pick(".apk") : undefined;
  const aab = kinds.includes("aab") ? pick(".aab") : undefined;
  if ((kinds.includes("apk") && !apk) || (kinds.includes("aab") && !aab))
    throw new TvsError("TOOL_FAILED", `tauri android build made no ${kinds.join(" or ")} in ${outputs}.`);
  const written = debug
    ? [copy(apk!, join(out, `${base}-debug.apk`))]
    : await signAndroid(ctx, env, { apk, aab }, out, base);
  for (const f of written) ctx.log(`  ${basename(f)}`);
  return out;
}

async function buildIos(ctx: PlatformContext, options: BuildOptions): Promise<string> {
  checkTargets(options.targets, IOS_TARGETS, "ios");
  const simulator = !!options.simulator || (options.targets ?? []).some((t) => t !== "aarch64");
  const team = ctx.app.config.ios?.developmentTeam ?? ctx.env.APPLE_DEVELOPMENT_TEAM;
  if (!simulator && !team) {
    throw new TvsError(
      "BAD_CONFIG",
      "A device build of iOS is signed with an Apple development team: set ios.developmentTeam in tvs.config.ts " +
        "(or APPLE_DEVELOPMENT_TEAM) to your team id. tvs build ios --simulator needs none.",
    );
  }
  const { tauri, srcTauri, env } = await prepare(ctx, "ios");
  checkWeb(ctx.app);
  const args = ["ios", "build"];
  if (simulator) {
    args.push("--target", ...(options.targets?.length ? options.targets : ["aarch64-sim"]), "--no-sign");
    if (options.debug !== false) args.push("--debug");
  } else {
    if (options.debug) args.push("--debug");
    args.push(
      "--export-method",
      ctx.app.config.ios?.exportMethod ?? (options.debug ? "debugging" : "app-store-connect"),
    );
  }
  args.push("--ci");
  await runTool({ ...ctx, env }, tauri, args, { label: "tauri ios build", cwd: srcTauri, stream: true, hint });
  const build = join(srcTauri, "gen", "apple", "build");
  const out = join(ctx.app.outDir, "ios");
  mkdirSync(out, { recursive: true });
  if (simulator) {
    const app =
      findFiles(build, (p) => p.endsWith(".app") && /sim/i.test(p))[0] ??
      findFiles(build, (p) => p.endsWith(".app"))[0];
    if (!app) throw new TvsError("TOOL_FAILED", `tauri ios build made no simulator .app in ${build}.`);
    const dest = join(out, "simulator", basename(app));
    rmSync(dest, { recursive: true, force: true });
    mkdirSync(dirname(dest), { recursive: true });
    ctx.log(`  ${relative(out, copy(app, dest))}`);
    return out;
  }
  const ipa = findFiles(build, (p) => p.endsWith(".ipa"))[0];
  if (!ipa) throw new TvsError("TOOL_FAILED", `tauri ios build made no .ipa in ${build}.`);
  ctx.log(`  ${basename(copy(ipa, join(out, basename(ipa))))}`);
  return out;
}

/**
 * The device argument of `tauri android dev` / `tauri ios dev`: the name the Tauri CLI knows a
 * device by (an emulator's virtual device name, a phone's model, a simulator's name), or none when
 * one device is running and the Tauri CLI takes it by itself.
 */
async function pickDevice(
  ctx: PlatformContext,
  platform: MobilePlatformName,
  options: DeviceOptions,
): Promise<string | undefined> {
  const list = platform === "android" ? await androidDevices(ctx) : await iosDevices(ctx);
  if (platform === "ios") {
    if (options.device) {
      const d = list.find((x) => x.id === options.device || x.name === options.device);
      return d?.name?.replace(/ \(iOS [\d.]+\)$/, "") ?? options.device;
    }
    const booted = list.find((d) => d.state === "Booted") ?? list.find((d) => /iPhone/.test(d.name ?? ""));
    if (!booted)
      throw new TvsError(
        "NO_DEVICE",
        "There is no iOS simulator: add one in Xcode (Window, Devices and Simulators), or pass --device <name>.",
      );
    return booted.name?.replace(/ \(iOS [\d.]+\)$/, "");
  }
  const running = list.filter((d) => d.state === "device");
  const adb = requireTool(ADB_TOOL, ctx);
  // The Tauri CLI names a running emulator by its virtual device, a phone by its model.
  const nameOf = async (serial: string): Promise<string> => {
    const args = serial.startsWith("emulator-")
      ? ["-s", serial, "emu", "avd", "name"]
      : ["-s", serial, "shell", "getprop", "ro.product.model"];
    const r = await ctx.runner.run(adb, args, { env: ctx.env });
    return r.stdout.split("\n")[0].trim() || serial;
  };
  if (options.device) {
    const d = running.find((x) => x.id === options.device);
    return d ? nameOf(d.id) : options.device;
  }
  if (running.length > 1)
    throw new TvsError(
      "NO_DEVICE",
      `More than one Android device is connected (${running.map((d) => d.id).join(", ")}): pass --device <serial>.`,
    );
  if (running.length === 1) return undefined;
  const avd = list.find((d) => d.state === "not running");
  if (!avd)
    throw new TvsError(
      "NO_DEVICE",
      "No Android device is connected and there is no virtual device: plug in a phone with USB debugging on, or make an emulator (" +
        EMULATOR_TOOL.hint +
        ").",
    );
  return avd.id;
}

/** A mobile platform (`android` or `ios`): the app's web build in a Tauri 2 webview on a phone or tablet. */
export function mobilePlatform(platform: MobilePlatformName): Platform {
  return {
    name: platform,
    title: TITLE[platform],
    usesWebBuild: true,
    launchInstalls: true,
    tools: (_host, app) => mobileTools(platform, app ? app.root : resolve(".")),
    unavailable: (host) => unavailable(platform, host),
    notInAll: () => `phone apps are built on their own: tvs build ${platform}`,

    build(ctx, options) {
      return platform === "android" ? buildAndroid(ctx, options) : buildIos(ctx, options);
    },

    async install(ctx, options) {
      if (platform === "ios") {
        throw new TvsError(
          "UNSUPPORTED",
          "tvs run ios installs on a simulator or a phone as part of the run; a release goes out through the .ipa of tvs build ios.",
        );
      }
      const adb = requireTool(ADB_TOOL, ctx);
      const out = join(ctx.app.outDir, "android");
      const apk = findFiles(out, (p) => p.endsWith(".apk") && !p.endsWith("-unsigned.apk"))[0];
      if (!apk)
        throw new TvsError(
          "NOT_BUILT",
          `There is no signed APK in ${out}: run tvs build android --debug (or a signed release build) first.`,
        );
      const args = options.device ? ["-s", options.device, "install", "-r", apk] : ["install", "-r", apk];
      await runTool(ctx, adb, args, { label: "adb install" });
    },

    async launch(ctx, options) {
      const { tauri, srcTauri, env } = await prepare(ctx, platform);
      const mobile = ctx.app.config.mobile ?? {};
      const devCommand = mobile.devCommand ?? MOBILE_DEV_COMMAND;
      const before = devCommand === false ? "" : { script: devCommand, cwd: ctx.app.root, wait: false };
      const overlay = join(ctx.app.outDir, platform, "tauri.dev.json");
      mkdirSync(dirname(overlay), { recursive: true });
      writeFileSync(overlay, JSON.stringify({ build: { beforeDevCommand: before } }, null, 2) + "\n");
      const device = await pickDevice(ctx, platform, options);
      const args = [platform, "dev", "--config", overlay];
      if (device) args.push(device);
      await runTool({ ...ctx, env: { ...env, CI: "true" } }, tauri, args, {
        label: `tauri ${platform} dev`,
        cwd: srcTauri,
        stream: true,
        hint,
      });
    },

    devices(host) {
      return platform === "android" ? androidDevices(host) : iosDevices(host);
    },
  };
}

/** Android phones and tablets: a debug APK, or a release AAB and APK, built on any OS. */
export const androidPlatform = mobilePlatform("android");
/** iPhone and iPad: a simulator app, or a signed `.ipa` for a device, built on a Mac with Xcode. */
export const iosPlatform = mobilePlatform("ios");
