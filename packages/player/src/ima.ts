// @js-stack/player/ima: ads with the Google IMA SDK for HTML5 (loaded from Google at the first
// player, never bundled), over any provider that plays in a `<video>` (mp4, hls, shaka).
//   import { ima } from "@js-stack/player/ima";
//   createPlayer(element).use(hls()).use(ima({ adTagUrl })).load(url);
import { PlayerError } from "./errors";
import { loadScript } from "./script";
import type { AdEvent, PlayerProvider, PlayerWrapper, ProviderPlayer } from "./types";

/** The URL of the IMA SDK for HTML5. */
export const IMA_SDK_URL = "https://imasdk.googleapis.com/js/sdkloader/ima3.js";

/** The `google.ima` namespace of the IMA SDK, and its objects: Google publishes no types for it. */
export type ImaSdk = any;

/** Options of `ima()`. */
export interface ImaOptions {
  /** The VAST or VMAP ad tag URL. VMAP gives pre-, mid- and post-rolls at its cue points. */
  adTagUrl?: string;
  /** A VAST or VMAP document as a string, in place of `adTagUrl`. */
  adsResponse?: string;
  /**
   * Milliseconds to wait for the SDK and the ad tag once playback is asked for; then the content
   * plays without ads (an `ad` event of type `error`). Also how long to wait for a post-roll after
   * the content ends. Default 8000.
   */
  timeout?: number;
  /**
   * Called before the ads are requested, with `google.ima`, the `AdsRequest` and the
   * `AdsRenderingSettings`: set the locale (`ima.settings.setLocale`), VPAID mode, the UI elements,
   * the bitrate, ...
   */
  setup?(ima: ImaSdk, request: ImaSdk, renderingSettings: ImaSdk): void;
}

/**
 * Load the IMA SDK once (the first player with ads calls it; `google.ima` already on the page is
 * used as it is) and resolve with `google.ima`. A failed load (offline, an ad blocker) can be
 * tried again. The SDK always comes from Google, which does not support hosting a copy of it.
 */
export function loadImaSdk(): Promise<ImaSdk> {
  const w = window as Window & { google?: { ima?: ImaSdk } };
  return loadScript(IMA_SDK_URL, () => w.google && w.google.ima, "google.ima");
}

const DEFAULT_TIMEOUT = 8000;

/**
 * The IMA ads plugin: add it with `player.use(ima({ adTagUrl }))` and it puts ads over every
 * source a `<video>` plugin plays (`mp4()`, `hls()`, `shaka()`). The ad tag is requested when the
 * content is ready, the ads play over the content's `<video>` in their own layer, and the content
 * pauses during ad breaks. Every failure of an ad (the SDK not loading, an empty or broken ad tag,
 * an ad that does not play) comes as an `ad` event of type `error` and the content plays on: ads
 * never block playback. A source in an iframe (YouTube, TikTok) plays without ads.
 */
export function ima(options: ImaOptions): PlayerWrapper {
  return { name: "ima", wrap: (provider) => withIma(provider, options) };
}

