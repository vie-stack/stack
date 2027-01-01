// The `<video>` element under the mp4, hls, native-hls and shaka providers. Not an entry point: those
// subpaths import it, the root entry does not.
import { PlayerError } from "./errors";
import type { PlayerErrorCode } from "./errors";
import type { PlayerProvider, ProviderContext, ProviderPlayer } from "./types";

/**
 * Puts a stream into the video: sets `src` or attaches a library. `fail` reports an error. Returns
 * the cleanup that detaches it, or a promise of it (a library loaded on first use).
 */
export type Attach = (
  video: HTMLVideoElement,
  ctx: ProviderContext,
  fail: (code: PlayerErrorCode, why: string, detail?: unknown) => void,
) => (() => void) | void | Promise<(() => void) | void>;

/** What each `MediaError.code` is reported as. */
export const MEDIA_ERRORS: Record<number, [PlayerErrorCode, string]> = {
  1: ["playback", "was aborted"],
  2: ["load", "failed to download (network error)"],
  3: ["playback", "could not be decoded"],
  4: ["load", "could not be loaded (not found, or a format this browser does not play)"],
};

/** A provider on a `<video>` element; `attach` puts the stream in. */
export function videoProvider(
  name: string,
  label: string,
  parse: PlayerProvider["parse"],
  attach: Attach,
): PlayerProvider {
  return {
    name,
    label,
    capabilities: { volume: true, time: true, start: true, loop: true },
    parse,
    mount: (ctx) => mountVideo(ctx, name, label, attach),
  };
}

function mountVideo(ctx: ProviderContext, name: string, label: string, attach: Attach): ProviderPlayer {
  const { id, options } = ctx;
  const video = document.createElement("video");
  video.controls = options.controls;
  video.loop = options.loop;
  video.muted = video.defaultMuted = options.muted;
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.style.cssText = "width:100%;height:100%;background:#000;display:block";
  // `params` are attributes of the video: poster, crossorigin, preload, ...
  for (const key in options.params) video.setAttribute(key, String(options.params[key]));

  let destroyed = false;
  let ready = false;
  let detach: (() => void) | void;
  const fail = (code: PlayerErrorCode, why: string, detail?: unknown) => {
    if (!destroyed) ctx.error(new PlayerError(code, `${label} video "${id}" ${why}.`, name, detail));
  };
  const time = () => {
    if (!ready) return;
    const duration = video.duration;
    ctx.time({ currentTime: video.currentTime || 0, duration: isFinite(duration) ? duration : 0 });
  };
  const play = () => {
    const playing = video.play();
    // Chromium 68 returns a promise; a refusal of autoplay is its NotAllowedError.
    if (playing)
      playing.catch((error: DOMException) => {
        if (error && error.name === "NotAllowedError")
          fail("autoplay", "could not play: the browser blocked it (start muted, or play after a key press)", error);
      });
  };
  const on: Record<string, () => void> = {
    loadedmetadata() {
      if (ready) return;
      ready = true;
      if (options.start) video.currentTime = options.start;
      ctx.muted(video.muted);
      ctx.ready(video);
      time();
      if (options.autoplay) play();
    },
    playing: () => ctx.state("playing"),
    pause: () => video.ended || ctx.state("paused"),
    waiting: () => ctx.state("buffering"),
    ended: () => ctx.state("ended"),
    timeupdate: time,
    durationchange: time,
    volumechange: () => ctx.muted(video.muted),
    error() {
      const error = video.error;
      // A library (hls.js, Shaka) reports its own errors; with one attached this is its echo.
      if (!error || video.src.indexOf("blob:") === 0) return;
      const [code, why] = MEDIA_ERRORS[error.code] || ["unknown", `failed with media error ${error.code}`];
      fail(code, why, error);
    },
  };
  for (const type in on) video.addEventListener(type, on[type]);
  ctx.container.appendChild(video);

  Promise.resolve()
    .then(() => attach(video, ctx, fail))
    .then(
      (cleanup) => {
        if (destroyed && cleanup) cleanup();
        else detach = cleanup;
      },
      (cause) => fail("load", `could not start: ${(cause && cause.message) || cause}`, cause),
    );

  return {
    play,
    pause: () => video.pause(),
    seek: (seconds) => void (video.currentTime = seconds),
    mute: () => void (video.muted = true),
    unmute: () => void (video.muted = false),
    setVolume: (volume) => void (video.volume = volume),
    destroy() {
      destroyed = true;
      for (const type in on) video.removeEventListener(type, on[type]);
      if (detach) detach();
      video.pause();
      // Stops the download: an element with a src left out of the page keeps loading.
      video.removeAttribute("src");
      video.load();
      video.remove();
    },
  };
}

/** The URL itself when it is an http(s) or protocol-relative URL whose path matches `ext`. */
export function urlWith(ext: RegExp): PlayerProvider["parse"] {
  return (url) => (/^(?:https?:)?\/\//i.test(url) && ext.test(url.split(/[?#]/)[0]) ? url : undefined);
}
