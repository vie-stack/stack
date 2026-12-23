/**
 * A platform `tvs` knows: Samsung Tizen, LG webOS, Apple TV, the desktop apps of macOS, Windows and
 * Linux, and the phone and tablet apps of Android and iOS.
 */
export type PlatformName = "tizen" | "webos" | "tvos" | DesktopPlatformName | MobilePlatformName;

/** A mobile platform: an app for Android or iOS phones and tablets, built with Tauri 2. */
export type MobilePlatformName = "android" | "ios";

/**
 * A native plugin of `@vie-stack/native` that the desktop and mobile apps include: `photos` (save an
 * image or a video to the photo library), `share` (the system share sheet), `pick` (pick files,
 * photos or videos), `open` (a web address in the system's browser). A plugin that is not listed is not
 * built into the app.
 */
export type NativePluginName = "photos" | "share" | "pick" | "open" | "notifications";

/** A desktop platform: an app for macOS, Windows or Linux, built with Tauri 2 on that same OS. */
export type DesktopPlatformName = "mac" | "windows" | "linux";

/**
 * A desktop package Tauri makes. Each one is made only on its own OS: `app` and `dmg` on macOS,
 * `msi` and `nsis` (a setup `.exe`) on Windows, `appimage`, `deb` and `rpm` on Linux.
 */
export type DesktopBundle = "app" | "dmg" | "msi" | "nsis" | "appimage" | "deb" | "rpm";

/** How the app's web part is built before it is packaged. */
export interface WebConfig {
  /**
   * The command that builds the web app, run in a shell in the config's folder with the project's
   * `node_modules/.bin` on the `PATH`. Default `"vite build"`. `false` skips the build: `dir` must
   * already hold the built app.
   */
  command?: string | false;
  /** The folder the build writes, relative to the config's folder. Default `"dist"`. */
  dir?: string;
  /** The page the TV opens, relative to `dir`. Default `"index.html"`. */
  entry?: string;
}

/** Settings for Samsung Tizen TVs (a `.wgt` signed by the Tizen CLI). */
export interface TizenConfig {
  /** The Tizen package id: 10 letters or digits, unique on the TV. `tvs init` makes one. */
  packageId: string;
  /**
   * The app's name in its Tizen application id (`<packageId>.<appName>`): letters and digits.
   * Default: `name` without the other characters.
   */
  appName?: string;
  /** The widget id in config.xml (an IRI). Default `"http://" + id`. */
  widgetId?: string;
  /**
   * The Tizen Studio certificate profile that signs the package (author and distributor
   * certificates; their passwords stay in the profile). Default: `TVS_TIZEN_PROFILE`, else the
   * profile marked active in the Tizen CLI's `profiles.xml`.
   */
  profile?: string;
  /** Privileges beyond `http://tizen.org/privilege/internet`, as full URIs. */
  privileges?: string[];
  /** Origins the app may reach (`<access origin>`). Default `["*"]`. */
  access?: string[];
  /** The lowest Tizen version (`required_version`). Default `"2.3"`. */
  requiredVersion?: string;
}

/** Settings for LG webOS TVs (an `.ipk`). */
export interface WebosConfig {
  /** The webOS app id. Default: `id`. Lowercase letters, digits, `.`, `+` and `-`. */
  id?: string;
  /** The vendor shown in appinfo.json. Default: `vendor`, else `name`. */
  vendor?: string;
  /** A large icon (130 x 130 PNG), relative to the config's folder. */
  largeIcon?: string;
  /** The app's resolution in appinfo.json. Default `"1920x1080"`. */
  resolution?: string;
  /**
   * The app handles the remote's Back key itself (appinfo.json): webOS sends it as key 461 and does not
   * go back in the page's history as well. Default `true`: an app that also went back on 461 (every
   * tv-ui app) would go back twice with `false`, and on its first screen would never get the key.
   */
  disableBackHistoryAPI?: boolean;
  /**
   * What makes the `.ipk`: `"ares"` (the webOS CLI's `ares-package`), `"builtin"` (a packer in
   * JavaScript, no SDK needed) or `"auto"` (`ares-package` when it is on the `PATH`, else the
   * built-in one). Default `"auto"`.
   */
  packager?: "auto" | "ares" | "builtin";
  /** More fields for appinfo.json; they override the generated ones. */
  appinfo?: Record<string, unknown>;
}

/** Settings for Apple TV, through a NativeScript project (experimental, see `@vie-stack/nativescript`). */
export interface TvosConfig {
  /**
   * The folder of the NativeScript project that runs the app on Apple TV (it holds
   * `nativescript.config.ts` and its own `node_modules` with the NativeScript CLI), relative to the
   * config's folder. Default `"nativescript"`, beside `src/`.
   */
  project?: string;
}

