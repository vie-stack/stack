import type { PlatformName } from "../config";
import type { ResolvedConfig } from "./load-config";
import type { Host, ToolSpec } from "./runner";

/** What a platform gets for each command: the app's config and the machine. */
export interface PlatformContext extends Host {
  /** The checked config. */
  app: ResolvedConfig;
}

/** A device or simulator a platform can install on. */
export interface Device {
  /** What `--device` takes: an sdb serial, an ares device name, a simulator UDID. */
  id: string;
  /** A readable name or model, when the tool gives one. */
  name?: string;
  /** The state the tool reports (`device`, `offline`, `Booted`, ...). */
  state?: string;
  /** Whether the SDK uses it when no `--device` is given. */
  isDefault?: boolean;
}

/** Options of `tvs build <platform>`. */
export interface BuildOptions {
  /** The Tizen certificate profile, over the config's. */
  profile?: string;
  /** The webOS packager, over the config's. */
  packager?: "auto" | "ares" | "builtin";
  /** Android and iOS: a debug build (Android: the debug APK) instead of the release one. */
  debug?: boolean;
  /** iOS: a simulator build (no signing) instead of the device `.ipa`. */
  simulator?: boolean;
  /** Android and iOS: the targets to build (`aarch64`, `x86_64`, ...), instead of all of them. */
  targets?: string[];
}

/** Options of `tvs install` and `tvs run`. */
export interface DeviceOptions {
  /** The device, as `tvs devices` lists it (a Tizen TV's IP address works too). */
  device?: string;
}

/**
 * One target of `tvs`. Each platform is an object of this shape in `PLATFORMS`; another one (a
 * native Apple TV shell, an Android TV build) plugs in by adding an object, without changing the
 * commands.
 */
export interface Platform {
  /** Its name on the command line (`PlatformName` for the built-in ones). */
  readonly name: PlatformName | (string & {});
  /** Its name in messages. */
  readonly title: string;
  /** Whether it packages the web build (`tvs build` runs `web.command` first) or a project of its own. */
  readonly usesWebBuild: boolean;
  /** The SDK tools it calls, for `tvs doctor` (`app` when the folder has a config). */
  tools(host: Host, app?: ResolvedConfig): ToolSpec[];
  /** Why it cannot run on this machine at all (tvOS off macOS), or `undefined`. */
  unavailable?(host: Host): string | undefined;
  /**
   * Why `tvs build all` leaves it out here (`undefined`: it is built). Without this, `all` takes
   * the platforms that use the web build.
   */
  notInAll?(ctx: PlatformContext): string | undefined;
  /** Makes the installable package and returns its path. */
  build(ctx: PlatformContext, options: BuildOptions): Promise<string>;
  /** Installs the package `build` made. */
  install(ctx: PlatformContext, options: DeviceOptions): Promise<void>;
  /** Starts the installed app (`tvs run` installs first, unless the platform's `run` does both). */
  launch(ctx: PlatformContext, options: DeviceOptions): Promise<void>;
  /** Whether `launch` also builds and installs (`tvs run` then calls only `launch`). */
  readonly launchInstalls?: boolean;
  /** The devices its SDK sees. */
  devices(host: Host): Promise<Device[]>;
}
