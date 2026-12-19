// @js-stack/player/shaka: DASH and HLS streams with Shaka Player, DRM (Widevine, PlayReady,
// FairPlay) included, loaded from a CDN (or your URL) by a script tag at the first player.
//   import { shaka } from "@js-stack/player/shaka";
//   createPlayer(element)
//     .use(shaka({ config: { drm: { servers: { "com.widevine.alpha": licenseUrl } } } }))
//     .load("https://example.com/movie.mpd");
import type { PlayerErrorCode } from "./errors";
import { loadScript } from "./script";
import type { PlayerProvider } from "./types";
import { urlWith, videoProvider } from "./video";

/** The Shaka Player build the `shaka` provider loads by default: a pinned version on jsDelivr. */
export const SHAKA_URL = "https://cdn.jsdelivr.net/npm/shaka-player@5.3.8/dist/shaka-player.compiled.js";

/** A Shaka `Player` (only the part this module calls is typed; see Shaka's docs for the rest). */
export interface ShakaPlayer {
  /** Listen to a player event (`error`, ...). */
  addEventListener(type: string, listener: (event: any) => void): void;
  /** Attach to a media element. */
  attach(media: HTMLMediaElement): Promise<unknown>;
  /** Set configuration. */
  configure(config: object): boolean;
  /** Load a manifest. */
  load(url: string): Promise<unknown>;
  /** The networking engine: request filters for license headers. */
  getNetworkingEngine(): any;
  /** Stop and free everything. */
  destroy(): Promise<unknown>;
}

/** The `shaka` namespace (`window.shaka`), as far as this module uses it. */
export interface ShakaLibrary {
  /** The player class. */
  Player: { new (): ShakaPlayer; isBrowserSupported(): boolean };
  /** Shaka's polyfills. */
  polyfill: { installAll(): void };
}

/** Options of `shaka()`. */
export interface ShakaOptions {
  /**
   * Shaka's player configuration, passed to `player.configure(config)` as it is. DRM goes here:
   * `{ drm: { servers: { "com.widevine.alpha": url, "com.microsoft.playready": url } } }`.
   */
  config?: object;
  /**
   * Where to load Shaka Player from: a copy in your app (a packaged TV app with no CDN), another
   * CDN or build (the DASH-only `shaka-player.dash.js`). Default `SHAKA_URL`. A `window.shaka`
   * already on the page is used instead.
   */
  url?: string;
  /**
   * Called with the Shaka player (attached, before the stream loads): license request headers
   * (`getNetworkingEngine().registerRequestFilter`), listeners, ...
   */
  setup?(player: ShakaPlayer, shaka: ShakaLibrary): void | Promise<void>;
}

// shaka.util.Error categories and severity.
const NETWORK = 1;
const DRM = 6;
const CRITICAL = 2;

let polyfilled = false;

/** Load Shaka Player once from `url` (default `SHAKA_URL`), or take `window.shaka` when it is there. */
export function loadShaka(url: string = SHAKA_URL): Promise<ShakaLibrary> {
  return loadScript(url, () => (window as Window & { shaka?: ShakaLibrary }).shaka, "window.shaka");
}

/**
 * The Shaka plugin, with these options. Reads http(s) `.mpd` and `.m3u8` URLs (add it before `hls()`
 * to play HLS with Shaka). Loads Shaka Player by a script tag at the first player (once for every
 * player) and installs its polyfills once; a browser Shaka does not support gets an `error` with
 * code `load`.
 */
export function shaka(options: ShakaOptions = {}): PlayerProvider {
  return videoProvider("shaka", "Shaka", urlWith(/\.(mpd|m3u8)$/i), async (video, ctx, fail) => {
    const lib = await loadShaka(options.url);
    if (!polyfilled) {
      lib.polyfill.installAll();
      polyfilled = true;
    }
    if (!lib.Player.isBrowserSupported()) {
      fail("load", "cannot play here: Shaka Player does not support this browser");
      return;
    }
    const player = new lib.Player();
    const report = (error: { category?: number; code?: number; severity?: number }) => {
      const code: PlayerErrorCode = error.category === NETWORK ? "load" : error.category === DRM ? "drm" : "playback";
      fail(code, `failed in Shaka Player (error ${error.code})`, error);
    };
    player.addEventListener("error", (event: { detail?: { severity?: number } }) => {
      const error = event.detail;
      if (error && error.severity === CRITICAL) report(error);
    });
    await player.attach(video);
    if (options.config) player.configure(options.config);
    if (options.setup) await options.setup(player, lib);
    player.load(ctx.id).catch((error: { code?: number }) => {
      // 7000: LOAD_INTERRUPTED, a destroy during the load.
      if (error && error.code !== 7000) report(error);
    });
    return () => void player.destroy();
  });
}