/** The desktop app's window. */
export interface DesktopWindowConfig {
  /** The window's width in pixels. Default `1280`. */
  width?: number;
  /** The window's height in pixels. Default `720`. */
  height?: number;
  /** Open the window full screen. Default `false`. */
  fullscreen?: boolean;
  /** Let the user resize the window. Default `true`. */
  resizable?: boolean;
  /** The window's title. Default: `name`. */
  title?: string;
}

/**
 * Settings for desktop apps (macOS, Windows, Linux) through Tauri 2. `tvs` writes the Tauri
 * project's `tauri.conf.json` from these on every `tvs build` and `tvs run` of a desktop platform.
 */
export interface DesktopConfig {
  /**
   * The folder of the Tauri project (it holds `src-tauri/`), relative to the config's folder.
   * Default `"desktop"`, beside `src/`. `tvs init desktop` writes it.
   */
  project?: string;
  /**
   * The bundle identifier, reverse-DNS (letters, digits, `-` and `.`), not ending in `.app`.
   * Default: `id`.
   */
  identifier?: string;
  /** The window. */
  window?: DesktopWindowConfig;
  /**
   * The packages to make. `tvs build` makes the ones of the OS it runs on and leaves the others to a
   * build on their OS. Default: `["app", "dmg"]` on macOS, `["nsis"]` on Windows,
   * `["deb", "appimage"]` on Linux.
   */
  bundle?: DesktopBundle[];
  /**
   * The command that serves the web app for `tvs run`, run by Tauri in the config's folder.
   * Default `"vite --port 1420 --strictPort"`. `false`: start the dev server yourself.
   */
  devCommand?: string | false;
  /** The address of that dev server. Default `"http://localhost:1420"`. */
  devUrl?: string;
  /**
   * More fields for `tauri.conf.json`, merged over the generated ones (objects merge, other values
   * replace), such as `{ bundle: { category: "Video" } }`.
   */
  tauri?: Record<string, unknown>;
  /**
   * One copy of the app at a time: opening it again (from the Start menu, the Dock, a shortcut)
   * shows and focuses the window already open instead of starting a second process, which would
   * share the webview's profile and the app's data. Default `true`; `false` allows several.
   */
  singleInstance?: boolean;
}

/** Which way the phone app's screen may turn. */
export type MobileOrientation = "any" | "portrait" | "landscape";

/**
 * Settings for the phone and tablet apps (Android and iOS) through Tauri 2. They share the web build
 * and the Tauri project template with the desktop apps; `tvs` writes the project's
 * `tauri.conf.json` from these on every `tvs build` and `tvs run` of a mobile platform.
 */
export interface MobileConfig {
  /**
   * The folder of the Tauri project of the phone apps (it holds `src-tauri/`), relative to the
   * config's folder. Default `"mobile"`, beside `src/`. `tvs init mobile` writes it.
   */
  project?: string;
  /**
   * The app identifier, reverse-DNS: the Android package name and the iOS bundle id. Each part
   * starts with a letter and holds letters, digits and `_` (Android allows no `-`). Default: `id`.
   */
  identifier?: string;
  /**
   * The color of the status bar and of the area around the page (overscroll, the safe areas), as
   * `#rrggbb`. The page's `<meta name="theme-color">` replaces it once loaded, and follows its
   * changes. Default: the page's background color.
   */
  themeColor?: string;
  /** Which way the screen may turn. Default `"any"`. */
  orientation?: MobileOrientation;
  /**
   * The command that serves the web app for `tvs run`, run by Tauri in the config's folder. It must
   * listen on every address (a phone reaches it over the network). Default:
   * `"vite --port 1420 --strictPort --host"`. `false`: start the dev server yourself.
   */
  devCommand?: string | false;
  /** The address of that dev server. Default `"http://localhost:1420"`. */
  devUrl?: string;
  /**
   * More fields for `tauri.conf.json`, merged over the generated ones (objects merge, other values
   * replace).
   */
  tauri?: Record<string, unknown>;
}

/**
 * How `tvs build android` signs the release APK and AAB. The passwords are never in the config:
 * they come from `TVS_ANDROID_KEYSTORE_PASSWORD` and `TVS_ANDROID_KEY_PASSWORD` (default: the
 * keystore's).
 */
export interface AndroidSigningConfig {
  /**
   * The keystore file (`.jks` or `.keystore`), relative to the config's folder. Default:
   * `TVS_ANDROID_KEYSTORE`. Keep it out of git.
   */
  keystore?: string;
  /** The key's alias in the keystore. Default: `TVS_ANDROID_KEY_ALIAS`. */
  alias?: string;
}