function withIma(provider: PlayerProvider, options: ImaOptions): PlayerProvider {
  const timeout = options.timeout === undefined ? DEFAULT_TIMEOUT : options.timeout;
  return {
    name: provider.name,
    label: provider.label,
    capabilities: provider.capabilities,
    parse: provider.parse,
    mount(ctx) {
      const { id } = ctx;
      // The content and the ads layer over it share a positioned box.
      const box = document.createElement("div");
      box.style.cssText = "position:relative;width:100%;height:100%";
      const layer = document.createElement("div");
      layer.style.cssText = "position:absolute;top:0;left:0;width:100%;height:100%";
      ctx.container.appendChild(box);

      let ima: ImaSdk;
      let video: HTMLVideoElement | undefined;
      let display: ImaSdk;
      let loader: ImaSdk;
      let manager: ImaSdk;
      // idle: nothing asked yet; waiting: play was asked, ads not loaded yet; ads: the manager
      // runs the ads; off: no (more) ads, the content alone.
      let phase: "idle" | "waiting" | "ads" | "off" = "idle";
      let adBreak = false;
      let contentEnded = false;
      // The content was asked to play at least once (by us, after or without a pre-roll).
      let started = false;
      let destroyed = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let volume = 1;
      let muted = ctx.options.muted;

      const playContent = () => {
        started = true;
        inner.play();
      };
      const ad = (type: AdEvent["type"]) => !destroyed && ctx.ad({ type });
      const finishEnded = () => {
        clearTimeout(timer);
        if (contentEnded && !adBreak && !destroyed) {
          contentEnded = false;
          ctx.state("ended");
        }
      };
      // No ads from here on: drop what IMA has, and play the content if it was waiting for them.
      const stop = (error?: unknown, message?: string) => {
        clearTimeout(timer);
        const wasWaiting = phase === "waiting" || adBreak;
        phase = "off";
        if (manager) manager.destroy();
        manager = undefined;
        if (adBreak) {
          adBreak = false;
          ad("break-end");
        }
        if (message && !destroyed)
          ctx.ad({
            type: "error",
            error: new PlayerError("ad", `Ads of ${provider.label} video "${id}" ${message}.`, provider.name, error),
          });
        if (contentEnded) finishEnded();
        else if (wasWaiting && !destroyed) playContent();
      };
      const why = (error: ImaSdk) =>
        `failed: ${(error && error.getMessage && error.getMessage()) || "ad error"}; the content plays on`;
      // The ad tag failed: no ads at all.
      const loaderError = (event: ImaSdk) => {
        const error = event && event.getError ? event.getError() : event;
        stop(error, why(error));
      };
      // One ad failed. With VMAP the later breaks may still play: keep the manager, end this break.
      const managerError = (event: ImaSdk) => {
        const error = event && event.getError ? event.getError() : event;
        if (!manager || !manager.getCuePoints().length) return stop(error, why(error));
        if (!destroyed)
          ctx.ad({
            type: "error",
            error: new PlayerError("ad", `Ads of ${provider.label} video "${id}" ${why(error)}.`, provider.name, error),
          });
        if (adBreak) {
          adBreak = false;
          ad("break-end");
          if (contentEnded) finishEnded();
          else playContent();
        } else if (phase === "ads" && !started) playContent(); // a pre-roll that failed before its break
      };

      const start = () => {
        if (!manager || phase !== "waiting" || destroyed) return;
        clearTimeout(timer);
        phase = "ads";
        try {
          manager.setVolume(muted ? 0 : volume);
          manager.init(box.clientWidth || 640, box.clientHeight || 360, ima.ViewMode.NORMAL);
          manager.start();
        } catch (error) {
          stop(error, "could not start; the content plays on");
          return;
        }
        // VMAP without a pre-roll: cue points without 0. A single VAST ad has none (a pre-roll).
        const cues: number[] = manager.getCuePoints();
        if (cues.length && cues.indexOf(0) < 0) playContent();
      };

      const onManager = (event: ImaSdk) => {
        if (destroyed || phase === "off") return;
        const settings = new ima.AdsRenderingSettings();
        // IMA may play ads in the content's own video (custom playback): put the content back after.
        settings.restoreCustomPlaybackStateOnAdBreakComplete = true;
        if (options.setup) options.setup(ima, request, settings);
        manager = event.getAdsManager(video, settings);
        const E = ima.AdEvent.Type;
        manager.addEventListener(ima.AdErrorEvent.Type.AD_ERROR, managerError);
        manager.addEventListener(E.CONTENT_PAUSE_REQUESTED, () => {
          clearTimeout(timer);
          adBreak = true;
          inner.pause();
          ad("break-start");
        });
        manager.addEventListener(E.CONTENT_RESUME_REQUESTED, () => {
          adBreak = false;
          ad("break-end");
          if (contentEnded) finishEnded();
          else playContent();
        });
        manager.addEventListener(E.LOADED, (e: ImaSdk) => {
          // A non-linear (overlay) ad shows over the playing content.
          const loaded = e.getAd && e.getAd();
          if (loaded && !loaded.isLinear()) playContent();
        });
        manager.addEventListener(E.STARTED, () => {
          ad("start");
          ctx.state("playing");
        });
        manager.addEventListener(E.PAUSED, () => ctx.state("paused"));
        manager.addEventListener(E.RESUMED, () => ctx.state("playing"));
        manager.addEventListener(E.SKIPPABLE_STATE_CHANGED, () => manager.getAdSkippableState() && ad("skippable"));
        manager.addEventListener(E.SKIPPED, () => ad("skip"));
        manager.addEventListener(E.COMPLETE, () => ad("complete"));
        manager.addEventListener(E.ALL_ADS_COMPLETED, () => {
          ad("all-done");
          phase = "off";
          finishEnded();
        });
        start();
      };

      let request: ImaSdk;
      // Both the SDK and the content's video are needed to ask for the ads.
      const requestAds = () => {
        if (!ima || !video || loader || destroyed) return;
        try {
          display = new ima.AdDisplayContainer(layer, video);
          if (phase !== "idle") display.initialize();
          loader = new ima.AdsLoader(display);
          loader.addEventListener(ima.AdsManagerLoadedEvent.Type.ADS_MANAGER_LOADED, onManager);
          loader.addEventListener(ima.AdErrorEvent.Type.AD_ERROR, loaderError);
          request = new ima.AdsRequest();
          if (options.adTagUrl) request.adTagUrl = options.adTagUrl;
          if (options.adsResponse) request.adsResponse = options.adsResponse;
          request.linearAdSlotWidth = request.nonLinearAdSlotWidth = box.clientWidth || 640;
          request.linearAdSlotHeight = box.clientHeight || 360;
          request.nonLinearAdSlotHeight = Math.round((box.clientHeight || 360) / 3);
          request.setAdWillAutoPlay(ctx.options.autoplay);
          request.setAdWillPlayMuted(muted);
          loader.requestAds(request);
        } catch (error) {
          stop(error, "could not be requested; the content plays on");
        }
      };

      const inner: ProviderPlayer = provider.mount({
        ...ctx,
        container: box,
        // The content waits for the pre-roll: autoplay is ours.
        options: { ...ctx.options, autoplay: false },
        ready(element) {
          // An iframe (YouTube, TikTok) has no <video> for IMA: no ads, and nothing to report.
          if (element.tagName !== "VIDEO") stop();
          else {
            video = element as HTMLVideoElement;
            // Only now: a source in an iframe never loads the SDK.
            loadImaSdk().then(
              (sdk) => {
                if (destroyed || phase === "off") return;
                ima = sdk;
                requestAds();
              },
              (cause) => {
                if (!destroyed)
                  stop(cause, "could not load: the IMA SDK did not load (offline, or blocked); the content plays on");
              },
            );
          }
          ctx.ready(element);
          if (ctx.options.autoplay) player.play();
        },
        state(state) {
          // The content's end: let IMA play a post-roll first, then report it.
          if (state === "ended" && phase !== "off") {
            contentEnded = true;
            if (loader) loader.contentComplete();
            clearTimeout(timer);
            timer = setTimeout(finishEnded, timeout);
            return;
          }
          ctx.state(state);
        },
      });

      // Over the content's video, before the ads are requested (IMA wants it in the page).
      box.appendChild(layer);

      const player: ProviderPlayer = {
        play() {
          if (phase === "idle") {
            phase = "waiting";
            // The ad container must be initialized from a play request (a user gesture on mobile).
            if (display) display.initialize();
            if (timeout > 0)
              timer = setTimeout(
                () => stop(undefined, `were not ready after ${timeout} ms; the content plays without them`),
                timeout,
              );
            start();
          } else if (adBreak) manager.resume();
          else if (phase !== "waiting") playContent();
        },
        pause() {
          if (adBreak) manager.pause();
          else inner.pause();
        },
        seek(seconds) {
          if (!adBreak) inner.seek(seconds);
        },
        mute() {
          muted = true;
          if (manager) manager.setVolume(0);
          inner.mute();
        },
        unmute() {
          muted = false;
          if (manager) manager.setVolume(volume);
          inner.unmute();
        },
        setVolume(value) {
          volume = value;
          if (manager && !muted) manager.setVolume(value);
          inner.setVolume(value);
        },
        skipAd() {
          if (manager && adBreak) manager.skip();
        },
        destroy() {
          destroyed = true;
          clearTimeout(timer);
          if (manager) manager.destroy();
          if (loader) loader.destroy();
          if (display) display.destroy();
          inner.destroy();
          box.remove();
        },
      };
      return player;
    },
  };
}
