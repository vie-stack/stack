// The tvs CLI and its parts, for Node only (the `tvs` binary, a build script):
// import { main, loadConfig, PLATFORMS } from "@vie-stack/cli/node".
export { main, PLATFORMS, USAGE } from "./node/cli";
export type { MainOptions } from "./node/cli";
export {
  buildWeb,
  configTemplate,
  doctor,
  formatDevices,
  formatDoctor,
  initConfig,
  randomPackageId,
} from "./node/commands";
export type { DoctorReport, DoctorTool, InitOptions } from "./node/commands";
export {
  CARGO_PLUGINS_BEGIN,
  CARGO_PLUGINS_END,
  cargoWithPlugins,
  findPackageDir,
  HOT_UPDATE_PLUGIN,
  hotUpdateConfig,
  hotUpdatePluginConfig,
  libName,
  libRsWithContext,
  MOBILE_SHELL,
  NATIVE_PLUGINS,
  pluginCapability,
  pluginsRs,
  projectPlugins,
  tauriScaffold,
  writeTauriPlugins,
} from "./node/tauri";
export type { TauriPluginCrate } from "./node/tauri";
export {
  ADB_TOOL,
  ANDROID_NDK_TOOL,
  ANDROID_SDK_TOOL,
  ANDROID_SIGNING_ENV,
  ANDROID_TARGETS,
  androidPlatform,
  androidSdkDir,
  androidSigning,
  APKSIGNER_TOOL,
  EMULATOR_TOOL,
  initMobile,
  IOS_TARGETS,
  IOS_XCODEBUILD_TOOL,
  iosInfoPlist,
  iosPlatform,
  JAVA_TOOL,
  MOBILE_DEV_COMMAND,
  MOBILE_DEV_URL,
  MOBILE_PROJECT,
  MOBILE_RUST_TARGETS,
  mobileIdentifier,
  mobilePlatform,
  mobileProjectDir,
  mobileSrcTauri,
  mobileTauriConfig,
  mobileTools,
  parseAdbDevices,
  parseIosSimulators,
  rustTargetsTool,
  SIMCTL_TOOL,
  writeMobileProject,
  XCODEGEN_TOOL,
  ZIPALIGN_TOOL,
} from "./node/mobile";
export {
  CARGO_TOOL,
  crateName,
  DEFAULT_DESKTOP_BUNDLES,
  DESKTOP_BUNDLES,
  DESKTOP_DEV_COMMAND,
  DESKTOP_DEV_URL,
  DESKTOP_OS,
  DESKTOP_PROJECT,
  desktopBundles,
  desktopPlatform,
  desktopProjectDir,
  desktopScaffold,
  desktopTools,
  hostDesktop,
  initDesktop,
  linuxPlatform,
  macPlatform,
  mergeJson,
  MSVC_TOOL,
  RUSTC_TOOL,
  srcTauriDir,
  tauriConfig,
  tauriTool,
  WEBKITGTK_TOOL,
  WEBVIEW2_TOOL,
  windowsPlatform,
  writeTauriConfig,
  XCODE_CLT_TOOL,
} from "./node/desktop";
export { hotUpdateOutDir, releaseHotUpdate } from "./node/release";
export type { HotUpdateReleaseOptions, HotUpdateReleaseResult } from "./node/release";
export { TvsError, isTvsError } from "./node/errors";
export type { TvsErrorCode } from "./node/errors";
export { listFiles, placeholderPng, stageApp } from "./node/files";
export { ar, ipkName, packIpk, tar } from "./node/ipk";
export type { IpkInfo, TarEntry } from "./node/ipk";
export { CONFIG_FILES, findConfig, loadConfig, resolveConfig } from "./node/load-config";
export type { ResolvedConfig } from "./node/load-config";
export type { BuildOptions, Device, DeviceOptions, Platform, PlatformContext } from "./node/platform";
export { createRunner, findTool, requireTool, runTool, tail } from "./node/runner";
export type { Host, RunOptions, RunResult, ToolRunner, ToolSpec } from "./node/runner";
export {
  parseSdbDevices,
  SDB_PORT,
  SDB_TOOL,
  TIZEN_TOOL,
  tizenAppId,
  tizenAppName,
  tizenConfigXml,
  tizenPlatform,
  activeProfile,
  tizenProfile,
  wgtPath,
} from "./node/tizen";
export {
  NS_ENV,
  nsTool,
  parseSimctlDevices,
  PNPM_TOOL,
  TVOS_PROJECT,
  tvosPlatform,
  tvosProject,
  tvosProjectDir,
  XCODEBUILD_TOOL,
  XCRUN_TOOL,
} from "./node/tvos";
export { ARES_TOOLS, ipkPath, parseAresDevices, webosAppId, webosAppInfo, webosPlatform } from "./node/webos";