/** Settings for the Android app. */
export interface AndroidConfig {
  /** The lowest Android API level the app installs on. Default `24` (Android 7). */
  minSdk?: number;
  /** The version code the stores compare. Default: from `version` (`major * 1000000 + minor * 1000 + patch`). */
  versionCode?: number;
  /** What `tvs build android` makes in release mode. Default `["aab", "apk"]`. */
  release?: ("aab" | "apk")[];
  /** The release signing; without it, the release APK and AAB are unsigned. */
  signing?: AndroidSigningConfig;
}

/** Settings for the iOS app. */
export interface IosConfig {
  /**
   * The Apple development team id (10 characters) that signs device builds. Default:
   * `APPLE_DEVELOPMENT_TEAM`. Simulator builds need none.
   */
  developmentTeam?: string;
  /** The lowest iOS version. Default `"15.0"`. */
  minimumSystemVersion?: string;
  /**
   * How `tvs build ios` exports the device build (the `.ipa`): `"app-store-connect"`,
   * `"release-testing"` (ad hoc) or `"debugging"`. Default `"app-store-connect"`.
   */
  exportMethod?: "app-store-connect" | "release-testing" | "debugging";
  /** The text iOS shows when the app first saves to the photo library (the `photos` plugin). */
  photoLibraryUsage?: string;
}

/**
 * Hot updates of the desktop and phone apps' web bundle, without a store release
 * (`@js-stack/hot-update/tauri`, which the app adds to its dependencies). With it, `tvs` builds the
 * native piece into the app (the `hot-update` Tauri plugin, which serves a verified bundle from the
 * app's data folder at the app's own origin) and `tvs release` writes the signed release folder to
 * host on a static site. The page calls `createAppUpdate(...).boot()` before it starts the app.
 */
export interface HotUpdateConfig {
  /**
   * The folder `tvs release` writes the release into (`files/`, `versions/`, `<channel>.json`),
   * relative to the config's folder. Keep it between releases (old files stay). Default
   * `"<outDir>/updates"`.
   */
  out?: string;
  /**
   * The app identifier the bundles are signed for. Default: `id`. Pass the same to
   * `createAppUpdate({ app })` when `desktop.identifier` or `mobile.identifier` differ from it.
   */
  app?: string;
  /**
   * The lowest native app version (this config's `version` at a store release) that can run the
   * bundles `tvs release` builds now. Raise it when the native side changes (a plugin added, a
   * Tauri update): an older app then keeps its bundle until the store update. Default: none.
   */
  minShell?: string;
  /**
   * Milliseconds a new bundle has, after it loads, to call `markReady()`. If it does not, the
   * native side marks it bad and serves the previous one (the page reloads). Default `15000`.
   */
  readyTimeout?: number;
  /** Launches of a new bundle without `markReady()` (closed or crashed first) before it is rolled back. Default `2`. */
  maxStarts?: number;
}

/** The app as `tvs` sees it: the contents of `tvs.config.ts`. */
export interface TvsConfig {
  /** The app id in reverse-DNS form, such as `"com.example.news"`. */
  id: string;
  /** The app's name, shown on the TV. */
  name: string;
  /** The version, `major.minor.patch` (numbers only, as the TV stores ask). */
  version: string;
  /** A short description. */
  description?: string;
  /** Who makes the app. */
  vendor?: string;
  /**
   * The app icon, a square PNG relative to the config's folder (Tizen shows 117 x 117, webOS
   * 80 x 80; desktop and phone apps take it at 1024 x 1024 or less). Without one, `tvs build` writes a plain placeholder and says so.
   */
  icon?: string;
  /** The web build. */
  web?: WebConfig;
  /** Where packages are written, relative to the config's folder. Default `"dist-tv"`. */
  outDir?: string;
  /** Samsung Tizen. */
  tizen?: TizenConfig;
  /** LG webOS. */
  webos?: WebosConfig;
  /** Apple TV (experimental, through NativeScript). */
  tvos?: TvosConfig;
  /** Desktop apps for macOS, Windows and Linux (Tauri 2). */
  desktop?: DesktopConfig;
  /** Phone and tablet apps for Android and iOS (Tauri 2). */
  mobile?: MobileConfig;
  /** The Android app. */
  android?: AndroidConfig;
  /** The iOS app. */
  ios?: IosConfig;
  /**
   * The native plugins of `@vie-stack/native` the desktop and mobile apps include (add the package to
   * the app's dependencies). Default: none.
   */
  plugins?: NativePluginName[];
  /**
   * Hot updates of the desktop and phone apps' web bundle (`@js-stack/hot-update/tauri`): `true`
   * for the defaults. Default: off (nothing of it is built into the app).
   */
  hotUpdate?: boolean | HotUpdateConfig;
}

/** Types a `tvs.config.ts` and returns it as it is: `export default defineConfig({ ... })`. */
export function defineConfig(config: TvsConfig): TvsConfig {
  return config;
}
